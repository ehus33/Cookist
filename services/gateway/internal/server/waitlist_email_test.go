package server

import (
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
)

func TestWaitlistEmailOptInConfirmationUnsubscribeAndOneTimeLaunch(t *testing.T) {
	w, core := testWorker(t)
	d := leadFixture(t, w)
	var sent []waitlistMessage
	var batchCalls int
	provider := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer test-key" || r.Header.Get("Idempotency-Key") == "" {
			t.Error("missing provider authentication or idempotency")
		}
		if r.URL.Path == "/emails/batch" {
			batchCalls++
			var batch []waitlistMessage
			if err := json.NewDecoder(r.Body).Decode(&batch); err != nil {
				t.Error(err)
			}
			sent = append(sent, batch...)
			fmt.Fprint(rw, `{"data":[{"id":"launch"}]}`)
			return
		}
		var message waitlistMessage
		if err := json.NewDecoder(r.Body).Decode(&message); err != nil {
			t.Error(err)
		}
		sent = append(sent, message)
		fmt.Fprint(rw, `{"id":"message"}`)
	}))
	defer provider.Close()
	m := &waitlistMailer{key: "test-key", from: "sender@example.test", testTo: "operator@example.test",
		address: "Example test address", origin: "https://portal.example", apiURL: provider.URL, secret: make([]byte, 32), client: provider.Client(),
		sites: map[string]bool{d.ID: true}}
	w.waitlistEmail = m
	design := deploymentRequest{Name: d.Name, Region: d.Region, Template: "builder", FormOrigin: m.origin,
		WaitlistEmail: true, Blocks: []pageBlock{{ID: "waitlist", Type: "waitlist", Text: "Join us", Align: "left", Size: "medium"}}}
	page, err := terraformVariables(design, "123456789012", d.ID)
	var variables map[string]string
	if err != nil || json.Unmarshal(page, &variables) != nil ||
		!strings.Contains(variables["page_html"], `name="launch_email" value="yes"`) {
		t.Fatal("configured waitlist page did not render the optional checkbox")
	}
	gateway, err := newGateway(core.URL, t.TempDir(), nil, w)
	if err != nil {
		t.Fatal(err)
	}

	t.Run("unconfirmed launch cannot be resent", func(t *testing.T) {
		w, _ := testWorker(t)
		d := leadFixture(t, w)
		var attempted bool
		provider := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
			if r.URL.Path == "/emails/batch" {
				attempted = true
				rw.WriteHeader(http.StatusBadGateway)
				return
			}
			fmt.Fprint(rw, `{"id":"welcome"}`)
		}))
		defer provider.Close()
		m := &waitlistMailer{key: "test-key", from: "sender@example.test", origin: "https://portal.example",
			apiURL: provider.URL, secret: make([]byte, 32), client: provider.Client(), sites: map[string]bool{d.ID: true}}
		w.waitlistEmail = m
		email := "subscriber@example.test"
		if got := sendLead(w, d, "waitlist", d.URL, url.Values{"name": {"Visitor"}, "email": {email}, "consent": {"yes"}, "launch_email": {"yes"}}); got.Code != 201 {
			t.Fatalf("signup failed: %s", got.Body)
		}
		token := m.token(d.ID, email)
		rec := httptest.NewRecorder()
		w.waitlistEmailAction(rec, httptest.NewRequest("POST", "/forms/"+d.ID+"/email/"+token+"/confirm", nil), []string{d.ID, "email", token, "confirm"})
		if rec.Code != 200 {
			t.Fatalf("confirmation failed: %s", rec.Body)
		}
		for _, status := range []int{502, 409} {
			req := httptest.NewRequest("POST", "/api/deployments/"+d.ID+"/submissions/email", strings.NewReader(`{"action":"launch","recipients":1}`))
			req.Header.Set("Authorization", "Bearer owner")
			rec = httptest.NewRecorder()
			w.ServeHTTP(rec, req)
			if rec.Code != status {
				t.Fatalf("expected %d, got %d: %s", status, rec.Code, rec.Body)
			}
		}
		state, err := readWaitlistEmail(filepath.Join(w.root, d.ID))
		if err != nil || !attempted || state.Launch != "unconfirmed" {
			t.Fatalf("unconfirmed send was not recorded: %#v %v", state, err)
		}
	})
	portal := "/api/deployments/" + d.ID + "/submissions/email"
	call := func(method, path, body string, handler http.Handler, authorized bool) *httptest.ResponseRecorder {
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		if authorized {
			req.Header.Set("Authorization", "Bearer owner")
		}
		rec := httptest.NewRecorder()
		handler.ServeHTTP(rec, req)
		return rec
	}
	expect := func(rec *httptest.ResponseRecorder, status int, fragment string) {
		t.Helper()
		if rec.Code != status || !strings.Contains(rec.Body.String(), fragment) {
			t.Fatalf("want %d with %q, got %d: %s", status, fragment, rec.Code, rec.Body)
		}
	}
	optIn := func(email string, enabled bool) {
		t.Helper()
		values := url.Values{"name": {"Visitor"}, "email": {email}, "consent": {"yes"}}
		if enabled {
			values.Set("launch_email", "yes")
		}
		expect(sendLead(w, d, "waitlist", d.URL, values), 201, "Your submission was saved")
	}
	optIn("no@example.test", false)
	if len(sent) != 0 {
		t.Fatal("sent mail without consent")
	}
	optIn("yes@example.test", true)
	optIn("YES@example.test", true)
	optIn("leave@example.test", true)
	optIn("pending@example.test", true)
	if len(sent) != 3 || len(sent[0].To) != 1 || sent[0].To[0] != "yes@example.test" ||
		!strings.Contains(sent[0].Text, m.token(d.ID, "yes@example.test")+"/confirm") {
		t.Fatalf("unexpected confirmation sends: %#v", sent)
	}
	action := func(email, name string) string {
		return "/forms/" + d.ID + "/email/" + m.token(d.ID, email) + "/" + name
	}
	expect(call("GET", action("yes@example.test", "confirm"), "", gateway, false), 200, "Confirm launch updates")
	expect(call("GET", portal, "", w, false), 401, "")
	expect(call("GET", portal, "", w, true), 200, `"recipients":0`)
	expect(call("POST", action("yes@example.test", "confirm"), "", gateway, false), 200, "Your launch updates are confirmed")
	expect(call("POST", action("leave@example.test", "confirm"), "", gateway, false), 200, "Your launch updates are confirmed")
	expect(call("GET", action("leave@example.test", "unsubscribe"), "", gateway, false), 200, "Unsubscribe from launch updates")
	expect(call("GET", portal, "", w, true), 200, `"recipients":2`)
	expect(call("POST", action("leave@example.test", "unsubscribe"), "List-Unsubscribe=One-Click", gateway, false), 200, "You are unsubscribed")
	expect(call("POST", action("leave@example.test", "confirm"), "", gateway, false), 200, "You are unsubscribed")
	expect(call("POST", portal, `{"action":"test"}`, w, true), 200, `"enabled":true`)
	if got := sent[3]; got.To[0] != m.testTo || !strings.HasPrefix(got.Subject, "[Test]") {
		t.Fatalf("wrong test destination: %#v", got)
	}
	expect(call("POST", portal, `{"action":"launch","recipients":2}`, w, true), 409, "recipient count changed")
	expect(call("POST", portal, `{"action":"launch","recipients":1}`, w, true), 200, `"launch":"accepted"`)
	expect(call("POST", portal, `{"action":"launch","recipients":1}`, w, true), 409, "already attempted")
	if batchCalls != 1 || len(sent) != 5 || sent[4].To[0] != "yes@example.test" ||
		!strings.Contains(sent[4].Headers["List-Unsubscribe"], action("yes@example.test", "unsubscribe")) {
		t.Fatalf("launch sent to the wrong audience or was duplicated: %#v", sent)
	}
	state, err := readWaitlistEmail(filepath.Join(w.root, d.ID))
	if err != nil || state.Launch != "accepted" || state.Subscribers[m.token(d.ID, "leave@example.test")].Status != "unsubscribed" {
		t.Fatalf("email state did not persist: %#v %v", state, err)
	}
}
