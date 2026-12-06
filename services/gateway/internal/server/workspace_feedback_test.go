package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"sync/atomic"
	"testing"
)

func TestWorkspaceFeedbackEmailReceipt(t *testing.T) {
	for _, tc := range []struct {
		name, optIn, verified, status string
		providerStatus, expectedSends int32
	}{
		{"opt out", "", "true", "", 200, 0},
		{"opt in", `,"emailReceipt":true`, `"true"`, "accepted", 200, 1},
		{"unverified", `,"emailReceipt":true`, "false", "failed", 200, 0},
		{"provider failure", `,"emailReceipt":true`, "true", "failed", 503, 1},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w, _ := testWorker(t)
			const token = "Bearer fixture-token"
			var lookups, sends atomic.Int32
			service := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
				switch r.URL.Path {
				case "/api/me":
					_, _ = rw.Write([]byte(`{"actorId":"cognito:pool:member"}`))
				case "/oauth2/userInfo":
					lookups.Add(1)
					if r.Header.Get("Authorization") != token {
						t.Error("missing user token")
					}
					_, _ = rw.Write([]byte(`{"sub":"member","email":"member@example.com","email_verified":` + tc.verified + `}`))
				case "/emails":
					sends.Add(1)
					var msg waitlistMessage
					if err := json.NewDecoder(r.Body).Decode(&msg); err != nil || len(msg.To) != 1 ||
						msg.To[0] != "member@example.com" || strings.Contains(msg.Text, "Private feedback") {
						t.Error("expected a generic receipt sent to the verified account email")
					}
					data, err := os.ReadFile(filepath.Join(w.root, ".workspace-feedback.json"))
					if err != nil || !strings.Contains(string(data), "Private feedback") || strings.Contains(string(data), "member@example.com") {
						t.Error("feedback must be saved before email and not retain the address")
					}
					rw.WriteHeader(int(tc.providerStatus))
					_, _ = rw.Write([]byte(`{"id":"fixture"}`))
				default:
					http.NotFound(rw, r)
				}
			}))
			defer service.Close()
			w.coreURL = service.URL
			mailer := resendMailer("fixture", "feedback@example.com")
			mailer.apiURL = service.URL
			w.feedbackReceipts = &feedbackReceiptMailer{mailer: mailer, userInfo: service.URL + "/oauth2/userInfo"}

			r := httptest.NewRequest(http.MethodPost, workspaceFeedbackPath,
				strings.NewReader(`{"topic":"feature","message":"Private feedback"`+tc.optIn+`}`))
			r.Header.Set("Authorization", token)
			rec := httptest.NewRecorder()
			w.ServeHTTP(rec, r)
			var result struct {
				Saved   bool   `json:"saved"`
				Receipt string `json:"emailReceipt"`
			}
			if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil || rec.Code != 201 ||
				!result.Saved || result.Receipt != tc.status || sends.Load() != tc.expectedSends ||
				(tc.optIn == "" && lookups.Load() != 0) || (tc.optIn != "" && lookups.Load() != 1) {
				t.Fatalf("unexpected result: HTTP %d, body %s, lookups %d, sends %d", rec.Code, rec.Body, lookups.Load(), sends.Load())
			}
		})
	}
}
func TestWorkspaceFeedbackStoresResponsesForPlatformOwner(t *testing.T) {
	w, core := testWorker(t)
	gateway, err := newGateway(core.URL, t.TempDir(), nil, w)
	if err != nil {
		t.Fatal(err)
	}
	request := func(method, token, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, workspaceFeedbackPath, strings.NewReader(body))
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		rec := httptest.NewRecorder()
		gateway.ServeHTTP(rec, r)
		return rec
	}
	message := `{"topic":"feature","message":"  Add a calendar block  "}`
	for _, tc := range []struct {
		method, token, body string
		want                int
	}{
		{"POST", "", message, 401},
		{"GET", "", "", 401},
		{"GET", "other", "", 403},
		{"POST", "other", `{"topic":"issue","message":"   "}`, 400},
		{"POST", "other", `{"topic":"feature","message":"text","actorId":"owner"}`, 400},
		{"POST", "other", message, 201},
		{"POST", "other", `{"topic":"issue","message":"The builder froze."}`, 201},
		{"POST", "other", `{"topic":"other","message":"Thanks!"}`, 201},
		{"POST", "other", message, 429},
	} {
		if rec := request(tc.method, tc.token, tc.body); rec.Code != tc.want {
			t.Fatalf("%s: got %d, want %d: %s", tc.method, rec.Code, tc.want, rec.Body)
		}
	}
	rec := request("GET", "owner", "")
	var stored []feedbackResponse
	if rec.Code != 200 || rec.Header().Get("Cache-Control") != "no-store" ||
		json.Unmarshal(rec.Body.Bytes(), &stored) != nil || len(stored) != 3 ||
		stored[0].Topic != "other" || stored[1].Topic != "issue" ||
		stored[2].Message != "Add a calendar block" || stored[2].Topic != "feature" ||
		strings.Contains(rec.Body.String(), "actorId") {
		t.Fatalf("unexpected persisted feedback: %d %s", rec.Code, rec.Body)
	}
}
