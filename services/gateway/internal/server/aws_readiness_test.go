package server

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/aws/smithy-go"
)

func TestAWSReadinessProtectsWorkerDetailsAndVerifiesAccount(t *testing.T) {
	w, _ := testWorker(t)
	w.localAccess = true
	probes := 0
	check := func(auth string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodGet, awsReadinessPath, nil)
		req.Header.Set("Authorization", auth)
		rec := httptest.NewRecorder()
		w.ServeHTTP(rec, req)
		return rec
	}
	for _, test := range []struct {
		name, auth, account, status string
		err                         error
		code, probes                int
	}{
		{name: "anonymous", code: 401},
		{name: "not a member", auth: "Bearer other", code: 403},
		{"connected", "Bearer owner", w.account, "connected", nil, 200, 1},
		{"wrong account", "Bearer owner", "987654321012", "unavailable", nil, 200, 1},
		{"expired SSO", "Bearer owner", "", "sign_in_required", &smithy.GenericAPIError{Code: "InvalidGrantException", Message: "private-details"}, 200, 1},
		{"unreachable AWS", "Bearer owner", "", "unavailable", context.DeadlineExceeded, 200, 1},
	} {
		t.Run(test.name, func(t *testing.T) {
			probes = 0
			w.awsIdentity = func(context.Context, string) (awsWorkerIdentity, error) {
				probes++
				return awsWorkerIdentity{account: test.account}, test.err
			}
			rec := check(test.auth)
			if rec.Code != test.code || probes != test.probes {
				t.Fatalf("status %d and %d probes: %s", rec.Code, probes, rec.Body)
			}
			if rec.Code != 200 {
				return
			}
			var got awsReadiness
			if err := json.Unmarshal(rec.Body.Bytes(), &got); err != nil || got.Status != test.status ||
				strings.Contains(rec.Body.String(), "private-details") || (test.account != "" && strings.Contains(rec.Body.String(), test.account)) ||
				rec.Header().Get("Cache-Control") != "no-store" {
				t.Fatalf("unexpected readiness response: %s (%v)", rec.Body, err)
			}
		})
	}
}

func TestUnavailableAWSDoesNotStartPublishOrCleanup(t *testing.T) {
	w, _ := testWorker(t)
	w.localAccess = true
	d := cleanupFixture(t, w, "cleanup_failed")
	lock := filepath.Join(w.root, ".worker.lock")
	if err := os.WriteFile(lock, []byte(d.ID), 0600); err != nil {
		t.Fatal(err)
	}

	w.awsIdentity = func(context.Context, string) (awsWorkerIdentity, error) {
		return awsWorkerIdentity{}, &smithy.GenericAPIError{Code: "InvalidGrantException"}
	}
	commands := make(chan struct{}, 2)
	w.execute = func(context.Context, string, io.Writer, ...string) ([]byte, error) {
		commands <- struct{}{}
		return nil, errors.New("unexpected Terraform invocation")
	}
	for _, rec := range []*httptest.ResponseRecorder{
		requestDeployment(w, "POST", "Bearer owner", `{"name":"Site","region":"us-west-2","template":"blank"}`),
		deleteDeploymentRequest(w, d.ID, "Bearer owner"),
	} {
		if rec.Code != http.StatusServiceUnavailable || !strings.Contains(rec.Body.String(), `"code":"aws_sign_in_required"`) {
			t.Fatalf("request returned %d: %s", rec.Code, rec.Body)
		}
	}
	if got := waitDeployment(t, w, "cleanup_failed"); got.ID != d.ID {
		t.Fatalf("cleanup failure record changed: %+v", got)
	}
	if owner, err := os.ReadFile(lock); err != nil || string(owner) != d.ID {
		t.Fatalf("cleanup worker lock changed: %q (%v)", owner, err)
	}
	if _, err := os.Stat(filepath.Join(w.root, d.ID, "terraform.tfstate")); err != nil {
		t.Fatalf("cleanup state no longer exists: %v", err)
	}
	if len(commands) != 0 {
		t.Fatal("preflight failure invoked Terraform")
	}
}

func TestAWSReadinessRequiresConfiguredAssumedRole(t *testing.T) {
	w, _ := testWorker(t)
	w.awsRoleName = "staging-worker"
	for _, test := range []struct {
		name, account, arn, status string
	}{
		{"expected role", w.account, "arn:aws:sts::123456789012:assumed-role/staging-worker/session-1", "connected"},
		{"different role", w.account, "arn:aws:sts::123456789012:assumed-role/administrator/session-1", "unavailable"},
		{"IAM user", w.account, "arn:aws:iam::123456789012:user/staging-worker", "unavailable"},
		{"wrong account", "987654321012", "arn:aws:sts::987654321012:assumed-role/staging-worker/session-1", "unavailable"},
		{"mismatched ARN account", w.account, "arn:aws:sts::987654321012:assumed-role/staging-worker/session-1", "unavailable"},
		{"missing session", w.account, "arn:aws:sts::123456789012:assumed-role/staging-worker/", "unavailable"},
		{"invalid ARN", w.account, "invalid", "unavailable"},
	} {
		t.Run(test.name, func(t *testing.T) {
			w.awsIdentity = func(context.Context, string) (awsWorkerIdentity, error) {
				return awsWorkerIdentity{account: test.account, arn: test.arn}, nil
			}
			got := w.checkAWS(context.Background(), "us-west-2")
			if got.Status != test.status || strings.Contains(got.Message, test.arn) {
				t.Fatalf("unexpected readiness response: %+v", got)
			}
		})
	}

	w.awsIdentity = func(context.Context, string) (awsWorkerIdentity, error) {
		return awsWorkerIdentity{account: w.account, arn: "arn:aws:sts::123456789012:assumed-role/administrator/session-1"}, nil
	}
	w.execute = func(context.Context, string, io.Writer, ...string) ([]byte, error) {
		t.Fatal("wrong role invoked Terraform")
		return nil, nil
	}
	d := cleanupFixture(t, w, "cleanup_failed")
	for _, rec := range []*httptest.ResponseRecorder{
		requestDeployment(w, "POST", "Bearer owner", `{"name":"Site","region":"us-west-2","template":"blank"}`),
		deleteDeploymentRequest(w, d.ID, "Bearer owner"),
	} {
		if rec.Code != http.StatusServiceUnavailable {
			t.Fatalf("wrong role returned %d: %s", rec.Code, rec.Body)
		}
	}
	if _, err := os.Stat(filepath.Join(w.root, d.ID, "terraform.tfstate")); err != nil {
		t.Fatalf("wrong role changed cleanup state: %v", err)
	}
}
