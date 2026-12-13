package server

import (
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"
)

type previewIdentityTransport struct{}

func (previewIdentityTransport) RoundTrip(r *http.Request) (*http.Response, error) {
	actor := strings.TrimPrefix(r.Header.Get("Authorization"), "Bearer ")
	if r.URL.Path != "/api/me" || (actor != "owner" && actor != "other") {
		return &http.Response{StatusCode: 401, Body: http.NoBody}, nil
	}
	return &http.Response{StatusCode: 200, Body: io.NopCloser(strings.NewReader(fmt.Sprintf(`{"actorId":%q}`, actor)))}, nil
}

func draftPreviewTestGateway(t *testing.T) (*deploymentWorker, http.Handler) {
	t.Helper()
	w := &deploymentWorker{
		coreURL: "http://identity.example", root: t.TempDir(), owner: "owner", publicOrigin: "https://portal.example",
		client: &http.Client{Transport: previewIdentityTransport{}},
	}
	gateway, err := newGateway(w.coreURL, t.TempDir(), []string{"https://editor.example"}, w)
	if err != nil {
		t.Fatal(err)
	}
	return w, gateway
}

func TestDraftPreviewLifecycleThroughGateway(t *testing.T) {
	w, gateway := draftPreviewTestGateway(t)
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
	if rec := request(http.MethodGet, first+"?download=1", "", ""); rec.Code != 404 {
		t.Fatalf("ordinary preview download: %d", rec.Code)
	}
	if rec := request(http.MethodGet, draftPreviewRoute, "", "owner"); rec.Code != 409 || !strings.Contains(rec.Body.String(), "review_not_enabled") {
		t.Fatalf("ordinary preview feedback: %d %s", rec.Code, rec.Body)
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

func TestDraftPreviewClientReviewThroughGateway(t *testing.T) {
	w, gateway := draftPreviewTestGateway(t)
	w.previewOrigin = "https://review.example:8443"
	request := func(method, path, body, actor, origin, contentType string) *httptest.ResponseRecorder {
		t.Helper()
		if !strings.HasPrefix(path, "https://") {
			path = w.publicOrigin + path
		}
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		if actor != "" {
			r.Header.Set("Authorization", "Bearer "+actor)
		}
		if origin != "" {
			r.Header.Set("Origin", origin)
		}
		if contentType != "" {
			r.Header.Set("Content-Type", contentType)
		}
		rec := httptest.NewRecorder()
		gateway.ServeHTTP(rec, r)
		return rec
	}
	ownerRequest := func(method, path, body string) *httptest.ResponseRecorder {
		return request(method, path, body, "owner", "https://editor.example", "application/json")
	}
	publicGet := func(path string) *httptest.ResponseRecorder {
		return request(http.MethodGet, path, "", "", "", "")
	}
	expects := func(rec *httptest.ResponseRecorder, status int, contains string) {
		t.Helper()
		if rec.Code != status || !strings.Contains(rec.Body.String(), contains) {
			t.Fatalf("want %d with %q, got %d %s", status, contains, rec.Code, rec.Body)
		}
	}
	owner := builderDraftOwner(deploymentAccess{ActorID: "owner", TenantID: "owner"})
	makeBlock := func(id, kind, text, dest, alt string) pageBlock {
		return pageBlock{ID: id, Type: kind, Text: text, URL: dest, Alt: alt, Align: "left", Size: "medium"}
	}
	req := deploymentRequest{
		Name: "Client draft", Style: "warm", Template: "builder", BusinessName: "PRIVATE BUSINESS",
		BillingSiteID: "0123456789abcdef0123456789abcdef",
		Products:      []deploymentProduct{{Name: "PRIVATE PRODUCT", PriceCents: 500, PaymentLink: "https://buy.stripe.com/product"}},
		DraftProducts: []builderProductDraft{{Name: "Draft product", Price: "29", PaymentLink: "https://buy.stripe.com/draft"}},
		Blocks: []pageBlock{
			makeBlock("original-id", "heading", "Frozen preview", "https://private.example/not-used", ""),
			makeBlock("lead", "contact", "Contact", "", ""),
			makeBlock("store", "products", "PRIVATE STORE METADATA", "", ""),
			makeBlock("button", "button", "Checkout", "https://checkout.example/private-payment", ""),
			makeBlock("image", "image", "PRIVATE IMAGE METADATA", "https://images.example/logo.png", "Logo"),
			makeBlock("signed", "image", "", "https://images.example/logo.png?signature=PRIVATE", "Signed"),
			makeBlock("unsafe", "image", "", "javascript:alert(1)", "Unsafe"),
			makeBlock("billing", "image", "", "https://buy.stripe.com/checkout", "Billing"),
		},
	}
	body, err := json.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	for _, invalid := range []string{"?", "?review=0", "?extra=1", "?review=1&review=1", "?r%65view=1", "?review=1&"} {
		expects(ownerRequest(http.MethodPut, draftPreviewRoute+invalid, string(body)), 400, "invalid_preview_query")
	}
	expects(ownerRequest(http.MethodGet, draftPreviewRoute, ""), 404, "preview_not_found")
	expects(request(http.MethodGet, draftPreviewRoute, "", "", "", ""), 401, "unauthorized")
	create := func() string {
		t.Helper()
		rec := ownerRequest(http.MethodPut, draftPreviewRoute+"?review=1", string(body))
		expects(rec, 200, `"expiresAt"`)
		var result struct{ URL string }
		if json.Unmarshal(rec.Body.Bytes(), &result) != nil || !strings.HasPrefix(result.URL, w.previewOrigin+draftPreviewPath) {
			t.Fatalf("invalid review response: %s", rec.Body)
		}
		return result.URL
	}
	link := create()
	expects(ownerRequest(http.MethodGet, draftPreviewRoute, ""), 200, `{"comments":[],"approved":false}`)
	expects(request(http.MethodGet, draftPreviewRoute, "", "other", "", ""), 404, "preview_not_found")
	page := publicGet(link)
	expects(page, 200, `href="?download=1" download`)
	expects(page, 200, `<fieldset class="lead-form" disabled>`)
	csp := page.Header().Get("Content-Security-Policy")
	if !strings.Contains(csp, "sandbox allow-forms allow-downloads; default-src 'none'") ||
		!strings.Contains(csp, "form-action "+w.previewOrigin+draftPreviewPath) ||
		strings.Contains(csp, "allow-scripts") || strings.Contains(csp, "allow-same-origin") || page.Header().Get("Referrer-Policy") != "no-referrer" {
		t.Fatalf("unexpected review policy: %s", csp)
	}
	noncePattern := regexp.MustCompile(`name="nonce" value="([a-f0-9]{64})"`)
	match := noncePattern.FindStringSubmatch(page.Body.String())
	if len(match) != 2 || strings.Count(page.Body.String(), "<form ") != 2 {
		t.Fatal("review must expose only the two review forms and their nonce")
	}
	nonce := match[1]
	const formContentType = "application/x-www-form-urlencoded"
	post := func(target, origin, form string) *httptest.ResponseRecorder {
		return request(http.MethodPost, target, form, "", origin, formContentType)
	}
	postComment := func(comment string) *httptest.ResponseRecorder {
		return post(link, "null", url.Values{"action": {"comment"}, "nonce": {nonce}, "comment": {comment}}.Encode())
	}
	approval := "action=approve&nonce=" + nonce
	wrongLink := link[:strings.LastIndex(link, "/")+1] + strings.Repeat("0", 64)
	expects(post(wrongLink, "null", approval), 404, "unavailable")
	expects(publicGet(wrongLink+"?download=1"), 404, "unavailable")
	expects(post(link, "https://other.example", approval), 403, "must be submitted")
	expects(post(link, "", approval), 403, "must be submitted")
	expects(post(strings.Replace(link, w.previewOrigin, w.publicOrigin, 1), "null", approval), 403, "must be submitted")
	expects(post(link, "null", "action=approve&nonce="+strings.Repeat("0", 64)), 403, "no longer valid")
	expects(post(link+"?download=1", "null", approval), 404, "unavailable")
	expects(post(link, "null", approval+"&action=approve"), 400, "Submit a comment")
	expects(post(link, "null", approval+"&reviewer=someone"), 400, "Submit a comment")
	expects(request(http.MethodPost, link, approval, "", "null", "text/plain"), 415, "Submit the draft review form")
	expects(postComment("  "), 400, "Submit a comment")
	expects(postComment(strings.Repeat("é", 1001)), 400, "Submit a comment")
	expects(postComment(strings.Repeat("a", draftReviewBodyLimit)), 413, "too large")
	expects(ownerRequest(http.MethodGet, draftPreviewRoute, ""), 200, `{"comments":[],"approved":false}`)

	copyRec := publicGet(link + "?download=1")
	expects(copyRec, 200, `"name":"Client draft"`)
	if copyRec.Header().Get("Location") != "" || copyRec.Header().Get("Cache-Control") != "no-store" ||
		!strings.HasPrefix(copyRec.Header().Get("Content-Disposition"), "attachment;") ||
		!strings.Contains(copyRec.Header().Get("Content-Security-Policy"), "form-action 'none'") {
		t.Fatalf("invalid download headers: %v", copyRec.Header())
	}
	raw := copyRec.Body.String()
	for _, excluded := range []string{"PRIVATE", "billingSiteId", "draftProducts", "draftDeploymentId", "paymentLink", "original-id", "buy.stripe.com", "javascript:", req.BillingSiteID, nonce, owner} {
		if strings.Contains(raw, excluded) {
			t.Errorf("copy contains forbidden value %q", excluded)
		}
	}
	var fields map[string]json.RawMessage
	var design draftPreviewCopy
	if json.Unmarshal(copyRec.Body.Bytes(), &fields) != nil || len(fields) != 3 ||
		json.Unmarshal(copyRec.Body.Bytes(), &design) != nil || design.Style != "warm" || len(design.Blocks) != 8 {
		t.Fatalf("bad copy structure: %s", raw)
	}
	if design.Blocks[0].Text != "Frozen preview" || design.Blocks[3].Text != "Checkout" ||
		design.Blocks[4].URL != "https://images.example/logo.png" || design.Blocks[4].Alt != "Logo" {
		t.Fatalf("copy lost usable design content: %s", raw)
	}
	expects(publicGet(link+"?download=1&other=1"), 404, "unavailable")
	head := request(http.MethodHead, link+"?download=1", "", "", "", "")
	if head.Code != 200 || head.Body.Len() != 0 || head.Header().Get("Content-Disposition") != copyRec.Header().Get("Content-Disposition") {
		t.Fatalf("unexpected download HEAD: %d %v", head.Code, head.Header())
	}

	const comment = `<script>alert("comment")</script>`
	expects(postComment("  "+comment+"  "), 200, "Comment sent.")
	expects(post(link, w.previewOrigin, approval), 200, "Approval recorded.")
	expects(post(link, "null", approval), 200, "Approval recorded.")
	feedback := ownerRequest(http.MethodGet, draftPreviewRoute, "")
	expects(feedback, 200, `\u003cscript\u003e`)
	var got draftPreviewFeedback
	if json.Unmarshal(feedback.Body.Bytes(), &got) != nil || !got.Approved || !slices.Equal(got.Comments, []string{comment}) {
		t.Fatalf("bad review feedback: %s", feedback.Body)
	}
	if publicPage := publicGet(link); !strings.Contains(publicPage.Body.String(), "Frozen preview") ||
		strings.Contains(publicPage.Body.String(), comment) || publicGet(link+"?download=1").Body.String() != raw {
		t.Fatal("feedback changed or leaked into the immutable design")
	}
	expects(ownerRequest(http.MethodGet, "/api/builder-draft", ""), 200, `"draft":null`)
	expects(postComment(strings.Repeat("é", 1000)), 200, "Comment sent.")
	for i := 2; i < draftReviewCommentCount; i++ {
		expects(postComment("Room for feedback"), 200, "Comment sent.")
	}
	expects(postComment("Too many comments"), 409, "comment limit")
	expects(post(link, "null", approval), 200, "Approval recorded.")

	newLink := create()
	expects(post(link, "null", approval), 404, "unavailable")
	expects(publicGet(link+"?download=1"), 404, "unavailable")
	expects(post(newLink, "null", approval), 403, "no longer valid")
	expects(ownerRequest(http.MethodGet, draftPreviewRoute, ""), 200, `{"comments":[],"approved":false}`)
	filename := w.draftPreviewFile(owner)
	saved, err := loadDraftPreview(filename)
	if err != nil {
		t.Fatal(err)
	}
	saved.ExpiresAt = time.Now().Add(-time.Minute)
	expired, err := json.Marshal(saved)
	if err != nil {
		t.Fatal(err)
	}
	if err := atomicBuilderFile(filename, expired); err != nil {
		t.Fatal(err)
	}
	expects(ownerRequest(http.MethodGet, draftPreviewRoute, ""), 410, "preview_expired")
	expects(publicGet(newLink+"?download=1"), 404, "unavailable")
	expects(post(newLink, "null", approval), 404, "unavailable")
	revoked := create()
	expects(request(http.MethodDelete, draftPreviewRoute, "", "other", "", ""), 200, `"revoked":true`)
	expects(publicGet(revoked), 200, "Client review")
	expects(ownerRequest(http.MethodDelete, draftPreviewRoute, ""), 200, `"revoked":true`)
	expects(ownerRequest(http.MethodGet, draftPreviewRoute, ""), 404, "preview_not_found")
	expects(publicGet(revoked+"?download=1"), 404, "unavailable")
	expects(post(revoked, "null", approval), 404, "unavailable")
}
