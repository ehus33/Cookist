package server

import (
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"
)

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
