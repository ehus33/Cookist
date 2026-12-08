package server

import (
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
)

const leadNoteLimit = 1000

type leadFollowUp struct {
	Status string `json:"status"`
	Note   string `json:"note"`
}

func (f leadFollowUp) valid() bool {
	return (f.Status == "new" || f.Status == "contacted" || f.Status == "closed") &&
		utf8.RuneCountInString(f.Note) <= leadNoteLimit
}

func (w *deploymentWorker) updateLeadFollowUp(rw http.ResponseWriter, r *http.Request, filename, id string) {
	var input struct {
		Status string  `json:"status"`
		Note   *string `json:"note"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(rw, r.Body, 8192))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || decoder.Decode(new(any)) != io.EOF || input.Note == nil {
		jsonError(rw, 400, "invalid_request", "Provide a follow-up status and note.")
		return
	}
	followUp := leadFollowUp{Status: input.Status, Note: strings.TrimSpace(*input.Note)}
	if !followUp.valid() {
		jsonError(rw, 400, "invalid_request", "Choose New, Contacted, or Closed and use at most 1000 characters for the note.")
		return
	}
	lead, err := readLead(filename, id)
	if errors.Is(err, os.ErrNotExist) {
		jsonError(rw, 404, "not_found", "Submission not found.")
		return
	}
	if err != nil {
		w.formStorageError(rw, err)
		return
	}
	lead.FollowUp = &followUp
	data, err := json.Marshal(lead)
	if err == nil {
		// Don't leave temporary files in the inbox if the worker stops before renaming.
		err = atomicBuilderFileIn(filename, data, filepath.Dir(filepath.Dir(filename)))
	}
	if err != nil {
		w.formStorageError(rw, err)
		return
	}
	rw.Header().Set("Cache-Control", "no-store")
	rw.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(rw).Encode(lead)
}

type leadAlertMailer struct {
	mailer     *waitlistMailer
	recipients map[string]string
}

func configureLeadAlerts() (*leadAlertMailer, error) {
	key, from, raw := os.Getenv("COOKIST_LEAD_ALERT_RESEND_API_KEY"), os.Getenv("COOKIST_LEAD_ALERT_FROM"), os.Getenv("COOKIST_LEAD_ALERT_RECIPIENTS")
	if key == "" && from == "" && raw == "" {
		return nil, nil
	}
	var recipients map[string]string
	if strings.TrimSpace(key) == "" || !bareEmail(from) || json.Unmarshal([]byte(raw), &recipients) != nil || len(recipients) == 0 {
		return nil, errors.New("lead alerts require a Resend API key, a verified bare sender address, and a JSON map of deployment IDs to recipient addresses")
	}
	for id, recipient := range recipients {
		if !idPattern.MatchString(id) || !bareEmail(recipient) {
			return nil, errors.New("COOKIST_LEAD_ALERT_RECIPIENTS must map valid deployment IDs to bare email addresses")
		}
	}
	return &leadAlertMailer{mailer: resendMailer(key, from), recipients: recipients}, nil
}

// Reserve alert capacity under w.mu, then send after releasing the lock.
func (w *deploymentWorker) prepareLeadAlert(siteID, leadID string) func() {
	alerts := w.leadAlerts
	if alerts == nil {
		return nil
	}
	recipient := alerts.recipients[siteID]
	if recipient == "" || !w.allowFormEvent(siteID+"/lead-alert/", time.Now(), 5) {
		return nil
	}
	return func() {
		message := waitlistMessage{
			From: alerts.mailer.from, To: []string{recipient},
			Subject: "New submission in Roolinx",
			Text:    "A new submission was saved. Sign in to Roolinx and open the site's Leads tab to view it.",
		}
		key := fmt.Sprintf("lead-alert-%x", sha256.Sum256([]byte(leadID)))
		if err := alerts.mailer.send([]waitlistMessage{message}, false, key); err != nil {
			log.Printf("lead alert delivery could not be verified for site %s: %v", siteID, err)
		}
	}
}
