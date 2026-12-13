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
