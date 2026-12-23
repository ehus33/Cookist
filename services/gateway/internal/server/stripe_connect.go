package server

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"sync"
	"time"

	"github.com/stripe/stripe-go/v87"
)

const stripeConnectPath = "/api/money/connect/session"

var connectAccountID = regexp.MustCompile(`^acct_[A-Za-z0-9]+$`)

type stripeConnectService struct {
	root, publishableKey string
	client               *stripe.Client
	mu                   sync.Mutex
}

type stripeConnectMapping struct {
	AccountID      string    `json:"accountId,omitempty"`
	IdempotencyKey string    `json:"idempotencyKey,omitempty"`
	StartedAt      time.Time `json:"startedAt,omitempty"`
}

func openStripeConnect(host, mode, root, key, publishableKey string) (*stripeConnectService, error) {
	if root == "" && key == "" && publishableKey == "" {
		return nil, nil
	}
	if ip := net.ParseIP(host); ip == nil || !ip.IsLoopback() || mode != "cognito" {
		return nil, errors.New("Stripe Connect sandbox requires a loopback gateway and Cognito authentication")
	}
	if !filepath.IsAbs(root) || !strings.HasPrefix(key, "rk_test_") || len(key) <= len("rk_test_") ||
		!strings.HasPrefix(publishableKey, "pk_test_") || len(publishableKey) <= len("pk_test_") {
		return nil, errors.New("Stripe Connect sandbox requires an absolute mapping directory and restricted sandbox keys")
	}
	if err := os.MkdirAll(root, 0700); err != nil {
		return nil, fmt.Errorf("create Stripe Connect mapping directory: %w", err)
	}
	return &stripeConnectService{
		root: root, publishableKey: publishableKey,
		client: stripe.NewClient(key, stripe.WithBackends(stripe.NewBackendsWithConfig(&stripe.BackendConfig{
			HTTPClient:    &http.Client{Timeout: 6 * time.Second},
			LeveledLogger: &stripe.LeveledLogger{Level: stripe.LevelNull},
		}))),
	}, nil
}

func (s *stripeConnectService) account(ctx context.Context, actorID string) (string, error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	if err := ctx.Err(); err != nil {
		return "", err
	}
	filename := filepath.Join(s.root, fmt.Sprintf("%x.json", sha256.Sum256([]byte(actorID))))
	var mapping stripeConnectMapping
	data, err := os.ReadFile(filename)
	switch {
	case err == nil:
		if err := json.Unmarshal(data, &mapping); err != nil {
			return "", err
		}
		if connectAccountID.MatchString(mapping.AccountID) {
			return mapping.AccountID, nil
		}
		// Never retry an uncertain create after Stripe might have pruned the key.
		if mapping.AccountID != "" || mapping.IdempotencyKey == "" || mapping.StartedAt.IsZero() ||
			time.Since(mapping.StartedAt) >= 23*time.Hour {
			return "", errors.New("Stripe Connect mapping needs operator review")
		}
	case errors.Is(err, os.ErrNotExist):
		var nonce [16]byte
		if _, err := rand.Read(nonce[:]); err != nil {
			return "", err
		}
		mapping = stripeConnectMapping{IdempotencyKey: "cookist-connect-" + hex.EncodeToString(nonce[:]), StartedAt: time.Now().UTC()}
		data, err := json.Marshal(mapping)
		if err != nil {
			return "", err
		}
		if err := atomicBuilderFile(filename, data); err != nil {
			return "", err
		}
	default:
		return "", err
	}

	params := &stripe.V2CoreAccountCreateParams{
		Dashboard: stripe.String("full"),
		Identity:  &stripe.V2CoreAccountCreateIdentityParams{Country: stripe.String("US")},
		Defaults: &stripe.V2CoreAccountCreateDefaultsParams{
			Responsibilities: &stripe.V2CoreAccountCreateDefaultsResponsibilitiesParams{
				FeesCollector: stripe.String("stripe"), LossesCollector: stripe.String("stripe"),
			},
		},
		Configuration: &stripe.V2CoreAccountCreateConfigurationParams{
			Merchant: &stripe.V2CoreAccountCreateConfigurationMerchantParams{
				Capabilities: &stripe.V2CoreAccountCreateConfigurationMerchantCapabilitiesParams{
					CardPayments: &stripe.V2CoreAccountCreateConfigurationMerchantCapabilitiesCardPaymentsParams{Requested: stripe.Bool(true)},
				},
			},
		},
	}
	params.SetIdempotencyKey(mapping.IdempotencyKey)
	account, err := s.client.V2CoreAccounts.Create(ctx, params)
	if err != nil {
		return "", err
	}
	if account.Livemode || !connectAccountID.MatchString(account.ID) {
		return "", errors.New("Stripe returned an invalid sandbox account")
	}
	data, err = json.Marshal(stripeConnectMapping{AccountID: account.ID})
	if err != nil {
		return "", err
	}
	if err := atomicBuilderFile(filename, data); err != nil {
		return "", err
	}
	return account.ID, nil
}

func (s *stripeConnectService) route(w http.ResponseWriter, r *http.Request, identity *moneyAccountService) {
	if s == nil {
		jsonError(w, 404, "connect_unavailable", "Stripe Connect sandbox is not enabled.")
		return
	}
	if r.Method != http.MethodPost {
		w.Header().Set("Allow", http.MethodPost)
		jsonError(w, 405, "method_not_allowed", "Use POST.")
		return
	}
	actor, err := identity.actorID(r)
	if err != nil {
		var apiErr *deploymentError
		if errors.As(err, &apiErr) {
			jsonError(w, apiErr.status, apiErr.code, apiErr.message)
		} else {
			log.Printf("Stripe Connect identity lookup failed (%T)", err)
			jsonError(w, 503, "identity_unavailable", "Account identity is temporarily unavailable.")
		}
		return
	}
	if _, err := io.ReadFull(r.Body, make([]byte, 1)); err != io.EOF || r.URL.RawQuery != "" {
		jsonError(w, 400, "invalid_connect_request", "Connect sessions do not accept request parameters.")
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	account, err := s.account(ctx, actor)
	if err != nil {
		connectFailure(w, "account provisioning", err)
		return
	}
	enabled, disabled := stripe.Bool(true), stripe.Bool(false)
	session, err := s.client.V1AccountSessions.Create(ctx, &stripe.AccountSessionCreateParams{
		Account: stripe.String(account),
		Components: &stripe.AccountSessionCreateComponentsParams{
			AccountOnboarding:  &stripe.AccountSessionCreateComponentsAccountOnboardingParams{Enabled: enabled},
			NotificationBanner: &stripe.AccountSessionCreateComponentsNotificationBannerParams{Enabled: enabled},
			Payments: &stripe.AccountSessionCreateComponentsPaymentsParams{
				Enabled: enabled,
				Features: &stripe.AccountSessionCreateComponentsPaymentsFeaturesParams{
					CapturePayments: disabled, RefundManagement: disabled, DisputeManagement: disabled,
					SmartDisputesManagement: disabled, DestinationOnBehalfOfChargeManagement: disabled,
				},
			},
			PayoutsList: &stripe.AccountSessionCreateComponentsPayoutsListParams{Enabled: enabled},
		},
	})
	if err != nil {
		connectFailure(w, "account session creation", err)
		return
	}
	if session.Livemode || session.Account != account || session.ClientSecret == "" {
		connectFailure(w, "account session validation", errors.New("invalid sandbox session"))
		return
	}
	w.Header().Set("Cache-Control", "private, no-store")
	w.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(w).Encode(map[string]string{
		"clientSecret": session.ClientSecret, "publishableKey": s.publishableKey,
	})
}

func connectFailure(w http.ResponseWriter, operation string, err error) {
	var stripeErr *stripe.Error
	if errors.As(err, &stripeErr) {
		log.Printf("Stripe Connect %s failed: status=%d code=%s", operation, stripeErr.HTTPStatusCode, stripeErr.Code)
	} else {
		log.Printf("Stripe Connect %s failed (%T)", operation, err)
	}
	jsonError(w, 502, "connect_failed", "Stripe Connect could not start a sandbox session. Try again or check the gateway logs.")
}
