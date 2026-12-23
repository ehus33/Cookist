package server

import (
	"errors"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"time"
)

const stagingLogoutPath = "/staging/logout"
const stagingOrigin = "https://staging.trymachi.com"

var stagingAuthDomain = regexp.MustCompile(`^https://[a-z0-9-]+\.auth\.[a-z0-9-]+\.amazoncognito\.com$`)
var stagingAuthClient = regexp.MustCompile(`^[A-Za-z0-9]{1,128}$`)
var stagingAuthCookie = regexp.MustCompile(`^[A-Za-z0-9_-]{1,128}$`)

type stagingAuth struct {
	domain, clientID, cookieName string
}

func openStagingAuth(domain, clientID, cookieName string) (*stagingAuth, error) {
	if domain == "" && clientID == "" && cookieName == "" {
		return nil, nil
	}
	if cookieName == "" {
		cookieName = "AWSELBAuthSessionCookie"
	}
	if !stagingAuthDomain.MatchString(domain) || !stagingAuthClient.MatchString(clientID) || !stagingAuthCookie.MatchString(cookieName) {
		return nil, errors.New("staging sign-out requires a Cognito managed-login HTTPS domain, app client ID, and valid ALB session cookie name")
	}
	return &stagingAuth{domain: domain, clientID: clientID, cookieName: cookieName}, nil
}

func withStagingAuth(next http.Handler, auth *stagingAuth) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != stagingLogoutPath {
			next.ServeHTTP(w, r)
			return
		}
		w.Header().Set("Cache-Control", "private, no-store")
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("X-Frame-Options", "DENY")
		if auth == nil {
			jsonError(w, 404, "staging_unavailable", "Staging sign-out is not configured on this server.")
			return
		}
		if r.Method != http.MethodPost {
			w.Header().Set("Allow", "POST")
			jsonError(w, 405, "method_not_allowed", "Use the staging sign-out button.")
			return
		}
		if r.Host != "staging.trymachi.com" || r.Header.Get("Origin") != stagingOrigin ||
			(r.TLS == nil && r.Header.Get("X-Forwarded-Proto") != "https") {
			jsonError(w, 403, "origin_not_allowed", "Sign out from the HTTPS staging site.")
			return
		}
		names := []string{auth.cookieName}
		for shard := 0; shard < 4; shard++ {
			names = append(names, auth.cookieName+"-"+strconv.Itoa(shard))
		}
		for _, name := range names {
			http.SetCookie(w, &http.Cookie{
				Name: name, Value: "", Path: "/", MaxAge: -1, Expires: time.Unix(1, 0),
				Secure: true, HttpOnly: true, SameSite: http.SameSiteLaxMode,
			})
		}
		target := auth.domain + "/logout?" + url.Values{
			"client_id":  {auth.clientID},
			"logout_uri": {stagingOrigin + "/"},
		}.Encode()
		http.Redirect(w, r, target, http.StatusSeeOther)
	})
}
