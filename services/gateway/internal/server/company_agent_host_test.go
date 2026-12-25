package server

import (
	"archive/zip"
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/json"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/service/lambda"
	"github.com/aws/aws-sdk-go-v2/service/lambda/types"
)

type fakeAgentLambda struct {
	configuration *types.FunctionConfiguration
	tags          map[string]string
	created       int
	invoked       int
	deleted       int
	payload       []byte
	invokeStatus  int32
	invokePayload []byte
}

func (f *fakeAgentLambda) GetFunction(_ context.Context, input *lambda.GetFunctionInput, _ ...func(*lambda.Options)) (*lambda.GetFunctionOutput, error) {
	if f.configuration == nil {
		return nil, &types.ResourceNotFoundException{}
	}
	copy := *f.configuration
	if aws.ToString(input.Qualifier) == "1" {
		copy.FunctionArn = aws.String(aws.ToString(copy.FunctionArn) + ":1")
		copy.Version = aws.String("1")
	}
	return &lambda.GetFunctionOutput{Configuration: &copy, Tags: f.tags}, nil
}

func (f *fakeAgentLambda) CreateFunction(_ context.Context, input *lambda.CreateFunctionInput, _ ...func(*lambda.Options)) (*lambda.CreateFunctionOutput, error) {
	f.created++
	digest := sha256.Sum256(input.Code.ZipFile)
	f.configuration = &types.FunctionConfiguration{
		FunctionName: input.FunctionName,
		FunctionArn:  aws.String("arn:aws:lambda:us-west-2:123456789012:function:" + aws.ToString(input.FunctionName)),
		Role:         input.Role, Handler: input.Handler, Runtime: input.Runtime,
		CodeSha256:  aws.String(base64.StdEncoding.EncodeToString(digest[:])),
		Environment: &types.EnvironmentResponse{Variables: input.Environment.Variables},
		State:       types.StateActive,
	}
	f.tags = input.Tags
	archive, err := zip.NewReader(bytes.NewReader(input.Code.ZipFile), int64(len(input.Code.ZipFile)))
	if err != nil || len(archive.File) != 4 || !input.Publish {
		panic("invalid Lambda package")
	}
	return &lambda.CreateFunctionOutput{}, nil
}

func (f *fakeAgentLambda) ListVersionsByFunction(_ context.Context, _ *lambda.ListVersionsByFunctionInput, _ ...func(*lambda.Options)) (*lambda.ListVersionsByFunctionOutput, error) {
	copy := *f.configuration
	copy.Version = aws.String("1")
	copy.FunctionArn = aws.String(aws.ToString(copy.FunctionArn) + ":1")
	return &lambda.ListVersionsByFunctionOutput{Versions: []types.FunctionConfiguration{copy}}, nil
}

func (f *fakeAgentLambda) Invoke(_ context.Context, input *lambda.InvokeInput, _ ...func(*lambda.Options)) (*lambda.InvokeOutput, error) {
	f.invoked++
	f.payload = input.Payload
	if aws.ToString(input.Qualifier) != "1" {
		panic("invocation is not pinned to the published version")
	}
	status, payload := f.invokeStatus, f.invokePayload
	if status == 0 {
		status = 200
	}
	if payload == nil {
		payload = []byte(`{"package":"strategist","positioning":"A result."}`)
	}
	return &lambda.InvokeOutput{StatusCode: status, Payload: payload}, nil
}

func (f *fakeAgentLambda) DeleteFunction(_ context.Context, _ *lambda.DeleteFunctionInput, _ ...func(*lambda.Options)) (*lambda.DeleteFunctionOutput, error) {
	f.deleted++
	f.configuration = nil
	return &lambda.DeleteFunctionOutput{}, nil
}

func TestHostedAgentPurchasePublishRunAndCleanup(t *testing.T) {
	w, stripeFixture := agentBillingWorker(t)
	d := leadFixture(t, w)
	host, err := newCompanyAgentHost(w.account, "arn:aws:iam::123456789012:role/agent-runtime", "model.example")
	if err != nil {
		t.Fatal(err)
	}
	client := &fakeAgentLambda{}
	host.client = func(context.Context, string) (agentLambdaClient, error) { return client, nil }
	w.hostedAgents = host
	path := "/api/deployments/" + d.ID + "/agents/strategist"
	request := func(method, path, actor, body string) *httptest.ResponseRecorder {
		t.Helper()
		r := httptest.NewRequest(method, path, strings.NewReader(body))
		r.Header.Set("Authorization", "Bearer "+actor)
		rec := httptest.NewRecorder()
		w.ServeHTTP(rec, r)
		return rec
	}
	if rec := request("POST", path, "owner", ""); rec.Code != 403 || client.created != 0 {
		t.Fatalf("unowned agent publication: %d %s", rec.Code, rec.Body)
	}
	if _, err := w.billing.agentCheckout(context.Background(), "owner", companyStrategist); err != nil {
		t.Fatal(err)
	}
	stripeFixture.mu.Lock()
	stripeFixture.checkoutStatus, stripeFixture.paid = "complete", true
	stripeFixture.mu.Unlock()
	if rec := signedAgentEvent(t, w, "checkout.session.completed", stripeFixture.orderID, false); rec.Code != 204 {
		t.Fatalf("paid webhook: %d %s", rec.Code, rec.Body)
	}
	if rec := request("POST", path, "outsider", ""); rec.Code != 404 {
		t.Fatalf("another tenant published to site: %d %s", rec.Code, rec.Body)
	}
	for range 2 {
		if rec := request("POST", path, "owner", ""); rec.Code != 200 {
			t.Fatalf("publish agent: %d %s", rec.Code, rec.Body)
		}
	}
	if client.created != 1 {
		t.Fatalf("publication created %d functions", client.created)
	}
	if rec := request("GET", "/api/deployments/"+d.ID+"/agents", "owner", ""); rec.Code != 200 ||
		!strings.Contains(rec.Body.String(), `"status":"ready"`) {
		t.Fatalf("agent status: %d %s", rec.Code, rec.Body)
	}
	rec := request("POST", path+"/run", "owner", `{"brief":"Review my site"}`)
	if rec.Code != 200 || client.invoked != 1 || !strings.Contains(rec.Body.String(), "A result.") {
		t.Fatalf("run agent: %d %s", rec.Code, rec.Body)
	}
	var payload struct {
		Brief string         `json:"brief"`
		Site  map[string]any `json:"site"`
	}
	if err := json.Unmarshal(client.payload, &payload); err != nil || payload.Brief != "Review my site" || payload.Site["name"] != d.Name {
		t.Fatalf("incorrect site context: %s (%v)", client.payload, err)
	}
	client.invokeStatus = 500
	if rec := request("POST", path+"/run", "owner", `{"brief":"Review"}`); rec.Code != 503 {
		t.Fatalf("Lambda failure accepted: %d %s", rec.Code, rec.Body)
	}
	client.invokeStatus = 200
	client.invokePayload = []byte(`{"package":"launch-planner","positioning":"wrong"}`)
	if rec := request("POST", path+"/run", "owner", `{"brief":"Review"}`); rec.Code != 503 {
		t.Fatalf("invalid result accepted: %d %s", rec.Code, rec.Body)
	}
	if rec := deleteDeploymentRequest(w, d.ID, "Bearer owner"); rec.Code != 409 {
		t.Fatalf("site deletion did not protect agent resources: %d %s", rec.Code, rec.Body)
	}
	stripeFixture.mu.Lock()
	stripeFixture.refunded = true
	stripeFixture.mu.Unlock()
	if rec := request("POST", path+"/run", "owner", `{"brief":"Review"}`); rec.Code != 403 || client.invoked != 3 {
		t.Fatalf("refunded agent could run: %d %s", rec.Code, rec.Body)
	}
	w.billing.agentPrices = nil
	originalHash := client.configuration.CodeSha256
	client.configuration.CodeSha256 = aws.String("unexpected")
	if rec := request("DELETE", path, "owner", ""); rec.Code != 503 || client.deleted != 0 {
		t.Fatalf("unexpected function deleted: %d %s", rec.Code, rec.Body)
	}
	client.configuration.CodeSha256 = originalHash
	if rec := request("DELETE", path, "owner", ""); rec.Code != 200 || client.deleted != 1 {
		t.Fatalf("agent cleanup: %d %s", rec.Code, rec.Body)
	}
}

func TestHostedAgentFunctionIdentity(t *testing.T) {
	host, err := newCompanyAgentHost("123456789012", "arn:aws:iam::123456789012:role/agent-runtime", "model.example")
	if err != nil {
		t.Fatal(err)
	}
	agent := &hostedAgent{Package: companyStrategist, OwnerHash: "owner", FunctionName: "cookist-agent-example",
		CodeSHA: "code", RoleARN: host.roleARN, ModelID: host.modelID, Version: "1"}
	function := &types.FunctionConfiguration{
		FunctionName: aws.String(agent.FunctionName),
		FunctionArn:  aws.String("arn:aws:lambda:us-west-2:123456789012:function:cookist-agent-example:1"),
		Role:         aws.String(agent.RoleARN), Handler: aws.String("lambda_function.handler"),
		Runtime: types.RuntimePython312, CodeSha256: aws.String(agent.CodeSHA),
		Environment: &types.EnvironmentResponse{Variables: map[string]string{
			"COOKIST_AGENT_ID": agent.Package, "COOKIST_BEDROCK_MODEL_ID": agent.ModelID,
		}},
	}
	tags := map[string]string{"CookistManaged": "site-agent", "CookistSite": "site",
		"CookistOwner": agent.OwnerHash, "CookistPackage": agent.Package}
	if !host.validFunction(function, tags, agent, "site", "us-west-2", true) {
		t.Fatal("expected function rejected")
	}
	tags["CookistOwner"] = "another-owner"
	if host.validFunction(function, tags, agent, "site", "us-west-2", true) {
		t.Fatal("another owner's function accepted")
	}
	tags["CookistOwner"] = agent.OwnerHash
	function.FunctionArn = aws.String("arn:aws:lambda:us-west-2:999999999999:function:cookist-agent-example:1")
	if host.validFunction(function, tags, agent, "site", "us-west-2", true) {
		t.Fatal("another account's function accepted")
	}
}
