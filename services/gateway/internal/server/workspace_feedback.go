package server

import (
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
	"unicode/utf8"
)

const workspaceFeedbackPath = "/api/workspace-feedback"
const feedbackCapacity = 500

var feedbackCognitoDomain = regexp.MustCompile(`^https://[a-z0-9-]+\.auth\.[a-z0-9-]+\.amazoncognito\.com$`)

type feedbackReceiptMailer struct {
	mailer   *waitlistMailer
	userInfo string
}

func configureFeedbackReceipts() (*feedbackReceiptMailer, error) {
	key := os.Getenv("COOKIST_FEEDBACK_RESEND_API_KEY")
	from := os.Getenv("COOKIST_FEEDBACK_FROM")
	domain := os.Getenv("COOKIST_FEEDBACK_COGNITO_DOMAIN")
	if key == "" && from == "" && domain == "" {
		return nil, nil
	}
	if strings.TrimSpace(key) == "" || !bareEmail(from) || !feedbackCognitoDomain.MatchString(domain) {
		return nil, errors.New("feedback receipts require a Resend API key, verified sender, and Cognito hosted domain")
	}
	return &feedbackReceiptMailer{mailer: resendMailer(key, from), userInfo: domain + "/oauth2/userInfo"}, nil
}

func (m *feedbackReceiptMailer) send(r *http.Request, actor, responseID string) error {
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, m.userInfo, nil)
	if err != nil {
		return err
	}
	req.Header.Set("Authorization", r.Header.Get("Authorization"))
	res, err := m.mailer.client.Do(req)
	if err != nil {
		return err
	}
	defer res.Body.Close()
	if res.StatusCode != http.StatusOK {
		return errors.New("Cognito did not return account information")
	}
	var identity struct {
		Subject  string          `json:"sub"`
		Email    string          `json:"email"`
		Verified json.RawMessage `json:"email_verified"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 8192)).Decode(&identity); err != nil {
		return errors.New("Cognito returned invalid account information")
	}
	verified := string(identity.Verified) == "true" || string(identity.Verified) == `"true"`
	if !strings.HasPrefix(actor, "cognito:") || identity.Subject == "" || strings.Contains(identity.Subject, ":") ||
		!strings.HasSuffix(actor, ":"+identity.Subject) || !verified || !bareEmail(identity.Email) {
		return errors.New("account does not have a verified receipt address")
	}
	return m.mailer.send([]waitlistMessage{{
		From: m.mailer.from, To: []string{identity.Email}, Subject: "Roolinx received your feedback",
		Text: "Thanks for sharing feedback with Roolinx. We received your response. This is a one-time confirmation, not a subscription.",
	}}, false, "workspace-feedback/"+responseID)
}

type feedbackAnswer struct {
	Topic   string `json:"topic"`
	Message string `json:"message"`
}

type feedbackResponse struct {
	ID        string `json:"id"`
	CreatedAt string `json:"createdAt"`
	feedbackAnswer
}

func (w *deploymentWorker) workspaceFeedback(rw http.ResponseWriter, r *http.Request, access deploymentAccess) {
	rw.Header().Set("Cache-Control", "no-store")
	var submission struct {
		feedbackAnswer
		EmailReceipt bool `json:"emailReceipt"`
	}
	switch r.Method {
	case http.MethodGet:
		if access.Role != "platform_owner" {
			jsonError(rw, 403, "forbidden", "Only the platform owner can read workspace feedback.")
			return
		}
	case http.MethodPost:
		decoder := json.NewDecoder(http.MaxBytesReader(rw, r.Body, 16384))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&submission) != nil || decoder.Decode(new(any)) != io.EOF {
			jsonError(rw, 400, "invalid_feedback", "Provide a feedback topic and message.")
			return
		}
		submission.Message = strings.TrimSpace(submission.Message)
		if (submission.Topic != "feature" && submission.Topic != "issue" && submission.Topic != "other") ||
			submission.Message == "" || utf8.RuneCountInString(submission.Message) > 2000 {
			jsonError(rw, 400, "invalid_feedback", "Choose a feedback topic and enter up to 2,000 characters.")
			return
		}
	default:
		rw.Header().Set("Allow", "GET, POST")
		jsonError(rw, 405, "method_not_allowed", "Use GET or POST.")
		return
	}

	id := w.storeWorkspaceFeedback(rw, r.Method, access.ActorID, submission.feedbackAnswer)
	if id == "" {
		return
	}
	result := map[string]any{"saved": true}
	if submission.EmailReceipt {
		status := "unavailable"
		if w.feedbackReceipts != nil {
			if err := w.feedbackReceipts.send(r, access.ActorID, id); err != nil {
				log.Printf("workspace feedback receipt failed: %v", err)
				status = "failed"
			} else {
				status = "accepted"
			}
		}
		result["emailReceipt"] = status
	}
	rw.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(rw).Encode(result)
}

func (w *deploymentWorker) storeWorkspaceFeedback(rw http.ResponseWriter, method, actor string, answer feedbackAnswer) string {
	w.mu.Lock()
	defer w.mu.Unlock()
	now := time.Now().UTC()
	if method == http.MethodPost && !w.allowFormEvent("workspace-feedback/"+actor, now, 3) {
		rw.Header().Set("Retry-After", "60")
		jsonError(rw, 429, "rate_limited", "Please wait a minute before sending more feedback.")
		return ""
	}
	path := filepath.Join(w.root, ".workspace-feedback.json")
	responses := make([]feedbackResponse, 0)
	data, err := os.ReadFile(path)
	if err == nil {
		err = json.Unmarshal(data, &responses)
		if err == nil && (responses == nil || len(responses) > feedbackCapacity) {
			err = errors.New("invalid feedback storage")
		}
	} else if errors.Is(err, os.ErrNotExist) {
		err = nil
	}
	if err != nil {
		feedbackStorageError(rw, err)
		return ""
	}
	rw.Header().Set("Content-Type", "application/json")
	if method == http.MethodGet {
		_ = json.NewEncoder(rw).Encode(responses)
		return ""
	}
	if len(responses) >= feedbackCapacity {
		jsonError(rw, 503, "feedback_full", "The feedback inbox is full. Please try again later.")
		return ""
	}
	var random [16]byte
	if _, err := rand.Read(random[:]); err != nil {
		feedbackStorageError(rw, err)
		return ""
	}
	id := hex.EncodeToString(random[:])
	responses = append([]feedbackResponse{{id, now.Format(time.RFC3339), answer}}, responses...)
	data, err = json.Marshal(responses)
	if err == nil {
		err = atomicBuilderFile(path, data)
	}
	if err != nil {
		feedbackStorageError(rw, err)
		return ""
	}
	return id
}

func feedbackStorageError(rw http.ResponseWriter, err error) {
	log.Printf("workspace feedback storage failed: %v", err)
	jsonError(rw, 500, "storage_error", "Unable to access workspace feedback. Please try again.")
}
