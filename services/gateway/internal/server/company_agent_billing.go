package server

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"time"

	stripe "github.com/stripe/stripe-go/v87"
)

var agentPricePattern = regexp.MustCompile(`^price_[A-Za-z0-9]+$`)
var agentOwnerPattern = regexp.MustCompile(`^[a-f0-9]{64}$`)

type agentOrder struct {
	ID         string `json:"id"`
	OwnerHash  string `json:"ownerHash"`
	Package    string `json:"package"`
	Price      string `json:"price"`
	Amount     int64  `json:"amount"`
	Currency   string `json:"currency"`
	CreatedAt  int64  `json:"createdAt"`
	ExpiresAt  int64  `json:"expiresAt"`
	Identifier string `json:"identifier"`
	SessionID  string `json:"sessionId,omitempty"`
	Fulfilled  bool   `json:"fulfilled"`
}

func (b *stripeBilling) configureAgentPrices(raw string) error {
	if raw == "" {
		return nil
	}
	var prices map[string]string
	if err := decodeCompanyJSON([]byte(raw), &prices); err != nil || len(prices) == 0 {
		return errors.New("agent prices must be a non-empty JSON object")
	}
	seen := map[string]bool{}
	for id, price := range prices {
		if _, ok := companyAgentListings[id]; !ok || !agentPricePattern.MatchString(price) || seen[price] {
			return errors.New("agent prices must map known packages to distinct Stripe price IDs")
		}
		seen[price] = true
	}
	if err := os.MkdirAll(filepath.Join(b.root, "agent-orders"), 0700); err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Join(b.root, "agent-index"), 0700); err != nil {
		return err
	}
	b.agentPrices = prices
	return nil
}

func agentOwnerHash(actor string) string {
	hash := sha256.Sum256([]byte(actor))
	return hex.EncodeToString(hash[:])
}

func agentOrderKey(owner, pkg string) string {
	hash := sha256.Sum256([]byte(owner + "\x00" + pkg))
	return hex.EncodeToString(hash[:])
}

func (b *stripeBilling) agentLock(owner, pkg string) (func(), error) {
	return b.lock("agent_" + agentOrderKey(owner, pkg)[:32])
}

func (b *stripeBilling) agentOrderFile(id string) string {
	return filepath.Join(b.root, "agent-orders", id+".json")
}

func (b *stripeBilling) readAgentOrder(id string) (agentOrder, error) {
	var order agentOrder
	if !idPattern.MatchString(id) {
		return order, errors.New("invalid agent order ID")
	}
	data, err := os.ReadFile(b.agentOrderFile(id))
	if err != nil {
		return order, err
	}
	if err := decodeCompanyJSON(data, &order); err != nil || order.ID != id ||
		!agentOwnerPattern.MatchString(order.OwnerHash) ||
		!agentPricePattern.MatchString(order.Price) || order.Amount <= 0 ||
		len(order.Currency) != 3 || order.CreatedAt <= 0 || order.ExpiresAt <= order.CreatedAt ||
		len(order.Identifier) != 8 {
		return order, errors.New("invalid stored agent order")
	}
	if _, ok := companyAgentListings[order.Package]; !ok {
		return order, errors.New("invalid stored agent package")
	}
	return order, nil
}

func (b *stripeBilling) saveAgentOrder(order agentOrder) error {
	data, err := json.Marshal(order)
	if err != nil {
		return err
	}
	return atomicBuilderFile(b.agentOrderFile(order.ID), data)
}

func (b *stripeBilling) currentAgentOrder(owner, pkg string) (agentOrder, error) {
	var order agentOrder
	name := filepath.Join(b.root, "agent-index", agentOrderKey(owner, pkg))
	data, err := os.ReadFile(name)
	if errors.Is(err, os.ErrNotExist) {
		return order, nil
	}
	if err != nil {
		return order, err
	}
	order, err = b.readAgentOrder(string(data))
	if err != nil {
		return order, err
	}
	if order.OwnerHash != owner || order.Package != pkg {
		return order, errors.New("agent order ownership mismatch")
	}
	return order, nil
}

func newAgentOrder(owner, pkg, price string, amount int64, currency string) (agentOrder, error) {
	var random [24]byte
	if _, err := rand.Read(random[:]); err != nil {
		return agentOrder{}, err
	}
	var suffix [8]byte
	for i := range suffix {
		suffix[i] = 'a' + random[16+i]%26
	}
	now := time.Now().Unix()
	return agentOrder{ID: hex.EncodeToString(random[:16]), OwnerHash: owner, Package: pkg,
		Price: price, Amount: amount, Currency: currency, CreatedAt: now, ExpiresAt: now + 3600,
		Identifier: string(suffix[:])}, nil
}

func (b *stripeBilling) retrieveAgentSession(ctx context.Context, order agentOrder, id string) (*stripe.CheckoutSession, error) {
	params := &stripe.CheckoutSessionRetrieveParams{}
	params.AddExpand("line_items.data.price")
	params.AddExpand("payment_intent.latest_charge")
	session, err := b.client.V1CheckoutSessions.Retrieve(ctx, id, params)
	if err != nil {
		return nil, err
	}
	if session.ID != id || session.Livemode != b.live || string(session.Mode) != "payment" ||
		session.ClientReferenceID != order.ID || session.Metadata["CookistAgentOrder"] != order.ID ||
		session.AmountTotal != order.Amount || string(session.Currency) != order.Currency ||
		session.LineItems == nil || session.LineItems.HasMore || len(session.LineItems.Data) != 1 {
		return nil, errors.New("Stripe agent checkout does not match the stored order")
	}
	item := session.LineItems.Data[0]
	if item == nil || item.Price == nil || item.Price.ID != order.Price || item.Quantity != 1 ||
		item.AmountTotal != order.Amount || string(item.Currency) != order.Currency {
		return nil, errors.New("Stripe agent checkout line item does not match the stored order")
	}
	return session, nil
}

func paidAgentSession(session *stripe.CheckoutSession, order agentOrder) bool {
	if string(session.Status) != "complete" || string(session.PaymentStatus) != "paid" || session.PaymentIntent == nil {
		return false
	}
	intent := session.PaymentIntent
	charge := intent.LatestCharge
	return string(intent.Status) == "succeeded" && intent.Livemode == session.Livemode &&
		intent.AmountReceived == order.Amount && charge != nil && charge.Paid &&
		string(charge.Status) == "succeeded" && charge.Amount == order.Amount &&
		string(charge.Currency) == order.Currency && charge.AmountRefunded == 0 && !charge.Refunded && !charge.Disputed
}

func (b *stripeBilling) agentCheckout(ctx context.Context, actor, pkg string) (string, error) {
	priceID, ok := b.agentPrices[pkg]
	if !ok {
		return "", &deploymentError{503, "agent_purchase_unavailable", "This agent is not available for purchase."}
	}
	listing, ok := companyAgentListings[pkg]
	if !ok {
		return "", errors.New("unknown agent package")
	}
	owner := agentOwnerHash(actor)
	unlock, err := b.agentLock(owner, pkg)
	if err != nil {
		return "", err
	}
	defer unlock()
	order, err := b.currentAgentOrder(owner, pkg)
	if err != nil {
		return "", err
	}
	if order.ID != "" && order.SessionID != "" {
		session, err := b.retrieveAgentSession(ctx, order, order.SessionID)
		if err != nil {
			return "", err
		}
		if paidAgentSession(session, order) {
			return "", &deploymentError{409, "agent_already_purchased", "This agent is already purchased or awaiting purchase confirmation."}
		}
		if string(session.Status) == "open" {
			if order.Price != priceID || order.Amount != listing.PublishPrice.Amount || order.Currency != listing.PublishPrice.Currency {
				return "", &deploymentError{409, "agent_price_changed", "The earlier checkout must expire before purchasing at the new price."}
			}
			return stripeRedirect(session.URL, "checkout.stripe.com")
		}
		if string(session.Status) != "expired" {
			return "", &deploymentError{409, "agent_payment_pending", "This agent's payment is still being reconciled."}
		}
		order = agentOrder{}
	}
	if order.ID != "" && (order.Price != priceID || order.Amount != listing.PublishPrice.Amount || order.Currency != listing.PublishPrice.Currency) {
		return "", &deploymentError{409, "agent_price_changed", "The earlier checkout needs reconciliation before purchasing at the new price."}
	}
	if order.ID == "" {
		price, err := b.client.V1Prices.Retrieve(ctx, priceID, nil)
		if err != nil {
			return "", err
		}
		if price.ID != priceID || !price.Active || price.Livemode != b.live || string(price.Type) != "one_time" ||
			string(price.BillingScheme) != "per_unit" || price.Recurring != nil || price.CustomUnitAmount != nil ||
			price.UnitAmount != listing.PublishPrice.Amount || string(price.Currency) != listing.PublishPrice.Currency {
			return "", errors.New("configured Stripe price does not match the agent marketplace manifest")
		}
		order, err = newAgentOrder(owner, pkg, priceID, price.UnitAmount, string(price.Currency))
		if err != nil {
			return "", err
		}
		if err := b.saveAgentOrder(order); err != nil {
			return "", err
		}
		if err := atomicBuilderFile(filepath.Join(b.root, "agent-index", agentOrderKey(owner, pkg)), []byte(order.ID)); err != nil {
			return "", err
		}
	}
	if order.ExpiresAt <= time.Now().Unix()+1800 {
		return "", &deploymentError{409, "agent_checkout_uncertain", "The earlier checkout needs operator reconciliation before another purchase can begin."}
	}
	params := &stripe.CheckoutSessionCreateParams{
		Mode: stripe.String("payment"), ClientReferenceID: stripe.String(order.ID),
		LineItems:  []*stripe.CheckoutSessionCreateLineItemParams{{Price: stripe.String(order.Price), Quantity: stripe.Int64(1)}},
		SuccessURL: stripe.String(b.origin + "/agents/hosting?agent=" + pkg + "&agentPurchase=returned"),
		CancelURL:  stripe.String(b.origin + "/agents/hosting?agent=" + pkg + "&agentPurchase=cancelled"),
		ExpiresAt:  stripe.Int64(order.ExpiresAt), IntegrationIdentifier: stripe.String("cookist-agent-" + order.Identifier),
		AdaptivePricing:   &stripe.CheckoutSessionCreateAdaptivePricingParams{Enabled: stripe.Bool(false)},
		Metadata:          map[string]string{"CookistAgentOrder": order.ID},
		PaymentIntentData: &stripe.CheckoutSessionCreatePaymentIntentDataParams{Metadata: map[string]string{"CookistAgentOrder": order.ID}},
	}
	params.SetIdempotencyKey("cookist-agent-" + order.ID)
	session, err := b.client.V1CheckoutSessions.Create(ctx, params)
	if err != nil {
		return "", err
	}
	redirect, err := stripeRedirect(session.URL, "checkout.stripe.com")
	if err != nil || session.ID == "" || session.Livemode != b.live ||
		session.ClientReferenceID != order.ID || session.Metadata["CookistAgentOrder"] != order.ID {
		return "", errors.New("Stripe returned an invalid agent checkout")
	}
	order.SessionID = session.ID
	if err := b.saveAgentOrder(order); err != nil {
		return "", err
	}
	return redirect, nil
}

func (b *stripeBilling) ownsAgent(ctx context.Context, actor, pkg string) (bool, error) {
	owner := agentOwnerHash(actor)
	unlock, err := b.agentLock(owner, pkg)
	if err != nil {
		return false, err
	}
	defer unlock()
	order, err := b.currentAgentOrder(owner, pkg)
	if err != nil || order.ID == "" || !order.Fulfilled || order.SessionID == "" {
		return false, err
	}
	session, err := b.retrieveAgentSession(ctx, order, order.SessionID)
	if err != nil {
		return false, err
	}
	return paidAgentSession(session, order), nil
}

func (b *stripeBilling) agentWebhook(ctx context.Context, id, sessionID string) error {
	order, err := b.readAgentOrder(id)
	if err != nil {
		return err
	}
	unlock, err := b.agentLock(order.OwnerHash, order.Package)
	if err != nil {
		return err
	}
	defer unlock()
	order, err = b.readAgentOrder(id)
	if err != nil {
		return err
	}
	if order.SessionID != "" && order.SessionID != sessionID {
		return errors.New("agent checkout session changed")
	}
	session, err := b.retrieveAgentSession(ctx, order, sessionID)
	if err != nil {
		return err
	}
	if order.SessionID == "" {
		order.SessionID = sessionID
	}
	if paidAgentSession(session, order) {
		order.Fulfilled = true
	}
	return b.saveAgentOrder(order)
}

func (w *deploymentWorker) agentBillingRoute(rw http.ResponseWriter, r *http.Request, access deploymentAccess) bool {
	if r.URL.Path != "/api/billing/agent-checkout" && r.URL.Path != "/api/billing/agent-purchases" &&
		!strings.HasPrefix(r.URL.Path, "/api/billing/agent-package/") {
		return false
	}
	if r.URL.Path == "/api/billing/agent-checkout" && len(w.billing.agentPrices) == 0 {
		jsonError(rw, 503, "agent_purchases_unavailable", "Agent purchases are not configured.")
		return true
	}
	ctx, cancel := context.WithTimeout(r.Context(), 15*time.Second)
	defer cancel()
	if r.URL.Path == "/api/billing/agent-checkout" {
		if r.Method != http.MethodPost {
			jsonError(rw, 405, "method_not_allowed", "Use POST.")
			return true
		}
		var input struct {
			Package string `json:"package"`
		}
		data, err := io.ReadAll(http.MaxBytesReader(rw, r.Body, 1024))
		if err != nil || decodeCompanyJSON(data, &input) != nil {
			jsonError(rw, 400, "invalid_request", "Choose a listed agent.")
			return true
		}
		redirect, err := w.billing.agentCheckout(ctx, access.ActorID, input.Package)
		if err != nil {
			w.billingError(rw, err)
			return true
		}
		builderJSON(rw, 200, map[string]string{"url": redirect})
		return true
	}
	if r.Method != http.MethodGet {
		jsonError(rw, 405, "method_not_allowed", "Use GET.")
		return true
	}
	if strings.HasPrefix(r.URL.Path, "/api/billing/agent-package/") {
		pkg := strings.TrimPrefix(r.URL.Path, "/api/billing/agent-package/")
		owned, err := w.billing.ownsAgent(ctx, access.ActorID, pkg)
		if err != nil {
			w.billingError(rw, err)
			return true
		}
		if !owned {
			jsonError(rw, 403, "agent_not_owned", "Purchase this agent before downloading it.")
			return true
		}
		data, err := companyAgentArchive(pkg)
		if err != nil {
			w.billingError(rw, err)
			return true
		}
		rw.Header().Set("Content-Type", "application/zip")
		rw.Header().Set("Content-Disposition", fmt.Sprintf(`attachment; filename="roolinx-%s.zip"`, pkg))
		rw.Header().Set("Cache-Control", "private, no-store")
		_, _ = rw.Write(data)
		return true
	}
	owned := []string{}
	available := []string{}
	for _, pkg := range []string{companyBundle, companyStrategist, companyPlanner, companyCopywriter} {
		if _, ok := w.billing.agentPrices[pkg]; ok {
			available = append(available, pkg)
		}
		ok, err := w.billing.ownsAgent(ctx, access.ActorID, pkg)
		if err != nil {
			w.billingError(rw, err)
			return true
		}
		if ok {
			owned = append(owned, pkg)
		}
	}
	builderJSON(rw, 200, map[string]any{"purchasedPackages": owned, "availablePackages": available})
	return true
}
