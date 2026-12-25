package server

import (
	"archive/zip"
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestCompanyAgentArchives(t *testing.T) {
	for _, id := range []string{companyBundle, companyStrategist, companyPlanner, companyCopywriter} {
		t.Run(id, func(t *testing.T) {
			data, err := companyAgentArchive(id)
			if err != nil {
				t.Fatal(err)
			}
			archive, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
			if err != nil {
				t.Fatal(err)
			}
			files := make(map[string][]byte)
			for _, file := range archive.File {
				reader, err := file.Open()
				if err != nil {
					t.Fatal(err)
				}
				files[file.Name], err = io.ReadAll(reader)
				if err != nil {
					t.Fatal(err)
				}
				if err := reader.Close(); err != nil {
					t.Fatal(err)
				}
			}
			if len(files) != 3 || !bytes.Equal(files["agent.py"], companyAgentPython) {
				t.Fatalf("unexpected package entries: %v", files)
			}
			var manifest struct {
				ID      string `json:"id"`
				Version string `json:"version"`
				Runtime struct {
					Entrypoint string `json:"entrypoint"`
				} `json:"runtime"`
			}
			var listing struct {
				AgentID      string `json:"agentId"`
				AgentVersion string `json:"agentVersion"`
				PublishPrice struct {
					Amount   int64  `json:"amount"`
					Currency string `json:"currency"`
					Type     string `json:"type"`
				} `json:"publishPrice"`
			}
			if err := json.Unmarshal(files["agent.json"], &manifest); err != nil {
				t.Fatal(err)
			}
			if err := json.Unmarshal(files["marketplace.json"], &listing); err != nil {
				t.Fatal(err)
			}
			if manifest.ID != id || listing.AgentID != id || manifest.Version != companyAgentPackageVersion ||
				listing.AgentVersion != manifest.Version || manifest.Runtime.Entrypoint != "agent.py:run" {
				t.Fatal("package manifests do not agree")
			}
			expected := companyAgentListings[id].PublishPrice
			if listing.PublishPrice.Amount != expected.Amount || listing.PublishPrice.Currency != expected.Currency ||
				listing.PublishPrice.Type != expected.Type {
				t.Fatal("package price does not match the trusted catalog")
			}
		})
	}

	if _, err := companyAgentArchive("../other"); err == nil {
		t.Fatal("unknown package should be rejected")
	}
}

func TestCompanyAgentCatalog(t *testing.T) {
	rec := httptest.NewRecorder()
	gateway, err := newGateway("http://127.0.0.1:1", t.TempDir(), nil, nil)
	if err != nil {
		t.Fatal(err)
	}
	gateway, err = requireCognito(gateway, "http://127.0.0.1:1")
	if err != nil {
		t.Fatal(err)
	}
	gateway.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/api/company-agents/catalog", nil))
	var body struct {
		Agents []companyAgentListing `json:"agents"`
	}
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &body) != nil || len(body.Agents) != 4 {
		t.Fatalf("invalid catalog response: %d %s", rec.Code, rec.Body)
	}
	for _, listing := range body.Agents {
		if listing != companyAgentListings[listing.AgentID] {
			t.Fatalf("catalog did not return trusted manifest: %+v", listing)
		}
	}
	rec = httptest.NewRecorder()
	companyAgentCatalog(rec, httptest.NewRequest(http.MethodPost, "/api/company-agents/catalog", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Fatalf("catalog accepted POST: %d", rec.Code)
	}
	for _, request := range []struct{ method, path string }{
		{http.MethodPost, "/api/company-agents/catalog"},
		{http.MethodGet, "/api/company-agents/catalog/"},
		{http.MethodPost, "/api/billing/agent-checkout"},
	} {
		rec = httptest.NewRecorder()
		gateway.ServeHTTP(rec, httptest.NewRequest(request.method, request.path, nil))
		if rec.Code != http.StatusUnauthorized {
			t.Fatalf("unauthenticated %s %s returned %d", request.method, request.path, rec.Code)
		}
	}
}
