package server

import (
	"crypto/rand"
	"crypto/sha256"
	"crypto/subtle"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"html"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const (
	draftPreviewRoute = "/api/builder-draft/preview"
	draftPreviewPath  = "/preview/"
	draftPreviewTTL   = 24 * time.Hour
)

type draftPreview struct {
	KeyHash   [32]byte            `json:"keyHash"`
	ExpiresAt time.Time           `json:"expiresAt"`
	HTML      string              `json:"html"`
	Review    *draftPreviewReview `json:"review,omitempty"`
}

func (w *deploymentWorker) draftPreviewFile(owner string) string {
	return filepath.Join(w.root, ".previews", owner+".json")
}

func (w *deploymentWorker) draftPreviewOrigin() string {
	if w.previewOrigin != "" {
		return w.previewOrigin
	}
	return w.publicOrigin
}

func draftPreviewError(rw http.ResponseWriter) {
	jsonError(rw, 500, "storage_error", "Unable to access the draft preview. Please try again.")
}

func (w *deploymentWorker) manageDraftPreview(rw http.ResponseWriter, r *http.Request, access deploymentAccess) {
	rw.Header().Set("Cache-Control", "no-store")
	if r.Method != http.MethodGet && r.Method != http.MethodPut && r.Method != http.MethodDelete {
		rw.Header().Set("Allow", "GET, PUT, DELETE")
		jsonError(rw, 405, "method_not_allowed", "Use GET for feedback, PUT to create a preview or DELETE to revoke it.")
		return
	}
	if access.ActorID == "" {
		jsonError(rw, 401, "unauthorized", "Sign in to manage draft previews.")
		return
	}
	owner := builderDraftOwner(access)
	filename := w.draftPreviewFile(owner)
	if r.Method == http.MethodGet {
		readDraftPreviewFeedback(rw, filename)
		return
	}
	if r.Method == http.MethodDelete {
		w.mu.Lock()
		defer w.mu.Unlock()
		if err := os.Remove(filename); err != nil && !errors.Is(err, os.ErrNotExist) {
			draftPreviewError(rw)
			return
		}
		builderJSON(rw, 200, map[string]bool{"revoked": true})
		return
	}
	if err := access.check("create", nil); err != nil {
		builderAccessError(rw, err)
		return
	}
	optIn := r.URL.RawQuery == "review=1"
	if r.URL.ForceQuery || (r.URL.RawQuery != "" && !optIn) {
		jsonError(rw, 400, "invalid_preview_query", "Use no query for a preview or exactly ?review=1 for client review.")
		return
	}
	origin := w.draftPreviewOrigin()
	if !validFormOrigin(origin) || (optIn && draftReviewOrigin(origin) == "") {
		jsonError(rw, 409, "preview_unavailable", "Shareable previews need a configured HTTPS public origin.")
		return
	}
	req, err := readBuilderRequest(rw, r)
	if err == nil {
		err = validateBuilderDraft(req)
	}
	if err != nil {
		jsonError(rw, 400, "invalid_draft", err.Error())
		return
	}
	if reactSiteActive(req) {
		jsonError(rw, 400, "invalid_draft", "Switch to Visual mode to share a preview or request a client review.")
		return
	}
	if len(req.Blocks) == 0 {
		jsonError(rw, 400, "invalid_draft", "Add at least one element before sharing a preview.")
		return
	}
	var key [32]byte
	if _, err := rand.Read(key[:]); err != nil {
		draftPreviewError(rw)
		return
	}
	preview := draftPreview{KeyHash: sha256.Sum256(key[:]), HTML: renderDraftPreview(req)}
	if optIn {
		preview.Review = newDraftPreviewReview(req)
		if _, err := rand.Read(preview.Review.Nonce[:]); err != nil {
			draftPreviewError(rw)
			return
		}
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if !w.checkDraftTarget(rw, access, req.DraftDeploymentID) {
		return
	}
	expires := time.Now().UTC().Add(draftPreviewTTL)
	preview.ExpiresAt = expires
	data, err := json.Marshal(preview)
	if err == nil {
		err = os.MkdirAll(filepath.Dir(filename), 0700)
	}
	if err == nil {
		err = atomicBuilderFile(filename, data)
	}
	if err != nil {
		draftPreviewError(rw)
		return
	}
	builderJSON(rw, 200, map[string]any{
		"url": origin + draftPreviewPath + owner + "/" + hex.EncodeToString(key[:]), "expiresAt": expires,
	})
}

func previewHeaders(rw http.ResponseWriter) {
	rw.Header().Set("Cache-Control", "no-store")
	rw.Header().Set("Referrer-Policy", "no-referrer")
	rw.Header().Set("X-Robots-Tag", "noindex, nofollow, noarchive")
	rw.Header().Set("Content-Security-Policy", "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src https:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'")
}

func unavailableDraftPreview(rw http.ResponseWriter) {
	http.Error(rw, "This draft preview is unavailable. Ask the sender for a new link.", http.StatusNotFound)
}

func loadDraftPreview(path string) (draftPreview, error) {
	var preview draftPreview
	data, err := os.ReadFile(path)
	if err == nil {
		err = json.Unmarshal(data, &preview)
	}
	return preview, err
}

func authorizedDraftPreview(rw http.ResponseWriter, path string, hash [32]byte) (draftPreview, bool) {
	preview, err := loadDraftPreview(path)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		draftPreviewError(rw)
		return preview, false
	}
	if err != nil || subtle.ConstantTimeCompare(hash[:], preview.KeyHash[:]) != 1 || !time.Now().Before(preview.ExpiresAt) {
		unavailableDraftPreview(rw)
		return preview, false
	}
	return preview, true
}

func (w *deploymentWorker) viewDraftPreview(rw http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet && r.Method != http.MethodHead && r.Method != http.MethodPost {
		rw.Header().Set("Allow", "GET, HEAD")
		http.Error(rw, "Use GET to view a preview.", http.StatusMethodNotAllowed)
		return
	}
	owner, key, ok := strings.Cut(strings.TrimPrefix(r.URL.Path, draftPreviewPath), "/")
	ownerBytes, ownerErr := hex.DecodeString(owner)
	keyBytes, keyErr := hex.DecodeString(key)
	download := r.URL.RawQuery == "download=1"
	if !ok || ownerErr != nil || keyErr != nil || len(ownerBytes) != 32 || len(keyBytes) != 32 ||
		(r.URL.RawQuery != "" && (!download || r.Method == http.MethodPost)) {
		unavailableDraftPreview(rw)
		return
	}
	path := w.draftPreviewFile(hex.EncodeToString(ownerBytes))
	hash := sha256.Sum256(keyBytes)
	preview, ok := authorizedDraftPreview(rw, path, hash)
	if !ok {
		return
	}
	if preview.Review != nil && r.URL.ForceQuery {
		unavailableDraftPreview(rw)
		return
	}
	if download {
		if preview.Review == nil || w.draftReviewRequestOrigin(r) == "" {
			unavailableDraftPreview(rw)
		} else {
			writeDraftPreviewCopy(rw, r, preview.Review.Copy)
		}
		return
	}
	if r.Method == http.MethodPost {
		if preview.Review == nil {
			rw.Header().Set("Allow", "GET, HEAD")
			http.Error(rw, "Use GET to view a preview.", http.StatusMethodNotAllowed)
		} else {
			w.submitDraftReview(rw, r, path, hash)
		}
		return
	}
	w.writeDraftPreviewPage(rw, r, preview, "")
}

func renderDraftPreview(req deploymentRequest) string {
	escape := html.EscapeString
	var catalog strings.Builder
	catalog.WriteString(`<p class="store-checkout-note">Checkout is disabled in this preview.</p><ul class="store-products">`)
	for _, product := range req.DraftProducts {
		if strings.TrimSpace(product.Name) == "" {
			continue
		}
		fmt.Fprintf(&catalog, `<li><h3>%s</h3><p class="store-description">%s</p>`, escape(product.Name), escape(product.Description))
		if strings.TrimSpace(product.Price) != "" {
			fmt.Fprintf(&catalog, `<p class="store-price">$%s USD</p>`, escape(product.Price))
		}
		catalog.WriteString(`<button class="store-buy" type="button" disabled>Buy now</button></li>`)
	}
	catalog.WriteString("</ul>")
	title := strings.TrimSpace(req.Name)
	if title == "" {
		title = "Untitled site"
	}
	style := req.Style
	if style == "" {
		style = "classic"
	}
	return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>` +
		escape(title) + ` - Draft preview</title><style>` + siteStylesCSS + `
.draft-preview-banner{margin:0;padding:.75rem;background:#fff3ce;color:#272212;text-align:center}
.generated-site fieldset.lead-form{border:0;padding:0;min-width:0}</style></head><body class="generated-site site-style-` +
		style + `"><aside class="draft-preview-banner"><strong>Draft preview</strong> - Not published. Links, forms, and checkout are disabled.</aside>` +
		renderBuilderBlocks(req.Blocks, catalog.String(), "", false, true) + `</body></html>`
}
