package server

import (
	"context"
	"encoding/json"
	"io"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"reflect"
	"strings"
	"testing"
	"time"
)

func TestFirstBuilderPublishRecordsVersionOne(t *testing.T) {
	t.Setenv("COOKIST_TEST_TERRAFORM_HELPER", "1")
	w, _ := testWorker(t)
	body := `{"name":"First","region":"us-west-2","template":"builder","style":"classic","blocks":[{"id":"heading","type":"heading","text":"First page","align":"left","size":"large"}]}`
	if rec := requestDeployment(w, "POST", "Bearer owner", body); rec.Code != 202 {
		t.Fatalf("publish returned %d: %s", rec.Code, rec.Body)
	}
	d := waitDeployment(t, w, "ready")
	path := "/api/deployments/" + d.ID + "/publish-history"
	request := httptest.NewRequest("GET", path, nil)
	request.Header.Set("Authorization", "Bearer owner")
	rec := httptest.NewRecorder()
	w.ServeHTTP(rec, request)
	var history []publishSummary
	if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &history) != nil || len(history) != 1 ||
		d.PublishVersion != 1 || history[0].Version != 1 || history[0].PublishedAt == "" || history[0].Name != "First" {
		t.Fatalf("initial version: deployment=%+v, response=%d %s", d, rec.Code, rec.Body)
	}
}

func TestBuilderUpdateAndRestoreCannotRemoveDynamicCollections(t *testing.T) {
	w, _ := testWorker(t)
	d, prior := builderPublishedFixture(t, w)
	dir := filepath.Join(w.root, d.ID)
	current := prior
	current.Dynamic = &dynamicConfig{Collections: []dynamicCollection{{
		ID: "requests", Name: "Requests", Read: "own", Create: "members", Update: "own", Delete: "own",
		Fields: []dynamicField{{ID: "title", Label: "Title", Type: "text", Required: true}},
	}}}
	if err := saveBuilderDesign(dir, current); err != nil {
		t.Fatal(err)
	}
	for _, restoredFrom := range []int64{0, 1} {
		rec := httptest.NewRecorder()
		w.startBuilderUpdate(rec, httptest.NewRequest("POST", "/", nil), builderTestAccess(), dir, d, prior,
			[]publishRevision{{Version: 1, Design: prior}}, restoredFrom)
		if rec.Code != 409 {
			t.Fatalf("restoredFrom %d: expected immutable settings error, got %d: %s", restoredFrom, rec.Code, rec.Body)
		}
	}
}

func TestBuilderPublishHistoryRollbackPreservesSiteAndLeads(t *testing.T) {
	w, _ := testWorker(t)
	original, req := builderPublishedFixture(t, w)
	w.publicOrigin = "https://portal.example"
	dir := filepath.Join(w.root, original.ID)
	base := "/api/deployments/" + original.ID
	access := builderTestAccess()
	historyRequest := func(method, body string, access deploymentAccess) *httptest.ResponseRecorder {
		t.Helper()
		rec := httptest.NewRecorder()
		if !w.publishHistoryRoute(rec, httptest.NewRequest(method, base+"/publish-history", strings.NewReader(body)), access) {
			t.Fatal("history route was not found")
		}
		return rec
	}
	readSummaries := func() []publishSummary {
		t.Helper()
		rec := historyRequest("GET", "", access)
		var summaries []publishSummary
		if rec.Code != 200 || json.Unmarshal(rec.Body.Bytes(), &summaries) != nil {
			t.Fatalf("history returned %d: %s", rec.Code, rec.Body)
		}
		return summaries
	}
	if summaries := readSummaries(); len(summaries) != 1 || summaries[0].Version != 1 || summaries[0].PublishedAt != "" {
		t.Fatalf("legacy baseline: %+v", summaries)
	}
	commands := []string{}
	unsafePlan := false
	w.execute = func(_ context.Context, _ string, _ io.Writer, args ...string) ([]byte, error) {
		commands = append(commands, args[0])
		switch args[0] {
		case "plan":
			for _, arg := range args {
				if name, ok := strings.CutPrefix(arg, "-out="); ok {
					return nil, os.WriteFile(name, nil, 0600)
				}
			}
			t.Error("update did not create a saved plan")
		case "show":
			if unsafePlan {
				return []byte(strings.Replace(string(safeBuilderTestPlan()), `["update"]`, `["delete","create"]`, 1)), nil
			}
			return safeBuilderTestPlan(), nil
		}
		return nil, nil
	}
	req.Name, req.Style = "Revised", "warm"
	req.Blocks = append(req.Blocks, pageBlock{ID: "contact", Type: "contact", Text: "Write to us", Align: "left", Size: "medium"})
	body, err := json.Marshal(req)
	if err != nil {
		t.Fatal(err)
	}
	if rec := builderRouteRequest(t, w, access, "PATCH", base+"/design", string(body)); rec.Code != 202 {
		t.Fatalf("republish: %d %s", rec.Code, rec.Body)
	}
	published := waitBuilderUpdate(t, w, original.ID)
	if published.Status != "ready" || published.PublishVersion != 2 {
		t.Fatalf("new publish: %+v", published)
	}
	if summaries := readSummaries(); len(summaries) != 2 || !reflect.DeepEqual(summaries[0].Changes,
		[]string{"Site title changed", "Site style changed", "Page content or layout changed"}) {
		t.Fatalf("revision summaries: %+v", summaries)
	}
	if rec := sendLead(w, published, "contact", published.URL, url.Values{
		"name": {"Visitor"}, "email": {"visitor@example.com"}, "message": {"Let me know"}, "consent": {"yes"},
	}); rec.Code != 201 {
		t.Fatalf("lead: %d %s", rec.Code, rec.Body)
	}

	const restore = `{"version":1,"currentVersion":2}`
	outsider := access
	outsider.TenantID = "tenant-two"
	if rec := historyRequest("POST", restore, outsider); rec.Code != 404 {
		t.Fatalf("cross-tenant rollback: %d", rec.Code)
	}
	readOnly := access
	readOnly.CanCreate = false
	if rec := historyRequest("POST", restore, readOnly); rec.Code != 403 {
		t.Fatalf("read-only rollback: %d", rec.Code)
	}
	if rec := historyRequest("POST", `{"version":1,"currentVersion":3}`, access); rec.Code != 409 {
		t.Fatalf("stale rollback: %d %s", rec.Code, rec.Body)
	}
	commands, unsafePlan = nil, true
	if rec := historyRequest("POST", restore, access); rec.Code != 202 {
		t.Fatalf("rollback: %d %s", rec.Code, rec.Body)
	}
	rejected := waitBuilderUpdate(t, w, original.ID)
	if rejected.Status != "ready" || rejected.PublishVersion != 2 || rejected.LastUpdateError == "" ||
		!reflect.DeepEqual(commands, []string{"plan", "show"}) || len(readSummaries()) != 2 {
		t.Fatalf("unsafe rollback changed the site: %+v, commands %v", rejected, commands)
	}

	commands, unsafePlan = nil, false
	if rec := historyRequest("POST", restore, access); rec.Code != 202 {
		t.Fatalf("rollback retry: %d %s", rec.Code, rec.Body)
	}
	restored := waitBuilderUpdate(t, w, original.ID)
	if restored.Status != "ready" || restored.PublishVersion != 3 || restored.Name != original.Name ||
		restored.URL != original.URL || restored.CreatedBy != original.CreatedBy || restored.TenantID != original.TenantID ||
		restored.Region != original.Region || !reflect.DeepEqual(commands, []string{"plan", "show", "apply"}) {
		t.Fatalf("rollback result: %+v, commands %v", restored, commands)
	}
	saved, err := readBuilderDesign(dir)
	if err != nil || saved.Style != original.Style || len(saved.Blocks) != 1 || saved.Blocks[0].Text != "Published" {
		t.Fatalf("saved design was not restored: %+v (%v)", saved, err)
	}
	leads, err := readLeadInbox(filepath.Join(dir, "submissions"))
	if err != nil || len(leads) != 1 || leads[0].Name != "Visitor" {
		t.Fatalf("rollback changed leads: %+v (%v)", leads, err)
	}
	if summaries := readSummaries(); len(summaries) != 3 || summaries[0].Version != 3 ||
		summaries[0].RestoredFrom != 1 || summaries[1].Name != "Revised" {
		t.Fatalf("rollback history: %+v", summaries)
	}
}

func TestPublishHistoryRetainsMostRecentVersions(t *testing.T) {
	w, _ := testWorker(t)
	d, design := builderPublishedFixture(t, w)
	dir := filepath.Join(w.root, d.ID)
	history := make([]publishRevision, 0, publishHistoryLimit+2)
	for i := int64(1); i <= publishHistoryLimit+2; i++ {
		history = append(history, publishRevision{Version: i, PublishedAt: time.Now().UTC().Format(time.RFC3339Nano), Design: design})
	}
	if err := savePublishHistory(dir, history); err != nil {
		t.Fatal(err)
	}
	d.PublishVersion = history[len(history)-1].Version
	saved, err := readPublishHistory(dir, d, design)
	if err != nil || len(saved) != publishHistoryLimit || saved[0].Version != 3 || saved[len(saved)-1].Version != d.PublishVersion {
		t.Fatalf("retention did not keep latest revisions: %d (%v)", len(saved), err)
	}
}
