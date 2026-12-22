package server

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	stripe "github.com/stripe/stripe-go/v87"
)

func featureFixture(t *testing.T, checkoutStatus ...string) (*deploymentWorker, *bool) {
	t.Helper()
	w, _ := testWorker(t)
	b, err := newStripeBilling(filepath.Join(w.root, ".billing"), "https://trymachi.com", "price_legacy", "sk_test_fixture", "whsec_fixture", "test")
	if err != nil {
		t.Fatal(err)
	}
	w.billing, w.featureProduct, w.selfServiceBilling = b, "prod_features", true
	paid := false
	var checkoutAmount string
	var customerKey, customerSite string
	server := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		if err := r.ParseForm(); err != nil {
			t.Error(err)
		}
		rw.Header().Set("Content-Type", "application/json")
		reply := func(value any) { _ = json.NewEncoder(rw).Encode(value) }
		switch {
		case r.Method == "GET" && r.URL.Path == "/v1/products/prod_features":
			reply(map[string]any{"id": "prod_features", "active": true, "livemode": false})
		case r.Method == "POST" && r.URL.Path == "/v1/customers":
			customerKey, customerSite = r.Form.Get("metadata[CookistTenant]"), r.Form.Get("metadata[CookistSite]")
			reply(map[string]any{"id": "cus_feature", "livemode": false})
		case r.Method == "GET" && r.URL.Path == "/v1/subscriptions":
			data := []any{}
			if paid {
				if r.Form.Get("customer") != "cus_feature" {
					t.Error("subscriptions not customer-scoped")
				}
				data = append(data, map[string]any{"id": "sub_feature", "customer": "cus_feature", "livemode": false, "status": "active",
					"metadata":       map[string]string{"CookistTenant": customerKey, "CookistSite": customerSite},
					"latest_invoice": map[string]any{"id": "in_feature", "status": "paid"},
					"items": map[string]any{"data": []any{map[string]any{"quantity": 1, "current_period_end": time.Now().Add(time.Hour).Unix(),
						"price": map[string]any{"id": "price_feature", "product": "prod_features", "unit_amount": json.Number(checkoutAmount), "currency": "usd", "livemode": false,
							"recurring": map[string]any{"interval": "month", "interval_count": 1, "usage_type": "licensed"}}}}}})
			}
			reply(map[string]any{"object": "list", "data": data, "has_more": false})
		case r.Method == "POST" && r.URL.Path == "/v1/checkout/sessions":
			checkoutAmount = r.Form.Get("line_items[0][price_data][unit_amount]")
			if r.Form.Get("line_items[0][price_data][recurring][interval]") != "month" ||
				r.Form.Get("subscription_data[metadata][CookistSite]") != customerSite {
				t.Error("feature checkout lacks monthly interval or site identity")
			}
			reply(map[string]any{"id": "cs_feature", "customer": "cus_feature", "livemode": false, "status": "open", "url": "https://checkout.stripe.com/c/pay/fixture"})
		case r.Method == "GET" && r.URL.Path == "/v1/checkout/sessions/cs_feature":
			status := "open"
			if len(checkoutStatus) != 0 {
				status = checkoutStatus[0]
			}
			reply(map[string]any{"id": "cs_feature", "customer": "cus_feature", "livemode": false, "status": status, "url": "https://checkout.stripe.com/c/pay/fixture"})
		case r.Method == "POST" && r.URL.Path == "/v1/billing_portal/sessions":
			reply(map[string]any{"id": "bps_fixture", "url": "https://billing.stripe.com/p/session/fixture"})
		default:
			t.Errorf("unexpected feature Stripe request: %s %s", r.Method, r.URL.Path)
			rw.WriteHeader(500)
		}
	}))
	t.Cleanup(server.Close)
	b.client = stripe.NewClient("sk_test_fixture", stripe.WithBackends(stripe.NewBackendsWithConfig(&stripe.BackendConfig{
		URL: stripe.String(server.URL), HTTPClient: server.Client(), MaxNetworkRetries: stripe.Int64(0),
	})))
	return w, &paid
}

func featureRequest(w *deploymentWorker, method, body string) *httptest.ResponseRecorder {
	rec := httptest.NewRecorder()
	r := httptest.NewRequest(method, "/api/billing/site", strings.NewReader(body))
	w.siteBillingRoute(rec, r, deploymentAccess{ActorID: "actor", TenantID: "tenant-a", Role: "customer_admin"})
	return rec
}

func TestFeatureCheckoutBlocksRetryAfterCompletionWithoutSubscription(t *testing.T) {
	w, _ := featureFixture(t, "complete")
	if rec := featureRequest(w, "POST", `{"contact":true}`); rec.Code != 400 {
		t.Fatalf("checkout accepted a request without a stable site ID: %d %s", rec.Code, rec.Body)
	}
	body := `{"siteId":"` + strings.Repeat("a", 32) + `","contact":true}`
	if rec := featureRequest(w, "POST", body); rec.Code != 200 {
		t.Fatalf("initial checkout: %d %s", rec.Code, rec.Body)
	}
	if rec := featureRequest(w, "POST", body); rec.Code != 409 || !strings.Contains(rec.Body.String(), `"checkout_pending"`) {
		t.Fatalf("unreconciled site checkout retry: %d %s", rec.Code, rec.Body)
	}
}

func TestFeatureCheckoutPaidSiteIsolationAndRecovery(t *testing.T) {
	t.Setenv("COOKIST_TEST_TERRAFORM_HELPER", "1")
	w, paid := featureFixture(t)
	rec := featureRequest(w, "POST", `{"siteId":"`+strings.Repeat("a", 32)+`","contact":true,"waitlist":true,"catalog":true}`)
	if rec.Code != 200 {
		t.Fatalf("checkout: %d %s", rec.Code, rec.Body)
	}
	var result struct {
		SiteID       string `json:"siteId"`
		MonthlyCents int64  `json:"monthlyCents"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil || result.MonthlyCents != 2700 {
		t.Fatalf("both forms must be bundled once with hosting/catalog: %s %v", rec.Body, err)
	}
	access := deploymentAccess{TenantID: "tenant-a", Role: "customer_admin"}
	req := deploymentRequest{Template: "builder", Blocks: []pageBlock{{Type: "contact"}, {Type: "contact"}, {Type: "waitlist"}, {Type: "products"}}}
	if err := w.requireSiteFeatures(context.Background(), access, result.SiteID, req); err == nil {
		t.Fatal("checkout return granted unpaid publishing")
	}
	retry := featureRequest(w, "POST", fmt.Sprintf(`{"siteId":%q,"contact":true,"waitlist":true,"catalog":true}`, result.SiteID))
	if retry.Code != 200 {
		t.Fatalf("open checkout not reusable: %s", retry.Body)
	}
	*paid = true
	if err := w.requireSiteFeatures(context.Background(), access, result.SiteID, req); err != nil {
		t.Fatal(err)
	}
	access.CanCreate, access.ActorID, access.Limit = true, "actor", 1
	created := httptest.NewRecorder()
	w.create(created, httptest.NewRequest("POST", "/api/deployments", strings.NewReader(fmt.Sprintf(
		`{"name":"Paid site","region":"us-west-2","template":"blank","billingSiteId":%q}`, result.SiteID))), access)
	if created.Code != 202 {
		t.Fatalf("paid site could not provision: %d %s", created.Code, created.Body)
	}
	deployed := waitDeployment(t, w, "ready")
	if deployed.ID != result.SiteID || deployed.TenantID != "tenant-a" {
		t.Fatal("paid site ID or ownership was not retained")
	}
	if err := w.requireSiteFeatures(context.Background(), deploymentAccess{TenantID: "tenant-b", Role: "customer_admin"}, result.SiteID, req); err == nil {
		t.Fatal("paid site shared across tenants")
	}
	if err := w.requireSiteFeatures(context.Background(), access, strings.Repeat("b", 32), req); err == nil {
		t.Fatal("paid features shared across sites")
	}
	// The same refresh used by webhooks must revoke a previously paid record.
	*paid = false
	if err := w.requireSiteFeatures(context.Background(), access, result.SiteID, req); err == nil {
		t.Fatal("cancelled subscription retained publish access")
	}
	list := featureRequest(w, "GET", "")
	if list.Code != 200 || !strings.Contains(list.Body.String(), result.SiteID) {
		t.Fatalf("pending/deleted sites cannot recover billing accounts: %s", list.Body)
	}
	portal := featureRequest(w, "POST", fmt.Sprintf(`{"siteId":%q,"portal":true}`, result.SiteID))
	if portal.Code != 200 {
		t.Fatalf("site portal unavailable: %s", portal.Body)
	}
}

func TestFeatureBasicHostingDoesNotUnlockAddons(t *testing.T) {
	w, paid := featureFixture(t)
	rec := featureRequest(w, "POST", `{"siteId":"`+strings.Repeat("a", 32)+`"}`)
	var result struct {
		SiteID string `json:"siteId"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &result); err != nil || rec.Code != 200 {
		t.Fatal(rec.Body, err)
	}
	*paid = true
	access := deploymentAccess{TenantID: "tenant-a", Role: "customer_admin"}
	if err := w.requireSiteFeatures(context.Background(), access, result.SiteID, deploymentRequest{Template: "blank"}); err != nil {
		t.Fatal(err)
	}
	for _, req := range []deploymentRequest{
		{Template: "storefront"},
		{Template: "builder", Blocks: []pageBlock{{Type: "contact"}}},
		{Template: "builder", Blocks: []pageBlock{{Type: "waitlist"}}},
	} {
		if err := w.requireSiteFeatures(context.Background(), access, result.SiteID, req); err == nil {
			t.Fatalf("unpaid addon granted: %+v", req)
		}
	}
	key := siteBillingKey("tenant-a", result.SiteID)
	record, _ := w.billing.read(key)
	record.Features.Product = "prod_different"
	if err := w.billing.save(key, record); err != nil {
		t.Fatal(err)
	}
	if err := w.requireSiteFeatures(context.Background(), access, result.SiteID, deploymentRequest{Template: "blank"}); err == nil {
		t.Fatal("wrong product unlocked hosting")
	}
}

func TestFeatureRejectsMismatchedOrUnpaidSubscriptions(t *testing.T) {
	for _, tc := range []struct {
		name   string
		amount int64
		paid   string
	}{
		{"incorrect monthly amount", 899, "paid"},
		{"unpaid invoice", 900, "open"},
	} {
		t.Run(tc.name, func(t *testing.T) {
			w, _ := featureFixture(t)
			site := strings.Repeat("c", 32)
			if rec := featureRequest(w, "POST", fmt.Sprintf(`{"siteId":%q}`, site)); rec.Code != 200 {
				t.Fatal(rec.Body)
			}
			server := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
				if r.Method != http.MethodGet || r.URL.Path != "/v1/subscriptions" {
					t.Errorf("unexpected subscription request: %s %s", r.Method, r.URL.Path)
					rw.WriteHeader(500)
					return
				}
				rw.Header().Set("Content-Type", "application/json")
				fmt.Fprintf(rw, `{"object":"list","has_more":false,"data":[{
					"id":"sub_feature","customer":"cus_feature","livemode":false,"status":"active",
					"metadata":{"CookistTenant":%q,"CookistSite":%q},
					"latest_invoice":{"id":"in_feature","status":%q},
					"items":{"data":[{"quantity":1,"current_period_end":%d,
						"price":{"id":"price_feature","product":"prod_features","unit_amount":%d,
							"currency":"usd","livemode":false,
							"recurring":{"interval":"month","interval_count":1,"usage_type":"licensed"}}}]}
				}]}`, siteBillingKey("tenant-a", site), site, tc.paid, time.Now().Add(time.Hour).Unix(), tc.amount)
			}))
			defer server.Close()
			w.billing.client = stripe.NewClient("sk_test_fixture", stripe.WithBackends(stripe.NewBackendsWithConfig(&stripe.BackendConfig{
				URL: stripe.String(server.URL), HTTPClient: server.Client(), MaxNetworkRetries: stripe.Int64(0),
			})))
			err := w.requireSiteFeatures(context.Background(), deploymentAccess{TenantID: "tenant-a", Role: "customer_admin"}, site, deploymentRequest{Template: "blank"})
			if err == nil {
				t.Fatal("mismatched or unpaid subscription unlocked hosting")
			}
			var paymentError *deploymentError
			if !errors.As(err, &paymentError) || paymentError.code != "site_payment_required" {
				t.Fatalf("expected payment rejection, got %v", err)
			}
		})
	}
}

func TestFeatureFormsStopAcceptingAfterPaymentExpires(t *testing.T) {
	w, paid := featureFixture(t)
	rec := featureRequest(w, "POST", fmt.Sprintf(`{"siteId":%q,"contact":true,"waitlist":true}`, strings.Repeat("b", 32)))
	if rec.Code != 200 {
		t.Fatalf("form checkout: %d %s", rec.Code, rec.Body)
	}
	d := leadFixture(t, w)
	d.TenantID, d.CreatedBy = "tenant-a", "actor"
	if err := saveDeployment(filepath.Join(w.root, d.ID), d); err != nil {
		t.Fatal(err)
	}
	values := url.Values{"name": {"Visitor"}, "email": {"visitor@example.com"}, "message": {"Hello"}, "consent": {"yes"}}
	if rec := sendLead(w, d, "contact", d.URL, values); rec.Code != 402 {
		t.Fatalf("unpaid form accepted: %d %s", rec.Code, rec.Body)
	}
	*paid = true
	if rec := sendLead(w, d, "contact", d.URL, values); rec.Code != 201 {
		t.Fatalf("paid form rejected: %d %s", rec.Code, rec.Body)
	}
	*paid = false
	if rec := sendLead(w, d, "contact", d.URL, values); rec.Code != 402 {
		t.Fatalf("expired form accepted: %d %s", rec.Code, rec.Body)
	}
}

func TestFeatureAccountsFreeButProvisioningRequiresPayment(t *testing.T) {
	w, _ := featureFixture(t)
	w.dynamic = &dynamicService{}
	access, err := w.accessFor("cognito:verified-new-user")
	if err != nil || !access.CanCreate || access.PaymentRequired || access.BillingModel != "site-features" ||
		!access.DynamicEnabled || access.CanUseDynamic || access.DatabaseSubscribed {
		t.Fatalf("free editing unavailable: %+v %v", access, err)
	}

	rec := httptest.NewRecorder()
	w.create(rec, httptest.NewRequest("POST", "/api/deployments", strings.NewReader(`{"name":"Site","region":"us-west-2","template":"blank"}`)), access)
	if rec.Code != 402 {
		t.Fatalf("unpaid resources allowed: %d %s", rec.Code, rec.Body)
	}
	if _, err := os.Stat(filepath.Join(w.root, ".worker.lock")); !os.IsNotExist(err) {
		t.Fatal("payment rejection reached provisioning")
	}
	draft := httptest.NewRecorder()
	w.builderDraft(draft, httptest.NewRequest("PUT", "/api/builder-draft", strings.NewReader(`{"template":"builder","region":"us-west-2","style":"classic","blocks":[]}`)), access)
	if draft.Code != 200 {
		t.Fatalf("free draft rejected: %d %s", draft.Code, draft.Body)
	}
	for _, body := range []string{`{"price":1}`, `{"tenantId":"other"}`, `{"siteId":"../outside"}`, `{} {}`} {
		if rec := featureRequest(w, "POST", body); rec.Code != 400 {
			t.Fatalf("invalid feature input accepted: %s %d", body, rec.Code)
		}
	}
	viewer := httptest.NewRecorder()
	w.siteBillingRoute(viewer, httptest.NewRequest("POST", "/api/billing/site", strings.NewReader(`{}`)), deploymentAccess{TenantID: "tenant-a", Role: "viewer"})
	if viewer.Code != 403 {
		t.Fatal("viewer could purchase site features")
	}
}
