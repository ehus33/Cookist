package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/stripe/stripe-go/v87"
)

func TestStripeConnectSandboxConfiguration(t *testing.T) {
	root := t.TempDir()
	for _, cfg := range []struct{ host, mode, key, publishable string }{
		{"0.0.0.0", "cognito", "rk_test_fixture", "pk_test_fixture"},
		{"127.0.0.1", "demo", "rk_test_fixture", "pk_test_fixture"},
		{"127.0.0.1", "cognito", "rk_live_fixture", "pk_test_fixture"},
		{"127.0.0.1", "cognito", "rk_test_fixture", "pk_live_fixture"},
	} {
		if _, err := openStripeConnect(cfg.host, cfg.mode, root, cfg.key, cfg.publishable); err == nil {
			t.Errorf("unsafe configuration accepted for host %s and mode %s", cfg.host, cfg.mode)
		}
	}
	disabled, err := openStripeConnect("0.0.0.0", "demo", "", "", "")
	if err != nil || disabled != nil {
		t.Fatal("Connect should be disabled when unconfigured")
	}
}

func TestStripeConnectSessionsAreScopedToCookistActor(t *testing.T) {
	core := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Header.Get("Authorization") {
		case "Bearer seller-a", "Bearer seller-b":
			_ = json.NewEncoder(w).Encode(map[string]string{"actorId": r.Header.Get("Authorization")[7:]})
		default:
			w.WriteHeader(401)
		}
	}))
	defer core.Close()
	created, issued := 0, 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/v2/core/accounts":
			created++
			var body stripe.V2CoreAccountCreateParams
			if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
				t.Error(err)
			}
			if r.Header.Get("Idempotency-Key") == "" || stripe.StringValue(body.Dashboard) != "full" ||
				stripe.StringValue(body.Identity.Country) != "US" ||
				stripe.StringValue(body.Defaults.Responsibilities.FeesCollector) != "stripe" ||
				stripe.StringValue(body.Defaults.Responsibilities.LossesCollector) != "stripe" ||
				!stripe.BoolValue(body.Configuration.Merchant.Capabilities.CardPayments.Requested) {
				t.Error("merchant account request does not match the sandbox configuration")
			}
			fmt.Fprintf(w, `{"id":"acct_Seller%d","livemode":false}`, created)
		case "/v1/account_sessions":
			issued++
			_ = r.ParseForm()
			for _, enabled := range []string{"account_onboarding", "notification_banner", "payments", "payouts_list"} {
				if got := r.Form.Get("components[" + enabled + "][enabled]"); got != "true" {
					t.Errorf("component %s not enabled", enabled)
				}
			}
			for _, feature := range []string{"capture_payments", "refund_management", "dispute_management", "smart_disputes_management", "destination_on_behalf_of_charge_management"} {
				if got := r.Form.Get("components[payments][features][" + feature + "]"); got != "false" {
					t.Errorf("mutating payment feature %s was not explicitly disabled", feature)
				}
			}
			if r.Form.Has("components[payouts][enabled]") {
				t.Error("payout controls must not be enabled")
			}
			fmt.Fprintf(w, `{"account":%q,"client_secret":"fixture-session-%d-%s","livemode":false}`, r.Form.Get("account"), issued, r.Form.Get("account"))
		default:
			t.Errorf("unexpected Stripe path %s", r.URL.Path)
			w.WriteHeader(404)
		}
	}))
	defer upstream.Close()
	root := t.TempDir()
	start := func() http.Handler {
		t.Helper()
		connect, err := openStripeConnect("127.0.0.1", "cognito", root, "rk_test_fixture", "pk_test_fixture")
		if err != nil {
			t.Fatal(err)
		}
		connect.client = stripe.NewClient("rk_test_fixture", stripe.WithBackends(stripe.NewBackendsWithConfig(&stripe.BackendConfig{
			URL: stripe.String(upstream.URL), LeveledLogger: &stripe.LeveledLogger{Level: stripe.LevelNull},
		})))
		handler, err := newGatewayWithLocalFeatures(core.URL, t.TempDir(), nil, nil, connect, nil)
		if err != nil {
			t.Fatal(err)
		}
		return handler
	}
	request := func(h http.Handler, token, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(http.MethodPost, stripeConnectPath, strings.NewReader(body))
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		h.ServeHTTP(w, r)
		return w
	}
	gateway := start()
	if w := request(gateway, "", ""); w.Code != 401 {
		t.Fatalf("signed-out response = %d, want 401", w.Code)
	}
	if w := request(gateway, "seller-a", `{"account":"acct_Another"}`); w.Code != 400 {
		t.Fatalf("client-selected account response = %d, want 400", w.Code)
	}
	for _, tc := range []struct{ token, secret string }{
		{"seller-a", "fixture-session-1-acct_Seller1"},
		{"seller-b", "fixture-session-2-acct_Seller2"},
		{"seller-a", "fixture-session-3-acct_Seller1"},
	} {
		w := request(gateway, tc.token, "")
		var body map[string]string
		if err := json.Unmarshal(w.Body.Bytes(), &body); err != nil || w.Code != 200 ||
			w.Header().Get("Cache-Control") != "private, no-store" || len(body) != 2 ||
			body["clientSecret"] != tc.secret || body["publishableKey"] != "pk_test_fixture" {
			t.Fatalf("unexpected session response for %s: %d %v", tc.token, w.Code, body)
		}
		gateway = start()
	}
	if created != 2 || issued != 3 {
		t.Fatalf("created %d Stripe accounts and %d sessions; want 2 accounts and 3 sessions", created, issued)
	}
}
