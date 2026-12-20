package server

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

type testMoneyAccountProvider struct {
	actorID  string
	snapshot moneyAccountSnapshot
	err      error
}

func (p *testMoneyAccountProvider) AccountSummary(_ context.Context, actorID string) (moneyAccountSnapshot, error) {
	p.actorID = actorID
	return p.snapshot, p.err
}

func TestMoneyAccountStatusRequiresVerifiedActorAndHasNoFakeFunds(t *testing.T) {
	core := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/me" || r.Header.Get("Authorization") != "Bearer valid" {
			t.Errorf("unexpected identity request: %s %q", r.URL.Path, r.Header.Get("Authorization"))
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"actorId":"user-a"}`))
	}))
	defer core.Close()
	service := newMoneyAccountService(core.URL, nil)

	unauthorized := httptest.NewRecorder()
	service.route(unauthorized, httptest.NewRequest(http.MethodGet, "/api/money/account", nil))
	if unauthorized.Code != http.StatusUnauthorized {
		t.Fatalf("unauthorized request returned %d", unauthorized.Code)
	}

	unsupported := httptest.NewRecorder()
	service.route(unsupported, httptest.NewRequest(http.MethodPost, "/api/money/account", strings.NewReader(`{}`)))
	if unsupported.Code != http.StatusMethodNotAllowed {
		t.Fatalf("unsupported method returned %d", unsupported.Code)
	}

	request := httptest.NewRequest(http.MethodGet, "/api/money/account", nil)
	request.Header.Set("Authorization", "Bearer valid")
	response := httptest.NewRecorder()
	service.route(response, request)
	if response.Code != http.StatusOK || response.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatalf("got status %d and cache header %q", response.Code, response.Header().Get("Cache-Control"))
	}
	var result map[string]any
	if err := json.Unmarshal(response.Body.Bytes(), &result); err != nil {
		t.Fatal(err)
	}
	if result["status"] != "not_configured" || len(result) != 1 {
		t.Fatalf("unconfigured response must contain no fabricated balances: %#v", result)
	}
}

func TestGatewayExposesMoneyAccountStatusWithoutDeploymentWorker(t *testing.T) {
	core := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/me" {
			t.Errorf("unexpected identity path %s", r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer valid" {
			w.WriteHeader(http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"actorId":"user-a"}`))
	}))
	defer core.Close()
	handler, err := newGateway(core.URL, t.TempDir(), nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	gateway := httptest.NewServer(handler)
	defer gateway.Close()

	for _, test := range []struct {
		token string
		want  int
	}{
		{"", http.StatusUnauthorized},
		{"Bearer valid", http.StatusOK},
	} {
		request, err := http.NewRequest(http.MethodGet, gateway.URL+"/api/money/account", nil)
		if err != nil {
			t.Fatal(err)
		}
		if test.token != "" {
			request.Header.Set("Authorization", test.token)
		}
		response, err := gateway.Client().Do(request)
		if err != nil {
			t.Fatal(err)
		}
		if response.StatusCode != test.want {
			t.Errorf("got status %d, want %d", response.StatusCode, test.want)
		}
		if test.want == http.StatusOK {
			var account map[string]string
			if err := json.NewDecoder(response.Body).Decode(&account); err != nil || len(account) != 1 || account["status"] != "not_configured" {
				t.Errorf("got account status %#v, decode error %v", account, err)
			}
		}
		response.Body.Close()
	}
}

func TestMoneyAccountSummaryUsesVerifiedActorAndValidatesProviderData(t *testing.T) {
	core := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		_, _ = w.Write([]byte(`{"actorId":"user-a"}`))
	}))
	defer core.Close()
	provider := &testMoneyAccountProvider{snapshot: moneyAccountSnapshot{
		Status: "active", Currency: "USD", AvailableCents: 12500, PendingCents: 500, PostedInterestCents: 32,
	}}
	service := newMoneyAccountService(core.URL, provider)
	request := httptest.NewRequest(http.MethodGet, "/api/money/account", nil)
	request.Header.Set("Authorization", "Bearer valid")
	response := httptest.NewRecorder()
	service.route(response, request)
	if response.Code != http.StatusOK || provider.actorID != "user-a" {
		t.Fatalf("got status %d and provider actor %q", response.Code, provider.actorID)
	}
	var snapshot moneyAccountSnapshot
	if err := json.Unmarshal(response.Body.Bytes(), &snapshot); err != nil {
		t.Fatal(err)
	}
	if snapshot != provider.snapshot {
		t.Fatalf("got %#v, want %#v", snapshot, provider.snapshot)
	}

	provider.snapshot.AvailableCents = -1
	invalid := httptest.NewRecorder()
	service.route(invalid, request)
	if invalid.Code != http.StatusServiceUnavailable || !strings.Contains(invalid.Body.String(), "money_account_unavailable") {
		t.Fatalf("invalid provider data returned %d %q", invalid.Code, invalid.Body.String())
	}
}
