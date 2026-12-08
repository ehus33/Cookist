package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func leadFixture(t *testing.T, w *deploymentWorker) deployment {
	t.Helper()
	d := deployment{ID: strings.Repeat("b", 32), Name: "Startup", Region: "us-west-2", Status: "ready", URL: "https://example.cloudfront.net", TenantID: "owner", CreatedBy: "owner"}
	dir := filepath.Join(w.root, d.ID)
	if err := os.Mkdir(dir, 0700); err != nil {
		t.Fatal(err)
	}
	if err := saveDeployment(dir, d); err != nil {
		t.Fatal(err)
	}
	req := deploymentRequest{Name: d.Name, Region: d.Region, Template: "builder", Style: "modern",
		Blocks: []pageBlock{{ID: "contact", Type: "contact", Text: "Get in touch", Align: "left", Size: "medium"},
			{ID: "waitlist", Type: "waitlist", Text: "Join us", Align: "left", Size: "medium"}}}
	if err := saveBuilderDesign(dir, req); err != nil {
		t.Fatal(err)
	}
	return d
}

func sendLead(w *deploymentWorker, d deployment, form, origin string, values url.Values) *httptest.ResponseRecorder {
	r := httptest.NewRequest("POST", "/forms/"+d.ID+"/"+form, strings.NewReader(values.Encode()))
	r.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	r.Header.Set("Origin", origin)
	rec := httptest.NewRecorder()
	w.receiveSubmission(rec, r)
	return rec
}

func TestDeploymentListShowsLeadToolsForFormsOrSavedSubmissions(t *testing.T) {
	w, _ := testWorker(t)
	d := leadFixture(t, w)
	dir := filepath.Join(w.root, d.ID)
	check := func(want bool) {
		t.Helper()
		rec := requestDeployment(w, "GET", "Bearer owner", "")
		var list []deployment
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &list) != nil || len(list) != 1 || list[0].HasLeads != want {
			t.Fatalf("want hasLeads = %t: %d %s", want, rec.Code, rec.Body)
		}
	}
	check(true)
	if err := os.Remove(filepath.Join(dir, "design.json")); err != nil {
		t.Fatal(err)
	}
	check(false)
	inbox := filepath.Join(dir, "submissions")
	if err := os.Mkdir(inbox, 0700); err != nil {
		t.Fatal(err)
	}
	data, err := json.Marshal(leadSubmission{ID: strings.Repeat("c", 32), Kind: "waitlist"})
	if err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(inbox, strings.Repeat("c", 32)+".json"), data, 0600); err != nil {
		t.Fatal(err)
	}
	check(true)
}

func TestLeadFormsPersistPrivateInboxAndDelete(t *testing.T) {
	w, _ := testWorker(t)
	d := leadFixture(t, w)
	values := url.Values{"name": {"Example visitor"}, "email": {"visitor@example.com"}, "message": {"Please send details"}, "consent": {"yes"}}
	if rec := sendLead(w, d, "contact", d.URL, values); rec.Code != 201 ||
		!strings.Contains(rec.Body.String(), "<h1>Message sent</h1>") ||
		!strings.Contains(rec.Body.String(), `href="`+d.URL+`">Back to site</a>`) {
		t.Fatalf("submission failed: %d %s", rec.Code, rec.Body)
	}
	r := httptest.NewRequest("GET", "/api/deployments/"+d.ID+"/submissions", nil)
	r.Header.Set("Authorization", "Bearer owner")
	rec := httptest.NewRecorder()
	w.ServeHTTP(rec, r)
	var leads []leadSubmission
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &leads) != nil || len(leads) != 1 || leads[0].Message != "Please send details" {
		t.Fatalf("bad inbox: %d %s", rec.Code, rec.Body)
	}
	inaccessible := httptest.NewRecorder()
	w.submissionsRoute(inaccessible, r, deploymentAccess{ActorID: "outsider", TenantID: "other", Role: "customer_admin", CanDelete: true})
	if inaccessible.Code != 404 {
		t.Fatalf("cross-tenant inbox: %d", inaccessible.Code)
	}
	r = httptest.NewRequest("DELETE", "/api/deployments/"+d.ID+"/submissions/"+leads[0].ID, nil)
	r.Header.Set("Authorization", "Bearer owner")
	rec = httptest.NewRecorder()
	w.ServeHTTP(rec, r)
	if rec.Code != 200 {
		t.Fatalf("delete failed: %d %s", rec.Code, rec.Body)
	}
}

func TestLeadFollowUpPersistsWithoutChangingSubmission(t *testing.T) {
	w, _ := testWorker(t)
	d := leadFixture(t, w)
	values := url.Values{"name": {"Visitor"}, "email": {"visitor@example.com"}, "message": {"Please send details"}, "consent": {"yes"}}
	if rec := sendLead(w, d, "contact", d.URL, values); rec.Code != 201 {
		t.Fatalf("submission failed: %d", rec.Code)
	}
	inbox := filepath.Join(w.root, d.ID, "submissions")
	leads, err := readLeadInbox(inbox)
	if err != nil || len(leads) != 1 || leads[0].FollowUp != nil {
		t.Fatalf("expected one legacy-compatible lead without follow-up: %v", err)
	}
	original := leads[0]
	path := "/api/deployments/" + d.ID + "/submissions/" + original.ID
	update := func(body string) int {
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(http.MethodPatch, path, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer owner")
		w.ServeHTTP(rec, req)
		return rec.Code
	}
	valid := `{"status":"contacted","note":"  Sent a reply.  "}`
	denied := httptest.NewRecorder()
	w.submissionsRoute(denied, httptest.NewRequest(http.MethodPatch, path, strings.NewReader(valid)),
		deploymentAccess{ActorID: "outsider", TenantID: "other", Role: "customer_admin", CanDelete: true})
	if denied.Code != 404 {
		t.Fatalf("cross-tenant update: %d", denied.Code)
	}
	for _, invalid := range []string{
		`{"status":"unknown","note":""}`,
		`{"status":"closed"}`,
		`{"status":"closed","note":"","email":"other@example.com"}`,
		`{"status":"closed","note":""} {}`,
		`{"status":"closed","note":"` + strings.Repeat("a", 1001) + `"}`,
	} {
		if got := update(invalid); got != 400 {
			t.Fatalf("invalid update: %d", got)
		}
	}
	if got := update(valid); got != 200 {
		t.Fatalf("follow-up update: %d", got)
	}
	filename := filepath.Join(inbox, original.ID+".json")
	saved, err := readLead(filename, original.ID)
	if err != nil || saved.FollowUp == nil || *saved.FollowUp != (leadFollowUp{Status: "contacted", Note: "Sent a reply."}) {
		t.Fatalf("follow-up not saved: %v", err)
	}
	saved.FollowUp = nil
	if saved != original {
		t.Fatal("follow-up update changed the original submission")
	}
	if got := update(`{"status":"closed","note":""}`); got != 200 {
		t.Fatalf("clear note: %d", got)
	}
	saved, err = readLead(filename, original.ID)
	if err != nil || saved.FollowUp == nil || *saved.FollowUp != (leadFollowUp{Status: "closed"}) {
		t.Fatalf("cleared note not saved: %v", err)
	}
	if err := os.Remove(filename); err != nil {
		t.Fatal(err)
	}
	if got := update(valid); got != 404 {
		t.Fatalf("deleted submission brought back: %d", got)
	}
}

func TestLeadAlertsAreOptInBoundedAndDoNotExposeSubmissions(t *testing.T) {
	w, _ := testWorker(t)
	d := leadFixture(t, w)
	values := url.Values{"name": {"Private Person"}, "email": {"private@example.com"}, "message": {"Private message"}, "consent": {"yes"}}
	t.Setenv("COOKIST_LEAD_ALERT_RESEND_API_KEY", "")
	t.Setenv("COOKIST_LEAD_ALERT_FROM", "")
	t.Setenv("COOKIST_LEAD_ALERT_RECIPIENTS", "")
	if alerts, err := configureLeadAlerts(); err != nil || alerts != nil {
		t.Fatalf("blank config should disable alerts: %v", err)
	}
	t.Setenv("COOKIST_LEAD_ALERT_RESEND_API_KEY", "fixture")
	t.Setenv("COOKIST_LEAD_ALERT_FROM", "sender@example.com")
	t.Setenv("COOKIST_LEAD_ALERT_RECIPIENTS", `{"`+d.ID+`":"approved@example.com"}`)
	alerts, err := configureLeadAlerts()
	if err != nil {
		t.Fatal(err)
	}
	deliveries := make(chan waitlistMessage, 6)
	mailServer := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		var message waitlistMessage
		if r.URL.Path != "/emails" || json.NewDecoder(r.Body).Decode(&message) != nil {
			t.Error("invalid email request")
		}
		deliveries <- message
		rw.WriteHeader(503)
	}))
	defer mailServer.Close()
	alerts.mailer.apiURL = mailServer.URL
	w.leadAlerts = alerts
	if w.prepareLeadAlert(strings.Repeat("c", 32), "unconfigured") != nil {
		t.Fatal("unexpected alert for unconfigured site")
	}
	testForm := httptest.NewRequest("POST", "/forms/"+d.ID+"/contact", strings.NewReader(values.Encode()))
	testForm.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	testForm.Header.Set("Origin", d.URL)
	testReceipt := httptest.NewRecorder()
	w.processSubmission(testReceipt, testForm, true)
	if testReceipt.Code != 200 || len(deliveries) != 0 {
		t.Fatalf("test lead changed alert delivery: HTTP %d, %d alerts", testReceipt.Code, len(deliveries))
	}
	for range 6 {
		if rec := sendLead(w, d, "contact", d.URL, values); rec.Code != 201 {
			t.Fatalf("email failure blocked submission: %d", rec.Code)
		}
	}
	if len(deliveries) != 5 {
		t.Fatalf("expected five alerts, got %d", len(deliveries))
	}
	close(deliveries)
	for alert := range deliveries {
		if len(alert.To) != 1 || alert.To[0] != "approved@example.com" ||
			strings.Contains(strings.ToLower(alert.Subject+alert.Text), "private") {
			t.Fatal("alert used an unapproved inbox or contained private lead data")
		}
	}
	leads, err := readLeadInbox(filepath.Join(w.root, d.ID, "submissions"))
	if err != nil || len(leads) != 6 {
		t.Fatalf("expected all six leads saved: %v", err)
	}
}

func TestLeadFormsRejectSpamInvalidFieldsAndRateLimit(t *testing.T) {
	w, _ := testWorker(t)
	d := leadFixture(t, w)
	for _, test := range []struct {
		form, origin, email, message, consent, trap string
		status                                      int
	}{
		{"contact", "https://attacker.example", "visitor@example.com", "Hi", "yes", "", 403},
		{"contact", d.URL, "not-an-email", "Hi", "yes", "", 400},
		{"contact", d.URL, "visitor@example.com", "", "yes", "", 400},
		{"waitlist", d.URL, "visitor@example.com", "", "", "", 400},
		{"waitlist", d.URL, "visitor@example.com", "", "yes", "bot", 400},
		{"missing", d.URL, "visitor@example.com", "", "yes", "", 404},
	} {
		rec := sendLead(w, d, test.form, test.origin, url.Values{"name": {"Visitor"}, "email": {test.email}, "message": {test.message}, "consent": {test.consent}, "website": {test.trap}})
		if rec.Code != test.status {
			t.Fatalf("%s returned %d: %s", test.form, rec.Code, rec.Body)
		}
	}
	values := url.Values{"name": {"Visitor"}, "email": {"visitor@example.com"}, "consent": {"yes"}}
	for i := 0; i < 30; i++ {
		if rec := sendLead(w, d, "waitlist", d.URL, values); rec.Code != 201 {
			t.Fatalf("valid waitlist failed: %d %s", rec.Code, rec.Body)
		}
	}
	if rec := sendLead(w, d, "waitlist", d.URL, values); rec.Code != 429 {
		t.Fatalf("rate limit not enforced: %d", rec.Code)
	}
}

func TestGeneratedLeadFormsUseConfiguredPublicEndpoint(t *testing.T) {
	req := deploymentRequest{Name: "Startup", Region: "us-west-2", Template: "builder", FormOrigin: "https://portal.example",
		Blocks: []pageBlock{{ID: "contact", Type: "contact", Text: "<Contact>", Align: "left", Size: "medium"}}}
	data, err := terraformVariables(req, "123456789012", strings.Repeat("c", 32))
	if err != nil {
		t.Fatal(err)
	}
	var variables map[string]string
	if err := json.Unmarshal(data, &variables); err != nil {
		t.Fatal(err)
	}
	page := variables["page_html"]
	if !strings.Contains(page, `action="https://portal.example/forms/`+strings.Repeat("c", 32)+`/contact"`) ||
		!strings.Contains(page, `method="post"`) || !strings.Contains(page, "&lt;Contact&gt;") || !strings.Contains(page, `name="consent"`) {
		t.Fatal("Missing safe working form output")
	}
	if !strings.Contains(page, `data-endpoint="https://portal.example/forms/`+strings.Repeat("c", 32)+launchViewSuffix+`"`) ||
		!strings.Contains(page, `name="launch_campaign"`) {
		t.Fatal("Contact-only page did not render campaign tracking")
	}
	req.FormOrigin = ""
	if _, err := terraformVariables(req, "123456789012", strings.Repeat("c", 32)); err == nil {
		t.Fatal("Form rendered without a configured public endpoint")
	}
}

func TestLaunchAnalyticsCountsPublishedViewsAndSavedLeadSubmissions(t *testing.T) {
	w, core := testWorker(t)
	d := leadFixture(t, w)
	gateway, err := newGateway(core.URL, t.TempDir(), nil, w)
	if err != nil {
		t.Fatal(err)
	}
	design := deploymentRequest{Name: d.Name, Region: d.Region, Template: "builder", FormOrigin: "https://portal.example",
		Blocks: []pageBlock{{ID: "waitlist", Type: "waitlist", Text: "Join us", Align: "left", Size: "medium"}}}
	data, err := terraformVariables(design, "123456789012", d.ID)
	var variables map[string]string
	if err != nil || json.Unmarshal(data, &variables) != nil {
		t.Fatalf("Could not render published page: %v", err)
	}
	path := "/forms/" + d.ID + "/analytics/view"
	if !strings.Contains(variables["page_html"], `data-endpoint="https://portal.example`+path+`"`) ||
		!strings.Contains(variables["page_html"], `name="launch_campaign"`) {
		t.Fatal("Missing analytics integration on published waitlist page")
	}
	for _, sample := range []struct {
		origin, body string
		status       int
	}{
		{"https://unrelated.example", "Newsletter/Launch", 403},
		{d.URL, strings.Repeat("a", 101), 400},
		{d.URL, "Newsletter/Launch", 204},
		{d.URL, "person@example.org/", 204},
	} {
		r := httptest.NewRequest("POST", path, strings.NewReader(sample.body))
		r.Header.Set("Origin", sample.origin)
		rec := httptest.NewRecorder()
		gateway.ServeHTTP(rec, r)
		if rec.Code != sample.status || (rec.Code == 204 && rec.Header().Get("Access-Control-Allow-Origin") != d.URL) {
			t.Fatalf("view: got %d %s, expected %d", rec.Code, rec.Body, sample.status)
		}
	}
	values := url.Values{"name": {"Visitor"}, "email": {"visitor@example.com"}, "launch_campaign": {"Newsletter/Launch"}}
	if rec := sendLead(w, d, "waitlist", d.URL, values); rec.Code != 400 {
		t.Fatalf("waitlist accepted without consent: %d", rec.Code)
	}
	values.Set("consent", "yes")
	if rec := sendLead(w, d, "waitlist", d.URL, values); rec.Code != 201 {
		t.Fatalf("waitlist failed: %d %s", rec.Code, rec.Body)
	}
	if rec := sendLead(w, d, "contact", d.URL, values); rec.Code != 400 {
		t.Fatalf("contact accepted without a message: %d", rec.Code)
	}
	values.Set("message", "Contact me")
	if rec := sendLead(w, d, "contact", d.URL, values); rec.Code != 201 {
		t.Fatalf("contact failed: %d %s", rec.Code, rec.Body)
	}
	values.Del("launch_campaign")
	if rec := sendLead(w, d, "contact", d.URL, values); rec.Code != 201 {
		t.Fatalf("untagged contact failed: %d %s", rec.Code, rec.Body)
	}
	apiPath := "/api/deployments/" + d.ID + "/submissions/analytics"
	r := httptest.NewRequest("GET", apiPath, nil)
	rec := httptest.NewRecorder()
	w.ServeHTTP(rec, r)
	if rec.Code != 401 {
		t.Fatalf("unauthenticated analytics: %d", rec.Code)
	}
	rec = httptest.NewRecorder()
	w.submissionsRoute(rec, r, deploymentAccess{ActorID: "outsider", TenantID: "other", Role: "customer_admin", CanDelete: true})
	if rec.Code != 404 {
		t.Fatalf("cross-tenant analytics: %d", rec.Code)
	}
	r.Header.Set("Authorization", "Bearer owner")
	rec = httptest.NewRecorder()
	w.ServeHTTP(rec, r)
	var report struct{ Days launchAnalytics }
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &report) != nil {
		t.Fatalf("analytics failed: %d %s", rec.Code, rec.Body)
	}
	var tagged, untagged launchCounts
	for _, day := range report.Days {
		tag := day["newsletter/launch"]
		tagged.Views += tag.Views
		tagged.Signups += tag.Signups
		tagged.Contacts += tag.Contacts
		untagged.Views += day["/"].Views
		untagged.Signups += day["/"].Signups
		untagged.Contacts += day["/"].Contacts
	}
	if tagged != (launchCounts{Views: 1, Signups: 1, Contacts: 1}) || untagged != (launchCounts{Views: 1, Contacts: 1}) ||
		strings.Contains(rec.Body.String(), "example") {
		t.Fatalf("unexpected analytics: %s", rec.Body)
	}
}

func TestContactOnlyPageTracksCampaignViews(t *testing.T) {
	w, _ := testWorker(t)
	d := leadFixture(t, w)
	design := deploymentRequest{Name: d.Name, Region: d.Region, Template: "builder", FormOrigin: "https://portal.example",
		Blocks: []pageBlock{{ID: "contact", Type: "contact", Text: "Get in touch", Align: "left", Size: "medium"}}}
	if err := saveBuilderDesign(filepath.Join(w.root, d.ID), design); err != nil {
		t.Fatal(err)
	}
	path := "/forms/" + d.ID + "/analytics/view"
	r := httptest.NewRequest("POST", path, strings.NewReader("newsletter/launch"))
	r.Header.Set("Origin", d.URL)
	rec := httptest.NewRecorder()
	w.receiveLaunchView(rec, r)
	if rec.Code != 204 {
		t.Fatalf("contact-only view: %d %s", rec.Code, rec.Body)
	}
}

func TestLaunchAnalyticsBoundsHistoryAndDailyCampaigns(t *testing.T) {
	dir := t.TempDir()
	now := time.Date(2026, 8, 15, 15, 0, 0, 0, time.UTC)
	day := make(map[string]launchCounts)
	for i := range 50 {
		day[time.Unix(int64(i), 0).UTC().Format("150405")+"/"] = launchCounts{Views: 1}
	}
	data, err := json.Marshal(launchAnalytics{now.Format(time.DateOnly): day, now.AddDate(0, 0, -30).Format(time.DateOnly): {"expired/": {Views: 1}}})
	if err != nil {
		t.Fatal(err)
	}
	if err := atomicBuilderFile(filepath.Join(dir, "launch-analytics.json"), data); err != nil {
		t.Fatal(err)
	}
	if err := recordLaunchEvent(dir, "overflow/", now, launchView); err != nil {
		t.Fatal(err)
	}
	stored, err := os.ReadFile(filepath.Join(dir, "launch-analytics.json"))
	var result launchAnalytics
	if err != nil || json.Unmarshal(stored, &result) != nil || len(result) != 1 ||
		len(result[now.Format(time.DateOnly)]) != 51 || result[now.Format(time.DateOnly)]["_other"].Views != 1 {
		t.Fatalf("unexpected analytics retention: %s %v", stored, err)
	}
}
