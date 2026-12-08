package server

import (
	"crypto/rand"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"log"
	"mime"
	"net/http"
	"net/mail"
	"net/url"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"time"
)

type submissionRate struct {
	Started time.Time
	Count   int
}

type leadSubmission struct {
	ID          string        `json:"id"`
	FormID      string        `json:"formId"`
	Kind        string        `json:"kind"`
	Name        string        `json:"name"`
	Email       string        `json:"email"`
	Message     string        `json:"message"`
	CreatedAt   string        `json:"createdAt"`
	Consent     bool          `json:"consent"`
	Campaign    string        `json:"campaign,omitempty"`
	LaunchEmail bool          `json:"launchEmailOptIn,omitempty"`
	FollowUp    *leadFollowUp `json:"followUp,omitempty"`
}

func validFormOrigin(value string) bool {
	u, err := url.Parse(value)
	return err == nil && u.Scheme == "https" && u.Hostname() != "" && u.User == nil &&
		u.Path == "" && u.RawQuery == "" && u.Fragment == "" && !strings.ContainsAny(value, "\\ \r\n\t")
}

func hasLeadForm(blocks []pageBlock) bool {
	for _, block := range blocks {
		if block.Type == "contact" || block.Type == "waitlist" {
			return true
		}
	}
	return false
}

func deploymentHasLeads(dir string) (bool, error) {
	design, err := readBuilderDesign(dir)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return false, err
	}
	if hasLeadForm(design.Blocks) {
		return true, nil
	}
	entries, err := os.ReadDir(filepath.Join(dir, "submissions"))
	if errors.Is(err, os.ErrNotExist) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	for _, entry := range entries {
		if !entry.IsDir() && strings.HasSuffix(entry.Name(), ".json") && idPattern.MatchString(strings.TrimSuffix(entry.Name(), ".json")) {
			return true, nil
		}
	}
	return false, nil
}

func (w *deploymentWorker) formStorageError(rw http.ResponseWriter, err error) {
	log.Printf("lead form storage failed: %v", err)
	jsonError(rw, 500, "storage_error", "Unable to access submissions. Please try again.")
}

func (w *deploymentWorker) receiveSubmission(rw http.ResponseWriter, r *http.Request) {
	w.processSubmission(rw, r, false)
}

func (w *deploymentWorker) processSubmission(rw http.ResponseWriter, r *http.Request, testLead bool) {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/forms/"), "/")
	if len(parts) != 2 || !idPattern.MatchString(parts[0]) || !pageBlockIDPattern.MatchString(parts[1]) || r.URL.RawQuery != "" {
		jsonError(rw, 404, "not_found", "Form not found.")
		return
	}
	if r.Method != http.MethodPost {
		rw.Header().Set("Allow", "POST")
		jsonError(rw, 405, "method_not_allowed", "Use POST.")
		return
	}
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || contentType != "application/x-www-form-urlencoded" {
		jsonError(rw, 415, "invalid_request", "Submit this form from the published site.")
		return
	}
	r.Body = http.MaxBytesReader(rw, r.Body, 8192)
	if err := r.ParseForm(); err != nil {
		jsonError(rw, 400, "invalid_request", "The form is invalid or too large.")
		return
	}
	for key, values := range r.PostForm {
		if (key != "name" && key != "email" && key != "message" && key != "website" && key != "consent" && key != "launch_campaign" && key != "launch_email") || len(values) != 1 {
			jsonError(rw, 400, "invalid_request", "The form contains invalid fields.")
			return
		}
	}
	dir := filepath.Join(w.root, parts[0])
	d, err := readDeployment(dir, parts[0])
	if errors.Is(err, os.ErrNotExist) {
		jsonError(rw, 404, "not_found", "Form not found.")
		return
	}
	if err != nil {
		w.formStorageError(rw, err)
		return
	}
	origin := r.Header.Get("Origin")
	if d.Status != "ready" || !websiteURLPattern.MatchString(d.URL) ||
		(origin != d.URL && !w.customFormOrigin(r.Context(), dir, d, origin)) {
		jsonError(rw, 403, "origin_not_allowed", "Submit this form from the published site.")
		return
	}
	w.mu.Lock()
	locked := true
	defer func() {
		if locked {
			w.mu.Unlock()
		}
	}()
	current, err := readDeployment(dir, parts[0])
	if err != nil || current.Status != "ready" || current.URL != d.URL ||
		current.TenantID != d.TenantID || current.CreatedBy != d.CreatedBy {
		jsonError(rw, 409, "site_changed", "Reload the published site and try again.")
		return
	}
	d = current
	data, err := os.ReadFile(filepath.Join(dir, "design.json"))
	if err != nil {
		if errors.Is(err, os.ErrNotExist) {
			jsonError(rw, 404, "not_found", "Form not found.")
		} else {
			w.formStorageError(rw, err)
		}
		return
	}
	var design deploymentRequest
	if err := json.Unmarshal(data, &design); err != nil {
		w.formStorageError(rw, err)
		return
	}
	if err := validateDeployment(design); err != nil {
		w.formStorageError(rw, err)
		return
	}
	kind := ""
	for _, block := range design.Blocks {
		if block.ID == parts[1] && (block.Type == "contact" || block.Type == "waitlist") {
			kind = block.Type
		}
	}
	if kind == "" {
		jsonError(rw, 404, "not_found", "Form not found.")
		return
	}
	d, err = w.ownedDeployment(d)
	if err != nil {
		w.formStorageError(rw, err)
		return
	}
	role := "customer_admin"
	if d.TenantID == "owner" {
		role = "platform_owner"
	}
	if err := w.requireSiteFeatures(r.Context(), deploymentAccess{TenantID: d.TenantID, Role: role}, d.ID, design); err != nil {
		w.billingError(rw, err)
		return
	}
	name, email, message := strings.TrimSpace(r.PostForm.Get("name")), strings.TrimSpace(r.PostForm.Get("email")), strings.TrimSpace(r.PostForm.Get("message"))
	address, emailErr := mail.ParseAddress(email)
	if name == "" || len(name) > 160 || len(email) > 254 || emailErr != nil || address.Address != email ||
		len(message) > 2000 || (kind == "contact" && message == "") || (kind == "waitlist" && message != "") ||
		r.PostForm.Get("consent") != "yes" || r.PostForm.Get("website") != "" {
		jsonError(rw, 400, "invalid_request", "Enter a name, valid email, required message, and contact consent.")
		return
	}
	if r.PostForm.Has("launch_email") && (kind != "waitlist" || r.PostForm.Get("launch_email") != "yes") {
		jsonError(rw, 400, "invalid_request", "Invalid launch email preference.")
		return
	}
	now := time.Now()
	if !testLead && !w.allowFormEvent(parts[0]+"/"+parts[1], now, 30) {
		rw.Header().Set("Retry-After", "60")
		jsonError(rw, 429, "rate_limited", "This form is receiving too many submissions. Try again in a minute.")
		return
	}
	inbox := filepath.Join(dir, "submissions")
	if !testLead {
		if err := os.MkdirAll(inbox, 0700); err != nil {
			w.formStorageError(rw, err)
			return
		}
	}
	entries, err := os.ReadDir(inbox)
	if err != nil && !(testLead && errors.Is(err, os.ErrNotExist)) {
		w.formStorageError(rw, err)
		return
	}
	if len(entries) >= 1000 {
		jsonError(rw, 429, "inbox_full", "This site's inbox is full. Please contact the business another way.")
		return
	}
	if testLead {
		rw.Header().Set("Content-Type", "application/json")
		rw.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(rw).Encode(map[string]bool{"tested": true})
		return
	}
	var random [16]byte
	if _, err := rand.Read(random[:]); err != nil {
		w.formStorageError(rw, err)
		return
	}
	entry := leadSubmission{ID: hex.EncodeToString(random[:]), FormID: parts[1], Kind: kind, Name: name,
		Email: email, Message: message, Consent: true, CreatedAt: now.UTC().Format("2006-01-02T15:04:05.000000000Z"),
		LaunchEmail: r.PostForm.Get("launch_email") == "yes" && w.waitlistEmail.enabledFor(d.ID)}
	if kind == "contact" || r.PostForm.Has("launch_campaign") {
		source, campaign, _ := strings.Cut(r.PostForm.Get("launch_campaign"), "/")
		entry.Campaign = campaignKey(source, campaign)
	}
	data, err = json.Marshal(entry)
	if err == nil {
		var file *os.File
		file, err = os.OpenFile(filepath.Join(inbox, entry.ID+".json"), os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
		if err == nil {
			_, err = file.Write(data)
			closeErr := file.Close()
			if err == nil {
				err = closeErr
			}
		}
	}
	if err != nil {
		w.formStorageError(rw, err)
		return
	}
	if entry.Campaign != "" {
		event := launchSignup
		if kind == "contact" {
			event = launchContact
		}
		if err := recordLaunchEvent(dir, entry.Campaign, now, event); err != nil {
			log.Printf("launch analytics %s submission storage failed: %v", kind, err)
		}
	}
	var welcome func() error
	note := ""
	if r.PostForm.Get("launch_email") == "yes" {
		if !entry.LaunchEmail {
			note = "Launch email updates are not available right now."
		} else if welcome, err = w.prepareWaitlistWelcome(dir, d, entry); err != nil {
			log.Printf("launch email opt-in could not be saved for site %s: %v", d.ID, err)
			note = "Your launch email preference could not be processed."
		}
	}
	alert := w.prepareLeadAlert(d.ID, entry.ID)
	w.mu.Unlock()
	locked = false
	if welcome != nil {
		if err := welcome(); err != nil {
			log.Printf("waitlist confirmation could not be verified for site %s: %v", d.ID, err)
			note = "Your place on the waitlist was saved, but we could not confirm that the email provider accepted your confirmation message."
		} else {
			note = "Check your inbox for a link to confirm launch updates."
		}
	}
	if alert != nil {
		alert()
	}
	writeSubmissionReceipt(rw, kind, d.Name, origin, note)
}

const submissionReceiptCSS = `
* { box-sizing: border-box; }
body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 24px;
  background: #f3f7f5; color: #182a23; font: 1rem/1.55 system-ui, sans-serif; }
main { width: min(100%, 32rem); padding: clamp(24px, 7vw, 48px); background: #fff;
  border: 1px solid #dce6e0; border-radius: 20px; box-shadow: 0 16px 48px #182a2312; }
.mark { display: grid; place-items: center; width: 48px; height: 48px; border-radius: 50%;
  background: #e6f3ec; color: #21573f; font-size: 1.4rem; font-weight: 700; }
.site { margin: 20px 0 4px; color: #465d51; font-size: .875rem; font-weight: 650; overflow-wrap: anywhere; }
h1 { margin: 0; font-size: clamp(1.75rem, 5vw, 2.4rem); line-height: 1.15; letter-spacing: -.03em; }
p { margin: 12px 0 0; color: #465d51; }
.note { padding: 12px 16px; border-radius: 8px; background: #f3f7f5; }
a { display: inline-flex; align-items: center; min-height: 44px; margin-top: 24px;
  padding: 8px 16px; border-radius: 8px; background: #21573f; color: white; font-weight: 650; text-decoration: none; }
a:hover { background: #16422f; }
a:focus-visible { outline: 2px solid #21573f; outline-offset: 4px; }
`

var submissionReceiptCSP = func() string {
	hash := sha256.Sum256([]byte(submissionReceiptCSS))
	return "default-src 'none'; style-src 'sha256-" + base64.StdEncoding.EncodeToString(hash[:]) +
		"'; base-uri 'none'; frame-ancestors 'none'"
}()

func writeSubmissionReceipt(rw http.ResponseWriter, kind, site, origin, note string) {
	title, description := "Message sent", "Thanks for getting in touch. Your message was saved for the site owner."
	if kind == "waitlist" {
		title, description = "You're on the waitlist", "Your signup is saved. Thanks for your interest."
	}
	noteHTML := ""
	if note != "" {
		noteHTML = `<p class="note">` + html.EscapeString(note) + `</p>`
	}
	rw.Header().Set("Content-Type", "text/html; charset=utf-8")
	rw.Header().Set("Cache-Control", "no-store")
	rw.Header().Set("Content-Security-Policy", submissionReceiptCSP)
	rw.WriteHeader(http.StatusCreated)
	fmt.Fprintf(rw, `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>%s</title><style>%s</style></head>
<body><main><div class="mark" aria-hidden="true">&#10003;</div><p class="site">%s</p>
<h1>%s</h1><p>%s</p>%s<a href="%s">Back to site</a></main></body>
</html>`, html.EscapeString(title), submissionReceiptCSS, html.EscapeString(site), html.EscapeString(title),
		html.EscapeString(description), noteHTML, html.EscapeString(origin))
}

// Call under the deployment worker's lock.
func (w *deploymentWorker) allowFormEvent(key string, now time.Time, limit int) bool {
	if w.formRates == nil {
		w.formRates = make(map[string]submissionRate)
	}
	for key, rate := range w.formRates {
		if now.Sub(rate.Started) >= time.Minute {
			delete(w.formRates, key)
		}
	}
	rate := w.formRates[key]
	if rate.Count >= limit {
		return false
	}
	if rate.Count == 0 {
		rate.Started = now
	}
	rate.Count++
	w.formRates[key] = rate
	return true
}

func (w *deploymentWorker) submissionsRoute(rw http.ResponseWriter, r *http.Request, access deploymentAccess) bool {
	parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/api/deployments/"), "/")
	if !strings.HasPrefix(r.URL.Path, "/api/deployments/") || len(parts) < 2 || parts[1] != "submissions" {
		return false
	}
	analytics := len(parts) == 3 && parts[2] == "analytics"
	campaignLinks := len(parts) == 3 && parts[2] == "campaign-links"
	email := len(parts) == 3 && parts[2] == "email"
	if len(parts) > 3 || !idPattern.MatchString(parts[0]) || (len(parts) == 3 && !analytics && !campaignLinks && !email && !idPattern.MatchString(parts[2])) {
		jsonError(rw, 404, "not_found", "Submission not found.")
		return true
	}
	var send func()
	defer func() {
		if send != nil {
			send()
		}
	}()
	w.mu.Lock()
	defer w.mu.Unlock()
	dir := filepath.Join(w.root, parts[0])
	d, err := readDeployment(dir, parts[0])
	if err == nil {
		d, err = w.ownedDeployment(d)
	}
	if errors.Is(err, os.ErrNotExist) {
		jsonError(rw, 404, "not_found", "Deployment not found.")
		return true
	}
	if err != nil {
		w.formStorageError(rw, err)
		return true
	}
	if err := access.check("delete", &d); err != nil {
		var apiErr *deploymentError
		if errors.As(err, &apiErr) {
			jsonError(rw, apiErr.status, apiErr.code, apiErr.message)
		}
		return true
	}
	inbox := filepath.Join(dir, "submissions")
	if email {
		send = w.prepareWaitlistEmailAction(rw, r, dir, d)
		return true
	}
	if campaignLinks {
		w.createCampaignLink(rw, r, access, dir, d)
		return true
	}
	if analytics {
		if r.Method != http.MethodGet {
			rw.Header().Set("Allow", "GET")
			jsonError(rw, 405, "method_not_allowed", "Use GET for launch analytics.")
			return true
		}
		now := time.Now().UTC()
		result, err := readLaunchAnalytics(dir, now)
		if err != nil {
			log.Printf("launch analytics read failed: %v", err)
			jsonError(rw, 500, "storage_error", "Unable to load launch analytics.")
			return true
		}
		report := map[string]any{"today": now.Format(time.DateOnly), "days": result}
		if w.campaignLinksAvailable(d) {
			links, err := readCampaignLinks(dir)
			if err != nil {
				campaignLinkStorageError(rw, err)
				return true
			}
			report["campaignLinks"] = w.campaignLinkReport(d.ID, links, access.CanCreate)
		}
		rw.Header().Set("Content-Type", "application/json")
		rw.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(rw).Encode(report)
		return true
	}
	if r.Method == http.MethodDelete && len(parts) == 3 {
		if err := os.Remove(filepath.Join(inbox, parts[2]+".json")); err != nil {
			if errors.Is(err, os.ErrNotExist) {
				jsonError(rw, 404, "not_found", "Submission not found.")
			} else {
				w.formStorageError(rw, err)
			}
			return true
		}
		rw.Header().Set("Content-Type", "application/json")
		_ = json.NewEncoder(rw).Encode(map[string]bool{"deleted": true})
		return true
	}
	if len(parts) == 3 && r.Method == http.MethodPatch {
		w.updateLeadFollowUp(rw, r, filepath.Join(inbox, parts[2]+".json"), parts[2])
		return true
	}
	if r.Method != http.MethodGet || len(parts) != 2 {
		if len(parts) == 3 {
			rw.Header().Set("Allow", "PATCH, DELETE")
			jsonError(rw, 405, "method_not_allowed", "Use PATCH to update follow-up or DELETE to remove the submission.")
		} else {
			rw.Header().Set("Allow", "GET")
			jsonError(rw, 405, "method_not_allowed", "Use GET for the inbox.")
		}
		return true
	}
	result, err := readLeadInbox(inbox)
	if err != nil {
		w.formStorageError(rw, err)
		return true
	}
	sort.Slice(result, func(i, j int) bool { return result[i].CreatedAt > result[j].CreatedAt })
	rw.Header().Set("Content-Type", "application/json")
	rw.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(rw).Encode(result)
	return true
}

func readLeadInbox(inbox string) ([]leadSubmission, error) {
	entries, err := os.ReadDir(inbox)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return nil, err
	}
	if len(entries) > 1000 {
		return nil, errors.New("submission inbox exceeds the configured bound")
	}
	result := make([]leadSubmission, 0)
	for _, entry := range entries {
		if entry.IsDir() || !strings.HasSuffix(entry.Name(), ".json") || !idPattern.MatchString(strings.TrimSuffix(entry.Name(), ".json")) {
			return nil, errors.New("unexpected submission storage entry")
		}
		lead, err := readLead(filepath.Join(inbox, entry.Name()), strings.TrimSuffix(entry.Name(), ".json"))
		if err != nil {
			return nil, err
		}
		result = append(result, lead)
	}
	return result, nil
}

func readLead(filename, id string) (leadSubmission, error) {
	var lead leadSubmission
	data, err := os.ReadFile(filename)
	if err != nil {
		return lead, err
	}
	if err := json.Unmarshal(data, &lead); err != nil {
		return lead, err
	}
	if lead.ID != id || lead.FollowUp != nil && !lead.FollowUp.valid() {
		return lead, errors.New("invalid stored submission")
	}
	return lead, nil
}
