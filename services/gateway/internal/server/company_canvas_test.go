package server

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func canvasRequest(t *testing.T, a *companyAgents, owner, method, body string, status int) companyCanvas {
	t.Helper()
	rec := httptest.NewRecorder()
	a.canvasRoute(rec, httptest.NewRequest(method, companyRuntimeCanvasPath, strings.NewReader(body)), owner)
	if rec.Code != status {
		t.Fatalf("%s: got %d, want %d: %s", method, rec.Code, status, rec.Body.String())
	}
	var result companyCanvas
	if method != http.MethodDelete {
		if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil {
			t.Fatal(err)
		}
	}
	return result
}

func waitCanvas(t *testing.T, a *companyAgents, owner, id, status string) companyCanvas {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		canvas := canvasRequest(t, a, owner, http.MethodGet, "", http.StatusOK)
		if node := canvasNode(&canvas, id); node != nil && node.Status == status {
			return canvas
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatalf("node %s never reached %s", id, status)
	return companyCanvas{}
}

func TestCompanyCanvasQueuesAndPersists(t *testing.T) {
	a := newCompanyAgents("", [3]string{})
	a.canvasRoot = t.TempDir()
	started, release := make(chan struct{}), make(chan struct{})
	var once sync.Once
	a.chat = func(ctx context.Context, model, instruction, schema string, input, output any) error {
		once.Do(func() { close(started); <-release })
		return json.Unmarshal([]byte(`{"positioning":"A result"}`), output)
	}
	first := canvasRequest(t, a, "owner", http.MethodPost, `{"prompt":"First","package":"strategist"}`, 202).Nodes[0].ID
	select {
	case <-started:
	case <-time.After(5 * time.Second):
		t.Fatal("first run did not start")
	}
	secondCanvas := canvasRequest(t, a, "owner", http.MethodPost, `{"prompt":"Second","package":"strategist"}`, 202)
	second := secondCanvas.Nodes[1].ID
	if secondCanvas.Nodes[1].Status != "queued" {
		t.Fatal("second run was not queued")
	}
	canvasRequest(t, a, "owner", http.MethodDelete, "", 409)
	close(release)
	waitCanvas(t, a, "owner", first, "completed")
	waitCanvas(t, a, "owner", second, "completed")
	other := canvasRequest(t, a, "other", http.MethodGet, "", 200)
	if len(other.Nodes) != 0 {
		t.Fatal("another owner could see the canvas")
	}
	restarted := newCompanyAgents("", [3]string{})
	restarted.canvasRoot = a.canvasRoot
	if got := canvasRequest(t, restarted, "owner", http.MethodGet, "", 200); len(got.Nodes) != 2 || got.Nodes[0].Status != "completed" {
		t.Fatal("completed canvas was not retained across restart")
	}
	moved := canvasRequest(t, restarted, "owner", http.MethodPatch, `{"id":"`+first+`","x":400,"y":500}`, 200)
	if moved.Nodes[0].X != 400 || moved.Nodes[0].Y != 500 {
		t.Fatal("node position was not saved")
	}
	canvasRequest(t, restarted, "owner", http.MethodDelete, "", 200)
	if got := canvasRequest(t, restarted, "owner", http.MethodGet, "", 200); len(got.Nodes) != 0 {
		t.Fatal("canvas was not cleared")
	}
}

func TestCompanyCanvasBranchContextIsolation(t *testing.T) {
	a := newCompanyAgents("", [3]string{})
	a.canvasRoot = t.TempDir()
	var mu sync.Mutex
	var inputs []string
	a.chat = func(ctx context.Context, model, instruction, schema string, input, output any) error {
		data, err := json.Marshal(input)
		if err != nil {
			return err
		}
		mu.Lock()
		inputs = append(inputs, string(data))
		mu.Unlock()
		return json.Unmarshal([]byte(`{"positioning":"A result"}`), output)
	}
	root := canvasRequest(t, a, "owner", http.MethodPost, `{"prompt":"Original brief","package":"strategist"}`, 202).Nodes[0].ID
	waitCanvas(t, a, "owner", root, "completed")
	left := canvasRequest(t, a, "owner", http.MethodPost, `{"parentId":"`+root+`","prompt":"Left private revision"}`, 202).Nodes[1].ID
	waitCanvas(t, a, "owner", left, "completed")
	right := canvasRequest(t, a, "owner", http.MethodPost, `{"parentId":"`+root+`","prompt":"Right revision"}`, 202).Nodes[2].ID
	waitCanvas(t, a, "owner", right, "completed")
	child := canvasRequest(t, a, "owner", http.MethodPost, `{"parentId":"`+left+`","prompt":"Left child"}`, 202).Nodes[3].ID
	waitCanvas(t, a, "owner", child, "completed")
	mu.Lock()
	defer mu.Unlock()
	if len(inputs) != 4 || strings.Contains(inputs[2], "Left private revision") ||
		!strings.Contains(inputs[3], "Left private revision") || !strings.Contains(inputs[3], "Original brief") ||
		strings.Contains(inputs[3], "Right revision") || !strings.Contains(inputs[3], "ancestorHistory") {
		t.Fatalf("branch ancestry was not isolated: %v", inputs)
	}
	canvasRequest(t, a, "other", http.MethodPost, `{"parentId":"`+root+`","prompt":"Access another owner"}`, 400)
}

func TestCompanyCanvasRecoversInterruptedRuns(t *testing.T) {
	a := newCompanyAgents("", [3]string{})
	a.canvasRoot = t.TempDir()
	if err := a.writeCanvas("owner", companyCanvas{Version: 1, Nodes: []companyCanvasNode{
		{ID: "interrupted", Package: companyStrategist, Prompt: "Brief", Status: "running"},
	}}); err != nil {
		t.Fatal(err)
	}
	canvas := canvasRequest(t, a, "owner", http.MethodGet, "", 200)
	if canvas.Nodes[0].Status != "failed" || canvas.Nodes[0].Error == "" {
		t.Fatal("interrupted run did not report failure")
	}
}

func TestCompanyCanvasReportsFailureAndLimitsContext(t *testing.T) {
	a := newCompanyAgents("", [3]string{})
	a.canvasRoot = t.TempDir()
	a.chat = func(ctx context.Context, model, instruction, schema string, input, output any) error {
		return errors.New("model unavailable")
	}
	id := canvasRequest(t, a, "owner", http.MethodPost, `{"prompt":"Brief","package":"strategist"}`, 202).Nodes[0].ID
	canvas := waitCanvas(t, a, "owner", id, "failed")
	if canvas.Nodes[0].Error == "" || canvas.Nodes[0].Result != nil {
		t.Fatal("failed run did not report an error")
	}
	canvasRequest(t, a, "owner", http.MethodPost, `{"parentId":"`+id+`","prompt":"Revision"}`, 400)
	canvas.Nodes[0].ParentID = id
	canvas.Nodes[0].Status = "completed"
	canvas.Nodes[0].Result = &companyDraft{Package: companyStrategist, HistoryID: "history", Positioning: "result"}
	if _, ok := canvasAncestors(&canvas, id); ok {
		t.Fatal("cyclic ancestry should be rejected")
	}
	canvas.Nodes[0].ParentID = ""
	canvas.Nodes[0].Prompt = strings.Repeat("x", companyCanvasMaxContext)
	if _, ok := canvasAncestors(&canvas, id); ok {
		t.Fatal("oversized ancestry should be rejected")
	}
}

func TestCompanyCanvasGatewayIdentity(t *testing.T) {
	core := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		switch r.Header.Get("Authorization") {
		case "Bearer seller-a":
			_, _ = w.Write([]byte(`{"actorId":"seller-a"}`))
		case "Bearer seller-b":
			_, _ = w.Write([]byte(`{"actorId":"seller-b"}`))
		default:
			w.WriteHeader(http.StatusUnauthorized)
		}
	}))
	defer core.Close()
	agents := newCompanyAgents("", [3]string{})
	agents.canvasRoot = t.TempDir()
	agents.chat = func(ctx context.Context, model, instruction, schema string, input, output any) error {
		return json.Unmarshal([]byte(`{"positioning":"A result"}`), output)
	}
	if err := agents.writeCanvas("local-runtime:seller-a", companyCanvas{Version: 1, Nodes: []companyCanvasNode{
		{ID: "private", Package: companyStrategist, Prompt: "Private brief", Status: "failed"},
	}}); err != nil {
		t.Fatal(err)
	}
	gateway, err := newGatewayWithLocalFeatures(core.URL, t.TempDir(), nil, nil, nil, agents)
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		token string
		found bool
	}{
		{"seller-a", true}, {"seller-b", false},
	} {
		req := httptest.NewRequest(http.MethodGet, companyRuntimeCanvasPath, nil)
		req.Header.Set("Authorization", "Bearer "+test.token)
		rec := httptest.NewRecorder()
		gateway.ServeHTTP(rec, req)
		if rec.Code != http.StatusOK || strings.Contains(rec.Body.String(), "Private brief") != test.found {
			t.Fatalf("canvas identity boundary failed: %d %s", rec.Code, rec.Body.String())
		}
	}
	req := httptest.NewRequest(http.MethodPost, companyRuntimeCanvasPath,
		strings.NewReader(`{"prompt":"New brief","package":"strategist"}`))
	req.Header.Set("Authorization", "Bearer seller-b")
	rec := httptest.NewRecorder()
	gateway.ServeHTTP(rec, req)
	var submitted companyCanvas
	if rec.Code != http.StatusAccepted || json.Unmarshal(rec.Body.Bytes(), &submitted) != nil || len(submitted.Nodes) != 1 {
		t.Fatalf("canvas gateway did not enqueue a run: %d %s", rec.Code, rec.Body.String())
	}
	waitCanvas(t, agents, "local-runtime:seller-b", submitted.Nodes[0].ID, "completed")
}
