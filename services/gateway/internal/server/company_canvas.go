package server

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"strings"
)

const (
	companyRuntimeCanvasPath = "/api/company-agents/canvas"
	companyBuilderCanvasPath = "/api/builder-draft/company-agents/canvas"
	companyCanvasMaxNodes    = 60
	companyCanvasMaxJobs     = 16
	companyCanvasMaxContext  = 16000
)

type companyCanvasNode struct {
	ID       string        `json:"id"`
	ParentID string        `json:"parentId"`
	Prompt   string        `json:"prompt"`
	Package  string        `json:"package"`
	Status   string        `json:"status"`
	Error    string        `json:"error,omitempty"`
	X        int           `json:"x"`
	Y        int           `json:"y"`
	Result   *companyDraft `json:"result,omitempty"`
	Brief    string        `json:"brief,omitempty"`
	Revision string        `json:"revision,omitempty"`
	Strategy string        `json:"strategy,omitempty"`
}

type companyCanvas struct {
	Version int                 `json:"version"`
	Nodes   []companyCanvasNode `json:"nodes"`
}

type companyCanvasRequest struct {
	ParentID string `json:"parentId"`
	Prompt   string `json:"prompt"`
	Package  string `json:"package"`
	ID       string `json:"id"`
	X        int    `json:"x"`
	Y        int    `json:"y"`
}

func (a *companyAgents) canvasFile(owner string) string {
	digest := sha256.Sum256([]byte(owner))
	return filepath.Join(a.canvasRoot, fmt.Sprintf("%x.json", digest))
}

// The caller holds a.mu while reading or writing a canvas.
func (a *companyAgents) readCanvas(owner string) (companyCanvas, error) {
	canvas := companyCanvas{Version: 1, Nodes: []companyCanvasNode{}}
	f, err := os.Open(a.canvasFile(owner))
	if errors.Is(err, os.ErrNotExist) {
		return canvas, nil
	}
	if err != nil {
		return canvas, err
	}
	defer f.Close()
	data, err := io.ReadAll(io.LimitReader(f, 2*1024*1024+1))
	if err != nil || len(data) > 2*1024*1024 {
		return canvas, errors.New("unable to read canvas within storage limit")
	}
	if err := json.Unmarshal(data, &canvas); err != nil || canvas.Version != 1 || canvas.Nodes == nil || len(canvas.Nodes) > companyCanvasMaxNodes {
		return canvas, errors.New("invalid canvas storage")
	}
	return canvas, nil
}

func (a *companyAgents) writeCanvas(owner string, canvas companyCanvas) error {
	data, err := json.Marshal(canvas)
	if err != nil {
		return err
	}
	if len(data) > 2*1024*1024 {
		return errors.New("canvas storage limit exceeded")
	}
	if err := os.MkdirAll(a.canvasRoot, 0700); err != nil {
		return err
	}
	return atomicBuilderFile(a.canvasFile(owner), data)
}

func canvasNode(canvas *companyCanvas, id string) *companyCanvasNode {
	for i := range canvas.Nodes {
		if canvas.Nodes[i].ID == id {
			return &canvas.Nodes[i]
		}
	}
	return nil
}

func (a *companyAgents) localCanvasRoute(w http.ResponseWriter, r *http.Request, identity *moneyAccountService) {
	if a == nil {
		a.canvasRoute(w, r, "")
		return
	}
	actor, err := identity.actorID(r)
	if err != nil {
		var apiErr *deploymentError
		if errors.As(err, &apiErr) {
			jsonError(w, apiErr.status, apiErr.code, apiErr.message)
		} else {
			log.Printf("company canvas identity lookup failed (%T)", err)
			jsonError(w, 503, "identity_unavailable", "Account identity is temporarily unavailable.")
		}
		return
	}
	a.canvasRoute(w, r, "local-runtime:"+actor)
}

func (a *companyAgents) canvasRoute(w http.ResponseWriter, r *http.Request, owner string) {
	if a == nil || a.canvasRoot == "" {
		jsonError(w, 503, "company_canvas_unavailable", "Company agent canvas storage is not configured.")
		return
	}
	if r.Method != http.MethodGet && r.Method != http.MethodPost && r.Method != http.MethodPatch && r.Method != http.MethodDelete {
		w.Header().Set("Allow", "GET, POST, PATCH, DELETE")
		jsonError(w, 405, "method_not_allowed", "Use GET, POST, PATCH or DELETE.")
		return
	}
	var input companyCanvasRequest
	if r.Method == http.MethodPost || r.Method == http.MethodPatch {
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 8192))
		if err != nil || decodeCompanyJSON(data, &input) != nil {
			jsonError(w, 400, "invalid_canvas_request", "Invalid canvas request.")
			return
		}
	}
	a.mu.Lock()
	defer a.mu.Unlock()
	canvas, err := a.readCanvas(owner)
	if err != nil {
		log.Printf("company canvas read failed: %v", err)
		jsonError(w, 500, "storage_error", "Unable to read the company canvas.")
		return
	}
	changed := false
	for i := range canvas.Nodes {
		node := &canvas.Nodes[i]
		if (node.Status == "queued" || node.Status == "running") && !a.canvasJobs[owner+":"+node.ID] {
			node.Status, node.Error = "failed", "The gateway stopped before this run finished."
			changed = true
		}
	}
	if changed {
		if err := a.writeCanvas(owner, canvas); err != nil {
			log.Printf("company canvas recovery failed: %v", err)
			jsonError(w, 500, "storage_error", "Unable to recover the company canvas.")
			return
		}
	}
	switch r.Method {
	case http.MethodGet:
		builderJSON(w, 200, canvas)
	case http.MethodDelete:
		for _, node := range canvas.Nodes {
			if a.canvasJobs[owner+":"+node.ID] {
				jsonError(w, 409, "company_canvas_busy", "Wait for canvas runs to finish before clearing.")
				return
			}
		}
		if err := os.Remove(a.canvasFile(owner)); err != nil && !errors.Is(err, os.ErrNotExist) {
			log.Printf("company canvas clear failed: %v", err)
			jsonError(w, 500, "storage_error", "Unable to clear the company canvas.")
			return
		}
		builderJSON(w, 200, nil)
	case http.MethodPatch:
		node := canvasNode(&canvas, input.ID)
		if node == nil || input.X < 0 || input.X > 12000 || input.Y < 0 || input.Y > 12000 {
			jsonError(w, 400, "invalid_canvas_position", "Choose an existing node and a valid position.")
			return
		}
		node.X, node.Y = input.X, input.Y
		if err := a.writeCanvas(owner, canvas); err != nil {
			log.Printf("company canvas position failed: %v", err)
			jsonError(w, 500, "storage_error", "Unable to save the node position.")
			return
		}
		builderJSON(w, 200, canvas)
	case http.MethodPost:
		input.Prompt = strings.TrimSpace(input.Prompt)
		if !companyText(input.Prompt, 1200) || len(canvas.Nodes) >= companyCanvasMaxNodes {
			jsonError(w, 400, "invalid_canvas_prompt", "Enter a brief or revision within 1,200 bytes; a canvas can contain at most 60 nodes.")
			return
		}
		if len(a.canvasJobs) >= companyCanvasMaxJobs {
			jsonError(w, 429, "company_canvas_full", "The company agent queue is full. Try again shortly.")
			return
		}
		var previous companySnapshot
		var ancestors []companyCanvasContext
		x, y := 20, 20+len(canvas.Nodes)*200
		if input.ParentID != "" {
			parent := canvasNode(&canvas, input.ParentID)
			if parent == nil || parent.Status != "completed" || parent.Result == nil {
				jsonError(w, 400, "invalid_canvas_parent", "Choose a completed node to branch from.")
				return
			}
			input.Package = parent.Package
			previous = companySnapshot{brief: parent.Brief, revision: parent.Revision, strategy: parent.Strategy, result: *parent.Result}
			var ok bool
			ancestors, ok = canvasAncestors(&canvas, parent.ParentID)
			if !ok {
				jsonError(w, 400, "company_canvas_context_limit", "This branch exceeds the context limit. Start a new brief.")
				return
			}
			x = parent.X + 340
		}
		if _, ok := companyContract(input.Package); !ok {
			jsonError(w, 400, "invalid_company_package", "Choose a supported Company Agents package.")
			return
		}
		if x > 12000 || y > 12000 {
			jsonError(w, 400, "company_canvas_full", "The canvas position limit was reached.")
			return
		}
		node := companyCanvasNode{ID: rand.Text(), ParentID: input.ParentID, Prompt: input.Prompt, Package: input.Package, Status: "queued", X: x, Y: y}
		canvas.Nodes = append(canvas.Nodes, node)
		if err := a.writeCanvas(owner, canvas); err != nil {
			log.Printf("company canvas enqueue failed: %v", err)
			jsonError(w, 500, "storage_error", "Unable to queue the company agent run.")
			return
		}
		a.canvasJobs[owner+":"+node.ID] = true
		go a.runCanvas(owner, node, previous, ancestors)
		builderJSON(w, http.StatusAccepted, canvas)
	}
}

type companyCanvasContext struct {
	Prompt   string       `json:"prompt"`
	Strategy string       `json:"strategy,omitempty"`
	Result   companyDraft `json:"result"`
}

func canvasAncestors(canvas *companyCanvas, id string) ([]companyCanvasContext, bool) {
	var reverse []companyCanvasContext
	for id != "" {
		if len(reverse) >= companyCanvasMaxNodes {
			return nil, false
		}
		node := canvasNode(canvas, id)
		if node == nil || node.Status != "completed" || node.Result == nil {
			return nil, false
		}
		reverse = append(reverse, companyCanvasContext{Prompt: node.Prompt, Strategy: node.Strategy, Result: *node.Result})
		id = node.ParentID
	}
	for i, j := 0, len(reverse)-1; i < j; i, j = i+1, j-1 {
		reverse[i], reverse[j] = reverse[j], reverse[i]
	}
	data, err := json.Marshal(reverse)
	return reverse, err == nil && len(data) <= companyCanvasMaxContext
}

func (a *companyAgents) updateCanvasNode(owner, id string, update func(*companyCanvasNode)) error {
	a.mu.Lock()
	defer a.mu.Unlock()
	canvas, err := a.readCanvas(owner)
	if err != nil {
		return err
	}
	node := canvasNode(&canvas, id)
	if node == nil {
		return errors.New("canvas node disappeared")
	}
	update(node)
	return a.writeCanvas(owner, canvas)
}

func (a *companyAgents) runCanvas(owner string, node companyCanvasNode, previous companySnapshot, ancestors []companyCanvasContext) {
	defer func() {
		a.mu.Lock()
		delete(a.canvasJobs, owner+":"+node.ID)
		a.mu.Unlock()
	}()
	a.run <- struct{}{}
	defer func() { <-a.run }()
	if err := a.updateCanvasNode(owner, node.ID, func(n *companyCanvasNode) { n.Status = "running" }); err != nil {
		log.Printf("company canvas run state failed: %v", err)
		return
	}
	ctx, cancel := context.WithTimeout(context.Background(), companyRunLimit)
	defer cancel()
	runner := a
	var stop func() error
	if a.openHost != nil {
		client, closeHost, err := a.openHost(ctx)
		if err != nil {
			a.failCanvas(owner, node.ID, "Unable to start the local agent container.", err)
			return
		}
		stop = closeHost
		runner = newCompanyAgentsWithClient("http://127.0.0.1:11434/api/chat", a.models, client)
	}
	prompt := companyPrompt{Prompt: node.Prompt, Package: node.Package, ancestors: ancestors}
	if node.ParentID != "" {
		prompt.HistoryID = previous.result.HistoryID
	}
	next, err := runner.generate(ctx, prompt, previous)
	if stop != nil {
		if cleanupErr := stop(); cleanupErr != nil {
			a.failCanvas(owner, node.ID, "The local agent container could not be removed. Check the gateway logs.", cleanupErr)
			return
		}
	}
	if ctx.Err() != nil {
		a.failCanvas(owner, node.ID, "The agent run timed out.", ctx.Err())
		return
	}
	if err != nil {
		a.failCanvas(owner, node.ID, "The agents could not produce a valid result. Check the gateway logs.", err)
		return
	}
	if err := a.updateCanvasNode(owner, node.ID, func(n *companyCanvasNode) {
		n.Status, n.Result, n.Brief, n.Revision, n.Strategy = "completed", &next.result, next.brief, next.revision, next.strategy
	}); err != nil {
		log.Printf("company canvas result save failed: %v", err)
	}
}

func (a *companyAgents) failCanvas(owner, id, message string, cause error) {
	log.Printf("company canvas run failed: %v", cause)
	if err := a.updateCanvasNode(owner, id, func(n *companyCanvasNode) { n.Status, n.Error = "failed", message }); err != nil {
		log.Printf("company canvas failure save failed: %v", err)
	}
}
