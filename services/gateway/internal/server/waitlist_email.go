package server

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/mail"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const launchEmailLimit = 100

var emailTokenPattern = regexp.MustCompile(`^[a-f0-9]{64}$`)

type waitlistMailer struct {
	key, from, testTo, address, origin, apiURL string
	secret                                     []byte
	client                                     *http.Client
	sites                                      map[string]bool
}

func bareEmail(email string) bool {
	addr, err := mail.ParseAddress(email)
	return err == nil && addr.Address == email && len(email) <= 254
}

func resendMailer(key, from string) *waitlistMailer {
	return &waitlistMailer{key: key, from: from, apiURL: "https://api.resend.com", client: &http.Client{Timeout: 8 * time.Second,
		CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}}
}

func configureWaitlistMailer(origin string) (*waitlistMailer, error) {
	m := resendMailer(os.Getenv("COOKIST_RESEND_API_KEY"), os.Getenv("COOKIST_WAITLIST_FROM"))
	m.testTo, m.address, m.origin = os.Getenv("COOKIST_WAITLIST_TEST_TO"), os.Getenv("COOKIST_WAITLIST_POSTAL_ADDRESS"), origin
	secret := os.Getenv("COOKIST_WAITLIST_TOKEN_KEY")
	siteIDs := os.Getenv("COOKIST_WAITLIST_SITE_IDS")
	if m.key == "" && m.from == "" && m.testTo == "" && m.address == "" && secret == "" && siteIDs == "" {
		return nil, nil
	}
	m.secret, _ = hex.DecodeString(secret)
	if m.key == "" || !bareEmail(m.from) || !bareEmail(m.testTo) || strings.TrimSpace(m.address) == "" ||
		len(m.address) > 400 || len(m.secret) != 32 || !emailTokenPattern.MatchString(secret) || !validFormOrigin(origin) {
		return nil, errors.New("waitlist email requires a Resend API key, verified sender, test inbox, postal address, 64-character lowercase hex token key, and HTTPS public origin")
	}
	m.sites = make(map[string]bool)
	for id := range strings.SplitSeq(siteIDs, ",") {
		id = strings.TrimSpace(id)
		if !idPattern.MatchString(id) {
			return nil, errors.New("COOKIST_WAITLIST_SITE_IDS must contain approved comma-separated deployment IDs")
		}
		m.sites[id] = true
	}
	return m, nil
}

func (m *waitlistMailer) enabledFor(id string) bool {
	return m != nil && m.sites[id]
}

type waitlistSubscription struct {
	Status string `json:"status"`
	LeadID string `json:"leadId"`
}

type waitlistEmailState struct {
	Subscribers map[string]waitlistSubscription `json:"subscribers"`
	Launch      string                          `json:"launch"`
	LastTest    time.Time                       `json:"lastTest"`
}

func readWaitlistEmail(dir string) (waitlistEmailState, error) {
	state := waitlistEmailState{Subscribers: make(map[string]waitlistSubscription)}
	data, err := os.ReadFile(filepath.Join(dir, "waitlist-email.json"))
	if errors.Is(err, os.ErrNotExist) {
		return state, nil
	}
	if err != nil {
		return state, err
	}
	if err := json.Unmarshal(data, &state); err != nil {
		return state, err
	}
	if state.Subscribers == nil {
		return state, errors.New("invalid waitlist email state")
	}
	return state, nil
}

func saveWaitlistEmail(dir string, state waitlistEmailState) error {
	data, err := json.Marshal(state)
	if err != nil {
		return err
	}
	return atomicBuilderFile(filepath.Join(dir, "waitlist-email.json"), data)
}

func (m *waitlistMailer) token(id, email string) string {
	hash := hmac.New(sha256.New, m.secret)
	_, _ = io.WriteString(hash, id+"\x00"+strings.ToLower(email))
	return hex.EncodeToString(hash.Sum(nil))
}

type waitlistMessage struct {
	From    string            `json:"from"`
	To      []string          `json:"to"`
	Subject string            `json:"subject"`
	Text    string            `json:"text"`
	Headers map[string]string `json:"headers,omitempty"`
}

func (m *waitlistMailer) message(d deployment, to, token, action string) waitlistMessage {
	name := strings.Join(strings.Fields(d.Name), " ")
	message := waitlistMessage{From: (&mail.Address{Name: name, Address: m.from}).String(), To: []string{to}}
	actionURL := m.origin + "/forms/" + d.ID + "/email/" + token
	switch action {
	case "welcome":
		message.Subject = "Confirm your waitlist updates from " + name
		message.Text = "Thanks for joining the " + name + " waitlist. Confirm your choice to receive the launch announcement:\n\n" +
			actionURL + "/confirm\n\nIf you didn’t request this email, you can ignore it or unsubscribe here:\n" + actionURL + "/unsubscribe"
	case "launch", "test":
		message.Subject = name + " has launched"
		message.Text = name + " has launched! Visit the site:\n\n" + d.URL
		if action == "test" {
			message.Subject = "[Test] " + message.Subject
			message.Text += "\n\nThis test only went to the configured test inbox. Real announcements include an unsubscribe link."
		} else {
			unsubscribe := actionURL + "/unsubscribe"
			message.Text += "\n\nUnsubscribe: " + unsubscribe
			message.Headers = map[string]string{"List-Unsubscribe": "<" + unsubscribe + ">", "List-Unsubscribe-Post": "List-Unsubscribe=One-Click"}
		}
	}
	message.Text += "\n\n" + m.address
	return message
}

func (m *waitlistMailer) send(messages []waitlistMessage, batch bool, key string) error {
	endpoint := "/emails"
	var payload any = messages[0]
	if batch {
		endpoint += "/batch"
		payload = messages
	}
	data, err := json.Marshal(payload)
	if err != nil {
		return err
	}
	req, err := http.NewRequestWithContext(context.Background(), http.MethodPost, m.apiURL+endpoint, bytes.NewReader(data))
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", "Bearer "+m.key)
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Idempotency-Key", key)
	if batch {
		req.Header.Set("x-batch-validation", "strict")
	}
	resp, err := m.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("email provider returned HTTP %d", resp.StatusCode)
	}
	var result struct {
		ID   string `json:"id"`
		Data []struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 65536)).Decode(&result); err != nil {
		return errors.New("invalid response from email provider")
	}
	if !batch && result.ID == "" || batch && len(result.Data) != len(messages) {
		return errors.New("email provider did not acknowledge every message")
	}
	for _, acknowledgment := range result.Data {
		if acknowledgment.ID == "" {
			return errors.New("email provider returned an invalid message acknowledgment")
		}
	}
	return nil
}

// Reserve a confirmation once per address, under the deployment lock, before contacting the email provider.
func (w *deploymentWorker) prepareWaitlistWelcome(dir string, d deployment, lead leadSubmission) (func() error, error) {
	m := w.waitlistEmail
	state, err := readWaitlistEmail(dir)
	if err != nil {
		return nil, err
	}
	token := m.token(d.ID, lead.Email)
	if _, exists := state.Subscribers[token]; exists {
		return nil, nil
	}
	if len(state.Subscribers) >= 1000 {
		return nil, errors.New("waitlist email subscriber limit reached")
	}
	state.Subscribers[token] = waitlistSubscription{Status: "pending", LeadID: lead.ID}
	if err := saveWaitlistEmail(dir, state); err != nil {
		return nil, err
	}
	return func() error {
		return m.send([]waitlistMessage{m.message(d, lead.Email, token, "welcome")}, false, "welcome-"+lead.ID)
	}, nil
}

type waitlistEmailStatus struct {
	Enabled    bool   `json:"enabled"`
	Recipients int    `json:"recipients"`
	Limit      int    `json:"limit"`
	Launch     string `json:"launch"`
}

func writeWaitlistEmailStatus(rw http.ResponseWriter, status waitlistEmailStatus) {
	rw.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(rw).Encode(status)
}

// Prepare under the deployment lock. Perform the network request after releasing it.
func (w *deploymentWorker) prepareWaitlistEmailAction(rw http.ResponseWriter, r *http.Request, dir string, d deployment) func() {
	rw.Header().Set("Cache-Control", "no-store")
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		rw.Header().Set("Allow", "GET, POST")
		jsonError(rw, 405, "method_not_allowed", "Use GET or POST.")
		return nil
	}
	m := w.waitlistEmail
	status := waitlistEmailStatus{Enabled: m.enabledFor(d.ID) && d.Status == "ready" && websiteURLPattern.MatchString(d.URL), Limit: launchEmailLimit}
	if !status.Enabled {
		if r.Method == http.MethodGet {
			writeWaitlistEmailStatus(rw, status)
		} else {
			jsonError(rw, 409, "email_disabled", "Waitlist email is not enabled for this site.")
		}
		return nil
	}
	state, err := readWaitlistEmail(dir)
	if err != nil {
		w.formStorageError(rw, err)
		return nil
	}
	status.Launch = state.Launch
	leads, err := readLeadInbox(filepath.Join(dir, "submissions"))
	if err != nil {
		w.formStorageError(rw, err)
		return nil
	}
	var messages []waitlistMessage
	for _, lead := range leads {
		if lead.Kind != "waitlist" || !lead.LaunchEmail || !bareEmail(lead.Email) {
			continue
		}
		token := m.token(d.ID, lead.Email)
		subscription := state.Subscribers[token]
		if subscription.Status == "confirmed" && subscription.LeadID == lead.ID {
			messages = append(messages, m.message(d, lead.Email, token, "launch"))
		}
	}
	status.Recipients = len(messages)
	if r.Method == http.MethodGet {
		writeWaitlistEmailStatus(rw, status)
		return nil
	}
	var input struct {
		Action     string `json:"action"`
		Recipients int    `json:"recipients"`
	}
	r.Body = http.MaxBytesReader(rw, r.Body, 512)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil || decoder.Decode(new(any)) != io.EOF ||
		(input.Action != "test" && input.Action != "launch") {
		jsonError(rw, 400, "invalid_request", "Choose a test or launch announcement.")
		return nil
	}
	now := time.Now().UTC()
	batch := input.Action == "launch"
	key := "launch-" + d.ID
	if batch {
		if state.Launch != "" || status.Recipients == 0 || status.Recipients > launchEmailLimit || status.Recipients != input.Recipients {
			jsonError(rw, 409, "launch_not_available", "The launch was already attempted or the eligible recipient count changed or exceeds the pilot limit. Refresh and review the current status.")
			return nil
		}
		// Treat any interrupted send as unconfirmed, never as safe to resend.
		state.Launch = "unconfirmed"
	} else {
		if now.Sub(state.LastTest) < time.Minute || !w.allowFormEvent("waitlist-email-tests", now, 10) {
			rw.Header().Set("Retry-After", "60")
			jsonError(rw, 429, "rate_limited", "Wait a minute before sending another test.")
			return nil
		}
		state.LastTest = now
		key = "test-" + d.ID + "-" + now.Format(time.RFC3339Nano)
		messages = []waitlistMessage{m.message(d, m.testTo, "", "test")}
	}
	if err := saveWaitlistEmail(dir, state); err != nil {
		w.formStorageError(rw, err)
		return nil
	}
	return func() {
		if err := m.send(messages, batch, key); err != nil {
			log.Printf("waitlist %s send not confirmed for site %s: %v", input.Action, d.ID, err)
			jsonError(rw, 502, "email_unconfirmed", "The email provider did not confirm the send. Check the provider before taking further action.")
			return
		}
		if batch {
			w.mu.Lock()
			current, err := readWaitlistEmail(dir)
			if err == nil {
				current.Launch = "accepted"
				err = saveWaitlistEmail(dir, current)
			}
			w.mu.Unlock()
			if err != nil {
				log.Printf("waitlist launch status could not be saved for site %s: %v", d.ID, err)
				jsonError(rw, 500, "storage_error", "The provider accepted the announcement, but its final status could not be saved.")
				return
			}
			status.Launch = "accepted"
		}
		writeWaitlistEmailStatus(rw, status)
	}
}

func (w *deploymentWorker) waitlistEmailAction(rw http.ResponseWriter, r *http.Request, parts []string) {
	action := parts[3]
	if !idPattern.MatchString(parts[0]) || !emailTokenPattern.MatchString(parts[2]) ||
		(action != "confirm" && action != "unsubscribe") || r.URL.RawQuery != "" {
		jsonError(rw, 404, "not_found", "Invalid email link.")
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		rw.Header().Set("Allow", "GET, POST")
		jsonError(rw, 405, "method_not_allowed", "Use GET or POST.")
		return
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	dir := filepath.Join(w.root, parts[0])
	state, err := readWaitlistEmail(dir)
	if err != nil {
		w.formStorageError(rw, err)
		return
	}
	subscription, exists := state.Subscribers[parts[2]]
	if !exists {
		jsonError(rw, 404, "not_found", "This email link is no longer available.")
		return
	}
	title := "Confirm launch updates"
	if action == "unsubscribe" {
		title = "Unsubscribe from launch updates"
	}
	if r.Method == http.MethodPost {
		if action == "unsubscribe" {
			subscription.Status = "unsubscribed"
			title = "You are unsubscribed"
		} else if subscription.Status == "unsubscribed" {
			title = "You are unsubscribed"
		} else {
			subscription.Status = "confirmed"
			title = "Your launch updates are confirmed"
		}
		state.Subscribers[parts[2]] = subscription
		if err := saveWaitlistEmail(dir, state); err != nil {
			w.formStorageError(rw, err)
			return
		}
	}
	rw.Header().Set("Content-Type", "text/html; charset=utf-8")
	rw.Header().Set("Cache-Control", "no-store")
	rw.Header().Set("Referrer-Policy", "no-referrer")
	rw.Header().Set("Content-Security-Policy", "default-src 'none'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'")
	fmt.Fprintf(rw, `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>%s</title><h1>%s</h1>`, title, title)
	if r.Method == http.MethodGet {
		fmt.Fprintf(rw, `<form method="post"><button type="submit">%s</button></form>`, title)
	}
}
