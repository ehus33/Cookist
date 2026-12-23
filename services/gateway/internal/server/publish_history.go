package server

import (
	"bytes"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strings"
	"time"
)

const publishHistoryFile = "publish-history.json"
const publishHistoryLimit = 10
const maxPublishVersion = 1<<53 - 1

type publishRevision struct {
	Version      int64             `json:"version"`
	PublishedAt  string            `json:"publishedAt,omitempty"`
	RestoredFrom int64             `json:"restoredFrom,omitempty"`
	Design       deploymentRequest `json:"design"`
}

func readPublishHistory(dir string, d deployment, saved deploymentRequest) ([]publishRevision, error) {
	f, err := os.Open(filepath.Join(dir, publishHistoryFile))
	if errors.Is(err, os.ErrNotExist) && d.PublishVersion == 0 {
		return []publishRevision{{Version: 1, Design: saved}}, nil
	}
	if err != nil {
		return nil, err
	}
	defer f.Close()
	const maxBytes = publishHistoryLimit * (builderRequestLimit + 1024)
	data, err := io.ReadAll(io.LimitReader(f, maxBytes+1))
	if err != nil {
		return nil, err
	}
	var history []publishRevision
	if len(data) > maxBytes || json.Unmarshal(data, &history) != nil ||
		len(history) == 0 || len(history) > publishHistoryLimit {
		return nil, errors.New("invalid publish history")
	}
	for i, rev := range history {
		if rev.Version <= 0 || rev.Version > maxPublishVersion || (i > 0 && rev.Version != history[i-1].Version+1) ||
			rev.RestoredFrom < 0 || rev.RestoredFrom >= rev.Version || rev.Design.Template != "builder" || rev.Design.Region != d.Region {
			return nil, errors.New("invalid publish history revision")
		}
		if rev.PublishedAt != "" || rev.Version != 1 {
			if _, err := time.Parse(time.RFC3339Nano, rev.PublishedAt); err != nil {
				return nil, errors.New("invalid publish history timestamp")
			}
		}
	}
	latest := history[len(history)-1]
	if latest.Version != d.PublishVersion || !reflect.DeepEqual(latest.Design, saved) {
		return nil, errors.New("publish history does not match the saved design")
	}
	return history, nil
}

func savePublishHistory(dir string, history []publishRevision) error {
	if len(history) > publishHistoryLimit {
		history = history[len(history)-publishHistoryLimit:]
	}
	var data bytes.Buffer
	encoder := json.NewEncoder(&data)
	encoder.SetEscapeHTML(false)
	if err := encoder.Encode(history); err != nil {
		return err
	}
	return atomicBuilderFile(filepath.Join(dir, publishHistoryFile), data.Bytes())
}

type publishSummary struct {
	Version      int64    `json:"version"`
	PublishedAt  string   `json:"publishedAt,omitempty"`
	RestoredFrom int64    `json:"restoredFrom,omitempty"`
	Name         string   `json:"name"`
	Changes      []string `json:"changes"`
}

func summarizePublishHistory(history []publishRevision) []publishSummary {
	summaries := make([]publishSummary, 0, len(history))
	for i := len(history) - 1; i >= 0; i-- {
		rev := history[i]
		changes := make([]string, 0, 4)
		if i == 0 {
			switch {
			case rev.Version != 1:
				changes = append(changes, "Oldest retained version")
			case rev.PublishedAt == "":
				changes = append(changes, "Previous published design; original publish time unavailable")
			default:
				changes = append(changes, "First published design")
			}
		} else {
			before, after := history[i-1].Design, rev.Design
			if strings.TrimSpace(before.Name) != strings.TrimSpace(after.Name) {
				changes = append(changes, "Site title changed")
			}
			if before.Style != after.Style {
				changes = append(changes, "Site style changed")
			}
			if !slices.Equal(before.Blocks, after.Blocks) {
				changes = append(changes, "Page content or layout changed")
			}
			if !slices.Equal(before.Products, after.Products) ||
				((hasProductCatalog(before.Blocks) || hasProductCatalog(after.Blocks)) && before.BusinessName != after.BusinessName) {
				changes = append(changes, "Product catalog changed")
			}
			if reactSiteActive(before) != reactSiteActive(after) {
				if reactSiteActive(after) {
					changes = append(changes, "Switched to React code")
				} else {
					changes = append(changes, "Switched to Visual mode")
				}
			} else if reactSiteActive(after) && *before.React != *after.React {
				changes = append(changes, "React code or styles changed")
			}
			if len(changes) == 0 {
				changes = append(changes, "No design changes")
			}
		}
		summaries = append(summaries, publishSummary{rev.Version, rev.PublishedAt, rev.RestoredFrom, strings.TrimSpace(rev.Design.Name), changes})
	}
	return summaries
}

func (w *deploymentWorker) publishHistoryRoute(rw http.ResponseWriter, r *http.Request, access deploymentAccess) bool {
	path, ok := strings.CutPrefix(r.URL.Path, "/api/deployments/")
	if !ok {
		return false
	}
	id, ok := strings.CutSuffix(path, "/publish-history")
	if !ok {
		return false
	}
	if !idPattern.MatchString(id) {
		jsonError(rw, 404, "not_found", "Deployment not found.")
		return true
	}
	if r.Method != http.MethodGet && r.Method != http.MethodPost {
		rw.Header().Set("Allow", "GET, POST")
		jsonError(rw, 405, "method_not_allowed", "Use GET for publish history or POST to restore a version.")
		return true
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	dir := filepath.Join(w.root, id)
	d, err := readDeployment(dir, id)
	if err == nil {
		d, err = w.ownedDeployment(d)
	}
	if errors.Is(err, os.ErrNotExist) {
		jsonError(rw, 404, "not_found", "Deployment not found.")
		return true
	}
	if err == nil {
		err = access.check("delete", &d)
	}
	if err != nil {
		builderAccessError(rw, err)
		return true
	}
	if d.URL == "" || (d.PublishVersion == 0 && d.Status != "ready" && d.Status != "running") {
		jsonError(rw, 409, "history_unavailable", "Publish history is available after the first successful builder publish.")
		return true
	}
	if r.Method == http.MethodPost {
		if err := access.check("create", &d); err != nil {
			builderAccessError(rw, err)
			return true
		}
		if d.Status != "ready" {
			jsonError(rw, 409, "worker_busy", "Only ready builder sites can restore a version.")
			return true
		}
	}
	saved, err := readBuilderDesign(dir)
	if errors.Is(err, os.ErrNotExist) {
		jsonError(rw, 409, "history_unavailable", "This deployment has no saved builder design.")
		return true
	}
	var history []publishRevision
	if err == nil && saved.Region != d.Region {
		err = errors.New("saved design region does not match deployment")
	}
	if err == nil {
		history, err = readPublishHistory(dir, d, saved)
	}
	if err != nil {
		log.Printf("publish history read for %s: %v", id, err)
		jsonError(rw, 500, "storage_error", "Unable to read the publish history; operator recovery may be required.")
		return true
	}
	if r.Method == http.MethodGet {
		builderJSON(rw, 200, summarizePublishHistory(history))
		return true
	}
	var target struct {
		Version        int64 `json:"version"`
		CurrentVersion int64 `json:"currentVersion"`
	}
	data, err := io.ReadAll(http.MaxBytesReader(rw, r.Body, 256))
	if err == nil {
		err = checkBuilderJSON(json.NewDecoder(bytes.NewReader(data)))
	}
	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.DisallowUnknownFields()
	if err != nil || decoder.Decode(&target) != nil || decoder.Decode(new(any)) != io.EOF ||
		target.Version <= 0 || target.Version >= target.CurrentVersion || target.CurrentVersion > maxPublishVersion {
		jsonError(rw, 400, "invalid_request", "Choose an older retained version to restore.")
		return true
	}
	if latest := history[len(history)-1].Version; latest != target.CurrentVersion {
		jsonError(rw, 409, "publish_history_changed", "A newer version is live. Refresh the history before restoring.")
		return true
	}
	for _, rev := range history {
		if rev.Version == target.Version {
			design := rev.Design
			design.BillingSiteID = saved.BillingSiteID
			w.startBuilderUpdate(rw, r, access, dir, d, design, history, rev.Version)
			return true
		}
	}
	jsonError(rw, 404, "revision_not_found", "This version is no longer retained.")
	return true
}
