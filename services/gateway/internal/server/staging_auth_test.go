package server

import (
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/url"
	"strconv"
	"strings"
	"testing"
	"time"
)

func TestStagingAuthConfiguration(t *testing.T) {
	if auth, err := openStagingAuth("", "", ""); auth != nil || err != nil {
		t.Fatalf("unconfigured staging auth: %v %v", auth, err)
	}
	const domain = "https://staging-team.auth.us-west-2.amazoncognito.com"
	auth, err := openStagingAuth(domain, "stagingClient123", "")
	if err != nil || auth.cookieName != "AWSELBAuthSessionCookie" {
		t.Fatalf("default cookie configuration: %v %v", auth, err)
	}
	for _, sample := range []struct{ domain, client, cookie string }{
		{"", "client", ""},
		{domain, "", ""},
		{"http://staging-team.auth.us-west-2.amazoncognito.com", "client", ""},
		{"https://example.test", "client", ""},
		{domain + "/logout", "client", ""},
		{domain + "?redirect=elsewhere", "client", ""},
		{domain, "client&redirect=elsewhere", ""},
		{domain, "client", "cookie; Path=/"},
		{"", "", "custom-cookie"},
	} {
		if _, err := openStagingAuth(sample.domain, sample.client, sample.cookie); err == nil {
			t.Errorf("accepted invalid staging configuration: %+v", sample)
		}
	}
}

func TestStagingLogoutExpiresAllALBShardsAndRedirectsToCognito(t *testing.T) {
	auth, err := openStagingAuth("https://staging-team.auth.us-west-2.amazoncognito.com", "stagingClient123", "team-session")
	if err != nil {
		t.Fatal(err)
	}
	next := http.HandlerFunc(func(http.ResponseWriter, *http.Request) { t.Error("logout reached the application") })
	server := httptest.NewTLSServer(withStagingAuth(next, auth))
	defer server.Close()
	origin, err := url.Parse(server.URL)
	if err != nil {
		t.Fatal(err)
	}
	jar, err := cookiejar.New(nil)
	if err != nil {
		t.Fatal(err)
	}
	existing := []*http.Cookie{{Name: "unrelated", Value: "keep", Path: "/", Secure: true}}
	for _, name := range []string{"team-session", "team-session-0", "team-session-1", "team-session-2", "team-session-3"} {
		existing = append(existing, &http.Cookie{Name: name, Value: "existing-session", Path: "/", Secure: true, HttpOnly: true})
	}
	jar.SetCookies(origin, existing)
	client := server.Client()
	client.Jar = jar
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	req, err := http.NewRequest(http.MethodPost, server.URL+stagingLogoutPath+"?next=https://elsewhere.test", nil)
	if err != nil {
		t.Fatal(err)
	}
	req.Host = "staging.trymachi.com"
	req.Header.Set("Origin", stagingOrigin)
	response, err := client.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusSeeOther {
		t.Fatalf("logout returned %d", response.StatusCode)
	}
	target, err := url.Parse(response.Header.Get("Location"))
	if err != nil || target.Scheme != "https" || target.Host != "staging-team.auth.us-west-2.amazoncognito.com" ||
		target.Path != "/logout" || target.Query().Get("client_id") != "stagingClient123" ||
		target.Query().Get("logout_uri") != stagingOrigin+"/" || len(target.Query()) != 2 {
		t.Fatalf("incorrect Cognito logout redirect: %v %v", target, err)
	}
	cookies := response.Cookies()
	if len(cookies) != 5 {
		t.Fatalf("expected the base cookie and four shards, got %d", len(cookies))
	}
	for index, cookie := range cookies {
		expected := "team-session"
		if index > 0 {
			expected += "-" + strconv.Itoa(index-1)
		}
		if cookie.Name != expected || cookie.Value != "" || cookie.MaxAge != -1 || !cookie.Expires.Before(time.Now()) ||
			cookie.Path != "/" || cookie.Domain != "" || !cookie.Secure || !cookie.HttpOnly {
			t.Errorf("incorrect cookie expiration: %+v", cookie)
		}
	}
	remaining := jar.Cookies(origin)
	if len(remaining) != 1 || remaining[0].Name != "unrelated" || remaining[0].Value != "keep" {
		t.Fatalf("logout did not remove only the ALB session cookies: %+v", remaining)
	}
	if !strings.Contains(response.Header.Get("Cache-Control"), "no-store") {
		t.Fatal("logout redirect may be cached")
	}
}

func TestStagingLogoutRejectsUnsafeRequestsAndLeavesOtherRoutesAlone(t *testing.T) {
	auth, err := openStagingAuth("https://staging-team.auth.us-west-2.amazoncognito.com", "client", "")
	if err != nil {
		t.Fatal(err)
	}
	next := http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusUnauthorized) })
	for _, sample := range []struct {
		name, method, target, origin, forwarded string
		auth                                    *stagingAuth
		status                                  int
	}{
		{"disabled", "POST", stagingOrigin + stagingLogoutPath, stagingOrigin, "", nil, 404},
		{"crawler", "GET", stagingOrigin + stagingLogoutPath, stagingOrigin, "", auth, 405},
		{"missing origin", "POST", stagingOrigin + stagingLogoutPath, "", "", auth, 403},
		{"foreign origin", "POST", stagingOrigin + stagingLogoutPath, "https://elsewhere.test", "", auth, 403},
		{"production host", "POST", "https://trymachi.com" + stagingLogoutPath, stagingOrigin, "", auth, 403},
		{"insecure request", "POST", "http://staging.trymachi.com" + stagingLogoutPath, stagingOrigin, "", auth, 403},
		{"ALB forwarding", "POST", "http://staging.trymachi.com" + stagingLogoutPath, stagingOrigin, "https", auth, 303},
		{"other route", "GET", stagingOrigin + "/api/me", "", "", auth, 401},
	} {
		t.Run(sample.name, func(t *testing.T) {
			req := httptest.NewRequest(sample.method, sample.target, nil)
			req.Header.Set("Origin", sample.origin)
			req.Header.Set("X-Forwarded-Proto", sample.forwarded)
			rec := httptest.NewRecorder()
			withStagingAuth(next, sample.auth).ServeHTTP(rec, req)
			if rec.Code != sample.status {
				t.Fatalf("want %d, got %d: %s", sample.status, rec.Code, rec.Body)
			}
			if sample.status != http.StatusSeeOther && len(rec.Result().Cookies()) != 0 {
				t.Fatal("rejected request changed authentication cookies")
			}
		})
	}
}
