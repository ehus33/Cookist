package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestCampaignLinkRedirectAndAnalytics(t *testing.T) {
	w, core := testWorker(t)
	d := leadFixture(t, w)
	w.publicOrigin = "https://portal.example"
	gateway, err := newGateway(core.URL, t.TempDir(), nil, w)
	if err != nil {
		t.Fatal(err)
	}
	base := "/api/deployments/" + d.ID + "/submissions/"
	send := func(method, path, token, body string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		rec := httptest.NewRecorder()
		gateway.ServeHTTP(rec, r)
		return rec
	}
	payload := `{"source":" Newsletter ","campaign":"Launch"}`
	if rec := send("POST", base+"campaign-links", "", payload); rec.Code != 401 {
		t.Fatalf("anonymous creation: %d", rec.Code)
	}
	outsider := httptest.NewRecorder()
	w.submissionsRoute(outsider, httptest.NewRequest("POST", base+"campaign-links", strings.NewReader(payload)),
		deploymentAccess{ActorID: "outsider", TenantID: "other", Role: "customer_admin", CanCreate: true, CanDelete: true})
	if outsider.Code != 404 {
		t.Fatalf("cross-tenant creation: %d", outsider.Code)
	}
	if rec := send("POST", base+"campaign-links", "owner", `{"source":"newsletter","campaign":"launch","url":"https://elsewhere.example"}`); rec.Code != 400 {
		t.Fatalf("caller-supplied destination accepted: %d", rec.Code)
	}
	created := send("POST", base+"campaign-links", "owner", payload)
	var result struct {
		Links []struct {
			URL string `json:"url"`
		} `json:"links"`
	}
	if created.Code != 201 || json.Unmarshal(created.Body.Bytes(), &result) != nil || len(result.Links) != 1 {
		t.Fatalf("create: %d %s", created.Code, created.Body)
	}
	if duplicate := send("POST", base+"campaign-links", "owner", payload); duplicate.Code != 200 || duplicate.Body.String() != created.Body.String() {
		t.Fatalf("duplicate: %d %s", duplicate.Code, duplicate.Body)
	}
	link, err := url.Parse(result.Links[0].URL)
	if err != nil || !strings.HasPrefix(link.String(), w.publicOrigin+"/go/"+d.ID+"/") {
		t.Fatalf("unexpected share URL: %q", result.Links[0].URL)
	}

	destination := d.URL + "/?utm_campaign=launch&utm_source=newsletter"
	for _, method := range []string{"HEAD", "GET", "GET"} {
		rec := send(method, link.Path+"?utm_source=overridden&url=https://elsewhere.example", "", "")
		if rec.Code != http.StatusFound || rec.Header().Get("Location") != destination || rec.Header().Get("Cache-Control") != "no-store" {
			t.Fatalf("%s: %d %v", method, rec.Code, rec.Header())
		}
	}
	report := send("GET", base+"analytics", "owner", "")
	var analytics struct {
		Days launchAnalytics `json:"days"`
	}
	if report.Code != 200 || !strings.Contains(report.Body.String(), result.Links[0].URL) || json.Unmarshal(report.Body.Bytes(), &analytics) != nil {
		t.Fatalf("report: %d %s", report.Code, report.Body)
	}
	var clicks int
	for _, day := range analytics.Days {
		counts := day["newsletter/launch"]
		if counts.Views != 0 || counts.Signups != 0 {
			t.Fatalf("redirect changed waitlist metrics: %+v", counts)
		}
		clicks += counts.Clicks
	}
	if clicks != 2 {
		t.Fatalf("got %d clicks, want 2", clicks)
	}
	w.formRates = map[string]submissionRate{d.ID + "/campaign-click": {Started: time.Now(), Count: 120}}
	if rec := send("GET", link.Path, "", ""); rec.Code != http.StatusFound {
		t.Fatalf("tracking limit blocked redirect: %d", rec.Code)
	}
	if limited := send("GET", base+"analytics", "owner", ""); limited.Body.String() != report.Body.String() {
		t.Fatalf("tracking limit did not prevent additional clicks: %s", limited.Body)
	}
	d.Status = "deleting"
	if err := saveDeployment(filepath.Join(w.root, d.ID), d); err != nil {
		t.Fatal(err)
	}
	if rec := send("GET", link.Path, "", ""); rec.Code != 404 || rec.Header().Get("Location") != "" {
		t.Fatalf("non-ready site redirected: %d %v", rec.Code, rec.Header())
	}
}
