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
	"strings"
	"time"
	"unicode/utf8"
)

const workspaceFeedbackPath = "/api/workspace-feedback"
const feedbackCapacity = 500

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
	var answer feedbackAnswer
	switch r.Method {
	case http.MethodGet:
		if access.Role != "platform_owner" {
			jsonError(rw, 403, "forbidden", "Only the platform owner can read workspace feedback.")
			return
		}
	case http.MethodPost:
		decoder := json.NewDecoder(http.MaxBytesReader(rw, r.Body, 16384))
		decoder.DisallowUnknownFields()
		if decoder.Decode(&answer) != nil || decoder.Decode(new(any)) != io.EOF {
			jsonError(rw, 400, "invalid_feedback", "Provide a feedback topic and message.")
			return
		}
		answer.Message = strings.TrimSpace(answer.Message)
		if (answer.Topic != "feature" && answer.Topic != "issue" && answer.Topic != "other") ||
			answer.Message == "" || utf8.RuneCountInString(answer.Message) > 2000 {
			jsonError(rw, 400, "invalid_feedback", "Choose a feedback topic and enter up to 2,000 characters.")
			return
		}
	default:
		rw.Header().Set("Allow", "GET, POST")
		jsonError(rw, 405, "method_not_allowed", "Use GET or POST.")
		return
	}

	w.mu.Lock()
	defer w.mu.Unlock()
	now := time.Now().UTC()
	if r.Method == http.MethodPost && !w.allowFormEvent("workspace-feedback/"+access.ActorID, now, 3) {
		rw.Header().Set("Retry-After", "60")
		jsonError(rw, 429, "rate_limited", "Please wait a minute before sending more feedback.")
		return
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
		return
	}
	rw.Header().Set("Content-Type", "application/json")
	if r.Method == http.MethodGet {
		_ = json.NewEncoder(rw).Encode(responses)
		return
	}
	if len(responses) >= feedbackCapacity {
		jsonError(rw, 503, "feedback_full", "The feedback inbox is full. Please try again later.")
		return
	}
	var random [16]byte
	if _, err := rand.Read(random[:]); err != nil {
		feedbackStorageError(rw, err)
		return
	}
	responses = append([]feedbackResponse{{hex.EncodeToString(random[:]), now.Format(time.RFC3339), answer}}, responses...)
	data, err = json.Marshal(responses)
	if err == nil {
		err = atomicBuilderFile(path, data)
	}
	if err != nil {
		feedbackStorageError(rw, err)
		return
	}
	rw.WriteHeader(http.StatusCreated)
	_ = json.NewEncoder(rw).Encode(map[string]bool{"saved": true})
}

func feedbackStorageError(rw http.ResponseWriter, err error) {
	log.Printf("workspace feedback storage failed: %v", err)
	jsonError(rw, 500, "storage_error", "Unable to access workspace feedback. Please try again.")
}
