package server

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"time"
)

const siteWorkerInterval = time.Minute

type siteWorker struct {
	ID          string     `json:"id"`
	PublishedAt time.Time  `json:"publishedAt"`
	CheckedAt   *time.Time `json:"checkedAt,omitempty"`
	Status      string     `json:"status"`
}

func readSiteWorker(filename string) (*siteWorker, error) {
	data, err := os.ReadFile(filename)
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var worker siteWorker
	if err := json.Unmarshal(data, &worker); err != nil {
		return nil, err
	}
	return &worker, nil
}

func saveSiteWorker(filename string, worker *siteWorker) error {
	data, err := json.Marshal(worker)
	if err != nil {
		return err
	}
	return atomicBuilderFile(filename, data)
}

func (w *deploymentWorker) siteWorkerRoute(rw http.ResponseWriter, r *http.Request, access deploymentAccess) bool {
	path, ok := strings.CutPrefix(r.URL.Path, "/api/deployments/")
	if !ok {
		return false
	}
	id, ok := strings.CutSuffix(path, "/site-worker")
	if !ok {
		return false
	}
	if !idPattern.MatchString(id) {
		jsonError(rw, 404, "not_found", "Deployment not found.")
		return true
	}
	if r.Method != http.MethodGet && r.Method != http.MethodPost && r.Method != http.MethodDelete {
		rw.Header().Set("Allow", "GET, POST, DELETE")
		jsonError(rw, 405, "method_not_allowed", "Use GET to view, POST to publish, or DELETE to pause the worker.")
		return true
	}
	worker, err := w.changeSiteWorker(id, r.Method, access)
	if err != nil {
		var apiErr *deploymentError
		if errors.As(err, &apiErr) {
			jsonError(rw, apiErr.status, apiErr.code, apiErr.message)
		} else {
			log.Printf("site worker %s failed for %s: %v", r.Method, id, err)
			jsonError(rw, 500, "site_worker_failed", "Unable to manage this site worker. Try again.")
		}
		return true
	}
	rw.Header().Set("Content-Type", "application/json")
	rw.Header().Set("Cache-Control", "no-store")
	_ = json.NewEncoder(rw).Encode(map[string]*siteWorker{"worker": worker})
	return true
}

func (w *deploymentWorker) changeSiteWorker(id, method string, access deploymentAccess) (*siteWorker, error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	dir := filepath.Join(w.root, id)
	d, err := w.siteWorkerDeployment(dir, id)
	if errors.Is(err, os.ErrNotExist) {
		return nil, &deploymentError{404, "not_found", "Deployment not found."}
	}
	if err != nil {
		return nil, err
	}
	if err := access.check("delete", &d); err != nil {
		return nil, err
	}
	filename := filepath.Join(dir, "site-worker.json")
	if method == http.MethodDelete {
		err := os.Remove(filename)
		if errors.Is(err, os.ErrNotExist) {
			return nil, nil
		}
		return nil, err
	}
	worker, err := readSiteWorker(filename)
	if err != nil || method == http.MethodGet {
		return worker, err
	}
	if d.Status != "ready" || !websiteURLPattern.MatchString(d.URL) {
		return nil, &deploymentError{409, "site_not_ready", "Publish the site before publishing its worker."}
	}
	if worker != nil {
		return worker, nil
	}
	worker = &siteWorker{ID: rand.Text(), PublishedAt: time.Now().UTC(), Status: "pending"}
	return worker, saveSiteWorker(filename, worker)
}

func (w *deploymentWorker) siteWorkerDeployment(dir, id string) (deployment, error) {
	d, err := readDeployment(dir, id)
	if err != nil {
		return d, err
	}
	return w.ownedDeployment(d)
}

func (w *deploymentWorker) runSiteWorkers(ctx context.Context) {
	ticker := time.NewTicker(siteWorkerInterval)
	defer ticker.Stop()
	for ctx.Err() == nil {
		entries, err := os.ReadDir(w.root)
		if err != nil {
			log.Printf("site worker scan failed: %v", err)
		}
		for _, entry := range entries {
			if ctx.Err() != nil {
				return
			}
			if entry.IsDir() && idPattern.MatchString(entry.Name()) {
				if err := w.checkSiteWorker(ctx, entry.Name()); err != nil && !errors.Is(err, os.ErrNotExist) {
					log.Printf("site worker check failed for %s: %v", entry.Name(), err)
				}
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
		}
	}
}

func (w *deploymentWorker) checkSiteWorker(ctx context.Context, id string) error {
	dir := filepath.Join(w.root, id)
	filename := filepath.Join(dir, "site-worker.json")
	worker, err := readSiteWorker(filename)
	if err != nil || worker == nil {
		return err
	}
	d, err := w.siteWorkerDeployment(dir, id)
	if err != nil {
		return err
	}
	if !websiteURLPattern.MatchString(d.URL) || (d.Status != "ready" && d.Status != "running") {
		return nil
	}
	_, probeErr := w.fetchPublishedPage(ctx, d.URL)
	if ctx.Err() != nil {
		return nil
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	// A pause or replacement during the probe must not restore the old worker.
	current, err := readSiteWorker(filename)
	if err != nil || current == nil || current.ID != worker.ID {
		return err
	}
	checkedAt := time.Now().UTC()
	current.CheckedAt, current.Status = &checkedAt, "healthy"
	if probeErr != nil {
		current.Status = "unreachable"
	}
	return saveSiteWorker(filename, current)
}
