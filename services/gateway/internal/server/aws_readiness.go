package server

import (
	"context"
	"errors"
	"log"
	"net/http"
	"os"
	"time"

	"github.com/aws/aws-sdk-go-v2/aws"
	"github.com/aws/aws-sdk-go-v2/config"
	"github.com/aws/aws-sdk-go-v2/credentials/ssocreds"
	"github.com/aws/aws-sdk-go-v2/service/sts"
	"github.com/aws/smithy-go"
)

const awsReadinessPath = "/api/deployments/aws-readiness"

type awsReadiness struct {
	Status  string `json:"status"`
	Message string `json:"message,omitempty"`
}

func awsWorkerAccount(ctx context.Context, region string) (string, error) {
	cfg, err := config.LoadDefaultConfig(ctx, config.WithRegion(region), config.WithRetryMaxAttempts(1))
	if err != nil {
		return "", err
	}
	identity, err := sts.NewFromConfig(cfg).GetCallerIdentity(ctx, &sts.GetCallerIdentityInput{})
	if err != nil {
		return "", err
	}
	return aws.ToString(identity.Account), nil
}

func (a deploymentAccess) canCheckAWS() bool {
	return a.CanList && (a.CanCreate || a.CanDelete)
}

func (w *deploymentWorker) checkAWS(ctx context.Context, region string) awsReadiness {
	ctx, cancel := context.WithTimeout(ctx, 4*time.Second)
	defer cancel()
	account, err := w.awsAccount(ctx, region)
	if err == nil && account == w.account {
		return awsReadiness{Status: "connected"}
	}
	if err == nil {
		log.Print("deployment AWS readiness: worker identity does not match configured AWS account")
		return awsReadiness{"unavailable", "The deployment worker is connected to the wrong AWS account. Ask an operator to check its configuration."}
	}
	// SDK error details stay on the server; never return profile or identity data to the browser.
	log.Printf("deployment AWS readiness: %v", err)
	if w.localAccess && needsAWSSignIn(err) {
		return awsReadiness{"sign_in_required", "On the machine running Roolinx, run aws sso login --profile <your source SSO profile>, then recheck AWS access."}
	}
	if w.localAccess {
		return awsReadiness{"unavailable", "Ask the local operator to check the worker's AWS profile and connection. If it uses AWS SSO, renew that session and recheck AWS access."}
	}
	return awsReadiness{"unavailable", "Ask an operator to check the deployment worker's AWS role and connection, then recheck AWS access."}
}

func needsAWSSignIn(err error) bool {
	var invalidToken *ssocreds.InvalidTokenError
	if errors.As(err, &invalidToken) || errors.Is(err, os.ErrNotExist) {
		return true
	}
	var apiErr smithy.APIError
	if errors.As(err, &apiErr) {
		switch apiErr.ErrorCode() {
		case "InvalidGrantException", "UnauthorizedException", "ExpiredToken", "ExpiredTokenException":
			return true
		}
	}
	return false
}

func (w *deploymentWorker) serveAWSReadiness(rw http.ResponseWriter, r *http.Request, access deploymentAccess) {
	if r.Method != http.MethodGet {
		rw.Header().Set("Allow", "GET")
		jsonError(rw, http.StatusMethodNotAllowed, "method_not_allowed", "Use GET.")
		return
	}
	if !access.canCheckAWS() {
		jsonError(rw, http.StatusForbidden, "forbidden", "Deployment management access is required.")
		return
	}
	builderJSON(rw, http.StatusOK, w.checkAWS(r.Context(), "us-east-1"))
}

func (w *deploymentWorker) requireAWS(rw http.ResponseWriter, ctx context.Context, region string) bool {
	readiness := w.checkAWS(ctx, region)
	switch readiness.Status {
	case "connected":
		return true
	case "sign_in_required":
		jsonError(rw, http.StatusServiceUnavailable, "aws_sign_in_required", readiness.Message)
	default:
		jsonError(rw, http.StatusServiceUnavailable, "aws_unavailable", readiness.Message)
	}
	return false
}
