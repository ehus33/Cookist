package server

import (
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

type publishCheckTransport func(*http.Request) (*http.Response, error)

func (f publishCheckTransport) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func TestPublishCheckValidatesWithoutRecordingATestLead(t *testing.T) {
	w, _ := testWorker(t)
	d := leadFixture(t, w)
	dir := filepath.Join(w.root, d.ID)
	w.publicOrigin = "https://portal.example"
	design, err := readBuilderDesign(dir)
	if err != nil {
		t.Fatal(err)
	}
	page := renderPageBlocksWithForms(design.Blocks, "", w.publicOrigin+"/forms/"+d.ID, false)
	pageStatus, fetches := 200, 0
	const redirectURL = "http://127.0.0.1:1/private"
	w.client.Transport = publishCheckTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() == redirectURL {
			t.Fatal("public page check followed a redirect")
		}
		if r.URL.String() != d.URL {
			return http.DefaultTransport.RoundTrip(r)
		}
		fetches++
		if r.Method != "GET" || r.Header.Get("Authorization") != "" {
			t.Fatalf("unexpected public request: %s with Authorization=%t", r.Method, r.Header.Get("Authorization") != "")
		}
		return &http.Response{StatusCode: pageStatus, Header: http.Header{
			"Content-Type": {"text/html; charset=utf-8"}, "Location": {redirectURL},
		}, Body: io.NopCloser(strings.NewReader(page))}, nil
	})
	check := func(method, token string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, "/api/deployments/"+d.ID+"/publish-check", nil)
		r.Header.Set("Authorization", token)
		rec := httptest.NewRecorder()
		w.ServeHTTP(rec, r)
		return rec
	}
	for _, tc := range []struct {
		token string
		code  int
	}{{"", 401}, {"Bearer other", 404}} {
		if rec := check("POST", tc.token); rec.Code != tc.code || fetches != 0 {
			t.Fatalf("unauthorized check: status %d, fetches %d", rec.Code, fetches)
		}
	}
	if rec := check("GET", "Bearer owner"); rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{"hasForm":true}` {
		t.Fatalf("page check: %d %s", rec.Code, rec.Body)
	}
	if rec := check("POST", "Bearer owner"); rec.Code != 200 || strings.TrimSpace(rec.Body.String()) != `{"tested":true}` {
		t.Fatalf("test lead: %d %s", rec.Code, rec.Body)
	}
	for _, path := range []string{"submissions", "launch-analytics.json"} {
		if _, err := os.Stat(filepath.Join(dir, path)); !os.IsNotExist(err) {
			t.Fatalf("test lead changed %s: %v", path, err)
		}
	}
	if rec := sendLead(w, d, "contact", d.URL, url.Values{
		"name": {"Visitor"}, "email": {"visitor@example.com"}, "message": {"Real contact"}, "consent": {"yes"},
	}); rec.Code != 201 {
		t.Fatalf("real lead: %d %s", rec.Code, rec.Body)
	}
	leads, err := readLeadInbox(filepath.Join(dir, "submissions"))
	if err != nil || len(leads) != 1 || leads[0].Name != "Visitor" {
		t.Fatalf("real lead persistence: %+v (%v)", leads, err)
	}
	report, err := readLaunchAnalytics(dir, time.Now())
	var contacts int
	for _, day := range report {
		contacts += day["/"].Contacts
	}
	if err != nil || contacts != 1 {
		t.Fatalf("real lead analytics: %+v (%v)", report, err)
	}

	page = "<html><p>Stale version without forms</p></html>"
	if rec := check("POST", "Bearer owner"); rec.Code != 409 || !strings.Contains(rec.Body.String(), "form_not_published") {
		t.Fatalf("stale form check: %d %s", rec.Code, rec.Body)
	}
	pageStatus = 302
	if rec := check("GET", "Bearer owner"); rec.Code != 502 {
		t.Fatalf("redirect unexpectedly accepted: %d %s", rec.Code, rec.Body)
	}
}

func TestPublishCheckSupportsSitesWithoutForms(t *testing.T) {
	w, _ := testWorker(t)
	d := leadFixture(t, w)
	if err := os.Remove(filepath.Join(w.root, d.ID, "design.json")); err != nil {
		t.Fatal(err)
	}
	w.client.Transport = publishCheckTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != d.URL {
			return http.DefaultTransport.RoundTrip(r)
		}
		return &http.Response{StatusCode: 200, Header: http.Header{"Content-Type": {"text/html"}},
			Body: io.NopCloser(strings.NewReader("<html><body>Published</body></html>"))}, nil
	})
	r := httptest.NewRequest("GET", "/api/deployments/"+d.ID+"/publish-check", nil)
	r.Header.Set("Authorization", "Bearer owner")
	rec := httptest.NewRecorder()
	w.ServeHTTP(rec, r)
	var result map[string]bool
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &result) != nil || len(result) != 1 || result["hasForm"] {
		t.Fatalf("page without forms: %d %s", rec.Code, rec.Body)
	}
}
