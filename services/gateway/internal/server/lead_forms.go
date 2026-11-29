package server

import (
	"crypto/rand"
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
	ID          string `json:"id"`
	FormID      string `json:"formId"`
	Kind        string `json:"kind"`
	Name        string `json:"name"`
	Email       string `json:"email"`
	Message     string `json:"message"`
	CreatedAt   string `json:"createdAt"`
	Consent     bool   `json:"consent"`
	Campaign    string `json:"campaign,omitempty"`
	LaunchEmail bool   `json:"launchEmailOptIn,omitempty"`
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

func (w *deploymentWorker) formStorageError(rw http.ResponseWriter, err error) {
	log.Printf("lead form storage failed: %v", err)
	jsonError(rw, 500, "storage_error", "Unable to access submissions. Please try again.")
}

func (w *deploymentWorker) receiveSubmission(rw http.ResponseWriter, r *http.Request) {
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
		r.PostForm.Get("consent") != "yes" || r.PostForm.Get("website") != "" || (kind != "waitlist" && r.PostForm.Has("launch_campaign")) {
		jsonError(rw, 400, "invalid_request", "Enter a name, valid email, required message, and contact consent.")
		return
	}
	if r.PostForm.Has("launch_email") && (kind != "waitlist" || r.PostForm.Get("launch_email") != "yes") {
		jsonError(rw, 400, "invalid_request", "Invalid launch email preference.")
		return
	}
	now := time.Now()
	if !w.allowFormEvent(parts[0]+"/"+parts[1], now, 30) {
		rw.Header().Set("Retry-After", "60")
		jsonError(rw, 429, "rate_limited", "This form is receiving too many submissions. Try again in a minute.")
		return
	}
	inbox := filepath.Join(dir, "submissions")
	if err := os.MkdirAll(inbox, 0700); err != nil {
		w.formStorageError(rw, err)
		return
	}
	entries, err := os.ReadDir(inbox)
	if err != nil {
		w.formStorageError(rw, err)
		return
	}
	if len(entries) >= 1000 {
		jsonError(rw, 429, "inbox_full", "This site's inbox is full. Please contact the business another way.")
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
	if kind == "waitlist" && r.PostForm.Has("launch_campaign") {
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
		if err := recordLaunchEvent(dir, entry.Campaign, now, true); err != nil {
			log.Printf("launch analytics signup storage failed: %v", err)
		}
	}
	var welcome func() error
	note := ""
	if r.PostForm.Get("launch_email") == "yes" {
		if !entry.LaunchEmail {
			note = "<p>Launch email updates are not available right now.</p>"
		} else if welcome, err = w.prepareWaitlistWelcome(dir, d, entry); err != nil {
			log.Printf("launch email opt-in could not be saved for site %s: %v", d.ID, err)
			note = "<p>Your launch email preference could not be processed.</p>"
		}
	}
	w.mu.Unlock()
	locked = false
	if welcome != nil {
		if err := welcome(); err != nil {
			log.Printf("waitlist confirmation could not be verified for site %s: %v", d.ID, err)
			note = "<p>Your place on the waitlist was saved, but we could not confirm that the email provider accepted your confirmation message.</p>"
		} else {
			note = "<p>Check your inbox for a link to confirm launch updates.</p>"
		}
	}
	rw.Header().Set("Content-Type", "text/html; charset=utf-8")
	rw.Header().Set("Cache-Control", "no-store")
	rw.Header().Set("Content-Security-Policy", "default-src 'none'; base-uri 'none'; frame-ancestors 'none'")
	rw.WriteHeader(http.StatusCreated)
	fmt.Fprintf(rw, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Submission received</title><h1>Thank you</h1><p>Your submission was saved for this business.</p>%s<a href="%s">Back to site</a></html>`, note, html.EscapeString(origin))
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
	email := len(parts) == 3 && parts[2] == "email"
	if len(parts) > 3 || !idPattern.MatchString(parts[0]) || (len(parts) == 3 && !analytics && !email && !idPattern.MatchString(parts[2])) {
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
		rw.Header().Set("Content-Type", "application/json")
		rw.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(rw).Encode(map[string]any{"today": now.Format(time.DateOnly), "days": result})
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
	if r.Method != http.MethodGet || len(parts) != 2 {
		jsonError(rw, 405, "method_not_allowed", "Use GET for the inbox or DELETE for a submission.")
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
		data, err := os.ReadFile(filepath.Join(inbox, entry.Name()))
		var lead leadSubmission
		if err == nil {
			err = json.Unmarshal(data, &lead)
		}
		if err != nil {
			return nil, err
		}
		if lead.ID != strings.TrimSuffix(entry.Name(), ".json") {
			return nil, errors.New("submission identity does not match its stored entry")
		}
		result = append(result, lead)
	}
	return result, nil
}
