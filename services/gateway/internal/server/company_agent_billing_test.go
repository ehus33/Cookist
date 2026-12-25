package server

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"

	stripe "github.com/stripe/stripe-go/v87"
)

type agentStripeFixture struct {
	mu             sync.Mutex
	orderID        string
	createKey      string
	createCount    int
	failCreate     bool
	paid           bool
	refunded       bool
	disputed       bool
	linePrice      string
	checkoutStatus string
	priceAmount    int64
	priceCurrency  string
}

func agentBillingWorker(t *testing.T) (*deploymentWorker, *agentStripeFixture) {
	t.Helper()
	w, _ := billingWorker(t)
	if err := w.billing.configureAgentPrices(`{"strategist":"price_agent"}`); err != nil {
		t.Fatal(err)
	}
	fixture := &agentStripeFixture{linePrice: "price_agent", checkoutStatus: "open", priceAmount: 1200, priceCurrency: "usd"}
	server := httptest.NewServer(http.HandlerFunc(func(rw http.ResponseWriter, r *http.Request) {
		fixture.mu.Lock()
		defer fixture.mu.Unlock()
		rw.Header().Set("Content-Type", "application/json")
		if err := r.ParseForm(); err != nil {
			t.Error(err)
		}
		switch r.Method + " " + r.URL.Path {
		case "GET /v1/prices/price_agent":
			_ = json.NewEncoder(rw).Encode(map[string]any{"id": "price_agent", "active": true, "livemode": false,
				"type": "one_time", "billing_scheme": "per_unit", "currency": fixture.priceCurrency, "unit_amount": fixture.priceAmount})
		case "POST /v1/checkout/sessions":
			fixture.createCount++
			key := r.Header.Get("Idempotency-Key")
			if fixture.createKey != "" && fixture.createKey != key {
				t.Error("checkout retry changed the idempotency key")
			}
			fixture.createKey = key
			fixture.orderID = r.Form.Get("metadata[CookistAgentOrder]")
			if fixture.orderID == "" || r.Form.Get("client_reference_id") != fixture.orderID ||
				r.Form.Get("payment_intent_data[metadata][CookistAgentOrder]") != fixture.orderID ||
				r.Form.Get("mode") != "payment" || r.Form.Get("line_items[0][price]") != "price_agent" ||
				r.Form.Get("payment_method_types[0]") != "" || r.Form.Get("adaptive_pricing[enabled]") != "false" {
				t.Error("agent checkout parameters are invalid")
			}
			if fixture.failCreate {
				rw.WriteHeader(503)
				_, _ = rw.Write([]byte(`{"error":{"type":"api_error","message":"unavailable"}}`))
				return
			}
			_ = json.NewEncoder(rw).Encode(map[string]any{
				"id": "cs_agent", "livemode": false, "client_reference_id": fixture.orderID,
				"metadata": map[string]string{"CookistAgentOrder": fixture.orderID}, "url": "https://checkout.stripe.com/c/pay/agent",
			})
		case "GET /v1/checkout/sessions/cs_agent":
			paymentStatus := "unpaid"
			var intent any
			if fixture.paid {
				paymentStatus = "paid"
				refunded := 0
				if fixture.refunded {
					refunded = 1
				}
				intent = map[string]any{"id": "pi_agent", "status": "succeeded", "livemode": false, "amount_received": 1200,
					"latest_charge": map[string]any{"id": "ch_agent", "status": "succeeded", "paid": true,
						"amount": 1200, "currency": "usd", "amount_refunded": refunded, "disputed": fixture.disputed}}
			}
			_ = json.NewEncoder(rw).Encode(map[string]any{
				"id": "cs_agent", "mode": "payment", "livemode": false, "status": fixture.checkoutStatus,
				"payment_status": paymentStatus, "client_reference_id": fixture.orderID,
				"metadata":     map[string]string{"CookistAgentOrder": fixture.orderID},
				"amount_total": 1200, "currency": "usd", "url": "https://checkout.stripe.com/c/pay/agent",
				"line_items": map[string]any{"object": "list", "has_more": false, "data": []any{
					map[string]any{"price": map[string]string{"id": fixture.linePrice}, "quantity": 1, "amount_total": 1200, "currency": "usd"},
				}}, "payment_intent": intent,
			})
		default:
			t.Errorf("unexpected Stripe request %s %s", r.Method, r.URL.Path)
			rw.WriteHeader(500)
			_, _ = rw.Write([]byte(`{"error":{"message":"unexpected request"}}`))
		}
	}))
	t.Cleanup(server.Close)
	backend := stripe.GetBackendWithConfig(stripe.APIBackend, &stripe.BackendConfig{
		URL: stripe.String(server.URL), HTTPClient: server.Client(), MaxNetworkRetries: stripe.Int64(0),
	})
	w.billing.client = stripe.NewClient("sk_test_example", stripe.WithBackends(&stripe.Backends{API: backend}))
	return w, fixture
}

func signedAgentEvent(t *testing.T, w *deploymentWorker, eventType, orderID string, invalidSignature bool) *httptest.ResponseRecorder {
	t.Helper()
	payload, err := json.Marshal(map[string]any{
		"id": "evt_agent", "object": "event", "api_version": stripe.APIVersion, "livemode": false,
		"type": eventType, "data": map[string]any{"object": map[string]any{
			"id": "cs_agent", "metadata": map[string]string{"CookistAgentOrder": orderID},
		}},
	})
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	signature := fmt.Sprintf("t=%d,v1=%x", now.Unix(), stripe.ComputeSignature(now, payload, "whsec_test"))
	if invalidSignature {
		payload = append(payload, ' ')
	}
	r := httptest.NewRequest(http.MethodPost, "/api/billing/webhook", bytes.NewReader(payload))
	r.Header.Set("Stripe-Signature", signature)
	rw := httptest.NewRecorder()
	w.billingWebhook(rw, r)
	return rw
}

func TestAgentPurchaseRequiresVerifiedPaidWebhookAndCurrentPayment(t *testing.T) {
	w, fixture := agentBillingWorker(t)
	ctx := context.Background()
	redirect, err := w.billing.agentCheckout(ctx, "actor-one", companyStrategist)
	if err != nil || redirect != "https://checkout.stripe.com/c/pay/agent" {
		t.Fatalf("checkout: %q %v", redirect, err)
	}
	if owned, err := w.billing.ownsAgent(ctx, "actor-one", companyStrategist); err != nil || owned {
		t.Fatalf("unpaid checkout granted ownership: %v %v", owned, err)
	}
	if rec := signedAgentEvent(t, w, "checkout.session.completed", fixture.orderID, true); rec.Code != 400 {
		t.Fatalf("invalid signature: %d", rec.Code)
	}
	fixture.mu.Lock()
	fixture.checkoutStatus = "complete"
	fixture.mu.Unlock()
	if rec := signedAgentEvent(t, w, "checkout.session.completed", fixture.orderID, false); rec.Code != 204 {
		t.Fatalf("unpaid webhook: %d %s", rec.Code, rec.Body)
	}
	fixture.mu.Lock()
	fixture.paid = true
	fixture.mu.Unlock()
	if owned, err := w.billing.ownsAgent(ctx, "actor-one", companyStrategist); err != nil || owned {
		t.Fatalf("payment without fulfillment granted ownership: %v %v", owned, err)
	}
	for range 2 {
		if rec := signedAgentEvent(t, w, "checkout.session.async_payment_succeeded", fixture.orderID, false); rec.Code != 204 {
			t.Fatalf("paid webhook: %d %s", rec.Code, rec.Body)
		}
	}
	if owned, err := w.billing.ownsAgent(ctx, "actor-one", companyStrategist); err != nil || !owned {
		t.Fatalf("verified purchase not granted: %v %v", owned, err)
	}
	if owned, err := w.billing.ownsAgent(ctx, "actor-two", companyStrategist); err != nil || owned {
		t.Fatalf("purchase leaked to another user: %v %v", owned, err)
	}
	fixture.mu.Lock()
	fixture.refunded = true
	fixture.mu.Unlock()
	if owned, err := w.billing.ownsAgent(ctx, "actor-one", companyStrategist); err != nil || owned {
		t.Fatalf("refunded purchase remained owned: %v %v", owned, err)
	}
	fixture.mu.Lock()
	fixture.refunded, fixture.disputed = false, true
	fixture.mu.Unlock()
	if owned, err := w.billing.ownsAgent(ctx, "actor-one", companyStrategist); err != nil || owned {
		t.Fatalf("disputed purchase remained owned: %v %v", owned, err)
	}
}

func TestAgentCheckoutRetryAndMismatchedPaymentFailClosed(t *testing.T) {
	w, fixture := agentBillingWorker(t)
	ctx := context.Background()
	fixture.failCreate = true
	if _, err := w.billing.agentCheckout(ctx, "actor", companyStrategist); err == nil {
		t.Fatal("expected an uncertain Stripe failure")
	}
	fixture.failCreate = false
	if _, err := w.billing.agentCheckout(ctx, "actor", companyStrategist); err != nil {
		t.Fatal(err)
	}
	if fixture.createCount != 2 || fixture.createKey == "" {
		t.Fatal("checkout was not retried")
	}
	fixture.mu.Lock()
	fixture.checkoutStatus, fixture.paid, fixture.linePrice = "complete", true, "price_other"
	fixture.mu.Unlock()
	if rec := signedAgentEvent(t, w, "checkout.session.completed", fixture.orderID, false); rec.Code != 503 {
		t.Fatalf("mismatched price was accepted: %d", rec.Code)
	}
	if owned, err := w.billing.ownsAgent(ctx, "actor", companyStrategist); err != nil || owned {
		t.Fatalf("unverified purchase granted access: %v %v", owned, err)
	}
}

func TestAgentCheckoutRejectsStripePricesThatDifferFromManifest(t *testing.T) {
	for _, test := range []struct {
		name     string
		amount   int64
		currency string
	}{
		{"amount", 1300, "usd"},
		{"currency", 1200, "eur"},
	} {
		t.Run(test.name, func(t *testing.T) {
			w, fixture := agentBillingWorker(t)
			fixture.priceAmount, fixture.priceCurrency = test.amount, test.currency
			if _, err := w.billing.agentCheckout(context.Background(), "actor", companyStrategist); err == nil {
				t.Fatal("mismatched Stripe price accepted")
			}
			if fixture.createCount != 0 {
				t.Fatal("checkout was created for a mismatched price")
			}
		})
	}
}

func TestAgentPackageEndpointRejectsUnowned(t *testing.T) {
	w, _ := agentBillingWorker(t)
	r := httptest.NewRequest(http.MethodGet, "/api/billing/agent-package/strategist", strings.NewReader(""))
	r.Header.Set("Authorization", "Bearer admin")
	rec := httptest.NewRecorder()
	w.billingRoute(rec, r)
	if rec.Code != 403 {
		t.Fatalf("unowned agent download returned %d: %s", rec.Code, rec.Body)
	}
}

func TestAgentWebhookRecoversCheckoutBeforeSessionSave(t *testing.T) {
	w, fixture := agentBillingWorker(t)
	fixture.failCreate = true
	if _, err := w.billing.agentCheckout(context.Background(), "admin", companyStrategist); err == nil {
		t.Fatal("expected an uncertain Stripe failure")
	}
	fixture.mu.Lock()
	fixture.checkoutStatus, fixture.paid = "complete", true
	fixture.mu.Unlock()
	if rec := signedAgentEvent(t, w, "checkout.session.completed", fixture.orderID, false); rec.Code != 204 {
		t.Fatalf("early webhook: %d %s", rec.Code, rec.Body)
	}
	r := httptest.NewRequest(http.MethodGet, "/api/billing/agent-package/strategist", nil)
	r.Header.Set("Authorization", "Bearer admin")
	rec := httptest.NewRecorder()
	w.billingRoute(rec, r)
	if rec.Code != 200 || rec.Header().Get("Content-Type") != "application/zip" ||
		!bytes.HasPrefix(rec.Body.Bytes(), []byte{'P', 'K', 3, 4}) {
		t.Fatalf("owned package download failed: %d %s", rec.Code, rec.Body.String())
	}
}
