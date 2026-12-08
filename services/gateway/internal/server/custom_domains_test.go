package server

import (
	"context"
	"encoding/json"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"path/filepath"
	"strings"
	"testing"
)

type fixtureDomainDNS struct {
	txt   []string
	cname string
	err   error
}

func (d *fixtureDomainDNS) LookupTXT(_ context.Context, name string) ([]string, error) {
	if name == "_cookist.www.example.com." {
		return d.txt, d.err
	}
	return nil, nil
}

func (d *fixtureDomainDNS) LookupCNAME(_ context.Context, name string) (string, error) {
	if name == "www.example.com." {
		return d.cname, d.err
	}
	return "", nil
}

func TestCustomDomainSetup(t *testing.T) {
	w, _ := testWorker(t)
	d := leadFixture(t, w)
	endpoint := "/api/deployments/" + d.ID + "/domain"
	gateway, err := newGateway(w.coreURL, t.TempDir(), nil, w)
	if err != nil {
		t.Fatal(err)
	}
	request := func(method, body string, status int) map[string]string {
		t.Helper()
		r := httptest.NewRequest(method, endpoint, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer owner")
		res := httptest.NewRecorder()
		gateway.ServeHTTP(res, r)
		if res.Code != status {
			t.Fatalf("%s: got %d, want %d: %s", method, res.Code, status, res.Body)
		}
		var data map[string]string
		if status == http.StatusOK && json.Unmarshal(res.Body.Bytes(), &data) != nil {
			t.Fatal("invalid domain response")
		}
		return data
	}
	request(http.MethodGet, "", 404)
	w.customDomains = true
	if data := request(http.MethodGet, "", 200); data["status"] != "not_configured" {
		t.Fatalf("unexpected initial state: %v", data)
	}
	for _, invalid := range []string{"https://www.example.com", "www.example.com/path", "example.com", "127.0.0.1", "www.cloudfront.net"} {
		body, _ := json.Marshal(map[string]string{"hostname": invalid})
		request(http.MethodPut, string(body), 400)
	}
	other := httptest.NewRecorder()
	w.customDomainRoute(other, httptest.NewRequest(http.MethodGet, endpoint, nil), deploymentAccess{
		Role: "customer_admin", CanCreate: true, TenantID: "different",
	})
	if other.Code != 404 {
		t.Fatalf("cross-tenant status = %d", other.Code)
	}
	created := request(http.MethodPut, `{"hostname":" WWW.Example.com "}`, 200)
	if created["txtName"] != "_cookist.www.example.com" || !domainToken.MatchString(created["txtValue"]) ||
		created["cnameTarget"] != strings.TrimPrefix(d.URL, "https://") {
		t.Fatalf("invalid instructions: %v", created)
	}
	if retry := request(http.MethodPut, `{"hostname":"www.example.com"}`, 200); retry["txtValue"] != created["txtValue"] {
		t.Fatal("retry replaced the ownership challenge")
	}
	request(http.MethodPut, `{"hostname":"other.example.com"}`, 409)

	dns := &fixtureDomainDNS{}
	w.domainResolver = dns
	httpsIssue := "certificate_unverified"
	probes := 0
	w.domainHTTPSProbe = func(_ context.Context, host, target string) string {
		probes++
		if host != "www.example.com" || target != d.URL {
			t.Fatalf("unexpected HTTPS target %q via %q", host, target)
		}
		return httpsIssue
	}
	assertStatus := func(status, issue string) {
		t.Helper()
		if data := request(http.MethodGet, "", 200); data["status"] != status || data["issue"] != issue || data["checkedAt"] == "" {
			t.Fatalf("status = %v, want %s / %s with a check timestamp", data, status, issue)
		}
	}
	assertStatus("awaiting_verification", "txt_missing")
	dns.err = &net.DNSError{IsNotFound: true}
	assertStatus("awaiting_verification", "txt_missing")
	dns.err = &net.DNSError{IsTimeout: true}
	assertStatus("awaiting_verification", "dns_unavailable")
	dns.err = nil
	dns.txt = []string{"wrong-token"}
	assertStatus("awaiting_verification", "txt_mismatch")
	dns.txt, dns.cname = []string{created["txtValue"]}, "www.example.com."
	assertStatus("awaiting_dns", "cname_missing")
	dns.txt, dns.cname = []string{created["txtValue"]}, "wrong.cloudfront.net."
	assertStatus("awaiting_dns", "cname_mismatch")
	if probes != 0 {
		t.Fatal("HTTPS attempted without DNS verification")
	}
	dns.cname = created["cnameTarget"] + "."
	assertStatus("awaiting_https", "certificate_unverified")
	httpsIssue = "cloudfront_not_ready"
	assertStatus("awaiting_https", "cloudfront_not_ready")
	httpsIssue = ""
	assertStatus("live", "")

	values := url.Values{"name": {"Visitor"}, "email": {"visitor@example.com"}, "message": {"Hello"}, "consent": {"yes"}}
	if res := sendLead(w, d, "contact", "https://www.example.com", values); res.Code != 201 {
		t.Fatalf("custom origin submission: %d %s", res.Code, res.Body)
	}
	dns.txt = nil
	assertStatus("awaiting_verification", "txt_missing")
	if res := sendLead(w, d, "contact", "https://www.example.com", values); res.Code != 403 {
		t.Fatalf("unverified custom origin submission: %d", res.Code)
	}
	if res := sendLead(w, d, "contact", d.URL, values); res.Code != 201 {
		t.Fatalf("canonical site stopped accepting forms: %d %s", res.Code, res.Body)
	}
	saved, err := readDeployment(filepath.Join(w.root, d.ID), d.ID)
	if err != nil || saved.URL != d.URL {
		t.Fatalf("canonical deployment URL changed: %v, %v", saved, err)
	}
}
