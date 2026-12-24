package server

import (
	"context"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"net/mail"
	"os"
	"path/filepath"
	"strings"
	"time"
	"unicode/utf8"
)

const (
	crmCollection = "_crm_customers"
	crmPlatform   = "_crm_platform"
)

type crmCustomer struct {
	ID        string `json:"id"`
	TenantID  string `json:"tenantId"`
	Name      string `json:"name"`
	Email     string `json:"email"`
	Identity  string `json:"identity,omitempty"`
	Status    string `json:"status"`
	Note      string `json:"note"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
}

func crmStatus(status string) bool {
	switch status {
	case "new", "contacted", "onboarding", "active", "closed":
		return true
	default:
		return false
	}
}

func crmID(kind, value string) string {
	sum := sha256.Sum256([]byte(kind + "\x00" + value))
	return hex.EncodeToString(sum[:16])
}

func crmEmail(value string) bool {
	address, err := mail.ParseAddress(value)
	return err == nil && address.Address == value && len(value) <= 254
}

func crmRecord(customer crmCustomer) dynamicRecord {
	return dynamicRecord{
		ID: customer.ID, Owner: customer.TenantID, Version: 1,
		CreatedAt: customer.CreatedAt, UpdatedAt: customer.UpdatedAt,
		Values: map[string]any{
			"name": customer.Name, "email": customer.Email, "identity": customer.Identity,
			"status": customer.Status, "note": customer.Note,
		},
	}
}

func crmCustomerFromRecord(record dynamicRecord) (crmCustomer, error) {
	name, n := record.Values["name"].(string)
	email, e := record.Values["email"].(string)
	identity, i := record.Values["identity"].(string)
	status, s := record.Values["status"].(string)
	note, ok := record.Values["note"].(string)
	if !n || !e || !i || !s || !ok || !idPattern.MatchString(record.ID) ||
		!tenantPattern.MatchString(record.Owner) || !crmStatus(status) {
		return crmCustomer{}, errors.New("invalid CRM customer record")
	}
	return crmCustomer{ID: record.ID, TenantID: record.Owner, Name: name, Email: email,
		Identity: identity, Status: status, Note: note, CreatedAt: record.CreatedAt, UpdatedAt: record.UpdatedAt}, nil
}

type crmSettings struct {
	Enabled bool `json:"enabled"`
}

func readCRMSettings(filename string) (crmSettings, error) {
	var settings crmSettings
	data, err := os.ReadFile(filename)
	if errors.Is(err, os.ErrNotExist) {
		return settings, nil
	}
	if err != nil {
		return settings, err
	}
	if err := json.Unmarshal(data, &settings); err != nil {
		return settings, err
	}
	return settings, nil
}

func saveCRMSettings(filename string, settings crmSettings) error {
	data, err := json.Marshal(settings)
	if err != nil {
		return err
	}
	return atomicBuilderFileIn(filename, data, filepath.Dir(filename))
}

type crmCursor struct {
	App    string `json:"app"`
	Owner  string `json:"owner"`
	Status string `json:"status"`
	After  string `json:"after"`
}

func crmParseCursor(raw, app, owner, status string) (string, error) {
	if raw == "" {
		return "", nil
	}
	if len(raw) > 1024 {
		return "", errors.New("invalid CRM cursor")
	}
	data, err := base64.RawURLEncoding.DecodeString(raw)
	var cursor crmCursor
	if err != nil || json.Unmarshal(data, &cursor) != nil || cursor.App != app ||
		cursor.Owner != owner || cursor.Status != status || !idPattern.MatchString(cursor.After) {
		return "", errors.New("invalid CRM cursor")
	}
	return cursor.After, nil
}

func crmEncodeCursor(app, owner, status, after string) string {
	data, _ := json.Marshal(crmCursor{App: app, Owner: owner, Status: status, After: after})
	return base64.RawURLEncoding.EncodeToString(data)
}

func (w *deploymentWorker) crmList(ctx context.Context, app, owner, status, after string) ([]crmCustomer, string, error) {
	customers := make([]crmCustomer, 0, 10)
	for page := 0; page < 50; page++ {
		records, next, err := w.dynamic.store.List(ctx, app, crmCollection, owner, after, 10)
		if err != nil {
			return nil, "", err
		}
		for index, record := range records {
			customer, err := crmCustomerFromRecord(record)
			if err != nil || (owner != "" && customer.TenantID != owner) {
				return nil, "", errors.New("invalid CRM customer ownership")
			}
			if status == "" || customer.Status == status {
				customers = append(customers, customer)
				if len(customers) == 10 {
					if index+1 < len(records) || next != "" {
						return customers, record.ID, nil
					}
					return customers, "", nil
				}
			}
		}
		if next == "" {
			return customers, "", nil
		}
		if next == after {
			return nil, "", errors.New("CRM pagination did not advance")
		}
		after = next
	}
	return customers, after, nil
}

func crmStorageError(rw http.ResponseWriter, err error) {
	if errors.Is(err, errDynamicConflict) {
		jsonError(rw, 409, "customer_conflict", "This customer changed. Refresh and retry.")
		return
	}
	log.Printf("CRM storage failed: %v", err)
	dynamicError(rw, fmt.Errorf("CRM storage: %w", err))
}

func (w *deploymentWorker) crmCreateIfAbsent(ctx context.Context, app string, customer crmCustomer) error {
	existing, err := w.dynamic.store.Get(ctx, app, crmCollection, customer.ID)
	if errors.Is(err, errDynamicNotFound) {
		err = w.dynamic.store.Create(ctx, app, crmCollection, crmRecord(customer))
		if !errors.Is(err, errDynamicConflict) {
			return err
		}
		existing, err = w.dynamic.store.Get(ctx, app, crmCollection, customer.ID)
	}
	if err != nil {
		return err
	}
	if existing.Owner != customer.TenantID {
		return errors.New("CRM customer identity conflicts with another organization")
	}
	return nil
}

func (w *deploymentWorker) crmEnqueue(dir string, customer crmCustomer) error {
	if err := os.MkdirAll(dir, 0700); err != nil {
		return err
	}
	data, err := json.Marshal(customer)
	if err != nil {
		return err
	}
	return atomicBuilderFileIn(filepath.Join(dir, customer.ID+".json"), data, filepath.Dir(dir))
}

func (w *deploymentWorker) crmFlush(ctx context.Context, app, dir string) error {
	entries, err := os.ReadDir(dir)
	if errors.Is(err, os.ErrNotExist) {
		return nil
	}
	if err != nil {
		return err
	}
	for _, entry := range entries {
		id := strings.TrimSuffix(entry.Name(), ".json")
		if entry.IsDir() || entry.Name() != id+".json" || !idPattern.MatchString(id) {
			return errors.New("invalid CRM pending entry")
		}
		path := filepath.Join(dir, entry.Name())
		data, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		var customer crmCustomer
		if err := json.Unmarshal(data, &customer); err != nil || customer.ID != id ||
			!tenantPattern.MatchString(customer.TenantID) || !crmStatus(customer.Status) {
			return errors.New("invalid CRM pending customer")
		}
		if err := w.crmCreateIfAbsent(ctx, app, customer); err != nil {
			return err
		}
		if err := os.Remove(path); err != nil {
			return err
		}
	}
	return nil
}

// Called with the deployment mutex held after a successful visitor auth action.
func (w *deploymentWorker) crmTrackVisitor(ctx context.Context, d deployment, email string) error {
	dir := filepath.Join(w.root, d.ID)
	settings, err := readCRMSettings(filepath.Join(dir, "crm.json"))
	if err != nil || !settings.Enabled {
		return err
	}
	if w.dynamic == nil || w.dynamic.store == nil || !crmEmail(email) {
		return errors.New("CRM visitor tracking is unavailable")
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	customer := crmCustomer{ID: crmID(d.TenantID, strings.ToLower(email)), TenantID: d.TenantID,
		Email: email, Status: "new", CreatedAt: now, UpdatedAt: now}
	pending := filepath.Join(dir, ".crm-pending")
	if err := w.crmEnqueue(pending, customer); err != nil {
		return err
	}
	return w.crmFlush(withDatabaseTenant(ctx, d.TenantID), d.ID, pending)
}

func (w *deploymentWorker) crmQueuePlatform(d deployment) error {
	if !d.CRMTrack {
		return nil
	}
	marker := filepath.Join(w.root, d.ID, ".crm-platform-queued")
	if _, err := os.Stat(marker); err == nil {
		return nil
	} else if !errors.Is(err, os.ErrNotExist) {
		return err
	}
	now := time.Now().UTC().Format(time.RFC3339Nano)
	customer := crmCustomer{ID: crmID(d.TenantID, d.CreatedBy), TenantID: d.TenantID,
		Identity: d.CreatedBy, Status: "new", CreatedAt: now, UpdatedAt: now}
	if err := w.crmEnqueue(filepath.Join(w.root, ".crm-platform-pending"), customer); err != nil {
		return err
	}
	return atomicBuilderFileIn(marker, []byte("queued"), filepath.Dir(marker))
}

func (w *deploymentWorker) crmRecoverPlatformQueue() error {
	entries, err := os.ReadDir(w.root)
	if err != nil {
		return err
	}
	for _, entry := range entries {
		if !entry.IsDir() || !idPattern.MatchString(entry.Name()) {
			continue
		}
		d, err := readDeployment(filepath.Join(w.root, entry.Name()), entry.Name())
		if err == nil {
			d, err = w.ownedDeployment(d)
		}
		if err != nil {
			return err
		}
		if d.Status != "ready" {
			continue
		}
		if err := w.crmQueuePlatform(d); err != nil {
			return err
		}
	}
	return nil
}

func (w *deploymentWorker) crmRoute(rw http.ResponseWriter, r *http.Request, access deploymentAccess) bool {
	platform := r.URL.Path == "/api/crm" || strings.HasPrefix(r.URL.Path, "/api/crm/")
	sitePrefix := "/api/deployments/"
	var app, filename, owner string
	var parts []string
	canToggle := false
	if platform {
		app = crmPlatform
		filename = filepath.Join(w.root, ".crm-platform.json")
		parts = strings.Split(strings.TrimPrefix(r.URL.Path, "/api/crm"), "/")[1:]
		if access.Role != "platform_owner" && access.Role != "customer_admin" {
			jsonError(rw, 403, "forbidden", "Only platform and organization administrators can manage customers.")
			return true
		}
		canToggle = access.Role == "platform_owner"
		if !canToggle {
			owner = access.TenantID
		}
	} else {
		if !strings.HasPrefix(r.URL.Path, sitePrefix) {
			return false
		}
		path := strings.Split(strings.TrimPrefix(r.URL.Path, sitePrefix), "/")
		if len(path) < 2 || path[1] != "crm" {
			return false
		}
		if !idPattern.MatchString(path[0]) {
			jsonError(rw, 404, "not_found", "Site not found.")
			return true
		}
		app = path[0]
		parts = path[2:]
		filename = filepath.Join(w.root, app, "crm.json")
	}
	w.mu.Lock()
	defer w.mu.Unlock()
	if !platform {
		d, err := readDeployment(filepath.Join(w.root, app), app)
		if err == nil {
			d, err = w.ownedDeployment(d)
		}
		if err != nil {
			jsonError(rw, 404, "not_found", "Site not found.")
			return true
		}
		if err := access.check("delete", &d); err != nil {
			dynamicError(rw, err)
			return true
		}
		if d.Status != "ready" {
			jsonError(rw, 409, "site_unavailable", "The site must be ready to manage its CRM.")
			return true
		}
		owner, canToggle = d.TenantID, true
	}
	if w.dynamic == nil || w.dynamic.store == nil {
		jsonError(rw, 503, "crm_unavailable", "CRM requires configured managed database services.")
		return true
	}
	ctx, cancel := context.WithTimeout(r.Context(), 8*time.Second)
	defer cancel()
	storageTenant := owner
	if platform {
		storageTenant = "owner"
	}
	ctx = withDatabaseTenant(ctx, storageTenant)
	settings, err := readCRMSettings(filename)
	if err != nil {
		crmStorageError(rw, err)
		return true
	}
	base := len(parts) == 0 || (len(parts) == 1 && parts[0] == "")
	if base && r.Method == http.MethodPut {
		if !canToggle {
			jsonError(rw, 403, "forbidden", "Only an authorized administrator can change CRM settings.")
			return true
		}
		var input struct {
			Enabled *bool `json:"enabled"`
		}
		if err := dynamicReadJSON(r, []string{"enabled"}, &input); err != nil || input.Enabled == nil {
			jsonError(rw, 400, "invalid_request", "Specify whether CRM is enabled.")
			return true
		}
		if !platform && *input.Enabled && !w.crmRequireSiteDatabase(rw, owner) {
			return true
		}
		if *input.Enabled {
			_, err := w.dynamic.store.Get(ctx, app, crmCollection, crmID("readiness", app))
			if err != nil && !errors.Is(err, errDynamicNotFound) {
				crmStorageError(rw, err)
				return true
			}
		}
		settings.Enabled = *input.Enabled
		if err := saveCRMSettings(filename, settings); err != nil {
			crmStorageError(rw, err)
			return true
		}
		dynamicReply(rw, 200, map[string]any{"enabled": settings.Enabled, "canToggle": canToggle, "customers": []crmCustomer{}, "nextCursor": ""})
		return true
	}
	if base && r.Method == http.MethodGet {
		status := r.URL.Query().Get("status")
		if status != "" && !crmStatus(status) {
			jsonError(rw, 400, "invalid_request", "Invalid customer status.")
			return true
		}
		after, err := crmParseCursor(r.URL.Query().Get("cursor"), app, owner, status)
		if err != nil {
			jsonError(rw, 400, "invalid_request", err.Error())
			return true
		}
		customers, next := []crmCustomer{}, ""
		if settings.Enabled {
			if !platform && !w.crmRequireSiteDatabase(rw, owner) {
				return true
			}
			pending := filepath.Join(w.root, app, ".crm-pending")
			if platform {
				if err := w.crmRecoverPlatformQueue(); err != nil {
					crmStorageError(rw, err)
					return true
				}
				pending = filepath.Join(w.root, ".crm-platform-pending")
			}
			if err := w.crmFlush(ctx, app, pending); err != nil {
				crmStorageError(rw, err)
				return true
			}
			customers, next, err = w.crmList(ctx, app, owner, status, after)
			if err != nil {
				crmStorageError(rw, err)
				return true
			}
			if next != "" {
				next = crmEncodeCursor(app, owner, status, next)
			}
		}
		dynamicReply(rw, 200, map[string]any{"enabled": settings.Enabled, "canToggle": canToggle, "customers": customers, "nextCursor": next})
		return true
	}
	if !settings.Enabled {
		jsonError(rw, 409, "crm_disabled", "Enable the CRM before managing customers.")
		return true
	}
	if !platform && r.Method != http.MethodDelete && !w.crmRequireSiteDatabase(rw, owner) {
		return true
	}
	if len(parts) == 1 && parts[0] == "customers" && r.Method == http.MethodPost {
		var input struct{ Name, Email, TenantID string }
		if err := dynamicReadJSON(r, []string{"name", "email", "tenantId"}, &input); err != nil {
			dynamicError(rw, err)
			return true
		}

		input.Name, input.Email = strings.TrimSpace(input.Name), strings.TrimSpace(input.Email)
		if input.Name == "" || utf8.RuneCountInString(input.Name) > 160 || !crmEmail(input.Email) {
			jsonError(rw, 400, "invalid_request", "Provide a name and a valid email address.")
			return true
		}

		tenant := owner
		if platform && access.Role == "platform_owner" {
			tenant = input.TenantID
		} else if input.TenantID != "" && input.TenantID != tenant {
			jsonError(rw, 403, "forbidden", "Invalid customer organization.")
			return true
		}
		if !tenantPattern.MatchString(tenant) {
			jsonError(rw, 400, "invalid_request", "Provide a valid organization ID.")
			return true
		}
		now := time.Now().UTC().Format(time.RFC3339Nano)
		customer := crmCustomer{ID: crmID(tenant, strings.ToLower(input.Email)), TenantID: tenant,
			Name: input.Name, Email: input.Email, Status: "new", CreatedAt: now, UpdatedAt: now}
		if err := w.dynamic.store.Create(ctx, app, crmCollection, crmRecord(customer)); err != nil {
			if errors.Is(err, errDynamicConflict) {
				existing, readErr := w.dynamic.store.Get(ctx, app, crmCollection, customer.ID)
				if readErr != nil {
					crmStorageError(rw, readErr)
					return true
				}
				stored, readErr := crmCustomerFromRecord(existing)
				if readErr != nil || stored.TenantID != tenant || !strings.EqualFold(stored.Email, input.Email) {
					crmStorageError(rw, errors.New("CRM customer identity mismatch"))
					return true
				}
				if stored.Name != "" {
					jsonError(rw, 409, "customer_exists", "This customer already exists.")
					return true
				}
				stored.Name, stored.UpdatedAt = input.Name, now
				updated := crmRecord(stored)
				updated.Version = existing.Version + 1
				if err := w.dynamic.store.Update(ctx, app, crmCollection, updated, existing.Version, existing.Owner); err != nil {
					crmStorageError(rw, err)
					return true
				}
				dynamicReply(rw, 200, stored)
			} else if errors.Is(err, errDynamicCapacity) {
				jsonError(rw, 409, "crm_full", "The CRM has reached its current 1,000-customer limit.")
			} else {
				crmStorageError(rw, err)
			}
			return true
		}
		dynamicReply(rw, 201, customer)
		return true
	}
	if len(parts) == 2 && parts[0] == "customers" && idPattern.MatchString(parts[1]) {
		record, err := w.dynamic.store.Get(ctx, app, crmCollection, parts[1])
		if errors.Is(err, errDynamicNotFound) || (err == nil && owner != "" && record.Owner != owner) {
			jsonError(rw, 404, "not_found", "Customer not found.")
			return true
		}
		if err != nil {
			crmStorageError(rw, err)
			return true
		}
		customer, err := crmCustomerFromRecord(record)
		if err != nil {
			crmStorageError(rw, err)
			return true
		}
		switch r.Method {
		case http.MethodPatch:
			var input struct{ Status, Note string }
			if err := dynamicReadJSON(r, []string{"status", "note"}, &input); err != nil || !crmStatus(input.Status) ||
				utf8.RuneCountInString(input.Note) > 1000 {
				jsonError(rw, 400, "invalid_request", "Provide a valid status and a note of at most 1,000 characters.")
				return true
			}
			customer.Status, customer.Note, customer.UpdatedAt = input.Status, strings.TrimSpace(input.Note), time.Now().UTC().Format(time.RFC3339Nano)
			updated := crmRecord(customer)
			updated.Version = record.Version + 1
			if err := w.dynamic.store.Update(ctx, app, crmCollection, updated, record.Version, record.Owner); err != nil {
				crmStorageError(rw, err)
				return true
			}
			dynamicReply(rw, 200, customer)
		case http.MethodDelete:
			pending := filepath.Join(w.root, app, ".crm-pending", record.ID+".json")
			if platform {
				pending = filepath.Join(w.root, ".crm-platform-pending", record.ID+".json")
			}
			if err := os.Remove(pending); err != nil && !errors.Is(err, os.ErrNotExist) {
				crmStorageError(rw, err)
				return true
			}
			if err := w.dynamic.store.Delete(ctx, app, crmCollection, record.ID, record.Version, record.Owner); err != nil {
				crmStorageError(rw, err)
				return true
			}
			dynamicReply(rw, 200, map[string]bool{"deleted": true})
		default:
			jsonError(rw, 405, "method_not_allowed", "Use PATCH or DELETE.")
		}
		return true
	}
	jsonError(rw, 404, "not_found", "CRM endpoint not found.")
	return true
}

func (w *deploymentWorker) crmRequireSiteDatabase(rw http.ResponseWriter, tenant string) bool {
	if tenant != "owner" && !w.localAccess && w.tenantDatabases() == nil {
		jsonError(rw, 503, "crm_database_unavailable", "CRM requires a provisioned organization database.")
		return false
	}
	return w.requireDatabase(rw, tenant)
}
