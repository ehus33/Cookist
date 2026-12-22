package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"
	"log"
	"mime"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func (w *deploymentWorker) publishCheckRoute(rw http.ResponseWriter, r *http.Request, access deploymentAccess) bool {
	path, ok := strings.CutPrefix(r.URL.Path, "/api/deployments/")
	if !ok {
		return false
	}
	id, ok := strings.CutSuffix(path, "/publish-check")
	if !ok {
		return false
	}
	if !idPattern.MatchString(id) {
		jsonError(rw, 404, "not_found", "Deployment not found.")
	} else if r.Method != http.MethodGet && r.Method != http.MethodPost {
		rw.Header().Set("Allow", "GET, POST")
		jsonError(rw, 405, "method_not_allowed", "Use GET to check the site or POST to send a test lead.")
	} else if err := w.checkPublishedSite(rw, r, access, id); err != nil {
		var apiErr *deploymentError
		if errors.As(err, &apiErr) {
			jsonError(rw, apiErr.status, apiErr.code, apiErr.message)
		} else {
			log.Printf("publish check failed for site %s: %v", id, err)
			jsonError(rw, 500, "publish_check_failed", "Unable to check this deployment. Try again.")
		}
	}
	return true
}

func (w *deploymentWorker) checkPublishedSite(rw http.ResponseWriter, r *http.Request, access deploymentAccess, id string) error {
	dir := filepath.Join(w.root, id)
	d, err := readDeployment(dir, id)
	if errors.Is(err, os.ErrNotExist) {
		return &deploymentError{404, "not_found", "Deployment not found."}
	}
	if err != nil {
		return err
	}
	if d, err = w.ownedDeployment(d); err != nil {
		return err
	}
	if err := access.check("delete", &d); err != nil {
		return err
	}
	if d.Status != "ready" || !websiteURLPattern.MatchString(d.URL) {
		return &deploymentError{409, "site_not_ready", "Run the first publish check after your site is ready."}
	}
	w.mu.Lock()
	allowed := w.allowFormEvent("publish-check/"+id, time.Now(), 20)
	w.mu.Unlock()
	if !allowed {
		rw.Header().Set("Retry-After", "60")
		return &deploymentError{429, "rate_limited", "Too many publish checks. Try again in a minute."}
	}

	design, err := readBuilderDesign(dir)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	page, err := w.fetchPublishedPage(r.Context(), d.URL)
	if err != nil {
		return err
	}
	if r.Method == http.MethodGet {
		rw.Header().Set("Content-Type", "application/json")
		rw.Header().Set("Cache-Control", "no-store")
		_ = json.NewEncoder(rw).Encode(map[string]bool{"hasForm": hasLeadForm(design.Blocks)})
		return nil
	}
	var form pageBlock
	for _, block := range design.Blocks {
		if (block.Type == "contact" || block.Type == "waitlist") && w.publicOrigin != "" &&
			bytes.Contains(page, []byte(leadFormOpening(w.publicOrigin+"/forms/"+id, block.ID))) {
			form = block
			break
		}
	}
	if form.ID == "" {
		return &deploymentError{409, "form_not_published", "No matching contact or waitlist form was found on the public page. Republish the form and try again."}
	}
	fields := url.Values{"name": {"Roolinx test lead"}, "email": {"test-lead@example.invalid"}, "consent": {"yes"}}
	if form.Type == "contact" {
		fields.Set("message", "This is a test lead from the first publish guide.")
	}
	testRequest, err := http.NewRequestWithContext(r.Context(), http.MethodPost, "/forms/"+id+"/"+form.ID, strings.NewReader(fields.Encode()))
	if err != nil {
		return err
	}
	testRequest.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	testRequest.Header.Set("Origin", d.URL)
	w.processSubmission(rw, testRequest, true)
	return nil
}

func (w *deploymentWorker) fetchPublishedPage(ctx context.Context, siteURL string) ([]byte, error) {
	// Fetch only the canonical CloudFront URL, with no credentials or redirects.
	if !websiteURLPattern.MatchString(siteURL) {
		return nil, errors.New("invalid published site URL")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, siteURL, nil)
	if err != nil {
		return nil, err
	}
	res, err := w.client.Do(req)
	if err != nil {
		if ctx.Err() == nil {
			log.Printf("published page request failed for %s: %v", siteURL, err)
		}
		return nil, &deploymentError{502, "page_unreachable", "The public page could not be reached. Wait for hosting to finish and try again."}
	}
	defer res.Body.Close()
	contentType, _, err := mime.ParseMediaType(res.Header.Get("Content-Type"))
	if res.StatusCode != http.StatusOK || err != nil || contentType != "text/html" {
		return nil, &deploymentError{502, "page_unreachable", "The public page did not return a successful HTML response. Wait for hosting to finish and try again."}
	}
	const pageLimit = 2 << 20
	page, err := io.ReadAll(io.LimitReader(res.Body, pageLimit+1))
	if err != nil {
		return nil, err
	}
	if len(page) == 0 || len(page) > pageLimit {
		return nil, &deploymentError{502, "page_unreadable", "The public page is empty or too large to check."}
	}
	return page, nil
}
