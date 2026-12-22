package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
	"time"
)

func TestHostedSiteWorkerPublishesChecksAndPauses(t *testing.T) {
	w, core := testWorker(t)
	d := leadFixture(t, w)
	gateway, err := newGateway(core.URL, t.TempDir(), nil, w)
	if err != nil {
		t.Fatal(err)
	}
	request := func(method, token string, status int) *siteWorker {
		t.Helper()
		r := httptest.NewRequest(method, "/api/deployments/"+d.ID+"/site-worker", nil)
		r.Header.Set("Authorization", token)
		rec := httptest.NewRecorder()
		gateway.ServeHTTP(rec, r)
		if rec.Code != status {
			t.Fatalf("%s: got %d, want %d: %s", method, rec.Code, status, rec.Body)
		}
		var result struct{ Worker *siteWorker }
		if status == 200 {
			if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil {
				t.Fatal(err)
			}
		}
		return result.Worker
	}
	request("POST", "", 401)
	request("POST", "Bearer other", 404)
	if got := request("GET", "Bearer owner", 200); got != nil {
		t.Fatalf("unexpected initial worker: %+v", got)
	}
	created := request("POST", "Bearer owner", 200)
	if created == nil || created.Status != "pending" || created.ID == "" || created.CheckedAt != nil {
		t.Fatalf("invalid published worker: %+v", created)
	}
	if got := request("POST", "Bearer owner", 200); got == nil || got.ID != created.ID {
		t.Fatalf("duplicate publication replaced worker: %+v", got)
	}

	restarted, err := newDeploymentWorker(core.URL, w.owner, w.root, w.terraform, w.account)
	if err != nil {
		t.Fatal(err)
	}
	var probes int
	probeStatus := http.StatusOK
	pauseDuringProbe := false
	restarted.client.Transport = publishCheckTransport(func(r *http.Request) (*http.Response, error) {
		if r.URL.String() != d.URL || r.Header.Get("Authorization") != "" || r.Method != "GET" {
			t.Errorf("unexpected probe: %s %s", r.Method, r.URL)
		}
		probes++
		if pauseDuringProbe {
			request("DELETE", "Bearer owner", 200)
		}
		return &http.Response{StatusCode: probeStatus, Header: http.Header{"Content-Type": {"text/html"}},
			Body: io.NopCloser(strings.NewReader("<html>Site</html>"))}, nil
	})
	ctx, cancel := context.WithCancel(context.Background())
	done := make(chan struct{})
	go func() {
		defer close(done)
		restarted.runSiteWorkers(ctx)
	}()
	t.Cleanup(func() { cancel(); <-done })
	deadline := time.Now().Add(3 * time.Second)
	for {
		got := request("GET", "Bearer owner", 200)
		if got != nil && got.ID == created.ID && got.Status == "healthy" && got.CheckedAt != nil {
			break
		}
		if time.Now().After(deadline) {
			t.Fatalf("worker did not resume from storage: %+v", got)
		}
		time.Sleep(10 * time.Millisecond)
	}
	cancel()
	<-done

	probeStatus = http.StatusServiceUnavailable
	if err := restarted.checkSiteWorker(context.Background(), d.ID); err != nil {
		t.Fatal(err)
	}
	if got := request("GET", "Bearer owner", 200); got == nil || got.Status != "unreachable" {
		t.Fatalf("outage was not recorded: %+v", got)
	}
	pauseDuringProbe = true
	if err := restarted.checkSiteWorker(context.Background(), d.ID); err != nil {
		t.Fatal(err)
	}
	if got := request("GET", "Bearer owner", 200); got != nil {
		t.Fatalf("paused worker was restored: %+v", got)
	}
	if err := restarted.checkSiteWorker(context.Background(), d.ID); err != nil || probes != 3 {
		t.Fatalf("paused worker was checked: got %d probes, err %v", probes, err)
	}
	d.Status = "running"
	if err := saveBuilderUpdateMetadata(filepath.Join(w.root, d.ID), d); err != nil {
		t.Fatal(err)
	}
	request("POST", "Bearer owner", 409)
}
