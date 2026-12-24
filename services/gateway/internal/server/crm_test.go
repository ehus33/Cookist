package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

type crmResponse struct {
	Enabled    bool          `json:"enabled"`
	CanToggle  bool          `json:"canToggle"`
	Customers  []crmCustomer `json:"customers"`
	NextCursor string        `json:"nextCursor"`
}

func crmRequest(t *testing.T, f *dynamicFixture, access deploymentAccess, method, path, body string) *httptest.ResponseRecorder {
	t.Helper()
	r := httptest.NewRequest(method, path, strings.NewReader(body))
	rw := httptest.NewRecorder()
	if !f.worker.crmRoute(rw, r, access) {
		t.Fatalf("CRM route did not handle %s", path)
	}
	return rw
}

func crmPage(t *testing.T, rw *httptest.ResponseRecorder) crmResponse {
	t.Helper()
	dynamicWantStatus(t, rw, 200)
	var page crmResponse
	if err := json.Unmarshal(rw.Body.Bytes(), &page); err != nil {
		t.Fatal(err)
	}
	return page
}

func TestCRMSitePaginationIsolationAndToggle(t *testing.T) {
	f := newDynamicFixture(t)
	base := "/api/deployments/" + f.app + "/crm"
	page := crmPage(t, crmRequest(t, f, f.access, "GET", base, ""))
	if page.Enabled || !page.CanToggle || len(page.Customers) != 0 {
		t.Fatalf("unexpected default CRM state: %+v", page)
	}
	dynamicWantStatus(t, crmRequest(t, f, f.access, "PUT", base, `{"enabled":true}`), 200)
	for i := 0; i < 12; i++ {
		body := fmt.Sprintf(`{"name":"Person %d","email":"person%d@example.com"}`, i, i)
		dynamicWantStatus(t, crmRequest(t, f, f.access, "POST", base+"/customers", body), 201)
	}
	dynamicWantStatus(t, crmRequest(t, f, f.access, "POST", base+"/customers", `{"name":"Duplicate","email":"PERSON0@example.com"}`), 409)
	page = crmPage(t, crmRequest(t, f, f.access, "GET", base, ""))
	if len(page.Customers) != 10 || page.NextCursor == "" {
		t.Fatalf("first page = %+v", page)
	}
	id := page.Customers[0].ID
	next := page.NextCursor
	page = crmPage(t, crmRequest(t, f, f.access, "GET", base+"?cursor="+url.QueryEscape(next), ""))
	if len(page.Customers) != 2 || page.NextCursor != "" {
		t.Fatalf("second page = %+v", page)
	}
	dynamicWantStatus(t, crmRequest(t, f, f.access, "PATCH", base+"/customers/"+id, `{"status":"onboarding","note":"Welcome"}`), 200)
	filtered := crmPage(t, crmRequest(t, f, f.access, "GET", base+"?status=onboarding", ""))
	if len(filtered.Customers) != 1 || filtered.Customers[0].ID != id || filtered.Customers[0].Note != "Welcome" {
		t.Fatalf("filtered customers = %+v", filtered)
	}
	dynamicWantStatus(t, crmRequest(t, f, f.access, "GET", base+"?status=active&cursor="+url.QueryEscape(next), ""), 400)
	other := f.access
	other.TenantID = "tenant-two"
	dynamicWantStatus(t, crmRequest(t, f, other, "GET", base, ""), 404)
	dynamicWantStatus(t, crmRequest(t, f, f.access, "PUT", base, `{"enabled":false}`), 200)
	dynamicWantStatus(t, crmRequest(t, f, f.access, "PATCH", base+"/customers/"+id, `{"status":"active","note":""}`), 409)
	if got := crmPage(t, crmRequest(t, f, f.access, "GET", base, "")); got.Enabled || len(got.Customers) != 0 {
		t.Fatalf("disabled CRM exposed customers: %+v", got)
	}
	dynamicWantStatus(t, crmRequest(t, f, f.access, "PUT", base, `{"enabled":true}`), 200)
	filtered = crmPage(t, crmRequest(t, f, f.access, "GET", base+"?status=onboarding", ""))
	if len(filtered.Customers) != 1 || filtered.Customers[0].ID != id {
		t.Fatalf("disable removed saved customer: %+v", filtered)
	}
	longName := fmt.Sprintf(`{"name":%q,"email":"long@example.com"}`, strings.Repeat("a", 160))
	dynamicWantStatus(t, crmRequest(t, f, f.access, "POST", base+"/customers", longName), 201)
}

func TestCRMVisitorSignupLoginAndDeferredWrite(t *testing.T) {
	f := newDynamicFixture(t)
	base := "/api/deployments/" + f.app + "/crm"
	dynamicWantStatus(t, crmRequest(t, f, f.access, "PUT", base, `{"enabled":true}`), 200)
	auth := "/apps/" + f.app + "/auth/"
	dynamicWantStatus(t, f.request(t, "POST", auth+"signup", "", `{"email":"person@example.com","password":"secret-pass"}`, nil, ""), 200)
	page := crmPage(t, crmRequest(t, f, f.access, "GET", base, ""))
	if len(page.Customers) != 1 || page.Customers[0].Email != "person@example.com" {
		t.Fatalf("signup not recorded: %+v", page)
	}
	id := page.Customers[0].ID
	dynamicWantStatus(t, crmRequest(t, f, f.access, "PATCH", base+"/customers/"+id, `{"status":"active","note":"Done"}`), 200)
	dynamicWantStatus(t, f.request(t, "POST", auth+"login", "", `{"email":"person@example.com","password":"secret-pass"}`, nil, ""), 200)
	page = crmPage(t, crmRequest(t, f, f.access, "GET", base, ""))
	if len(page.Customers) != 1 || page.Customers[0].Status != "active" {
		t.Fatalf("login reset or duplicated customer: %+v", page)
	}
	dynamicWantStatus(t, crmRequest(t, f, f.access, "POST", base+"/customers", `{"name":"Person","email":"PERSON@example.com"}`), 200)
	page = crmPage(t, crmRequest(t, f, f.access, "GET", base, ""))
	if len(page.Customers) != 1 || page.Customers[0].Name != "Person" || page.Customers[0].Status != "active" || page.Customers[0].Note != "Done" {
		t.Fatalf("manual import did not preserve the existing customer: %+v", page)
	}
	f.store.fail = errors.New("database unavailable")
	result := f.request(t, "POST", auth+"signup", "", `{"email":"pending@example.com","password":"secret-pass"}`, nil, "")
	dynamicWantStatus(t, result, 200)
	if !strings.Contains(result.Body.String(), "crmWarning") {
		t.Fatal("account creation hid CRM tracking failure")
	}
	f.store.fail = nil
	page = crmPage(t, crmRequest(t, f, f.access, "GET", base, ""))
	if len(page.Customers) != 2 {
		t.Fatalf("pending customer not recovered: %+v", page)
	}
	otherApp := strings.Repeat("b", 32)
	f.saveApp(t, otherApp, "ready", f.access.TenantID, f.design)
	otherBase := "/api/deployments/" + otherApp + "/crm"
	dynamicWantStatus(t, crmRequest(t, f, f.access, "PUT", otherBase, `{"enabled":true}`), 200)
	dynamicWantStatus(t, f.request(t, "POST", "/apps/"+otherApp+"/auth/login", "", `{"email":"person@example.com","password":"secret-pass"}`, nil, ""), 200)
	otherPage := crmPage(t, crmRequest(t, f, f.access, "GET", otherBase, ""))
	if len(otherPage.Customers) != 1 || otherPage.Customers[0].Email != "person@example.com" || otherPage.Customers[0].Status != "new" {
		t.Fatalf("existing visitor not tracked separately on another site: %+v", otherPage)
	}
}

func TestCRMEnableRequiresAvailableStorage(t *testing.T) {
	f := newDynamicFixture(t)
	base := "/api/deployments/" + f.app + "/crm"
	f.store.fail = errors.New("database unavailable")
	dynamicWantStatus(t, crmRequest(t, f, f.access, "PUT", base, `{"enabled":true}`), 503)
	settings, err := readCRMSettings(filepath.Join(f.worker.root, f.app, "crm.json"))
	if err != nil || settings.Enabled {
		t.Fatalf("CRM was enabled without a working database: %+v %v", settings, err)
	}
	f.store.fail = nil
	dynamicWantStatus(t, crmRequest(t, f, f.access, "PUT", base, `{"enabled":true}`), 200)
	f.store.fail = errors.New("database unavailable")
	dynamicWantStatus(t, crmRequest(t, f, f.access, "PUT", base, `{"enabled":false}`), 200)
}

func TestCRMPlatformScopesAndSiteCleanup(t *testing.T) {
	f := newDynamicFixture(t)
	admin := deploymentAccess{ActorID: "owner", TenantID: "owner", Role: "platform_owner", CanDelete: true}
	dynamicWantStatus(t, crmRequest(t, f, admin, "PUT", "/api/crm", `{"enabled":true}`), 200)
	for _, tenant := range []string{"tenant-one", "tenant-two"} {
		body := fmt.Sprintf(`{"name":"Person","email":"person@example.com","tenantId":%q}`, tenant)
		dynamicWantStatus(t, crmRequest(t, f, admin, "POST", "/api/crm/customers", body), 201)
	}

	page := crmPage(t, crmRequest(t, f, f.access, "GET", "/api/crm", ""))
	if page.CanToggle || len(page.Customers) != 1 || page.Customers[0].TenantID != f.access.TenantID {
		t.Fatalf("organization scope incorrect: %+v", page)
	}
	dynamicWantStatus(t, crmRequest(t, f, f.access, "PUT", "/api/crm", `{"enabled":false}`), 403)
	dynamicWantStatus(t, crmRequest(t, f, f.access, "POST", "/api/crm/customers", `{"name":"Other","email":"other@example.com","tenantId":"tenant-two"}`), 403)

	base := "/api/deployments/" + f.app + "/crm"
	dynamicWantStatus(t, crmRequest(t, f, f.access, "PUT", base, `{"enabled":true}`), 200)
	dynamicWantStatus(t, crmRequest(t, f, f.access, "POST", base+"/customers", `{"name":"Visitor","email":"visitor@example.com"}`), 201)
	dynamicWantStatus(t, crmRequest(t, f, f.access, "PUT", base, `{"enabled":false}`), 200)
	dir := filepath.Join(f.worker.root, f.app)
	d, err := readDeployment(dir, f.app)
	if err != nil {
		t.Fatal(err)
	}
	d.Status = "deleting"
	if err := saveDeployment(dir, d); err != nil {
		t.Fatal(err)
	}
	if err := f.worker.dynamicDeleteApp(context.Background(), f.app); err != nil {
		t.Fatal(err)
	}
	if _, err := f.store.Get(context.Background(), f.app, crmCollection, crmID(d.TenantID, "visitor@example.com")); !errors.Is(err, errDynamicNotFound) {
		t.Fatalf("site CRM survived cleanup: %v", err)
	}
	if _, err := os.Stat(filepath.Join(dir, "crm.json")); err != nil {
		t.Fatal(err)
	}
}

func TestCRMPlatformTracksFirstSiteOnlyWhenEnabled(t *testing.T) {
	for _, enableBeforeFirst := range []bool{true, false} {
		t.Run(fmt.Sprintf("enabled_before_first_%t", enableBeforeFirst), func(t *testing.T) {
			w, _ := testWorker(t)
			w.dynamic = &dynamicService{store: &memoryDynamicStore{records: map[string]map[string]dynamicRecord{}}}
			w.execute = func(_ context.Context, dir string, _ io.Writer, args ...string) ([]byte, error) {
				if args[0] == "apply" {
					return nil, os.WriteFile(filepath.Join(dir, "terraform.tfstate"), []byte(`{"version":4,"resources":[]}`), 0600)
				}

				if args[0] == "output" {
					return []byte("https://example.cloudfront.net"), nil
				}
				return nil, nil
			}
			crm := func(method, body string) *httptest.ResponseRecorder {
				r := httptest.NewRequest(method, "/api/crm", strings.NewReader(body))
				r.Header.Set("Authorization", "Bearer owner")
				rw := httptest.NewRecorder()
				w.ServeHTTP(rw, r)
				return rw
			}
			if enableBeforeFirst {
				dynamicWantStatus(t, crm(http.MethodPut, `{"enabled":true}`), 200)
			}
			for i := 0; i < 2; i++ {
				if i == 1 && !enableBeforeFirst {
					dynamicWantStatus(t, crm(http.MethodPut, `{"enabled":true}`), 200)
				}
				result := requestDeployment(w, "POST", "Bearer owner", `{"name":"Site","region":"us-west-2","template":"blank"}`)
				dynamicWantStatus(t, result, 202)
				w.jobs.Wait()
			}
			page := crmPage(t, crm(http.MethodGet, ""))
			want := 0
			if enableBeforeFirst {
				want = 1
			}
			if len(page.Customers) != want {
				t.Fatalf("got %d platform customers, want %d: %+v", len(page.Customers), want, page)
			}
			if want == 1 && page.Customers[0].Identity != "owner" {
				t.Fatalf("incorrect automatically tracked actor: %+v", page.Customers[0])
			}
		})
	}
}

func TestCRMDoesNotTrackFailedPublish(t *testing.T) {
	w, _ := testWorker(t)
	w.dynamic = &dynamicService{store: &memoryDynamicStore{records: map[string]map[string]dynamicRecord{}}}
	w.execute = func(_ context.Context, _ string, _ io.Writer, args ...string) ([]byte, error) {
		if args[0] == "apply" {
			return nil, errors.New("publish failed")
		}
		return nil, nil
	}
	r := httptest.NewRequest(http.MethodPut, "/api/crm", strings.NewReader(`{"enabled":true}`))
	r.Header.Set("Authorization", "Bearer owner")
	rw := httptest.NewRecorder()
	w.ServeHTTP(rw, r)
	dynamicWantStatus(t, rw, 200)
	result := requestDeployment(w, "POST", "Bearer owner", `{"name":"Site","region":"us-west-2","template":"blank"}`)
	dynamicWantStatus(t, result, 202)
	w.jobs.Wait()
	r = httptest.NewRequest(http.MethodGet, "/api/crm", nil)
	r.Header.Set("Authorization", "Bearer owner")
	rw = httptest.NewRecorder()
	w.ServeHTTP(rw, r)
	if page := crmPage(t, rw); len(page.Customers) != 0 {
		t.Fatalf("failed site created a CRM customer: %+v", page.Customers)
	}
}
