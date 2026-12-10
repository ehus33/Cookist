package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestDraftPreviewLifecycleThroughGateway(t *testing.T) {
	w, _ := testWorker(t)
	w.publicOrigin = "https://portal.example"
	gateway, err := newGateway(w.coreURL, t.TempDir(), nil, w)
	if err != nil {
		t.Fatal(err)
	}
	request := func(method, path, body, actor string) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if actor != "" {
			r.Header.Set("Authorization", "Bearer "+actor)
		}
		gateway.ServeHTTP(rec, r)
		return rec
	}
	req := deploymentRequest{Template: "builder", Style: "warm", Name: "Unpublished",
		Blocks: []pageBlock{
			{ID: "text", Type: "heading", Text: "<script>Draft copy</script>", Align: "left", Size: "medium"},
			{ID: "form", Type: "contact", Text: "Contact us", Align: "left", Size: "medium"},
			{ID: "button", Type: "button", Text: "Shop", URL: "https://button.example", Align: "left", Size: "medium"},
			{ID: "catalog", Type: "products", Align: "left", Size: "medium"},
			{ID: "image", Type: "image", URL: "javascript:alert(1)", Align: "left", Size: "medium"},
		}, DraftProducts: []builderProductDraft{{Name: "Preview product", Price: "19.", PaymentLink: "https://buy.stripe.com/example"}}}
	body := func() string {
		data, err := json.Marshal(req)
		if err != nil {
			t.Fatal(err)
		}
		return string(data)
	}
	if rec := request(http.MethodPut, draftPreviewRoute, body(), ""); rec.Code != 401 {
		t.Fatalf("anonymous preview creation: %d", rec.Code)
	}
	create := func() string {
		t.Helper()
		rec := request(http.MethodPut, draftPreviewRoute, body(), "owner")
		var result struct {
			URL       string    `json:"url"`
			ExpiresAt time.Time `json:"expiresAt"`
		}
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &result) != nil ||
			!strings.HasPrefix(result.URL, w.publicOrigin+draftPreviewPath) ||
			time.Until(result.ExpiresAt) < 23*time.Hour+59*time.Minute || time.Until(result.ExpiresAt) > draftPreviewTTL {
			t.Fatalf("invalid preview response: %d %s", rec.Code, rec.Body)
		}
		return strings.TrimPrefix(result.URL, w.publicOrigin)
	}
	first := create()
	rec := request(http.MethodGet, first, "", "")
	if rec.Code != 200 || rec.Header().Get("Cache-Control") != "no-store" || rec.Header().Get("Referrer-Policy") != "no-referrer" ||
		!strings.Contains(rec.Header().Get("X-Robots-Tag"), "noindex") || !strings.Contains(rec.Header().Get("Content-Security-Policy"), "form-action 'none'") {
		t.Fatalf("missing anonymous preview protections: %d %v", rec.Code, rec.Header())
	}
	for _, want := range []string{"Draft preview", `site-style-warm`, "&lt;script&gt;Draft copy&lt;/script&gt;", `<fieldset class="lead-form" disabled>`, "Preview product", "Image preview unavailable"} {
		if !strings.Contains(rec.Body.String(), want) {
			t.Errorf("preview missing %q", want)
		}
	}
	for _, blocked := range []string{"<script", "<form ", "https://button.example", "https://buy.stripe.com", "javascript:alert"} {
		if strings.Contains(rec.Body.String(), blocked) {
			t.Errorf("preview contains functional content %q", blocked)
		}
	}
	if rec := request(http.MethodHead, first, "", ""); rec.Code != 200 || rec.Body.Len() != 0 {
		t.Fatalf("preview HEAD: %d, %d body bytes", rec.Code, rec.Body.Len())
	}
	if rec := request(http.MethodPost, first, "", ""); rec.Code != 405 {
		t.Fatalf("preview POST: %d", rec.Code)
	}
	if rec := request(http.MethodGet, "/api/builder-draft", "", "owner"); rec.Code != 200 || !strings.Contains(rec.Body.String(), `"draft":null`) {
		t.Fatalf("sharing unexpectedly saved a private draft: %d %s", rec.Code, rec.Body)
	}
	req.Blocks[0].Text = "Replacement"
	second := create()
	if rec := request(http.MethodGet, first, "", ""); rec.Code != 404 || rec.Header().Get("Cache-Control") != "no-store" {
		t.Fatalf("superseded preview: %d", rec.Code)
	}
	if rec := request(http.MethodGet, second, "", ""); rec.Code != 200 || !strings.Contains(rec.Body.String(), "Replacement") {
		t.Fatalf("replacement preview: %d", rec.Code)
	}
	owner, _, _ := strings.Cut(strings.TrimPrefix(second, draftPreviewPath), "/")
	filename := w.draftPreviewFile(owner)
	data, err := os.ReadFile(filename)
	var saved draftPreview
	if err != nil || json.Unmarshal(data, &saved) != nil {
		t.Fatalf("read persisted preview: %v", err)
	}
	saved.ExpiresAt = time.Now().Add(-time.Minute)
	expired, err := json.Marshal(saved)
	if err != nil {
		t.Fatal(err)
	}
	if err := atomicBuilderFile(filename, expired); err != nil {
		t.Fatal(err)
	}
	if rec := request(http.MethodGet, second, "", ""); rec.Code != 404 {
		t.Fatalf("expired preview: %d", rec.Code)
	}
	third := create()
	if rec := request(http.MethodDelete, draftPreviewRoute, "", "owner"); rec.Code != 200 {
		t.Fatalf("revoke: %d", rec.Code)
	}
	if rec := request(http.MethodGet, third, "", ""); rec.Code != 404 {
		t.Fatalf("revoked preview: %d", rec.Code)
	}
}
