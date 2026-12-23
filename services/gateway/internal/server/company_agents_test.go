package server

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"
)

func TestCompanyAgentsHandoffsAndHistory(t *testing.T) {
	var calls atomic.Int32
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Model    string `json:"model"`
			Messages []struct {
				Content string `json:"content"`
			} `json:"messages"`
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil || len(request.Messages) != 2 {
			t.Error("invalid Ollama request")
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		call := calls.Add(1)
		input := request.Messages[1].Content
		if !strings.Contains(input, "Coffee carts") || (call > 3 &&
			(!strings.Contains(input, `"previousStrategy":"Serve office commuters"`) ||
				!strings.Contains(input, `"previousPlan":["Interview commuters"`) ||
				!strings.Contains(input, `"previousWebsite":{`) || !strings.Contains(input, "Your morning cup."))) {
			t.Errorf("call %d missing brief or prior handoff: %s", call, input)
		}
		content := ""
		switch call % 3 {
		case 1:
			if request.Model != "strategy" || (call == 4 && !strings.Contains(input, "Focus on stations")) {
				t.Errorf("incorrect strategy input: %s", input)
			}
			content = `{"positioning":"Serve office commuters"}`
		case 2:
			if request.Model != "launch" || !strings.Contains(input, `"strategy":"Serve office commuters"`) {
				t.Errorf("planner did not receive strategy: %s", input)
			}
			content = `{"plan":["Interview commuters","Pilot in one station","Measure demand"]}`
		case 0:
			if request.Model != "website" || !strings.Contains(input, `"launchPlan":["Interview commuters"`) {
				t.Errorf("website did not receive the plan: %s", input)
			}
			content = `{"name":"Coffee Cart","style":"warm","blocks":[{"type":"heading","text":"Good coffee on the go"},{"type":"text","text":"Your morning cup."}]}`
			if call == 6 {
				content = strings.Replace(content, `"type":"text"`, `"type":"button"`, 1)
			}
		}
		_ = json.NewEncoder(w).Encode(map[string]any{"done": true, "message": map[string]string{"content": content}})
	}))
	defer model.Close()
	worker, core := testWorker(t)
	worker.companyAgents = newCompanyAgents(model.URL+"/api/chat", [3]string{"strategy", "launch", "website"})
	gateway, err := newGateway(core.URL, t.TempDir(), nil, worker)
	if err != nil {
		t.Fatal(err)
	}
	request := func(method, body string, status int) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		req := httptest.NewRequest(method, companyAgentsPath, strings.NewReader(body))
		req.Header.Set("Authorization", "Bearer owner")
		gateway.ServeHTTP(rec, req)
		if rec.Code != status {
			t.Fatalf("%s: status %d, want %d: %s", method, rec.Code, status, rec.Body)
		}
		return rec
	}
	if body := request("GET", "", 200).Body.String(); body != "null\n" {
		t.Fatalf("unexpected empty cache response: %s", body)
	}
	initial := request("POST", `{"prompt":"Coffee carts"}`, 200).Body.String()
	var result companyDraft
	if err := json.Unmarshal([]byte(initial), &result); err != nil || result.HistoryID == "" ||
		result.Package != companyBundle || result.Draft == nil ||
		result.Draft.Template != "builder" || len(result.Draft.Blocks) != 2 || result.Draft.Blocks[1].Text != "Your morning cup." ||
		len(result.Plan) != 3 {
		t.Fatalf("invalid draft response: %s", initial)
	}
	other := httptest.NewRequest("GET", companyAgentsPath, nil)
	other.Header.Set("Authorization", "Bearer other")
	denied := httptest.NewRecorder()
	gateway.ServeHTTP(denied, other)
	if denied.Code != http.StatusForbidden || strings.Contains(denied.Body.String(), result.HistoryID) {
		t.Fatalf("private history was not protected: %d %s", denied.Code, denied.Body)
	}
	request("POST", `{"prompt":"Different company"}`, 409)
	request("POST", `{"prompt":"Change roles","package":"strategist","historyId":"`+result.HistoryID+`"}`, 409)
	request("POST", `{"prompt":"Focus on stations","historyId":"`+result.HistoryID+`"}`, 502)
	if body := request("GET", "", 200).Body.String(); body != initial {
		t.Fatalf("failed revision changed the cached result: %s", body)
	}
	revised := request("POST", `{"prompt":"Focus on stations","historyId":"`+result.HistoryID+`"}`, 200).Body.String()
	oldID := result.HistoryID
	if err := json.Unmarshal([]byte(revised), &result); err != nil || result.HistoryID == oldID {
		t.Fatalf("successful revision did not change the history ID: %s", revised)
	}
	request("DELETE", `{"historyId":"`+oldID+`"}`, 409)
	request("DELETE", `{"historyId":"`+result.HistoryID+`"}`, 200)
	if body := request("GET", "", 200).Body.String(); body != "null\n" {
		t.Fatalf("history not deleted: %s", body)
	}
	if calls.Load() != 9 {
		t.Fatalf("unexpected number of model calls: %d", calls.Load())
	}
}

func TestCompanyAgentStandalonePackages(t *testing.T) {
	var calls atomic.Int32
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var request struct {
			Model string `json:"model"`
		}
		if err := json.NewDecoder(r.Body).Decode(&request); err != nil {
			t.Error(err)
			w.WriteHeader(http.StatusBadRequest)
			return
		}
		calls.Add(1)
		content := map[string]string{
			"strategy": `{"positioning":"Serve office commuters"}`,
			"launch":   `{"plan":["Interview commuters","Pilot in one station","Measure demand"]}`,
			"website":  `{"name":"Coffee Cart","style":"warm","blocks":[{"type":"heading","text":"Good coffee on the go"},{"type":"text","text":"Your morning cup."}]}`,
		}[request.Model]
		_ = json.NewEncoder(w).Encode(map[string]any{"done": true, "message": map[string]string{"content": content}})
	}))
	defer model.Close()
	for _, id := range []string{companyStrategist, companyPlanner, companyCopywriter, "unlisted"} {
		t.Run(id, func(t *testing.T) {
			worker, core := testWorker(t)
			worker.companyAgents = newCompanyAgents(model.URL+"/api/chat", [3]string{"strategy", "launch", "website"})
			gateway, err := newGateway(core.URL, t.TempDir(), nil, worker)
			if err != nil {
				t.Fatal(err)
			}
			before := calls.Load()
			rec := httptest.NewRecorder()
			req := httptest.NewRequest(http.MethodPost, companyAgentsPath, strings.NewReader(`{"prompt":"Coffee carts","package":"`+id+`"}`))
			req.Header.Set("Authorization", "Bearer owner")
			gateway.ServeHTTP(rec, req)
			if id == "unlisted" {
				if rec.Code != http.StatusBadRequest || calls.Load() != before {
					t.Fatalf("unlisted package reached a model or was not rejected: %d %s", rec.Code, rec.Body)
				}
				return
			}
			var result companyDraft
			if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &result) != nil ||
				result.Package != id || result.HistoryID == "" || calls.Load() != before+1 ||
				(result.Positioning != "") != (id == companyStrategist) ||
				(len(result.Plan) == 3) != (id == companyPlanner) ||
				(result.Draft != nil) != (id == companyCopywriter) {
				t.Fatalf("unexpected standalone result: %d %s", rec.Code, rec.Body)
			}
		})
	}
}

func TestCompanyAgentCacheIsolationAndExpiry(t *testing.T) {
	a := newCompanyAgents("", [3]string{})
	now := time.Now()
	owner := builderDraftOwner(deploymentAccess{ActorID: "actor", TenantID: "tenant"})
	otherActor := builderDraftOwner(deploymentAccess{ActorID: "other", TenantID: "tenant"})
	otherTenant := builderDraftOwner(deploymentAccess{ActorID: "actor", TenantID: "other"})
	a.save(owner, companySnapshot{brief: "Private brief"}, now)
	for _, key := range []string{otherActor, otherTenant} {
		if _, found := a.cached(key, now); found {
			t.Fatal("cache entry leaked across an actor or tenant boundary")
		}
	}
	if entry, found := a.cached(owner, now.Add(companyCacheTTL-time.Second)); !found || entry.brief != "Private brief" {
		t.Fatal("unexpired history was lost")
	}
	if _, found := a.cached(owner, now.Add(companyCacheTTL)); found {
		t.Fatal("expired brief was returned")
	}
}
func TestLocalCompanyRuntimeRequiresCognitoAndLoopback(t *testing.T) {
	models := [3]string{"strategy", "planner", "copywriter"}
	for _, cfg := range []struct{ host, mode string }{{"0.0.0.0", "cognito"}, {"127.0.0.1", "demo"}} {
		if _, err := openCompanyAgentRuntime(cfg.host, cfg.mode, models); err == nil {
			t.Errorf("accepted unsafe company runtime configuration: %+v", cfg)
		}
	}
	if _, err := openCompanyAgentRuntime("127.0.0.1", "cognito", [3]string{"model:cloud", "planner", "copywriter"}); err == nil {
		t.Error("accepted a cloud model")
	}
}

func TestLocalCompanyRuntimeRunsWithoutDeployments(t *testing.T) {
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
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var req struct {
			Model  string `json:"model"`
			Format struct {
				Required []string `json:"required"`
			} `json:"format"`
		}
		if err := json.NewDecoder(r.Body).Decode(&req); err != nil || req.Model != "strategy" ||
			len(req.Format.Required) != 1 || req.Format.Required[0] != "positioning" {
			t.Errorf("wrong runtime model request: %+v, %v", req, err)
		}
		_, _ = w.Write([]byte(`{"done":true,"message":{"content":"{\"positioning\":\"Coffee for commuters.\"}"}}`))
	}))
	defer model.Close()
	agents := newCompanyAgents(model.URL, [3]string{"strategy", "planner", "copywriter"})
	gateway, err := newGatewayWithLocalFeatures(core.URL, t.TempDir(), nil, nil, nil, agents)
	if err != nil {
		t.Fatal(err)
	}
	request := func(method, token, body string) *httptest.ResponseRecorder {
		r := httptest.NewRequest(method, companyRuntimePath, strings.NewReader(body))
		if token != "" {
			r.Header.Set("Authorization", "Bearer "+token)
		}
		w := httptest.NewRecorder()
		gateway.ServeHTTP(w, r)
		return w
	}
	brief := `{"prompt":"Coffee cart","package":"strategist"}`
	if w := request(http.MethodPost, "", brief); w.Code != http.StatusUnauthorized {
		t.Fatalf("signed-out response = %d, want 401", w.Code)
	}
	if w := request(http.MethodPost, "seller-a", brief); w.Code != http.StatusOK || !strings.Contains(w.Body.String(), "Coffee for commuters.") {
		t.Fatalf("standalone run = %d %s", w.Code, w.Body)
	}
	if w := request(http.MethodGet, "seller-b", ""); w.Code != http.StatusOK || strings.TrimSpace(w.Body.String()) != "null" {
		t.Fatalf("another user's history = %d %s, want empty", w.Code, w.Body)
	}
}
