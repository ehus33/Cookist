package server

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"mime"
	"net"
	"net/http"
	"net/mail"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"time"
)

const launchWaitlistPath = "/api/launch-waitlist"

type launchWaitlist struct {
	root, origin string
	mu           sync.Mutex
	entries      int
	rate         submissionRate
	mailer       *waitlistMailer
}

func configureLaunchWaitlistMail(w *launchWaitlist) error {
	key, from := os.Getenv("COOKIST_LAUNCH_WAITLIST_RESEND_API_KEY"), os.Getenv("COOKIST_LAUNCH_WAITLIST_FROM")
	if key == "" && from == "" {
		return nil
	}
	if w == nil || !validFormOrigin(w.origin) || key == "" || !bareEmail(from) {
		return errors.New("launch waitlist confirmation email requires waitlist storage, an HTTPS public origin, a Resend API key, and a verified sender address")
	}
	w.mailer = resendMailer(key, from)
	return nil
}

func openLaunchWaitlist(root, origin, listenHost string) (*launchWaitlist, error) {
	if root == "" {
		return nil, nil
	}
	if !filepath.IsAbs(root) || (!validFormOrigin(origin) && !validLocalWaitlistOrigin(origin, listenHost)) {
		return nil, errors.New("launch waitlist requires an absolute private storage directory and an HTTPS origin (HTTP is allowed only on loopback)")
	}
	if err := os.MkdirAll(root, 0700); err != nil {
		return nil, err
	}
	files, err := os.ReadDir(root)
	if err != nil {
		return nil, err
	}
	w := &launchWaitlist{root: root, origin: origin}
	for _, file := range files {
		key, ok := strings.CutSuffix(file.Name(), ".json")
		if ok && emailTokenPattern.MatchString(key) && file.Type().IsRegular() {
			w.entries++
		}
	}
	return w, nil
}

func validLocalWaitlistOrigin(origin, listenHost string) bool {
	if ip := net.ParseIP(listenHost); ip == nil || !ip.IsLoopback() {
		return false
	}
	if !strings.HasPrefix(origin, "http://") || !validFormOrigin("https://"+strings.TrimPrefix(origin, "http://")) {
		return false
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	ip := net.ParseIP(u.Hostname())
	return u.Hostname() == "localhost" || (ip != nil && ip.IsLoopback())
}

func withLaunchWaitlist(next http.Handler, waitlist *launchWaitlist) http.Handler {
	return http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		if r.URL.Path != launchWaitlistPath {
			next.ServeHTTP(rw, r)
			return
		}
		rw.Header().Set("Cache-Control", "no-store")
		rw.Header().Set("X-Content-Type-Options", "nosniff")
		if r.Method == http.MethodGet {
			rw.Header().Set("Content-Type", "application/json")
			_ = json.NewEncoder(rw).Encode(map[string]bool{
				"available": waitlist != nil && waitlist.origin == r.URL.Query().Get("origin"),
			})
			return
		}
		if r.Method != http.MethodPost {
			rw.Header().Set("Allow", "GET, POST")
			jsonError(rw, 405, "method_not_allowed", "Use GET to check availability or POST to join the waitlist.")
			return
		}
		if waitlist == nil {
			jsonError(rw, 503, "waitlist_unavailable", "The launch waitlist is not available right now.")
			return
		}
		waitlist.join(rw, r)
	})
}

func (w *launchWaitlist) join(rw http.ResponseWriter, r *http.Request) {
	if r.Header.Get("Origin") != w.origin {
		jsonError(rw, 403, "origin_not_allowed", "Join the waitlist from the Roolinx countdown page.")
		return
	}
	contentType, _, err := mime.ParseMediaType(r.Header.Get("Content-Type"))
	if err != nil || contentType != "application/json" || r.URL.RawQuery != "" {
		jsonError(rw, 400, "invalid_request", "Submit an email address and consent using the waitlist form.")
		return
	}
	var input struct {
		Email   string `json:"email"`
		Consent bool   `json:"consent"`
	}
	r.Body = http.MaxBytesReader(rw, r.Body, 1024)
	decoder := json.NewDecoder(r.Body)
	decoder.DisallowUnknownFields()
	if err := decoder.Decode(&input); err != nil || decoder.Decode(new(any)) != io.EOF {
		jsonError(rw, 400, "invalid_request", "Submit an email address and consent using the waitlist form.")
		return
	}
	email := strings.TrimSpace(input.Email)
	if !input.Consent || !bareEmail(email) {
		jsonError(rw, 400, "invalid_request", "Enter a valid email address and confirm your age and consent.")
		return
	}
	created, key := w.saveSignup(rw, email)
	if key == "" {
		return
	}
	if created && w.mailer != nil {
		message := waitlistMessage{
			From: (&mail.Address{Name: "Roolinx", Address: w.mailer.from}).String(), To: []string{email},
			Subject: "You're on the Roolinx waitlist",
			Text: "Thanks for joining the Roolinx launch waitlist. No account is required, and this email is not an account verification code.\n\n" +
				"If you didn't request this or want to leave the waitlist, email hello@trymachi.com.",
		}
		if err := w.mailer.send([]waitlistMessage{message}, false, "roolinx-waitlist-"+key); err != nil {
			log.Printf("countdown waitlist confirmation not accepted: %v", err)
		}
	}
	rw.Header().Set("Content-Type", "application/json")
	_ = json.NewEncoder(rw).Encode(map[string]bool{"joined": true, "confirmationEmailEnabled": w.mailer != nil})
}

// Return an empty key only when an error response was written.
func (w *launchWaitlist) saveSignup(rw http.ResponseWriter, email string) (bool, string) {
	w.mu.Lock()
	defer w.mu.Unlock()
	now := time.Now().UTC()
	if now.Sub(w.rate.Started) >= time.Minute {
		w.rate = submissionRate{Started: now}
	}
	if w.rate.Count >= 60 {
		rw.Header().Set("Retry-After", "60")
		jsonError(rw, 429, "rate_limited", "The waitlist is busy. Please try again in a minute.")
		return false, ""
	}
	w.rate.Count++
	digest := sha256.Sum256([]byte(strings.ToLower(email)))
	key := hex.EncodeToString(digest[:])
	path := filepath.Join(w.root, key+".json")
	if _, err := os.Stat(path); errors.Is(err, os.ErrNotExist) {
		if w.entries >= 10000 {
			jsonError(rw, 503, "waitlist_full", "The launch waitlist is full.")
			return false, ""
		}
		data, err := json.Marshal(struct {
			Email     string    `json:"email"`
			Consent   bool      `json:"ageAndLaunchEmailConsent"`
			CreatedAt time.Time `json:"createdAt"`
		}{email, true, now})
		if err == nil {
			err = atomicBuilderFile(path, data)
		}
		if err != nil {
			launchWaitlistStorageError(rw, err)
			return false, ""
		}
		w.entries++
		return true, key
	} else if err != nil {
		launchWaitlistStorageError(rw, err)
		return false, ""
	}
	return false, key
}

func launchWaitlistStorageError(rw http.ResponseWriter, err error) {
	log.Printf("launch waitlist storage failed: %v", err)
	jsonError(rw, 500, "storage_error", "We couldn't save your waitlist signup. Please try again.")
}
