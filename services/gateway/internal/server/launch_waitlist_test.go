package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestCountdownWaitlistLocalOrigin(t *testing.T) {
	dir := t.TempDir()
	const origin = "http://127.0.0.1:46120"
	if _, err := openLaunchWaitlist(dir, origin, "0.0.0.0"); err == nil {
		t.Fatal("allowed HTTP on a non-loopback listener")
	}
	if _, err := openLaunchWaitlist(dir, "http://example.test", "127.0.0.1"); err == nil {
		t.Fatal("allowed a non-loopback HTTP origin")
	}
	w, err := openLaunchWaitlist(dir, origin, "127.0.0.1")
	if err != nil {
		t.Fatal(err)
	}
	for _, sample := range []struct {
		origin string
		status int
	}{{"http://127.0.0.1:46121", 403}, {origin, 200}} {
		req := httptest.NewRequest("POST", launchWaitlistPath, strings.NewReader(`{"email":"visitor@example.test","consent":true}`))
		req.Header.Set("Origin", sample.origin)
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		w.join(rec, req)
		if rec.Code != sample.status {
			t.Fatalf("want %d, got %d: %s", sample.status, rec.Code, rec.Body)
		}
	}
}

func TestCountdownWaitlistSavesOnlyConsentingVisitorsAndDeduplicatesAcrossRestarts(t *testing.T) {
	dir := t.TempDir()
	const origin = "https://portal.example"
	store, err := openLaunchWaitlist(dir, origin, "0.0.0.0")
	if err != nil {
		t.Fatal(err)
	}
	next := http.HandlerFunc(func(rw http.ResponseWriter, _ *http.Request) {
		rw.WriteHeader(http.StatusUnauthorized)
	})
	handler := withLaunchWaitlist(next, store)
	call := func(method, path, source, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Origin", source)
		r.Header.Set("Content-Type", "application/json")
		rw := httptest.NewRecorder()
		handler.ServeHTTP(rw, r)
		return rw
	}
	for _, sample := range []struct {
		method, path, source, body string
		status                     int
	}{
		{"PUT", launchWaitlistPath, origin, "", 405},
		{"POST", "/api/me", origin, "{}", 401},
		{"POST", launchWaitlistPath, "https://elsewhere.example", `{"email":"visitor@example.test","consent":true}`, 403},
		{"POST", launchWaitlistPath, origin, `{"email":"visitor@example.test","consent":false}`, 400},
		{"POST", launchWaitlistPath, origin, `{"email":"invalid","consent":true}`, 400},
		{"POST", launchWaitlistPath, origin, `{"email":"visitor@example.test","consent":true}`, 200},
	} {
		rec := call(sample.method, sample.path, sample.source, sample.body)
		if rec.Code != sample.status || (sample.status == 200 && !strings.Contains(rec.Body.String(), `"joined":true`)) {
			t.Fatalf("want %d, got %d: %s", sample.status, rec.Code, rec.Body)
		}
	}
	reopened, err := openLaunchWaitlist(dir, origin, "0.0.0.0")
	if err != nil {
		t.Fatal(err)
	}
	handler = withLaunchWaitlist(next, reopened)
	if rec := call("POST", launchWaitlistPath, origin, `{"email":"VISITOR@example.test","consent":true}`); rec.Code != 200 {
		t.Fatalf("duplicate signup failed: %s", rec.Body)
	}
	entries, err := os.ReadDir(dir)
	if err != nil || len(entries) != 1 {
		t.Fatalf("expected one persisted signup: %v %v", entries, err)
	}
	body, err := os.ReadFile(filepath.Join(dir, entries[0].Name()))
	if err != nil || !strings.Contains(string(body), `"email":"visitor@example.test"`) ||
		!strings.Contains(string(body), `"ageAndLaunchEmailConsent":true`) || !strings.Contains(string(body), `"createdAt":`) {
		t.Fatalf("invalid persisted signup: %s %v", body, err)
	}
}

func TestCountdownWaitlistReportsAvailability(t *testing.T) {
	const origin = "https://portal.example"
	store, err := openLaunchWaitlist(t.TempDir(), origin, "0.0.0.0")
	if err != nil {
		t.Fatal(err)
	}
	for _, tc := range []struct {
		store     *launchWaitlist
		origin    string
		available bool
	}{
		{nil, origin, false},
		{store, origin, true},
		{store, "http://localhost:5173", false},
		{store, "", false},
	} {
		req := httptest.NewRequest(http.MethodGet, launchWaitlistPath+"?origin="+tc.origin, nil)
		rec := httptest.NewRecorder()
		withLaunchWaitlist(http.NotFoundHandler(), tc.store).ServeHTTP(rec, req)
		var result map[string]bool
		err := json.Unmarshal(rec.Body.Bytes(), &result)
		available, found := result["available"]
		if rec.Code != http.StatusOK || rec.Header().Get("Cache-Control") != "no-store" ||
			err != nil || !found || available != tc.available {
			t.Fatalf("unexpected availability response for %q: %d %s (%v)", tc.origin, rec.Code, rec.Body, err)
		}
	}
}

func TestCountdownWaitlistConfirmationIsAttemptedOnlyOnce(t *testing.T) {
	dir := t.TempDir()
	const origin = "https://portal.example"
	calls := make(chan waitlistMessage, 4)
	provider := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		var message waitlistMessage
		if err := json.NewDecoder(r.Body).Decode(&message); err != nil {
			t.Error(err)
		}
		calls <- message
		if message.To[0] == "failure@example.test" {
			rw.WriteHeader(http.StatusBadGateway)
			return
		}
		fmt.Fprint(rw, `{"id":"receipt"}`)
	}))
	defer provider.Close()
	mailer := &waitlistMailer{key: "test-key", from: "sender@example.test", client: provider.Client(), apiURL: provider.URL}
	join := func(addr string) {
		t.Helper()
		w, err := openLaunchWaitlist(dir, origin, "0.0.0.0")
		if err != nil {
			t.Fatal(err)
		}
		w.mailer = mailer
		r := httptest.NewRequest("POST", launchWaitlistPath, strings.NewReader(fmt.Sprintf(`{"email":%q,"consent":true}`, addr)))
		r.Header.Set("Origin", origin)
		r.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		w.join(rec, r)
		if rec.Code != 200 || !strings.Contains(rec.Body.String(), `"confirmationEmailEnabled":true`) ||
			!strings.Contains(rec.Body.String(), `"joined":true`) {
			t.Fatalf("signup not saved: %d %s", rec.Code, rec.Body)
		}
	}
	join("visitor@example.test")
	join("VISITOR@example.test")
	join("failure@example.test")
	join("FAILURE@example.test")
	if len(calls) != 2 {
		t.Fatalf("expected one send per new address, got %d", len(calls))
	}
	receipt := <-calls
	if receipt.To[0] != "visitor@example.test" || receipt.Subject != "You're on the Roolinx waitlist" {
		t.Fatal("sent the wrong countdown confirmation")
	}
	if failed := <-calls; failed.To[0] != "failure@example.test" {
		t.Fatal("did not attempt delivery of the second receipt")
	}
}
