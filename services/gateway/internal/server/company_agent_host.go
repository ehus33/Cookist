package server

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/service/lambda"
	"github.com/aws/aws-sdk-go-v2/service/lambda/types"
)

type agentLambdaClient interface {
	GetFunction(context.Context, *lambda.GetFunctionInput, ...func(*lambda.Options)) (*lambda.GetFunctionOutput, error)
	CreateFunction(context.Context, *lambda.CreateFunctionInput, ...func(*lambda.Options)) (*lambda.CreateFunctionOutput, error)
	ListVersionsByFunction(context.Context, *lambda.ListVersionsByFunctionInput, ...func(*lambda.Options)) (*lambda.ListVersionsByFunctionOutput, error)
	Invoke(context.Context, *lambda.InvokeInput, ...func(*lambda.Options)) (*lambda.InvokeOutput, error)
	DeleteFunction(context.Context, *lambda.DeleteFunctionInput, ...func(*lambda.Options)) (*lambda.DeleteFunctionOutput, error)
}

type companyAgentHost struct {
	roleARN string
	modelID string
	account string
	client  func(context.Context, string) (agentLambdaClient, error)
}

func newCompanyAgentHost(account, roleARN, modelID string) (*companyAgentHost, error) {
	rolePattern := regexp.MustCompile(`^arn:aws:iam::` + regexp.QuoteMeta(account) + `:role/[A-Za-z0-9+=,.@_/-]+$`)
	if !accountPattern.MatchString(account) || !rolePattern.MatchString(roleARN) ||
		modelID == "" || len(modelID) > 2048 || strings.ContainsAny(modelID, "\x00\r\n\t ") {
		return nil, errors.New("agent hosting requires a role in the configured account and a Bedrock model ID")
	}
	host := &companyAgentHost{roleARN: roleARN, modelID: modelID, account: account}
	host.client = func(ctx context.Context, region string) (agentLambdaClient, error) {
		cfg, err := config.LoadDefaultConfig(ctx, config.WithRegion(region), config.WithRetryMaxAttempts(2))
		if err != nil {
			return nil, fmt.Errorf("load AWS agent configuration: %w", err)
		}
		return lambda.NewFromConfig(cfg), nil
	}
	return host, nil
}

type hostedAgent struct {
	Package      string `json:"package"`
	OwnerHash    string `json:"ownerHash"`
	FunctionName string `json:"functionName"`
	CodeSHA      string `json:"codeSha256"`
	RoleARN      string `json:"roleArn"`
	ModelID      string `json:"modelId"`
	Version      string `json:"version,omitempty"`
	Status       string `json:"status"`
}

func hostedAgentKey(owner, pkg string) string {
	hash := sha256.Sum256([]byte(owner + "\x00" + pkg))
	return hex.EncodeToString(hash[:])
}

func hostedAgentFilename(dir, owner, pkg string) string {
	return filepath.Join(dir, "agent-hosts", hostedAgentKey(owner, pkg)+".json")
}

func readHostedAgent(dir, owner, pkg string) (*hostedAgent, error) {
	data, err := os.ReadFile(hostedAgentFilename(dir, owner, pkg))
	if errors.Is(err, os.ErrNotExist) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	var agent hostedAgent
	if err := decodeCompanyJSON(data, &agent); err != nil || agent.OwnerHash != owner ||
		agent.Package != pkg || !strings.HasPrefix(agent.FunctionName, "cookist-agent-") ||
		(agent.Status != "pending" && agent.Status != "ready") || agent.CodeSHA == "" || agent.RoleARN == "" || agent.ModelID == "" ||
		(agent.Status == "ready" && !regexp.MustCompile(`^[1-9][0-9]*$`).MatchString(agent.Version)) {
		return nil, errors.New("invalid hosted agent record")
	}
	return &agent, nil
}

func saveHostedAgent(dir string, agent *hostedAgent) error {
	if err := os.MkdirAll(filepath.Join(dir, "agent-hosts"), 0700); err != nil {
		return err
	}
	data, err := json.Marshal(agent)
	if err != nil {
		return err
	}
	return atomicBuilderFile(hostedAgentFilename(dir, agent.OwnerHash, agent.Package), data)
}

func hostedAgentLock(dir, owner, pkg string) (func(), error) {
	folder := filepath.Join(dir, "agent-hosts")
	if err := os.MkdirAll(folder, 0700); err != nil {
		return nil, err
	}
	filename := filepath.Join(folder, hostedAgentKey(owner, pkg)+".lock")
	file, err := os.OpenFile(filename, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return nil, err
	}
	if err := file.Close(); err != nil {
		return nil, err
	}
	return func() {
		if err := os.Remove(filename); err != nil {
			log.Printf("agent host lock release failed: %v", err)
		}
	}, nil
}

func hostedAgentName(site, owner, pkg string) string {
	hash := sha256.Sum256([]byte(site + "\x00" + owner + "\x00" + pkg))
	return "cookist-agent-" + hex.EncodeToString(hash[:20])
}

func (h *companyAgentHost) validFunction(configuration *types.FunctionConfiguration, tags map[string]string,
	agent *hostedAgent, site, region string, versioned bool) bool {
	if configuration == nil || configuration.Environment == nil || configuration.Environment.Error != nil {
		return false
	}
	arn := fmt.Sprintf("arn:aws:lambda:%s:%s:function:%s", region, h.account, agent.FunctionName)
	if versioned {
		arn += ":" + agent.Version
	}
	variables := configuration.Environment.Variables
	return aws.ToString(configuration.FunctionName) == agent.FunctionName &&
		aws.ToString(configuration.FunctionArn) == arn &&
		aws.ToString(configuration.Role) == agent.RoleARN &&
		aws.ToString(configuration.Handler) == "lambda_function.handler" &&
		configuration.Runtime == types.RuntimePython312 &&
		aws.ToString(configuration.CodeSha256) == agent.CodeSHA &&
		len(variables) == 2 && variables["COOKIST_AGENT_ID"] == agent.Package &&
		variables["COOKIST_BEDROCK_MODEL_ID"] == agent.ModelID &&
		tags["CookistManaged"] == "site-agent" && tags["CookistSite"] == site &&
		tags["CookistOwner"] == agent.OwnerHash && tags["CookistPackage"] == agent.Package
}

func (h *companyAgentHost) publish(ctx context.Context, client agentLambdaClient, agent *hostedAgent,
	site, region string, code []byte) error {
	out, err := client.GetFunction(ctx, &lambda.GetFunctionInput{FunctionName: aws.String(agent.FunctionName)})
	var missing *types.ResourceNotFoundException
	if errors.As(err, &missing) {
		_, err = client.CreateFunction(ctx, &lambda.CreateFunctionInput{
			FunctionName: aws.String(agent.FunctionName), Role: aws.String(agent.RoleARN),
			Runtime: types.RuntimePython312, Handler: aws.String("lambda_function.handler"),
			Code: &types.FunctionCode{ZipFile: code}, Timeout: aws.Int32(240), MemorySize: aws.Int32(512),
			Publish: true,
			Environment: &types.Environment{Variables: map[string]string{
				"COOKIST_AGENT_ID": agent.Package, "COOKIST_BEDROCK_MODEL_ID": agent.ModelID,
			}},
			Tags: map[string]string{"CookistManaged": "site-agent", "CookistSite": site,
				"CookistOwner": agent.OwnerHash, "CookistPackage": agent.Package},
		})
		if err != nil {
			return err
		}
		out = nil
	} else if err != nil {
		return err
	}
	if out != nil && !h.validFunction(out.Configuration, out.Tags, agent, site, region, false) {
		return errors.New("existing Lambda function does not match the expected agent")
	}
	waiter := lambda.NewFunctionActiveV2Waiter(client)
	if err := waiter.Wait(ctx, &lambda.GetFunctionInput{FunctionName: aws.String(agent.FunctionName)}, 90*time.Second); err != nil {
		return err
	}
	out, err = client.GetFunction(ctx, &lambda.GetFunctionInput{FunctionName: aws.String(agent.FunctionName)})
	if err != nil {
		return err
	}
	if out == nil || !h.validFunction(out.Configuration, out.Tags, agent, site, region, false) {
		return errors.New("created Lambda function does not match the expected agent")
	}
	var marker *string
	for pages := 0; pages < 20; pages++ {
		versions, err := client.ListVersionsByFunction(ctx, &lambda.ListVersionsByFunctionInput{
			FunctionName: aws.String(agent.FunctionName), Marker: marker,
		})
		if err != nil {
			return err
		}
		if versions == nil {
			return errors.New("Lambda returned no version listing")
		}
		for _, version := range versions.Versions {
			value := aws.ToString(version.Version)
			if _, err := strconv.ParseUint(value, 10, 64); err != nil || value == "0" {
				continue
			}
			candidate := *agent
			candidate.Version = value
			if h.validFunction(&version, out.Tags, &candidate, site, region, true) {
				agent.Version, agent.Status = value, "ready"
				return nil
			}
		}
		if versions.NextMarker == nil {
			break
		}
		marker = versions.NextMarker
	}
	return errors.New("no matching published Lambda version was found")
}

func publishedSiteContext(d deployment, dir string) (map[string]any, error) {
	design, err := readBuilderDesign(dir)
	if err != nil {
		return nil, err
	}
	blocks := make([]map[string]string, 0, len(design.Blocks))
	for _, block := range design.Blocks {
		if block.Type == "heading" || block.Type == "text" {
			blocks = append(blocks, map[string]string{"type": block.Type, "text": block.Text})
		}
	}
	return map[string]any{"name": d.Name, "url": d.URL, "blocks": blocks}, nil
}

func agentPageContext(page []byte) string {
	if len(page) > 8000 {
		page = page[:8000]
	}
	for len(page) > 0 && !utf8.Valid(page) {
		page = page[:len(page)-1]
	}
	return string(page)
}

func validateHostedAgentResult(result companyDraft, pkg string) error {
	if result.Package != pkg {
		return errors.New("agent result package mismatch")
	}
	if pkg == companyStrategist && !companyText(result.Positioning, 1000) {
		return errors.New("invalid agent positioning")
	}
	if pkg == companyPlanner || pkg == companyBundle {
		if len(result.Plan) < 3 || len(result.Plan) > 5 {
			return errors.New("invalid agent plan")
		}
		for _, step := range result.Plan {
			if !companyText(step, 350) {
				return errors.New("invalid agent plan step")
			}
		}
	}
	if pkg == companyCopywriter || pkg == companyBundle {
		if result.Draft == nil || validateBuilderDraft(*result.Draft) != nil || validatePageBlocks(result.Draft.Blocks) != nil {
			return errors.New("invalid agent draft")
		}
	}
	return nil
}

func (w *deploymentWorker) hostedSite(id string, access deploymentAccess, action, owner, pkg string) (deployment, func(), error) {
	w.mu.Lock()
	defer w.mu.Unlock()
	dir := filepath.Join(w.root, id)
	d, err := w.siteWorkerDeployment(dir, id)
	if errors.Is(err, os.ErrNotExist) {
		return d, nil, &deploymentError{404, "not_found", "Deployment not found."}
	}
	if err != nil {
		return d, nil, err
	}
	if err := access.check(action, &d); err != nil {
		return d, nil, err
	}
	if action == "create" && (d.Status != "ready" || !websiteURLPattern.MatchString(d.URL)) {
		return d, nil, &deploymentError{409, "site_not_ready", "Publish the site before managing an agent."}
	}
	if pkg == "" {
		return d, nil, nil
	}
	unlock, err := hostedAgentLock(dir, owner, pkg)
	return d, unlock, err
}

func (w *deploymentWorker) siteAgentRoute(rw http.ResponseWriter, r *http.Request, access deploymentAccess) bool {
	path, ok := strings.CutPrefix(r.URL.Path, "/api/deployments/")
	if !ok {
		return false
	}
	parts := strings.Split(path, "/")
	if len(parts) < 2 || parts[1] != "agents" {
		return false
	}
	if !idPattern.MatchString(parts[0]) || len(parts) > 4 || (len(parts) == 4 && parts[3] != "run") {
		jsonError(rw, 404, "not_found", "Agent deployment not found.")
		return true
	}
	if w.hostedAgents == nil || w.billing == nil {
		jsonError(rw, 503, "agent_hosting_unavailable", "Agent hosting is not configured.")
		return true
	}
	id, owner := parts[0], agentOwnerHash(access.ActorID)
	dir := filepath.Join(w.root, id)
	if len(parts) == 2 {
		if r.Method != http.MethodGet {
			jsonError(rw, 405, "method_not_allowed", "Use GET.")
			return true
		}
		if _, _, err := w.hostedSite(id, access, "list", owner, ""); err != nil {
			w.agentHostError(rw, err)
			return true
		}
		agents := []map[string]string{}
		for _, pkg := range []string{companyBundle, companyStrategist, companyPlanner, companyCopywriter} {
			agent, err := readHostedAgent(dir, owner, pkg)
			if err != nil {
				w.agentHostError(rw, err)
				return true
			}
			if agent != nil {
				agents = append(agents, map[string]string{"package": pkg, "status": agent.Status})
			}
		}
		builderJSON(rw, 200, map[string]any{"agents": agents})
		return true
	}
	pkg := parts[2]
	if _, ok := companyAgentListings[pkg]; !ok {
		jsonError(rw, 404, "not_found", "Agent package not found.")
		return true
	}
	running := len(parts) == 4
	if (running && r.Method != http.MethodPost) || (!running && r.Method != http.MethodPost && r.Method != http.MethodDelete) {
		jsonError(rw, 405, "method_not_allowed", "Use POST or DELETE.")
		return true
	}
	action := "create"
	if r.Method == http.MethodDelete {
		action = "delete"
	}
	d, unlock, err := w.hostedSite(id, access, action, owner, pkg)
	if err != nil {
		w.agentHostError(rw, err)
		return true
	}
	defer unlock()
	if r.Method != http.MethodDelete {
		ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
		owned, err := w.billing.ownsAgent(ctx, access.ActorID, pkg)
		cancel()
		if err != nil {
			w.agentHostError(rw, err)
			return true
		}
		if !owned {
			jsonError(rw, 403, "agent_not_owned", "Purchase this agent before publishing or running it.")
			return true
		}
	}
	agent, err := readHostedAgent(dir, owner, pkg)
	if err != nil {
		w.agentHostError(rw, err)
		return true
	}
	if agent != nil && agent.FunctionName != hostedAgentName(id, owner, pkg) {
		w.agentHostError(rw, errors.New("hosted agent function identity mismatch"))
		return true
	}
	if r.Method == http.MethodDelete && agent == nil {
		builderJSON(rw, 200, map[string]any{"agent": nil})
		return true
	}
	if running && (agent == nil || agent.Status != "ready") {
		jsonError(rw, 409, "agent_not_published", "Publish this agent before running it.")
		return true
	}
	if r.Method == http.MethodPost && !running {
		if err := http.NewResponseController(rw).SetWriteDeadline(time.Now().Add(125 * time.Second)); err != nil && !errors.Is(err, http.ErrNotSupported) {
			w.agentHostError(rw, err)
			return true
		}
	}
	if !w.requireAWS(rw, r.Context(), d.Region) {
		return true
	}
	client, err := w.hostedAgents.client(r.Context(), d.Region)
	if err != nil {
		w.agentHostError(rw, err)
		return true
	}
	if r.Method == http.MethodDelete {
		w.removeHostedAgent(rw, r, client, agent, d, dir)
		return true
	}
	if running {
		w.runHostedAgent(rw, r, client, agent, d, dir)
		return true
	}
	code, err := companyAgentRuntimeArchive(pkg)
	if err != nil {
		w.agentHostError(rw, err)
		return true
	}
	hash := sha256.Sum256(code)
	codeSHA := base64.StdEncoding.EncodeToString(hash[:])
	if agent == nil {
		agent = &hostedAgent{Package: pkg, OwnerHash: owner, FunctionName: hostedAgentName(id, owner, pkg),
			CodeSHA: codeSHA, RoleARN: w.hostedAgents.roleARN, ModelID: w.hostedAgents.modelID, Status: "pending"}
		if err := saveHostedAgent(dir, agent); err != nil {
			w.agentHostError(rw, err)
			return true
		}
	} else if agent.CodeSHA != codeSHA || agent.RoleARN != w.hostedAgents.roleARN || agent.ModelID != w.hostedAgents.modelID {
		jsonError(rw, 409, "agent_update_required", "Unpublish the existing agent before installing the updated configuration.")
		return true
	}
	ctx, cancel := context.WithTimeout(r.Context(), 110*time.Second)
	defer cancel()
	if err := w.hostedAgents.publish(ctx, client, agent, id, d.Region, code); err != nil {
		w.agentHostError(rw, err)
		return true
	}
	if err := saveHostedAgent(dir, agent); err != nil {
		w.agentHostError(rw, err)
		return true
	}
	builderJSON(rw, 200, map[string]any{"agent": map[string]string{"package": pkg, "status": agent.Status}})
	return true
}

func (w *deploymentWorker) agentHostError(rw http.ResponseWriter, err error) {
	var apiErr *deploymentError
	if errors.As(err, &apiErr) {
		jsonError(rw, apiErr.status, apiErr.code, apiErr.message)
	} else if errors.Is(err, os.ErrExist) {
		jsonError(rw, 409, "agent_busy", "This agent is busy or needs operator recovery.")
	} else {
		log.Printf("hosted agent operation failed (%T)", err)
		jsonError(rw, 503, "agent_hosting_unavailable", "Unable to manage the hosted agent. No result or publication was confirmed.")
	}
}

func (w *deploymentWorker) removeHostedAgent(rw http.ResponseWriter, r *http.Request, client agentLambdaClient,
	agent *hostedAgent, d deployment, dir string) {
	ctx, cancel := context.WithTimeout(r.Context(), 30*time.Second)
	defer cancel()
	out, err := client.GetFunction(ctx, &lambda.GetFunctionInput{FunctionName: aws.String(agent.FunctionName)})
	var missing *types.ResourceNotFoundException
	if err != nil && !errors.As(err, &missing) {
		w.agentHostError(rw, err)
		return
	}
	if err == nil {
		if out == nil || !w.hostedAgents.validFunction(out.Configuration, out.Tags, agent, d.ID, d.Region, false) {
			w.agentHostError(rw, errors.New("refusing to delete an unexpected Lambda function"))
			return
		}
		if _, err := client.DeleteFunction(ctx, &lambda.DeleteFunctionInput{FunctionName: aws.String(agent.FunctionName)}); err != nil {
			w.agentHostError(rw, err)
			return
		}
	}
	if err := os.Remove(hostedAgentFilename(dir, agent.OwnerHash, agent.Package)); err != nil && !errors.Is(err, os.ErrNotExist) {
		w.agentHostError(rw, err)
		return
	}
	builderJSON(rw, 200, map[string]any{"agent": nil})
}

func (w *deploymentWorker) runHostedAgent(rw http.ResponseWriter, r *http.Request, client agentLambdaClient,
	agent *hostedAgent, d deployment, dir string) {
	var input struct {
		Brief string `json:"brief"`
	}
	data, err := io.ReadAll(http.MaxBytesReader(rw, r.Body, 4096))
	if err != nil || decodeCompanyJSON(data, &input) != nil || !companyText(input.Brief, 1200) {
		jsonError(rw, 400, "invalid_agent_brief", "Enter a brief of up to 1,200 UTF-8 bytes.")
		return
	}
	if agent.RoleARN != w.hostedAgents.roleARN || agent.ModelID != w.hostedAgents.modelID {
		jsonError(rw, 409, "agent_update_required", "Republish the agent before running it.")
		return
	}
	if err := http.NewResponseController(rw).SetWriteDeadline(time.Now().Add(companyRunLimit + 15*time.Second)); err != nil && !errors.Is(err, http.ErrNotSupported) {
		w.agentHostError(rw, err)
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), companyRunLimit)
	defer cancel()
	out, err := client.GetFunction(ctx, &lambda.GetFunctionInput{FunctionName: aws.String(agent.FunctionName), Qualifier: aws.String(agent.Version)})
	if err != nil || out == nil || !w.hostedAgents.validFunction(out.Configuration, out.Tags, agent, d.ID, d.Region, true) {
		if err == nil {
			err = errors.New("published Lambda version no longer matches the installed agent")
		}
		w.agentHostError(rw, err)
		return
	}
	site, err := publishedSiteContext(d, dir)
	if errors.Is(err, os.ErrNotExist) {
		var page []byte
		page, err = w.fetchPublishedPage(ctx, d.URL)
		if err == nil {
			site = map[string]any{"name": d.Name, "url": d.URL, "html": agentPageContext(page)}
		}
	}
	if err != nil {
		w.agentHostError(rw, err)
		return
	}
	payload, err := json.Marshal(map[string]any{"brief": strings.TrimSpace(input.Brief), "site": site})
	if err != nil || len(payload) > 64*1024 {
		jsonError(rw, 400, "agent_context_too_large", "This site's content is too large for the agent.")
		return
	}
	result, err := client.Invoke(ctx, &lambda.InvokeInput{FunctionName: aws.String(agent.FunctionName),
		Qualifier: aws.String(agent.Version), InvocationType: types.InvocationTypeRequestResponse, Payload: payload})
	if err != nil || result == nil || result.StatusCode != http.StatusOK || result.FunctionError != nil || len(result.Payload) > 64*1024 {
		if err == nil {
			err = errors.New("agent Lambda execution failed")
		}
		w.agentHostError(rw, err)
		return
	}
	var response companyDraft
	if err := decodeCompanyJSON(result.Payload, &response); err != nil || validateHostedAgentResult(response, agent.Package) != nil {
		w.agentHostError(rw, errors.New("agent Lambda returned an invalid result"))
		return
	}
	builderJSON(rw, 200, response)
}
