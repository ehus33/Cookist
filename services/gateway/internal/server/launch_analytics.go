package server

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

const analyticsDays = 30
const launchViewSuffix = "/analytics/view"

type launchCounts struct {
	Views   int `json:"views"`
	Signups int `json:"signups"`
	Clicks  int `json:"clicks,omitempty"`
}

type launchAnalytics map[string]map[string]launchCounts

type launchEvent int

const (
	launchView launchEvent = iota
	launchSignup
	launchClick
)

var campaignLabel = regexp.MustCompile(`^[a-zA-Z0-9][a-zA-Z0-9_-]{0,39}$`)

func campaignKey(source, campaign string) string {
	if !campaignLabel.MatchString(source) {
		source = ""
	}
	if !campaignLabel.MatchString(campaign) {
		campaign = ""
	}
	return strings.ToLower(source + "/" + campaign)
}

func readLaunchAnalytics(dir string, now time.Time) (launchAnalytics, error) {
	result := make(launchAnalytics)
	data, err := os.ReadFile(filepath.Join(dir, "launch-analytics.json"))
	if errors.Is(err, os.ErrNotExist) {
		return result, nil
	}
	if err != nil {
		return nil, err
	}
	if err := json.Unmarshal(data, &result); err != nil {
		return nil, err
	}
	if result == nil {
		return nil, errors.New("invalid launch analytics")
	}
	cutoff, today := now.UTC().AddDate(0, 0, 1-analyticsDays).Format(time.DateOnly), now.UTC().Format(time.DateOnly)
	for date := range result {
		if date < cutoff || date > today {
			delete(result, date)
		}
	}
	return result, nil
}

// Call under the deployment worker's lock.
func recordLaunchEvent(dir, key string, now time.Time, event launchEvent) error {
	result, err := readLaunchAnalytics(dir, now)
	if err != nil {
		return err
	}
	date := now.UTC().Format(time.DateOnly)
	if result[date] == nil {
		result[date] = make(map[string]launchCounts)
	}
	day := result[date]
	if _, known := day[key]; !known && len(day) >= 50 {
		key = "_other"
	}
	counts := day[key]
	switch event {
	case launchSignup:
		counts.Signups++
	case launchView:
		counts.Views++
	case launchClick:
		counts.Clicks++
	}
	day[key] = counts
	data, err := json.Marshal(result)
	if err != nil {
		return err
	}
	return atomicBuilderFile(filepath.Join(dir, "launch-analytics.json"), data)
}

func (w *deploymentWorker) receiveLaunchView(rw http.ResponseWriter, r *http.Request) {
	id := strings.TrimSuffix(strings.TrimPrefix(r.URL.Path, "/forms/"), launchViewSuffix)
	if !idPattern.MatchString(id) || r.URL.RawQuery != "" {
		jsonError(rw, 404, "not_found", "Site not found.")
		return
	}
	if r.Method != http.MethodPost {
		rw.Header().Set("Allow", "POST")
		jsonError(rw, 405, "method_not_allowed", "Use POST.")
		return
	}
	r.Body = http.MaxBytesReader(rw, r.Body, 100)
	data, err := io.ReadAll(r.Body)
	source, campaign, ok := strings.Cut(string(data), "/")
	if err != nil || !ok {
		jsonError(rw, 400, "invalid_request", "Invalid campaign data.")
		return
	}
	dir := filepath.Join(w.root, id)
	d, err := readDeployment(dir, id)
	if errors.Is(err, os.ErrNotExist) {
		jsonError(rw, 404, "not_found", "Site not found.")
		return
	}
	if err != nil {
		w.formStorageError(rw, err)
		return
	}
	origin := r.Header.Get("Origin")
	if d.Status != "ready" || !websiteURLPattern.MatchString(d.URL) ||
		(origin != d.URL && !w.customFormOrigin(r.Context(), dir, d, origin)) {
		jsonError(rw, 403, "origin_not_allowed", "Report views only from the published site.")
		return
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	current, err := readDeployment(dir, id)
	if err != nil || current.Status != "ready" || current.URL != d.URL ||
		current.TenantID != d.TenantID || current.CreatedBy != d.CreatedBy {
		jsonError(rw, 409, "site_changed", "Reload the published site and try again.")
		return
	}
	designData, err := os.ReadFile(filepath.Join(dir, "design.json"))
	if errors.Is(err, os.ErrNotExist) {
		jsonError(rw, 404, "not_found", "Waitlist analytics are not available for this site.")
		return
	}
	if err != nil {
		w.formStorageError(rw, err)
		return
	}
	var design deploymentRequest
	if err := json.Unmarshal(designData, &design); err != nil {
		w.formStorageError(rw, err)
		return
	}
	if !hasWaitlist(design.Blocks) {
		jsonError(rw, 404, "not_found", "Waitlist analytics are not available for this site.")
		return
	}
	rw.Header().Set("Access-Control-Allow-Origin", origin)
	rw.Header().Set("Vary", "Origin")
	now := time.Now()
	if !w.allowFormEvent(id+launchViewSuffix, now, 120) {
		rw.Header().Set("Retry-After", "60")
		jsonError(rw, 429, "rate_limited", "Too many view events.")
		return
	}
	if err := recordLaunchEvent(dir, campaignKey(source, campaign), now, launchView); err != nil {
		log.Printf("launch analytics view storage failed: %v", err)
		jsonError(rw, 500, "storage_error", "Unable to record this view.")
		return
	}
	rw.WriteHeader(http.StatusNoContent)
}

func hasWaitlist(blocks []pageBlock) bool {
	for _, block := range blocks {
		if block.Type == "waitlist" {
			return true
		}
	}
	return false
}

const launchViewScript = `(() => {
  const params = new URLSearchParams(location.search);
  const label = key => {
    const value = params.get(key) || '';
    return value.length <= 40 && /^[a-zA-Z0-9]/.test(value) && !/[^a-zA-Z0-9_-]/.test(value) ? value.toLowerCase() : '';
  };
  const campaign = label('utm_source') + '/' + label('utm_campaign');
  for (const field of document.querySelectorAll('input[name="launch_campaign"]')) field.value = campaign;
  fetch(document.currentScript.dataset.endpoint, {method:'POST', credentials:'omit', referrerPolicy:'no-referrer', keepalive:true, body:campaign})
    .then(response => { if (!response.ok) throw new Error('View request failed (' + response.status + ')'); })
    .catch(error => console.warn('Could not send launch analytics view.', error));
})();`
