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
	"strings"
	"time"

	stripe "github.com/stripe/stripe-go/v87"
)

type siteFeatures struct {
	Product  string `json:"product"`
	Contact  bool   `json:"contact"`
	Waitlist bool   `json:"waitlist"`
	Catalog  bool   `json:"catalog"`
}

func (f siteFeatures) monthlyCents() int64 {
	amount := int64(900)
	if f.Contact && f.Waitlist {
		amount += 800
	} else if f.Contact || f.Waitlist {
		amount += 500
	}
	if f.Catalog {
		amount += 1000
	}
	return amount
}

func requestedFeatures(req deploymentRequest) siteFeatures {
	f := siteFeatures{Catalog: req.Template == "storefront"}
	for _, block := range req.Blocks {
		switch block.Type {
		case "contact":
			f.Contact = true
		case "waitlist":
			f.Waitlist = true
		case "products":
			f.Catalog = true
		}
	}
	return f
}

func siteBillingKey(tenant, site string) string {
	digest := sha256.Sum256([]byte(tenant + ":" + site))
	return fmt.Sprintf("site-%x", digest[:28])
}

func (b *stripeBilling) refreshSite(ctx context.Context, key string, record *tenantBilling) error {
	f := record.Features
	if f == nil || !idPattern.MatchString(record.SiteID) || !tenantPattern.MatchString(record.FeatureTenant) ||
		key != siteBillingKey(record.FeatureTenant, record.SiteID) {
		return errors.New("invalid site billing identity")
	}
	params := &stripe.SubscriptionListParams{Customer: stripe.String(record.CustomerID), Status: stripe.String("all")}
	params.AddExpand("data.latest_invoice")
	validUntil := int64(0)
	hasSubscription := false
	for subscription, err := range b.client.V1Subscriptions.List(ctx, params).All(ctx) {
		if err != nil {
			return err
		}
		if subscription.Customer == nil || subscription.Customer.ID != record.CustomerID || subscription.Livemode != b.live {
			return errors.New("unexpected site subscription customer or mode")
		}
		if subscription.Metadata["CookistTenant"] != key || subscription.Metadata["CookistSite"] != record.SiteID {
			continue
		}
		switch subscription.Status {
		case stripe.SubscriptionStatusActive, stripe.SubscriptionStatusPastDue, stripe.SubscriptionStatusUnpaid,
			stripe.SubscriptionStatusPaused, stripe.SubscriptionStatusTrialing, stripe.SubscriptionStatusIncomplete:
			hasSubscription = true
		}
		if subscription.Items == nil || len(subscription.Items.Data) != 1 {
			continue
		}
		item := subscription.Items.Data[0]
		if item == nil || item.Price == nil || item.Price.Product == nil || item.Price.Product.ID != f.Product ||
			item.Price.Livemode != b.live ||
			item.Price.UnitAmount != f.monthlyCents() || item.Price.Currency != stripe.CurrencyUSD ||
			item.Price.Recurring == nil || item.Price.Recurring.Interval != stripe.PriceRecurringIntervalMonth ||
			item.Price.Recurring.IntervalCount != 1 || item.Price.Recurring.UsageType != stripe.PriceRecurringUsageTypeLicensed ||
			item.Quantity != 1 {
			continue
		}
		if subscription.Status == stripe.SubscriptionStatusActive && subscription.LatestInvoice != nil &&
			subscription.LatestInvoice.Status == stripe.InvoiceStatusPaid && item.CurrentPeriodEnd > validUntil {
			validUntil = item.CurrentPeriodEnd
		}
	}
	record.ValidUntil, record.HasSubscription = validUntil, hasSubscription
	return b.save(key, *record)
}

func (w *deploymentWorker) requireSiteFeatures(ctx context.Context, access deploymentAccess, site string, req deploymentRequest) error {
	if w.featureProduct == "" || w.localAccess || access.Role == "platform_owner" {
		return nil
	}
	if !idPattern.MatchString(site) {
		return &deploymentError{402, "site_payment_required", "Purchase hosting and the selected add-ons for this site before publishing."}
	}
	key := siteBillingKey(access.TenantID, site)
	unlock, err := w.billing.lock(key)
	if err != nil {
		return err
	}
	defer unlock()
	record, err := w.billing.read(key)
	if err != nil {
		return err
	}
	if record.CustomerID == "" || record.Features == nil || record.FeatureTenant != access.TenantID ||
		record.SiteID != site || record.Features.Product != w.featureProduct {
		return &deploymentError{402, "site_payment_required", "This site has no matching paid feature package."}
	}
	if err := w.billing.refreshSite(ctx, key, &record); err != nil {
		return err
	}
	requested := requestedFeatures(req)
	if record.ValidUntil <= time.Now().Unix() || (requested.Contact && !record.Features.Contact) ||
		(requested.Waitlist && !record.Features.Waitlist) || (requested.Catalog && !record.Features.Catalog) {
		return &deploymentError{402, "site_payment_required", "Active hosting and all selected feature add-ons are required for this site."}
	}
	return nil
}

func (w *deploymentWorker) siteBillingRoute(rw http.ResponseWriter, r *http.Request, access deploymentAccess) bool {
	if r.URL.Path != "/api/billing/site" {
		return false
	}
	if w.featureProduct == "" {
		jsonError(rw, 503, "billing_unavailable", "Per-site feature billing is not configured.")
		return true
	}
	if access.Role != "customer_admin" || w.localAccess {
		jsonError(rw, 403, "forbidden", "Only the organization administrator can purchase site features.")
		return true
	}
	if r.Method == http.MethodGet {
		entries, err := os.ReadDir(w.billing.root)
		if err != nil {
			w.billingError(rw, err)
			return true
		}
		sites := []map[string]any{}
		for _, entry := range entries {
			if entry.IsDir() || !strings.HasPrefix(entry.Name(), "site-") || !strings.HasSuffix(entry.Name(), ".json") {
				continue
			}
			key := strings.TrimSuffix(entry.Name(), ".json")
			record, err := w.billing.read(key)
			if err != nil {
				w.billingError(rw, err)
				return true
			}
			if record.FeatureTenant != access.TenantID {
				continue
			}
			if record.Features == nil || key != siteBillingKey(access.TenantID, record.SiteID) || !idPattern.MatchString(record.SiteID) {
				w.billingError(rw, errors.New("invalid stored site billing account"))
				return true
			}
			sites = append(sites, map[string]any{"siteId": record.SiteID, "monthlyCents": record.Features.monthlyCents(),
				"contact": record.Features.Contact, "waitlist": record.Features.Waitlist, "catalog": record.Features.Catalog})
		}
		builderJSON(rw, 200, sites)
		return true
	}
	if r.Method != http.MethodPost {
		rw.Header().Set("Allow", "GET, POST")
		jsonError(rw, 405, "method_not_allowed", "Use GET or POST.")
		return true
	}
	var input struct {
		SiteID   string `json:"siteId"`
		Contact  bool   `json:"contact"`
		Waitlist bool   `json:"waitlist"`
		Catalog  bool   `json:"catalog"`
		Portal   bool   `json:"portal"`
	}
	decoder := json.NewDecoder(http.MaxBytesReader(rw, r.Body, 1024))
	decoder.DisallowUnknownFields()
	if decoder.Decode(&input) != nil || decoder.Decode(&struct{}{}) != io.EOF ||
		(input.SiteID != "" && !idPattern.MatchString(input.SiteID)) {
		jsonError(rw, 400, "invalid_request", "Select site features without supplying prices or customer IDs.")
		return true
	}
	ctx, cancel := context.WithTimeout(r.Context(), 10*time.Second)
	defer cancel()
	if input.SiteID == "" {
		if input.Portal {
			jsonError(rw, 400, "invalid_request", "Choose an existing billing site.")
			return true
		}
		var id [16]byte
		if _, err := rand.Read(id[:]); err != nil {
			w.billingError(rw, err)
			return true
		}
		input.SiteID = hex.EncodeToString(id[:])
	}
	f := siteFeatures{Product: w.featureProduct, Contact: input.Contact, Waitlist: input.Waitlist, Catalog: input.Catalog}
	key := siteBillingKey(access.TenantID, input.SiteID)
	unlock, err := w.billing.lock(key)
	if err != nil {
		w.billingError(rw, err)
		return true
	}
	defer unlock()
	record, err := w.billing.read(key)
	if err == nil && record.CustomerID != "" && (record.FeatureTenant != access.TenantID || record.SiteID != input.SiteID || record.Features == nil) {
		err = errors.New("site billing identity mismatch")
	}
	if err == nil {
		var redirect string
		redirect, err = w.checkoutSite(ctx, key, access.TenantID, input.SiteID, f, &record, input.Portal)
		if err == nil {
			builderJSON(rw, 200, map[string]any{"url": redirect, "siteId": input.SiteID, "monthlyCents": record.Features.monthlyCents()})
			return true
		}
	}
	w.billingError(rw, err)
	return true
}

func (w *deploymentWorker) checkoutSite(ctx context.Context, key, tenant, site string, f siteFeatures, record *tenantBilling, portal bool) (string, error) {
	b := w.billing
	if record.CustomerID == "" {
		if portal {
			return "", &deploymentError{409, "no_billing_account", "This site has no billing account."}
		}
		// Never attach billing to an existing deployment without its ownership check.
		if _, err := os.Stat(filepath.Join(w.root, site)); !errors.Is(err, os.ErrNotExist) {
			return "", &deploymentError{409, "site_migration_required", "Existing sites require operator-reviewed billing migration."}
		}
		product, err := b.client.V1Products.Retrieve(ctx, f.Product, nil)
		if err != nil {
			return "", err
		}
		if !product.Active || product.Livemode != b.live {
			return "", errors.New("site billing product is inactive or in the wrong mode")
		}
		params := &stripe.CustomerCreateParams{Metadata: map[string]string{"CookistTenant": key, "CookistSite": site}}
		params.SetIdempotencyKey("cookist-feature-customer-" + key)
		customer, err := b.client.V1Customers.Create(ctx, params)
		if err != nil {
			return "", err
		}
		if customer.ID == "" || customer.Livemode != b.live {
			return "", errors.New("invalid feature billing customer")
		}
		record.CustomerID, record.PriceID, record.SiteID, record.FeatureTenant, record.Features = customer.ID, f.Product, site, tenant, &f
		if err := b.save(key, *record); err != nil {
			return "", err
		}
	}
	if portal {
		session, err := b.client.V1BillingPortalSessions.Create(ctx, &stripe.BillingPortalSessionCreateParams{
			Customer: stripe.String(record.CustomerID), ReturnURL: stripe.String(b.origin + "/")})
		if err != nil {
			return "", err
		}
		return stripeRedirect(session.URL, "billing.stripe.com")
	}
	if *record.Features != f {
		return "", &deploymentError{409, "package_changed", "This checkout has a different feature selection. Keep that selection or create a new billing site; use the portal to cancel unused subscriptions."}
	}
	if err := b.refreshSite(ctx, key, record); err != nil {
		return "", err
	}
	if record.HasSubscription {
		return "", &deploymentError{409, "already_subscribed", "This site already has a subscription. Use its billing portal."}
	}
	if record.CheckoutID != "" {
		session, err := b.client.V1CheckoutSessions.Retrieve(ctx, record.CheckoutID, nil)
		if err != nil {
			return "", err
		}
		if session.Customer == nil || session.Customer.ID != record.CustomerID || session.Livemode != b.live {
			return "", errors.New("unexpected feature checkout identity")
		}
		if session.Status == stripe.CheckoutSessionStatusOpen {
			return stripeRedirect(session.URL, "checkout.stripe.com")
		}
		record.CheckoutID, record.AttemptID = "", ""
	}
	if record.AttemptID == "" {
		var id [16]byte
		if _, err := rand.Read(id[:]); err != nil {
			return "", err
		}
		record.AttemptID = hex.EncodeToString(id[:])
		if err := b.save(key, *record); err != nil {
			return "", err
		}
	}
	params := &stripe.CheckoutSessionCreateParams{
		Mode: stripe.String("subscription"), Customer: stripe.String(record.CustomerID),
		AllowedPaymentMethodTypes: []*string{stripe.String("card")},
		ClientReferenceID:         stripe.String(key),
		SuccessURL:                stripe.String(b.origin + "/?billing=returned"), CancelURL: stripe.String(b.origin + "/?billing=cancelled"),
		Metadata:         map[string]string{"CookistTenant": key, "CookistSite": site},
		SubscriptionData: &stripe.CheckoutSessionCreateSubscriptionDataParams{Metadata: map[string]string{"CookistTenant": key, "CookistSite": site}},
		LineItems: []*stripe.CheckoutSessionCreateLineItemParams{{Quantity: stripe.Int64(1),
			PriceData: &stripe.CheckoutSessionCreateLineItemPriceDataParams{
				Product: stripe.String(f.Product), Currency: stripe.String("usd"), UnitAmount: stripe.Int64(f.monthlyCents()),
				Recurring: &stripe.CheckoutSessionCreateLineItemPriceDataRecurringParams{Interval: stripe.String("month"), IntervalCount: stripe.Int64(1)},
			}}},
	}
	params.SetIdempotencyKey("cookist-feature-checkout-" + key + "-" + record.AttemptID)
	session, err := b.client.V1CheckoutSessions.Create(ctx, params)
	if err != nil {
		return "", err
	}
	redirect, err := stripeRedirect(session.URL, "checkout.stripe.com")
	if err != nil || session.ID == "" || session.Livemode != b.live || session.Customer == nil || session.Customer.ID != record.CustomerID {
		return "", errors.New("invalid feature checkout session")
	}
	record.CheckoutID = session.ID
	if err := b.save(key, *record); err != nil {
		return "", err
	}
	return redirect, nil
}
