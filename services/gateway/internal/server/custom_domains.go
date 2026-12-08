package server

import (
	"context"
	"crypto/rand"
	"crypto/tls"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"
	"time"
)

var domainLabel = regexp.MustCompile(`^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$`)
var domainToken = regexp.MustCompile(`^[a-f0-9]{32}$`)

type customDomain struct {
	Hostname string `json:"hostname"`
	Token    string `json:"token"`
}

type domainDNS interface {
	LookupTXT(context.Context, string) ([]string, error)
	LookupCNAME(context.Context, string) (string, error)
}

func validCustomHostname(host string) bool {
	labels := strings.Split(host, ".")
	if len(host) > 237 || len(labels) < 3 || net.ParseIP(host) != nil ||
		strings.HasSuffix(host, ".cloudfront.net") || strings.HasSuffix(host, ".localhost") ||
		strings.HasSuffix(host, ".local") || strings.HasSuffix(host, ".internal") {
		return false
	}
	last := labels[len(labels)-1]
	if last == "" || last[0] < 'a' || last[0] > 'z' {
		return false
	}
	for _, label := range labels {
		if !domainLabel.MatchString(label) {
			return false
		}
	}
	return true
}

func readCustomDomain(dir string) (customDomain, error) {
	var domain customDomain
	data, err := os.ReadFile(filepath.Join(dir, "custom-domain.json"))
	if err != nil {
		return domain, err
	}
	if json.Unmarshal(data, &domain) != nil || !validCustomHostname(domain.Hostname) || !domainToken.MatchString(domain.Token) {
		return domain, errors.New("invalid custom domain metadata")
	}
	return domain, nil
}

func (d customDomain) txtName() string { return "_cookist." + d.Hostname }

func (w *deploymentWorker) domainDNSStatus(ctx context.Context, d customDomain, target string) (status, issue string) {
	resolver := w.domainResolver
	if resolver == nil {
		resolver = net.DefaultResolver
	}
	txt, err := resolver.LookupTXT(ctx, d.txtName()+".")
	if err != nil {
		return "awaiting_verification", domainLookupIssue(err, "txt_missing")
	}
	if len(txt) == 0 {
		return "awaiting_verification", "txt_missing"
	}
	if !slices.Contains(txt, d.Token) {
		return "awaiting_verification", "txt_mismatch"
	}
	cname, err := resolver.LookupCNAME(ctx, d.Hostname+".")
	if err != nil {
		return "awaiting_dns", domainLookupIssue(err, "cname_missing")
	}
	cname = strings.TrimSuffix(cname, ".")
	if cname == "" || strings.EqualFold(cname, d.Hostname) {
		return "awaiting_dns", "cname_missing"
	}
	if !strings.EqualFold(cname, target) {
		return "awaiting_dns", "cname_mismatch"
	}
	return "awaiting_https", ""
}

func domainLookupIssue(err error, missing string) string {
	var dnsErr *net.DNSError
	if errors.As(err, &dnsErr) && dnsErr.IsNotFound {
		return missing
	}
	return "dns_unavailable"
}

// An empty issue means the canonical distribution served the custom hostname over HTTPS.
func cloudFrontDomainIssue(ctx context.Context, hostname, canonicalURL string) string {
	if !websiteURLPattern.MatchString(canonicalURL) {
		return "https_unreachable"
	}
	// Dial only the deployment's stored CloudFront address, never customer DNS.
	transport := &http.Transport{TLSClientConfig: &tls.Config{ServerName: hostname, MinVersion: tls.VersionTLS12}}
	defer transport.CloseIdleConnections()
	client := &http.Client{Transport: transport, CheckRedirect: func(*http.Request, []*http.Request) error {
		return http.ErrUseLastResponse
	}}
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, canonicalURL, nil)
	if err != nil {
		return "https_unreachable"
	}
	req.Host = hostname
	response, err := client.Do(req)
	if err != nil {
		var certErr *tls.CertificateVerificationError
		if errors.As(err, &certErr) {
			return "certificate_unverified"
		}
		return "https_unreachable"
	}
	defer response.Body.Close()
	if response.StatusCode != http.StatusOK || response.Header.Get("X-Amz-Cf-Id") == "" {
		return "cloudfront_not_ready"
	}
	return ""
}

func (w *deploymentWorker) customDomainRoute(rw http.ResponseWriter, r *http.Request, access deploymentAccess) bool {
	id, ok := strings.CutPrefix(r.URL.Path, "/api/deployments/")
	if !ok {
		return false
	}
	id, ok = strings.CutSuffix(id, "/domain")
	if !ok {
		return false
	}
	switch {
	case !w.customDomains || !idPattern.MatchString(id):
		jsonError(rw, 404, "not_found", "Domain setup is unavailable.")
	case access.Role != "platform_owner" && (access.Role != "customer_admin" || !access.CanCreate):
		jsonError(rw, 403, "forbidden", "Only the site administrator can connect a domain.")
	case r.Method != http.MethodGet && r.Method != http.MethodPut:
		rw.Header().Set("Allow", "GET, PUT")
		jsonError(rw, 405, "method_not_allowed", "Use GET or PUT.")
	default:
		if err := w.handleCustomDomain(rw, r, access, id); err != nil {
			var apiErr *deploymentError
			if errors.As(err, &apiErr) {
				jsonError(rw, apiErr.status, apiErr.code, apiErr.message)
			} else {
				log.Printf("custom domain storage unavailable: %v", err)
				jsonError(rw, 500, "storage_error", "Domain settings are temporarily unavailable.")
			}
		}
	}
	return true
}

func (w *deploymentWorker) handleCustomDomain(rw http.ResponseWriter, r *http.Request, access deploymentAccess, id string) error {
	if r.Method == http.MethodPut {
		if err := w.acquireOperation(); err != nil {
			w.operationError(rw, err)
			return nil
		}
		defer w.releaseOperation()
	}
	dir := filepath.Join(w.root, id)
	d, err := readDeployment(dir, id)
	if errors.Is(err, os.ErrNotExist) {
		return &deploymentError{404, "not_found", "Deployment not found."}
	}
	if err != nil {
		return err
	}
	d, err = w.ownedDeployment(d)
	if err != nil {
		return err
	}
	if err := access.check("create", &d); err != nil {
		return err
	}
	if d.Status != "ready" || !websiteURLPattern.MatchString(d.URL) {
		return &deploymentError{409, "site_not_ready", "Connect a domain after the site is ready."}
	}
	domain, err := readCustomDomain(dir)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	if r.Method == http.MethodPut {
		var input struct {
			Hostname string `json:"hostname"`
		}
		dec := json.NewDecoder(http.MaxBytesReader(rw, r.Body, 512))
		dec.DisallowUnknownFields()
		if dec.Decode(&input) != nil || dec.Decode(&struct{}{}) != io.EOF {
			return &deploymentError{400, "invalid_domain", "Send one hostname."}
		}
		host := strings.ToLower(strings.TrimSpace(input.Hostname))
		if !validCustomHostname(host) {
			return &deploymentError{400, "invalid_domain", "Enter a hostname such as www.example.com, not a URL."}
		}
		if domain.Hostname != "" && domain.Hostname != host {
			return &deploymentError{409, "domain_change_requires_operator", "Contact support to change or remove this hostname."}
		}
		if domain.Hostname == "" {
			var nonce [16]byte
			if _, err := rand.Read(nonce[:]); err != nil {
				return err
			}
			domain = customDomain{Hostname: host, Token: hex.EncodeToString(nonce[:])}
			data, err := json.Marshal(domain)
			if err != nil {
				return err
			}
			if err := atomicBuilderFile(filepath.Join(dir, "custom-domain.json"), data); err != nil {
				return err
			}
		}
	}
	if domain.Hostname == "" {
		builderJSON(rw, 200, map[string]string{"status": "not_configured"})
		return nil
	}
	target := strings.TrimPrefix(d.URL, "https://")
	result := map[string]string{
		"status": "awaiting_verification", "hostname": domain.Hostname, "txtName": domain.txtName(), "txtValue": domain.Token, "cnameTarget": target,
	}
	if r.Method == http.MethodGet {
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		status, issue := w.domainDNSStatus(ctx, domain, target)
		if status == "awaiting_https" {
			probe := w.domainHTTPSProbe
			if probe == nil {
				probe = cloudFrontDomainIssue
			}
			issue = probe(ctx, domain.Hostname, d.URL)
			if issue == "" {
				status = "live"
			}
		}
		result["status"] = status
		result["checkedAt"] = time.Now().UTC().Format(time.RFC3339)
		if issue != "" {
			result["issue"] = issue
		}
	}
	builderJSON(rw, 200, result)
	return nil
}

func (w *deploymentWorker) customFormOrigin(ctx context.Context, dir string, d deployment, origin string) bool {
	if !w.customDomains || !strings.HasPrefix(origin, "https://") {
		return false
	}
	domain, err := readCustomDomain(dir)
	if err != nil || origin != "https://"+domain.Hostname {
		return false
	}
	ctx, cancel := context.WithTimeout(ctx, 2*time.Second)
	defer cancel()
	status, _ := w.domainDNSStatus(ctx, domain, strings.TrimPrefix(d.URL, "https://"))
	return status == "awaiting_https"
}
