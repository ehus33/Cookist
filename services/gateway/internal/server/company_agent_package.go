package server

import (
	"archive/zip"
	"bytes"
	"embed"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
)

//go:embed agent_packages/agent.py
var companyAgentPython []byte

//go:embed agent_packages/lambda_function.py
var companyAgentLambdaPython []byte

//go:embed agent_packages/*/marketplace.json
var companyAgentManifests embed.FS

const companyAgentPackageVersion = "1.0.0"

type agentArchiveFile struct {
	name string
	data []byte
}

type companyAgentListing struct {
	SchemaVersion int    `json:"schemaVersion"`
	AgentID       string `json:"agentId"`
	AgentVersion  string `json:"agentVersion"`
	Name          string `json:"name"`
	Description   string `json:"description"`
	PublishPrice  struct {
		Amount   int64  `json:"amount"`
		Currency string `json:"currency"`
		Type     string `json:"type"`
	} `json:"publishPrice"`
}

var companyAgentListings = loadCompanyAgentListings()

func loadCompanyAgentListings() map[string]companyAgentListing {
	listings := make(map[string]companyAgentListing)
	for _, id := range []string{companyBundle, companyStrategist, companyPlanner, companyCopywriter} {
		data, err := companyAgentManifests.ReadFile("agent_packages/" + id + "/marketplace.json")
		var listing companyAgentListing
		if err != nil || decodeCompanyJSON(data, &listing) != nil || listing.SchemaVersion != 1 ||
			listing.AgentID != id || listing.AgentVersion != companyAgentPackageVersion ||
			listing.Name == "" || listing.Description == "" || listing.PublishPrice.Amount <= 0 ||
			listing.PublishPrice.Currency != "usd" || listing.PublishPrice.Type != "one_time" {
			panic("invalid embedded marketplace manifest for " + id)
		}
		listings[id] = listing
	}
	return listings
}

func companyAgentCatalog(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		w.Header().Set("Allow", "GET")
		jsonError(w, http.StatusMethodNotAllowed, "method_not_allowed", "Use GET.")
		return
	}
	listings := make([]companyAgentListing, 0, len(companyAgentListings))
	for _, id := range []string{companyBundle, companyStrategist, companyPlanner, companyCopywriter} {
		listings = append(listings, companyAgentListings[id])
	}
	w.Header().Set("Cache-Control", "no-store")
	builderJSON(w, http.StatusOK, map[string]any{"agents": listings})
}

func companyAgentArchive(id string) ([]byte, error) {
	files, err := companyAgentFiles(id)
	if err != nil {
		return nil, err
	}
	return zipAgentFiles(files)
}

func companyAgentFiles(id string) ([]agentArchiveFile, error) {
	_, ok := companyAgentListings[id]
	if !ok {
		return nil, errors.New("unknown company agent package")
	}
	outputProperties := map[string]any{"package": map[string]any{"const": id}}
	required := []string{"package"}
	if id == companyStrategist {
		outputProperties["positioning"] = map[string]any{"type": "string", "maxLength": 1000}
		required = append(required, "positioning")
	}
	if id == companyPlanner || id == companyBundle {
		outputProperties["plan"] = map[string]any{"type": "array", "minItems": 3, "maxItems": 5,
			"items": map[string]any{"type": "string", "maxLength": 350}}
		required = append(required, "plan")
	}
	if id == companyCopywriter || id == companyBundle {
		outputProperties["draft"] = map[string]any{"type": "object"}
		required = append(required, "draft")
	}
	manifest := map[string]any{
		"schemaVersion": 1, "id": id, "version": companyAgentPackageVersion,
		"runtime":        map[string]any{"language": "python", "version": "3.12", "entrypoint": "agent.py:run", "timeoutSeconds": 240},
		"requestedTools": []string{"model.generate"},
		"inputSchema": map[string]any{"type": "object", "properties": map[string]any{
			"brief": map[string]any{"type": "string", "maxLength": 1200},
			"site":  map[string]any{"type": "object"},
		}, "required": []string{"brief"}, "additionalProperties": false},
		"outputSchema": map[string]any{"type": "object", "properties": outputProperties,
			"required": required, "additionalProperties": false},
	}
	agentJSON, err := json.MarshalIndent(manifest, "", "  ")
	if err != nil {
		return nil, err
	}
	marketplaceJSON, err := companyAgentManifests.ReadFile("agent_packages/" + id + "/marketplace.json")
	if err != nil {
		return nil, err
	}
	return []agentArchiveFile{
		{"agent.py", companyAgentPython},
		{"agent.json", append(agentJSON, '\n')},
		{"marketplace.json", marketplaceJSON},
	}, nil
}

func companyAgentRuntimeArchive(id string) ([]byte, error) {
	files, err := companyAgentFiles(id)
	if err != nil {
		return nil, err
	}
	return zipAgentFiles(append(files, agentArchiveFile{"lambda_function.py", companyAgentLambdaPython}))
}

func zipAgentFiles(files []agentArchiveFile) ([]byte, error) {
	var buf bytes.Buffer
	writer := zip.NewWriter(&buf)
	for _, file := range files {
		entry, err := writer.Create(file.name)
		if err != nil {
			return nil, fmt.Errorf("create package entry: %w", err)
		}
		if _, err := entry.Write(file.data); err != nil {
			return nil, fmt.Errorf("write package entry: %w", err)
		}
	}
	if err := writer.Close(); err != nil {
		return nil, fmt.Errorf("finish agent package: %w", err)
	}
	return buf.Bytes(), nil
}
