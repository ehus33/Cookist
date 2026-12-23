package server

import (
	"bufio"
	"bytes"
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

var companyContainerImage = regexp.MustCompile(`^sha256:[a-f0-9]{64}$`)

type companyContainer struct {
	docker, image, models string
	command               func(context.Context, []byte, ...string) ([]byte, []byte, error)
}

func newCompanyContainer(image, models string) (*companyContainer, error) {
	if !companyContainerImage.MatchString(image) {
		return nil, errors.New("local agent container requires an immutable sha256 image ID")
	}
	if !filepath.IsAbs(models) || strings.ContainsAny(models, ",\r\n") {
		return nil, errors.New("local agent models directory must be an absolute path without commas")
	}
	resolved, err := filepath.EvalSymlinks(models)
	if err != nil {
		return nil, errors.New("local agent models directory is unavailable")
	}
	info, err := os.Stat(resolved)
	if err != nil || !info.IsDir() || strings.ContainsAny(resolved, ",\r\n") {
		return nil, errors.New("local agent models directory is unavailable")
	}
	docker, err := exec.LookPath("docker")
	if err != nil {
		return nil, errors.New("Docker is required for local agent containers")
	}
	c := &companyContainer{docker: docker, image: image, models: resolved}
	c.command = c.run
	return c, nil
}

type companyLimitedBuffer struct {
	bytes.Buffer
	limit int
}

func (b *companyLimitedBuffer) Write(p []byte) (int, error) {
	if len(p) > b.limit-b.Len() {
		return 0, errors.New("container output exceeds limit")
	}
	return b.Buffer.Write(p)
}

func (c *companyContainer) run(ctx context.Context, input []byte, args ...string) ([]byte, []byte, error) {
	cmd := exec.CommandContext(ctx, c.docker, args...)
	cmd.Stdin = bytes.NewReader(input)
	stdout := &companyLimitedBuffer{limit: 128 * 1024}
	stderr := &companyLimitedBuffer{limit: 8 * 1024}
	cmd.Stdout, cmd.Stderr = stdout, stderr
	err := cmd.Run()
	return stdout.Bytes(), stderr.Bytes(), err
}

func (c *companyContainer) stop(name string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 20*time.Second)
	defer cancel()
	_, stderr, err := c.command(ctx, nil, "rm", "--force", name)
	if err != nil && !strings.Contains(strings.ToLower(string(stderr)), "no such container") {
		return fmt.Errorf("remove local agent container %s: %w", name, err)
	}
	return nil
}

func (c *companyContainer) start(ctx context.Context) (client *http.Client, closeHost func() error, startErr error) {
	name := "cookist-company-agent-" + strings.ToLower(rand.Text())
	defer func() {
		if startErr != nil {
			startErr = errors.Join(startErr, c.stop(name))
		}
	}()
	args := []string{
		"run", "--detach", "--rm", "--name", name, "--pull", "never",
		"--network", "none", "--cpus", "2", "--memory", "4g", "--pids-limit", "128",
		"--cap-drop", "ALL", "--security-opt", "no-new-privileges", "--read-only",
		"--tmpfs", "/tmp:rw,size=128m", "--tmpfs", "/root/.ollama:rw,size=32m",
		"--mount", "type=bind,source=" + c.models + ",target=/root/.ollama/models,readonly",
		"--env", "OLLAMA_NO_CLOUD=1", "--env", "OLLAMA_MAX_LOADED_MODELS=1",
		"--env", "OLLAMA_NUM_PARALLEL=1", "--entrypoint", "/usr/bin/timeout",
		c.image, "270s", "/usr/bin/ollama", "serve",
	}
	if _, _, err := c.command(ctx, nil, args...); err != nil {
		return nil, nil, fmt.Errorf("start local agent container: %w", err)
	}
	ready, cancel := context.WithTimeout(ctx, 30*time.Second)
	defer cancel()
	for {
		if _, _, err := c.command(ready, nil, "exec", name, "/usr/bin/ollama", "list"); err == nil {
			break
		}
		select {
		case <-ready.Done():
			return nil, nil, fmt.Errorf("local agent container not ready: %w", ready.Err())
		case <-time.After(500 * time.Millisecond):
		}
	}
	client = &http.Client{
		Transport: companyContainerTransport{container: c, name: name},
		CheckRedirect: func(*http.Request, []*http.Request) error {
			return http.ErrUseLastResponse
		},
	}
	return client, func() error { return c.stop(name) }, nil
}

type companyContainerTransport struct {
	container *companyContainer
	name      string
}

func (t companyContainerTransport) RoundTrip(req *http.Request) (*http.Response, error) {
	if req.Method != http.MethodPost || req.URL.String() != "http://127.0.0.1:11434/api/chat" {
		return nil, errors.New("unsupported local agent container request")
	}
	request := req.Clone(req.Context())
	request.Close = true
	var input bytes.Buffer
	if err := request.Write(&input); err != nil {
		return nil, err
	}
	output, _, err := t.container.command(req.Context(), input.Bytes(), "exec", "--interactive", t.name,
		"/usr/bin/bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/11434; cat >&3; cat <&3")
	if err != nil {
		return nil, fmt.Errorf("local agent container request: %w", err)
	}
	return http.ReadResponse(bufio.NewReader(bytes.NewReader(output)), req)
}
