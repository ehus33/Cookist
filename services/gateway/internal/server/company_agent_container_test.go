package server

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"
)

func TestCompanyContainerRunsContractAndRemovesContainer(t *testing.T) {
	var name string
	var removed bool
	c := &companyContainer{image: "sha256:" + strings.Repeat("a", 64), models: "/models"}
	c.command = func(_ context.Context, input []byte, args ...string) ([]byte, []byte, error) {
		switch args[0] {
		case "run":
			joined := strings.Join(args, " ")
			for _, required := range []string{"--network none", "--memory 4g", "--cpus 2", "--read-only", "--pull never", "readonly", "OLLAMA_NO_CLOUD=1", "270s"} {
				if !strings.Contains(joined, required) {
					t.Errorf("container missing %s", required)
				}
			}
			for i, arg := range args {
				if arg == "--name" {
					name = args[i+1]
				}
			}
			return nil, nil, nil
		case "exec":
			if args[1] == name {
				return nil, nil, nil
			}
			if args[1] != "--interactive" || args[2] != name || !bytes.Contains(input, []byte("POST /api/chat HTTP/1.1")) ||
				!bytes.Contains(input, []byte("Fictional bicycle repair")) {
				t.Fatal("invalid container request")
			}
			body := `{"done":true,"message":{"content":"{\"positioning\":\"Bike repair for commuters.\"}"}}`
			return []byte(fmt.Sprintf("HTTP/1.1 200 OK\r\nContent-Length: %d\r\n\r\n%s", len(body), body)), nil, nil
		case "rm":
			removed = len(args) == 3 && args[2] == name
			return nil, nil, nil
		default:
			t.Fatalf("unexpected Docker command %q", args[0])
			return nil, nil, nil
		}
	}
	a := newCompanyAgents("", [3]string{"strategy", "planner", "copywriter"})
	a.openHost = c.start
	rec := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, companyRuntimePath, strings.NewReader(`{"prompt":"Fictional bicycle repair","package":"strategist"}`))
	a.route(rec, req, "owner")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "Bike repair for commuters.") || !removed || name == "" {
		t.Fatalf("run or cleanup failed: status %d, removed %t, response %s", rec.Code, removed, rec.Body)
	}
}

func TestCompanyContainerStartFailureAttemptsCleanup(t *testing.T) {
	removed := false
	c := &companyContainer{}
	c.command = func(_ context.Context, _ []byte, args ...string) ([]byte, []byte, error) {
		if args[0] == "rm" {
			removed = true
			return nil, []byte("No such container"), errors.New("not found")
		}
		return nil, nil, errors.New("start failed")
	}
	if _, _, err := c.start(context.Background()); err == nil || !removed {
		t.Fatal("failed start did not attempt cleanup")
	}
}

func TestUnknownCompanyContractDoesNotStartContainer(t *testing.T) {
	started := false
	a := newCompanyAgents("", [3]string{"strategy", "planner", "copywriter"})
	a.openHost = func(context.Context) (*http.Client, func() error, error) {
		started = true
		return nil, nil, nil
	}
	rec := httptest.NewRecorder()
	a.route(rec, httptest.NewRequest(http.MethodPost, companyRuntimePath,
		strings.NewReader(`{"prompt":"Bike repair","package":"untrusted"}`)), "owner")
	if rec.Code != http.StatusBadRequest || started {
		t.Fatal("an unsupported contract started a container")
	}
}

func TestCompanyContainerRejectsUntrustedConfiguration(t *testing.T) {
	dir := t.TempDir()
	if _, err := newCompanyContainer("ollama/ollama:latest", dir); err == nil {
		t.Fatal("accepted a mutable container image tag")
	}
	if _, err := newCompanyContainer("sha256:"+strings.Repeat("a", 64), "relative/path"); err == nil {
		t.Fatal("accepted a relative model directory")
	}
}

func TestCompanyContainerCleanupFailureDoesNotSaveResult(t *testing.T) {
	model := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		_, _ = w.Write([]byte(`{"done":true,"message":{"content":"{\"positioning\":\"Bike repair.\"}"}}`))
	}))
	defer model.Close()
	a := newCompanyAgents(model.URL, [3]string{"strategy", "planner", "copywriter"})
	a.openHost = func(context.Context) (*http.Client, func() error, error) {
		client := model.Client()
		client.Transport = companyTestTransport{target: model.URL, base: client.Transport}
		return client, func() error { return errors.New("cleanup failed") }, nil
	}
	rec := httptest.NewRecorder()
	a.route(rec, httptest.NewRequest(http.MethodPost, companyRuntimePath, strings.NewReader(`{"prompt":"Bike repair","package":"strategist"}`)), "owner")
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("cleanup failure returned %d", rec.Code)
	}
	if _, found := a.cached("owner", time.Now()); found {
		t.Fatal("result was saved despite failed cleanup")
	}
}

type companyTestTransport struct {
	target string
	base   http.RoundTripper
}

func (t companyTestTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	clone := req.Clone(req.Context())
	clone.URL.Scheme = "http"
	clone.URL.Host = strings.TrimPrefix(t.target, "http://")
	clone.Host = clone.URL.Host
	return t.base.RoundTrip(clone)
}

func TestLocalCompanyContainerIntegration(t *testing.T) {
	image := os.Getenv("COOKIST_TEST_COMPANY_CONTAINER_IMAGE")
	dir := os.Getenv("COOKIST_TEST_COMPANY_MODELS_DIR")
	model := os.Getenv("COOKIST_TEST_COMPANY_MODEL")
	pkg := os.Getenv("COOKIST_TEST_COMPANY_PACKAGE")
	if image == "" && dir == "" && model == "" {
		t.Skip("local container integration is not configured")
	}
	if pkg == "" {
		pkg = companyStrategist
	}
	if _, ok := companyContract(pkg); !ok {
		t.Fatal("invalid integration test package")
	}
	c, err := newCompanyContainer(image, dir)
	if err != nil {
		t.Fatal(err)
	}
	var name string
	isolated := false
	c.command = func(ctx context.Context, input []byte, args ...string) ([]byte, []byte, error) {
		if args[0] == "run" {
			for i, arg := range args {
				if arg == "--name" {
					name = args[i+1]
				}
			}
			out, stderr, err := c.run(ctx, input, args...)
			if err != nil {
				return out, stderr, err
			}
			config, _, inspectErr := c.run(ctx, nil, "inspect", "--format", "{{json .HostConfig}}", name)
			var settings struct {
				NetworkMode    string   `json:"NetworkMode"`
				Memory         int64    `json:"Memory"`
				NanoCPUs       int64    `json:"NanoCpus"`
				PidsLimit      int64    `json:"PidsLimit"`
				ReadonlyRootfs bool     `json:"ReadonlyRootfs"`
				CapDrop        []string `json:"CapDrop"`
				SecurityOpt    []string `json:"SecurityOpt"`
			}
			mountsJSON, _, mountErr := c.run(ctx, nil, "inspect", "--format", "{{json .Mounts}}", name)
			var mounts []struct {
				Type        string `json:"Type"`
				Destination string `json:"Destination"`
				RW          bool   `json:"RW"`
			}
			modelsReadOnly := false
			if mountErr == nil && json.Unmarshal(mountsJSON, &mounts) == nil {
				for _, mount := range mounts {
					if mount.Type == "bind" && mount.Destination == "/root/.ollama/models" && !mount.RW {
						modelsReadOnly = true
					}
				}
			}
			noNewPrivileges := false
			if inspectErr == nil && json.Unmarshal(config, &settings) == nil {
				for _, opt := range settings.SecurityOpt {
					if opt == "no-new-privileges" || opt == "no-new-privileges:true" {
						noNewPrivileges = true
					}
				}
				isolated = settings.NetworkMode == "none" && settings.Memory == 4*1024*1024*1024 &&
					settings.NanoCPUs == 2*1000*1000*1000 && settings.PidsLimit == 128 &&
					settings.ReadonlyRootfs && len(settings.CapDrop) == 1 && strings.EqualFold(settings.CapDrop[0], "ALL") &&
					noNewPrivileges && modelsReadOnly
			}
			return out, stderr, nil
		}
		return c.run(ctx, input, args...)
	}
	a := newCompanyAgents("", [3]string{model, model, model})
	a.openHost = c.start
	rec := httptest.NewRecorder()
	body, err := json.Marshal(companyPrompt{Prompt: "A fictional bicycle repair service for office commuters.", Package: pkg})
	if err != nil {
		t.Fatal(err)
	}
	a.route(rec, httptest.NewRequest(http.MethodPost, companyRuntimePath, bytes.NewReader(body)), "test")
	var result companyDraft
	if rec.Code != http.StatusOK || json.Unmarshal(rec.Body.Bytes(), &result) != nil || result.Package != pkg ||
		(pkg == companyStrategist && result.Positioning == "") ||
		((pkg == companyBundle || pkg == companyPlanner) && len(result.Plan) < 3) ||
		((pkg == companyBundle || pkg == companyCopywriter) && result.Draft == nil) {
		t.Fatalf("real container run failed: %d %s", rec.Code, rec.Body)
	}
	if name == "" || !isolated {
		t.Fatal("container was not started with the required resource and isolation settings")
	}
	_, stderr, err := c.run(context.Background(), nil, "inspect", name)
	if err == nil || !strings.Contains(strings.ToLower(string(stderr)), "no such object") {
		t.Fatalf("container removal not confirmed: %v %s", err, stderr)
	}
}
