package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"strings"
	"time"
)

type moneyAccountSnapshot struct {
	Status              string `json:"status"`
	Currency            string `json:"currency,omitempty"`
	AvailableCents      int64  `json:"availableCents"`
	PendingCents        int64  `json:"pendingCents"`
	PostedInterestCents int64  `json:"postedInterestCents"`
}

const maxSafeMoneyCents = int64(1<<53 - 1)

type moneyAccountProvider interface {
	AccountSummary(context.Context, string) (moneyAccountSnapshot, error)
}

type moneyAccountService struct {
	coreURL  string
	client   *http.Client
	provider moneyAccountProvider
}

func newMoneyAccountService(coreURL string, provider moneyAccountProvider) *moneyAccountService {
	return &moneyAccountService{
		coreURL: strings.TrimRight(coreURL, "/"),
		client: &http.Client{
			Timeout: 6 * time.Second,
			CheckRedirect: func(*http.Request, []*http.Request) error {
				return http.ErrUseLastResponse
			},
		},
		provider: provider,
	}
}

func (s *moneyAccountService) actorID(r *http.Request) (string, error) {
	auth := r.Header.Get("Authorization")
	if !strings.HasPrefix(auth, "Bearer ") || strings.TrimSpace(strings.TrimPrefix(auth, "Bearer ")) == "" || len(auth) > 16384 {
		return "", &deploymentError{http.StatusUnauthorized, "unauthorized", "Sign in to continue."}
	}
	ctx, cancel := context.WithTimeout(r.Context(), 6*time.Second)
	defer cancel()
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, s.coreURL+"/api/me", nil)
	if err != nil {
		return "", err
	}
	req.Header.Set("Authorization", auth)
	res, err := s.client.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	if res.StatusCode == http.StatusUnauthorized || res.StatusCode == http.StatusForbidden {
		return "", &deploymentError{http.StatusUnauthorized, "unauthorized", "Sign in to continue."}
	}
	if res.StatusCode != http.StatusOK {
		return "", fmt.Errorf("identity service returned %d", res.StatusCode)
	}
	var identity struct {
		ActorID string `json:"actorId"`
	}
	if err := json.NewDecoder(io.LimitReader(res.Body, 4096)).Decode(&identity); err != nil {
		return "", err
	}
	if identity.ActorID == "" {
		return "", errors.New("identity service returned an empty actor ID")
	}
	return identity.ActorID, nil
}

func (s *moneyAccountService) route(rw http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		rw.Header().Set("Allow", http.MethodGet)
		jsonError(rw, http.StatusMethodNotAllowed, "method_not_allowed", "Use GET.")
		return
	}
	actorID, err := s.actorID(r)
	if err != nil {
		var apiErr *deploymentError
		if errors.As(err, &apiErr) {
			jsonError(rw, apiErr.status, apiErr.code, apiErr.message)
		} else {
			log.Printf("money account identity lookup failed: %v", err)
			jsonError(rw, http.StatusServiceUnavailable, "identity_unavailable", "Account identity is temporarily unavailable.")
		}
		return
	}

	rw.Header().Set("Content-Type", "application/json")
	rw.Header().Set("Cache-Control", "private, no-store")
	if s.provider == nil {
		_ = json.NewEncoder(rw).Encode(map[string]string{"status": "not_configured"})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	snapshot, err := s.provider.AccountSummary(ctx, actorID)
	if err != nil {
		log.Printf("money account provider request failed (%T)", err)
		jsonError(rw, http.StatusServiceUnavailable, "money_account_unavailable", "Savings account information is temporarily unavailable.")
		return
	}
	if !validMoneyAccountSnapshot(snapshot) {
		log.Printf("money account provider returned an invalid account summary")
		jsonError(rw, http.StatusServiceUnavailable, "money_account_unavailable", "Savings account information is temporarily unavailable.")
		return
	}
	_ = json.NewEncoder(rw).Encode(snapshot)
}

func validMoneyAccountSnapshot(snapshot moneyAccountSnapshot) bool {
	switch snapshot.Status {
	case "not_opened", "pending", "active", "restricted", "closed":
	default:
		return false
	}
	if snapshot.AvailableCents < 0 || snapshot.PendingCents < 0 || snapshot.PostedInterestCents < 0 ||
		snapshot.AvailableCents > maxSafeMoneyCents || snapshot.PendingCents > maxSafeMoneyCents ||
		snapshot.PostedInterestCents > maxSafeMoneyCents {
		return false
	}
	if snapshot.Status == "active" {
		return snapshot.Currency == "USD"
	}
	return snapshot.Currency == "" || snapshot.Currency == "USD"
}
