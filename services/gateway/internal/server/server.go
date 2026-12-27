package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net"
	"net/http"
	"net/http/httputil"
	"net/url"
	"os"
	"os/signal"
	"path"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

func jsonError(w http.ResponseWriter, status int, code, message string) {
	w.Header().Set("Content-Type", "application/json")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"error": map[string]string{"code": code, "message": message}})
}

func validDeploymentPublicOrigin(origin, host, stripeMode, billingEnabled string) bool {
	if validFormOrigin(origin) {
		return true
	}
	if stripeMode != "test" || billingEnabled != "true" || !validLocalWaitlistOrigin(origin, host) {
		return false
	}
	u, err := url.Parse(origin)
	if err != nil {
		return false
	}
	ip := net.ParseIP(u.Hostname())
	return ip != nil && ip.IsLoopback()
}

func proxyFor(raw string) (*httputil.ReverseProxy, *url.URL, error) {
	target, err := url.Parse(raw)
	if err != nil || target.Host == "" || (target.Scheme != "http" && target.Scheme != "https") || target.User != nil {
		return nil, nil, fmt.Errorf("invalid upstream URL")
	}
	proxy := httputil.NewSingleHostReverseProxy(target)
	proxy.Transport = &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		DialContext:           (&net.Dialer{Timeout: 3 * time.Second, KeepAlive: 30 * time.Second}).DialContext,
		ResponseHeaderTimeout: 10 * time.Second,
		IdleConnTimeout:       60 * time.Second,
	}
	proxy.ErrorHandler = func(w http.ResponseWriter, r *http.Request, err error) {
		log.Printf("upstream request failed: %v", err)
		jsonError(w, 502, "upstream_unavailable", "A Roolinx service is unavailable. Please try again.")
	}
	return proxy, target, nil
}

func newGateway(coreURL, webDist string, origins []string, deployments *deploymentWorker) (http.Handler, error) {
	return newGatewayWithLocalFeatures(coreURL, webDist, origins, deployments, nil, nil)
}

func newGatewayWithLocalFeatures(coreURL, webDist string, origins []string, deployments *deploymentWorker, connect *stripeConnectService, agents *companyAgents) (http.Handler, error) {
	core, coreTarget, err := proxyFor(coreURL)
	if err != nil {
		return nil, err
	}
	moneyAccounts := newMoneyAccountService(coreURL, nil)
	allowed := map[string]bool{}
	for _, origin := range origins {
		allowed[strings.TrimSpace(origin)] = true
	}
	client := &http.Client{Timeout: 6 * time.Second}
	files := http.FileServer(http.Dir(webDist))
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("X-Content-Type-Options", "nosniff")
		w.Header().Set("Referrer-Policy", "same-origin")
		w.Header().Set("X-Frame-Options", "DENY")
		if strings.HasPrefix(r.URL.Path, "/apps/") {
			if deployments == nil {
				jsonError(w, 503, "dynamic_unavailable", "Dynamic apps are not configured.")
			} else {
				deployments.dynamicPublicRoute(w, r)
			}
			return
		}
		if strings.HasPrefix(r.URL.Path, draftPreviewPath) {
			previewHeaders(w)
			if deployments == nil {
				unavailableDraftPreview(w)
			} else {
				deployments.viewDraftPreview(w, r)
			}
			return
		}
		if strings.HasPrefix(r.URL.Path, "/go/") {
			if deployments == nil {
				jsonError(w, 404, "not_found", "Campaign link not found.")
			} else {
				deployments.followCampaignLink(w, r)
			}
			return
		}
		if strings.HasPrefix(r.URL.Path, "/forms/") {
			parts := strings.Split(strings.TrimPrefix(r.URL.Path, "/forms/"), "/")
			if deployments == nil {
				jsonError(w, 503, "forms_unavailable", "Lead forms are not configured.")
			} else if len(parts) == 4 && parts[1] == "email" {
				deployments.waitlistEmailAction(w, r, parts)
			} else if strings.HasSuffix(r.URL.Path, launchViewSuffix) && strings.Count(r.URL.Path, "/") == 4 {
				deployments.receiveLaunchView(w, r)
			} else {
				deployments.receiveSubmission(w, r)
			}
			return
		}
		if origin := r.Header.Get("Origin"); origin != "" {
			w.Header().Add("Vary", "Origin")
			if !allowed[origin] {
				jsonError(w, 403, "origin_not_allowed", "This origin is not allowed.")
				return
			}
			w.Header().Set("Access-Control-Allow-Origin", origin)
			w.Header().Set("Access-Control-Allow-Headers", "Authorization, Content-Type")
			w.Header().Set("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
		}
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		if r.URL.Path == "/api/billing/webhook" {
			if deployments == nil {
				jsonError(w, 503, "billing_unavailable", "Billing is not configured.")
			} else {
				deployments.billingRoute(w, r)
			}
			return
		}
		if r.URL.Path == "/health" {
			if r.Method != http.MethodGet {
				jsonError(w, 405, "method_not_allowed", "Use GET.")
				return
			}
			ctx, cancel := context.WithTimeout(r.Context(), 6*time.Second)
			req, requestErr := http.NewRequestWithContext(ctx, http.MethodGet, coreTarget.String()+"/health", nil)
			if requestErr != nil {
				cancel()
				jsonError(w, 503, "not_ready", "Invalid service health configuration.")
				return
			}
			res, requestErr := client.Do(req)
			if requestErr != nil {
				cancel()
				jsonError(w, 503, "not_ready", "Roolinx services are starting or unavailable.")
				return
			}
			res.Body.Close()
			cancel()
			if res.StatusCode != 200 {
				jsonError(w, 503, "not_ready", "A Roolinx service is not ready.")
				return
			}
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte("{\"status\":\"ok\"}\n"))
			return
		}
		if strings.HasPrefix(r.URL.Path, "/api/") || r.URL.Path == "/api" {
			limit := int64(64 * 1024)
			if r.URL.Path == "/api/builder-draft" || r.URL.Path == draftPreviewRoute || r.URL.Path == "/api/deployments" || strings.HasSuffix(r.URL.Path, "/design") {
				limit = builderRequestLimit
			}
			if r.ContentLength > limit {
				jsonError(w, 413, "body_too_large", "Request body exceeds the route's size limit.")
				return
			}
			r.Body = http.MaxBytesReader(w, r.Body, limit)
			if r.URL.Path == "/api/company-agents/catalog" {
				companyAgentCatalog(w, r)
				return
			}
			if r.URL.Path == "/api/money/account" {
				moneyAccounts.route(w, r)
				return
			}
			if r.URL.Path == stripeConnectPath {
				connect.route(w, r, moneyAccounts)
				return
			}
			if r.URL.Path == companyRuntimePath {
				agents.localRoute(w, r, moneyAccounts)
				return
			}
			if r.URL.Path == companyRuntimeCanvasPath {
				var billing *stripeBilling
				if deployments != nil {
					billing = deployments.billing
				}
				agents.localCanvasRoute(w, r, moneyAccounts, billing)
				return
			}
			if r.URL.Path == workspaceFeedbackPath && deployments == nil {
				jsonError(w, 503, "feedback_unavailable", "Workspace feedback is not configured on this server.")
				return
			}
			if strings.HasPrefix(r.URL.Path, "/api/billing/") {
				if deployments == nil {
					jsonError(w, 503, "billing_unavailable", "Billing is not configured.")
				} else {
					deployments.billingRoute(w, r)
				}
				return
			}
			if r.URL.Path == workspaceFeedbackPath || r.URL.Path == "/api/builder-draft" || r.URL.Path == draftPreviewRoute || r.URL.Path == companyAgentsPath || r.URL.Path == companyBuilderCanvasPath || r.URL.Path == "/api/deployment-access" || r.URL.Path == "/api/deployments" || strings.HasPrefix(r.URL.Path, "/api/deployments/") || r.URL.Path == "/api/crm" || strings.HasPrefix(r.URL.Path, "/api/crm/") {
				if deployments == nil {
					jsonError(w, 503, "deployments_disabled", "Deployments are not configured on this server.")
				} else {
					deployments.ServeHTTP(w, r)
				}
				return
			}
			core.ServeHTTP(w, r)
			return
		}
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			jsonError(w, 405, "method_not_allowed", "Use GET to load the app.")
			return
		}
		clean := path.Clean("/" + r.URL.Path)
		file := filepath.Join(webDist, filepath.FromSlash(strings.TrimPrefix(clean, "/")))
		info, statErr := os.Stat(file)
		if statErr == nil && !info.IsDir() {
			if strings.HasPrefix(clean, "/assets/") {
				w.Header().Set("Cache-Control", "public, max-age=31536000, immutable")
			}
			files.ServeHTTP(w, r)
			return
		}
		if statErr != nil && !os.IsNotExist(statErr) {
			log.Printf("static file lookup failed: %v", statErr)
			jsonError(w, 500, "static_file_error", "Unable to load the app.")
			return
		}
		if filepath.Ext(clean) != "" {
			jsonError(w, 404, "not_found", "File not found.")
			return
		}
		index := filepath.Join(webDist, "index.html")
		if _, err := os.Stat(index); err != nil {
			jsonError(w, 503, "web_not_built", "Build the React app first, or open the Vite development server.")
			return
		}
		w.Header().Set("Cache-Control", "no-cache")
		http.ServeFile(w, r, index)
	}), nil
}

func requireCognito(next http.Handler, coreURL string) (http.Handler, error) {
	target, err := url.Parse(coreURL)
	if err != nil || target.Host == "" || (target.Scheme != "http" && target.Scheme != "https") || target.User != nil {
		return nil, fmt.Errorf("invalid core URL")
	}
	target.Path = strings.TrimRight(target.Path, "/") + "/api/me"
	target.RawQuery = ""
	client := &http.Client{Timeout: 6 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		clean := path.Clean("/" + r.URL.Path)
		if !(clean == "/api" || strings.HasPrefix(clean, "/api/")) || r.Method == http.MethodOptions ||
			(r.URL.Path == "/api/billing/webhook" && r.Method == http.MethodPost) ||
			(r.URL.Path == "/api/company-agents/catalog" && r.Method == http.MethodGet) {
			next.ServeHTTP(w, r)
			return
		}
		authorization := r.Header.Get("Authorization")
		if !strings.HasPrefix(authorization, "Bearer ") || len(authorization) > 16384 {
			jsonError(w, 401, "unauthorized", "Sign in to continue.")
			return
		}
		req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, target.String(), nil)
		if err != nil {
			jsonError(w, 503, "auth_unavailable", "Authentication is unavailable.")
			return
		}
		req.Header.Set("Authorization", authorization)
		response, err := client.Do(req)
		if err != nil {
			log.Printf("authentication service unavailable: %v", err)
			jsonError(w, 503, "auth_unavailable", "Authentication is unavailable.")
			return
		}
		response.Body.Close()
		switch response.StatusCode {
		case http.StatusOK:
			w.Header().Set("Cache-Control", "private, no-store")
			next.ServeHTTP(w, r)
		case http.StatusUnauthorized:
			jsonError(w, 401, "unauthorized", "Sign in to continue.")
		case http.StatusForbidden:
			jsonError(w, 403, "forbidden", "This account cannot access Roolinx.")
		default:
			log.Printf("authentication service returned unexpected status %d", response.StatusCode)
			jsonError(w, 503, "auth_unavailable", "Authentication is unavailable.")
		}
	}), nil
}

func env(key, fallback string) string {
	if value := os.Getenv(key); value != "" {
		return value
	}
	return fallback
}

func Run() {
	coreURL := env("CORE_URL", "http://127.0.0.1:8081")
	mode := env("COOKIST_AUTH_MODE", "demo")
	host := env("HOST", "127.0.0.1")
	localAccess, err := localSubscriptionBypass(env("COOKIST_DEPLOYMENT_ACCESS_MODE", "hosted"), host)
	if err != nil {
		log.Fatal(err)
	}
	var deployments *deploymentWorker
	switch env("COOKIST_DEPLOYMENTS_ENABLED", "false") {
	case "false":
	case "true":
		if mode != "cognito" {
			log.Fatal("deployments require Cognito authentication")
		}
		var err error
		deployments, err = newDeploymentWorker(coreURL, os.Getenv("COOKIST_DEPLOYMENT_OWNER"),
			os.Getenv("COOKIST_DEPLOYMENT_ROOT"), os.Getenv("COOKIST_TERRAFORM_PATH"), os.Getenv("COOKIST_AWS_ACCOUNT_ID"))
		if err != nil {
			log.Fatal(err)
		}
		deployments.awsRoleName = os.Getenv("COOKIST_AWS_WORKER_ROLE_NAME")
		if deployments.awsRoleName != "" && !awsRoleNamePattern.MatchString(deployments.awsRoleName) {
			log.Fatal("COOKIST_AWS_WORKER_ROLE_NAME must be a valid IAM role name")
		}
		deployments.accessFile = os.Getenv("COOKIST_DEPLOYMENT_ACCESS_FILE")
		deployments.localAccess = localAccess
		deployments.publicOrigin = os.Getenv("COOKIST_PUBLIC_ORIGIN")
		if deployments.publicOrigin != "" && !validDeploymentPublicOrigin(deployments.publicOrigin, host,
			env("COOKIST_STRIPE_MODE", "test"), env("COOKIST_BILLING_ENABLED", "false")) {
			log.Fatal("COOKIST_PUBLIC_ORIGIN must be an HTTPS origin without a path, or a loopback HTTP origin for local Stripe test billing")
		}
		deployments.previewOrigin = os.Getenv("COOKIST_DRAFT_PREVIEW_ORIGIN")
		if deployments.previewOrigin != "" && draftReviewOrigin(deployments.previewOrigin) == "" {
			log.Fatal("COOKIST_DRAFT_PREVIEW_ORIGIN must be an HTTPS origin without a path, query, or fragment")
		}
		deployments.waitlistEmail, err = configureWaitlistMailer(deployments.publicOrigin)
		if err != nil {
			log.Fatal(err)
		}
		deployments.leadAlerts, err = configureLeadAlerts()
		if err != nil {
			log.Fatal(err)
		}
		deployments.feedbackReceipts, err = configureFeedbackReceipts()
		if err != nil {
			log.Fatal(err)
		}
		if _, err := loadAccessPolicy(deployments.accessFile); err != nil {
			log.Fatalf("deployment access configuration is invalid: %v", err)
		}
	default:
		log.Fatal("COOKIST_DEPLOYMENTS_ENABLED must be true or false")
	}
	dynamicRegion := os.Getenv("COOKIST_DYNAMIC_REGION")
	dynamicTable := os.Getenv("COOKIST_DYNAMIC_TABLE")
	visitorPool := os.Getenv("COOKIST_VISITOR_POOL_ID")
	visitorClient := os.Getenv("COOKIST_VISITOR_CLIENT_ID")
	if dynamicRegion != "" || dynamicTable != "" || visitorPool != "" || visitorClient != "" {
		if deployments == nil || dynamicRegion == "" || dynamicTable == "" || visitorPool == "" || visitorClient == "" {
			log.Fatal("Dynamic apps require the deployment worker, region, table, visitor pool and visitor client together")
		}
		if !validFormOrigin(deployments.publicOrigin) {
			log.Fatal("Dynamic apps require COOKIST_PUBLIC_ORIGIN to be a valid HTTPS origin")
		}
		ownerIssuer := strings.TrimSpace(os.Getenv("COOKIST_COGNITO_ISSUER"))
		ownerClients := strings.TrimSpace(os.Getenv("COOKIST_COGNITO_CLIENT_IDS"))
		if ownerIssuer == "" || ownerClients == "" || strings.HasSuffix(strings.TrimRight(ownerIssuer, "/"), "/"+visitorPool) {
			log.Fatal("Dynamic visitor authentication requires a separate owner Cognito issuer and client configuration")
		}
		for _, client := range strings.Split(ownerClients, ",") {
			if strings.TrimSpace(client) == visitorClient {
				log.Fatal("Dynamic visitor authentication must use a separate Cognito client from owners")
			}
		}
		ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
		deployments.dynamic, err = newDynamicService(ctx, dynamicRegion, dynamicTable, visitorPool, visitorClient)
		cancel()
		if err != nil {
			log.Fatal(err)
		}
	}
	models := [3]string{
		strings.TrimSpace(os.Getenv("COOKIST_COMPANY_STRATEGY_MODEL")),
		strings.TrimSpace(os.Getenv("COOKIST_COMPANY_LAUNCH_MODEL")),
		strings.TrimSpace(os.Getenv("COOKIST_COMPANY_WEBSITE_MODEL")),
	}
	agents, err := openCompanyAgentRuntime(host, mode, models)
	if err != nil {
		log.Fatal(err)
	}
	if agents != nil {
		root := strings.TrimSpace(os.Getenv("COOKIST_COMPANY_CANVAS_ROOT"))
		if root == "" {
			configDir, err := os.UserConfigDir()
			if err != nil {
				log.Fatalf("company agent canvas storage: %v", err)
			}
			root = filepath.Join(configDir, "Cookist", "company-agents")
		}
		if !filepath.IsAbs(root) {
			log.Fatal("COOKIST_COMPANY_CANVAS_ROOT must be an absolute path")
		}
		agents.canvasRoot = root
	}
	switch env("COOKIST_COMPANY_RUNTIME_MODE", "local") {
	case "local":
	case "local-container":
		if agents == nil {
			log.Fatal("local company agent containers require all three role models")
		}
		container, err := newCompanyContainer(os.Getenv("COOKIST_COMPANY_CONTAINER_IMAGE"), os.Getenv("COOKIST_COMPANY_MODELS_DIR"))
		if err != nil {
			log.Fatal(err)
		}
		agents.openHost = container.start
	default:
		log.Fatal("COOKIST_COMPANY_RUNTIME_MODE must be local or local-container")
	}
	if deployments != nil && agents != nil {
		if !localAccess {
			log.Fatal("company agents require loopback-only local access when the deployment worker is enabled")
		}
		deployments.companyAgents = agents
	}
	switch env("COOKIST_CUSTOM_DOMAINS_ENABLED", "false") {
	case "false":
	case "true":
		if deployments == nil {
			log.Fatal("custom domains require the deployment worker")
		}
		deployments.customDomains = true
	default:
		log.Fatal("COOKIST_CUSTOM_DOMAINS_ENABLED must be true or false")
	}
	switch env("COOKIST_BILLING_ENABLED", "false") {
	case "false":
	case "true":
		if deployments == nil {
			log.Fatal("Stripe billing requires the deployment worker to be enabled")
		}
		deployments.billing, err = newStripeBilling(
			filepath.Join(deployments.root, ".billing"), os.Getenv("COOKIST_PUBLIC_ORIGIN"),
			os.Getenv("COOKIST_STRIPE_PRICE_ID"), os.Getenv("COOKIST_STRIPE_SECRET_KEY"),
			os.Getenv("COOKIST_STRIPE_WEBHOOK_SECRET"), env("COOKIST_STRIPE_MODE", "test"))
		if err != nil {
			log.Fatal(err)
		}
	default:
		log.Fatal("COOKIST_BILLING_ENABLED must be true or false")
	}
	if prices := strings.TrimSpace(os.Getenv("COOKIST_AGENT_PRICES")); prices != "" {
		if deployments == nil || deployments.billing == nil || localAccess {
			log.Fatal("agent purchases require hosted Stripe billing")
		}
		if err := deployments.billing.configureAgentPrices(prices); err != nil {
			log.Fatalf("agent purchase configuration: %v", err)
		}
	}
	agentRole := strings.TrimSpace(os.Getenv("COOKIST_AGENT_LAMBDA_ROLE_ARN"))
	agentModel := strings.TrimSpace(os.Getenv("COOKIST_AGENT_BEDROCK_MODEL_ID"))
	if agentRole != "" || agentModel != "" {
		if deployments == nil || deployments.billing == nil || localAccess {
			log.Fatal("agent hosting requires hosted Stripe billing")
		}
		deployments.hostedAgents, err = newCompanyAgentHost(deployments.account, agentRole, agentModel)
		if err != nil {
			log.Fatalf("agent hosting configuration: %v", err)
		}
	}
	switch env("COOKIST_SELF_SERVICE_BILLING", "false") {
	case "false":
	case "true":
		if deployments == nil || deployments.billing == nil || localAccess {
			log.Fatal("self-service billing requires configured hosted Stripe billing")
		}
		deployments.selfServiceBilling = true
	default:
		log.Fatal("COOKIST_SELF_SERVICE_BILLING must be true or false")
	}
	if product := os.Getenv("COOKIST_FEATURE_PRODUCT_ID"); product != "" {
		if deployments == nil || deployments.billing == nil || localAccess || !strings.HasPrefix(product, "prod_") {
			log.Fatal("feature billing requires hosted Stripe billing and a Stripe product ID")
		}
		deployments.featureProduct = product
	}
	databasePrice := strings.TrimSpace(os.Getenv("COOKIST_DATABASE_PRICE_ID"))
	databaseUsageBilling := env("COOKIST_DATABASE_USAGE_BILLING_ENABLED", "false")
	switch env("COOKIST_UNBILLED_DYNAMIC_RUNTIME_ENABLED", "false") {
	case "false":
	case "true":
		if deployments == nil || deployments.dynamic == nil || databasePrice != "" || databaseUsageBilling != "false" {
			log.Fatal("unbilled dynamic runtime requires managed dynamic services and database billing disabled")
		}
		deployments.unbilledDynamicRuntime = true
	default:
		log.Fatal("COOKIST_UNBILLED_DYNAMIC_RUNTIME_ENABLED must be true or false")
	}
	if databasePrice != "" {
		if deployments == nil || deployments.billing == nil || deployments.dynamic == nil || localAccess {
			log.Fatal("database billing requires hosted Stripe billing and managed dynamic services")
		}
		if err := deployments.billing.configureDatabasePrice(databasePrice); err != nil {
			log.Fatal(err)
		}
	}
	switch databaseUsageBilling {
	case "false":
	case "true":
		if deployments == nil || deployments.billing == nil || deployments.dynamic == nil || localAccess || databasePrice != "" {
			log.Fatal("actual database cost billing requires hosted Stripe billing, managed dynamic services, and no fixed database price")
		}
		ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		err = deployments.configureDatabaseUsage(ctx)
		cancel()
		if err != nil {
			log.Fatalf("actual database cost billing configuration failed: %v", err)
		}
	default:
		log.Fatal("COOKIST_DATABASE_USAGE_BILLING_ENABLED must be true or false")
	}
	connect, err := openStripeConnect(host, mode, os.Getenv("COOKIST_CONNECT_ROOT"),
		os.Getenv("COOKIST_CONNECT_RESTRICTED_KEY"), os.Getenv("COOKIST_CONNECT_PUBLISHABLE_KEY"))
	if err != nil {
		log.Fatal(err)
	}
	handler, err := newGatewayWithLocalFeatures(
		coreURL, env("WEB_DIST", "apps/web/dist"),
		strings.Split(env("ALLOWED_ORIGINS", "http://localhost:5173,http://127.0.0.1:5173,http://localhost:8080,http://127.0.0.1:8080"), ","),
		deployments, connect, agents,
	)
	if err != nil {
		log.Fatal(err)
	}
	switch mode {
	case "demo":
	case "cognito":
		handler, err = requireCognito(handler, coreURL)
		if err != nil {
			log.Fatal(err)
		}
	default:
		log.Fatal("COOKIST_AUTH_MODE must be demo or cognito")
	}
	launchWaitlist, err := openLaunchWaitlist(os.Getenv("COOKIST_LAUNCH_WAITLIST_ROOT"), os.Getenv("COOKIST_PUBLIC_ORIGIN"), host)
	if err != nil {
		log.Fatal(err)
	}
	if err := configureLaunchWaitlistMail(launchWaitlist); err != nil {
		log.Fatal(err)
	}
	handler = withLaunchWaitlist(handler, launchWaitlist)
	staging, err := openStagingAuth(os.Getenv("COOKIST_STAGING_AUTH_DOMAIN"), os.Getenv("COOKIST_STAGING_AUTH_CLIENT_ID"), os.Getenv("COOKIST_STAGING_AUTH_COOKIE_NAME"))
	if err != nil {
		log.Fatal(err)
	}
	handler = withStagingAuth(handler, staging)
	server := &http.Server{
		Addr: net.JoinHostPort(host, env("PORT", "8080")), Handler: handler,
		ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second,
		WriteTimeout: 30 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 16 * 1024,
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	listener, err := net.Listen("tcp", server.Addr)
	if err != nil {
		log.Fatal(err)
	}
	if deployments != nil && deployments.billing != nil && deployments.billing.usage != nil {
		usageCtx, cancel := context.WithCancel(ctx)
		deployments.databaseUsageCancel = cancel
		deployments.jobs.Add(1)
		go func() {
			defer deployments.jobs.Done()
			deployments.runDatabaseUsageBilling(usageCtx)
		}()
	}
	log.Printf("Cookist gateway listening on %s", server.Addr)
	if err := serveUntilShutdown(ctx, server, listener, deployments); err != nil {
		log.Fatal(err)
	}
}

func serveUntilShutdown(ctx context.Context, server *http.Server, listener net.Listener, deployments *deploymentWorker) error {
	workerCtx, cancelWorkers := context.WithCancel(ctx)
	defer cancelWorkers()
	if deployments != nil && deployments.root != "" {
		deployments.startJob(func() { deployments.runSiteWorkers(workerCtx) })
	}
	result := make(chan error, 1)
	go func() { result <- server.Serve(listener) }()

	var serveErr error
	served := false
	select {
	case <-ctx.Done():
	case serveErr = <-result:
		served = true
	}
	cancelWorkers()
	// No new jobs can start once all accepted handlers have completed.
	shutdownErr := server.Shutdown(context.Background())
	if deployments != nil {
		if deployments.databaseUsageCancel != nil {
			deployments.databaseUsageCancel()
		}
		deployments.jobs.Wait()
	}
	if !served {
		serveErr = <-result
	}
	if serveErr != nil && !errors.Is(serveErr, http.ErrServerClosed) {
		return serveErr
	}
	return shutdownErr
}
