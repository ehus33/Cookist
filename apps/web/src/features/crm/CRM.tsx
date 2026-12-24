import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';

const statuses = ['new', 'contacted', 'onboarding', 'active', 'closed'] as const;
type CustomerStatus = typeof statuses[number];
type Customer = {
  id: string;
  tenantId: string;
  name: string;
  email: string;
  status: CustomerStatus;
  note: string;
  createdAt: string;
  updatedAt: string;
  identity?: string;
};
type CRMSettings = { enabled: boolean; canToggle: boolean; customers: Customer[]; nextCursor: string };

export function isCustomer(value: unknown): value is Customer {
  if (!value || typeof value !== 'object') return false;
  const customer = value as Record<string, unknown>;
  return ['id', 'tenantId', 'name', 'email', 'status', 'note', 'createdAt', 'updatedAt']
    .every(key => typeof customer[key] === 'string')
    && typeof customer.status === 'string' && isStatus(customer.status)
    && (customer.identity === undefined || typeof customer.identity === 'string');
}

function isSettings(value: unknown): value is CRMSettings {
  if (!value || typeof value !== 'object') return false;
  const settings = value as Record<string, unknown>;
  return typeof settings.enabled === 'boolean' && typeof settings.canToggle === 'boolean'
    && typeof settings.nextCursor === 'string' && Array.isArray(settings.customers)
    && settings.customers.length <= 10 && settings.customers.every(isCustomer)
    && (settings.enabled || settings.customers.length === 0);
}

function isStatus(value: string): value is CustomerStatus {
  return statuses.some(status => status === value);
}

export function CRM({ basePath, session, title, description, canManage, allowTenantId = false, backLink }: {
  basePath: string;
  session: Session;
  title: string;
  description: string;
  canManage: boolean;
  allowTenantId?: boolean;
  backLink?: { href: string; label: string };
}) {
  const [settings, setSettings] = useState<CRMSettings | null>(null);
  const [loadError, setLoadError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const loadingRef = useRef(true);
  const [statusFilter, setStatusFilter] = useState('');
  const [cursors, setCursors] = useState<string[]>(['']);
  const [refresh, setRefresh] = useState(0);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [tenantId, setTenantId] = useState('');

  const cursor = cursors[cursors.length - 1] ?? '';
  useEffect(() => {
    loadingRef.current = true;
    setLoading(true);
    const controller = new AbortController();
    const query = new URLSearchParams();
    if (cursor) query.set('cursor', cursor);
    if (statusFilter) query.set('status', statusFilter);
    const queryString = query.toString();
    const path = `${basePath}${queryString ? `?${queryString}` : ''}`;
    void api<unknown>(path, session, { signal: controller.signal }).then(result => {
      if (controller.signal.aborted) return;
      if (!isSettings(result)) throw new Error('The server returned an invalid CRM response.');
      setSettings(result);
      setLoadError('');
      loadingRef.current = false;
      setLoading(false);
    }).catch(error => {
      if (!controller.signal.aborted) {
        setSettings(null);
        setLoadError(`CRM is unavailable: ${errorMessage(error)}`);
        loadingRef.current = false;
        setLoading(false);
      }
    });
    return () => controller.abort();
  }, [basePath, cursor, refresh, session, statusFilter]);

  async function toggle(enabled: boolean) {
    if (!canManage || !settings?.canToggle || busy || loading) return;
    setBusy(true);
    setLoadError('');
    try {
      const result = await api<unknown>(basePath, session, { method: 'PUT', body: { enabled } });
      if (!isSettings(result)) throw new Error('The server returned an invalid CRM response.');
      setStatusFilter('');
      setCursors(['']);
      setSettings(result);
      setLoadError('');
      if (enabled && result.enabled) {
        loadingRef.current = true;
        setLoading(true);
        setRefresh(value => value + 1);
      }
    } catch (error) {
      setLoadError(`Could not ${enabled ? 'enable' : 'disable'} CRM: ${errorMessage(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function addCustomer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canManage || !settings?.enabled || busy || loading || !name.trim()
      || Array.from(name).length > 160) return;
    setBusy(true);
    setLoadError('');
    try {
      const result = await api<unknown>(`${basePath}/customers`, session, {
        method: 'POST',
        body: { name: name.trim(), email: email.trim(), ...(allowTenantId ? { tenantId: tenantId.trim() } : {}) },
      });
      if (!isCustomer(result)) throw new Error('The server returned an invalid customer.');
      setName('');
      setEmail('');
      setTenantId('');
      setCursors(['']);
      loadingRef.current = true;
      setLoading(true);
      setRefresh(value => value + 1);
    } catch (error) {
      setLoadError(`Could not add customer: ${errorMessage(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function updateCustomer(customer: Customer, status: CustomerStatus, note: string) {
    if (!canManage || busy || loading || Array.from(note).length > 1000) return;
    setBusy(true);
    setLoadError('');
    try {
      const result = await api<unknown>(`${basePath}/customers/${encodeURIComponent(customer.id)}`, session, {
        method: 'PATCH', body: { status, note },
      });
      if (!isCustomer(result)) throw new Error('The server returned an invalid customer.');
      setSettings(current => current && ({
        ...current,
        customers: current.customers.flatMap(item => item.id !== result.id ? [item]
          : !statusFilter || result.status === statusFilter ? [result] : []),
      }));
    } catch (error) {
      setLoadError(`Could not update customer: ${errorMessage(error)}`);
    } finally {
      setBusy(false);
    }
  }

  async function deleteCustomer(customer: Customer) {
    if (!canManage || busy || loading) return;
    setBusy(true);
    setLoadError('');
    try {
      const result = await api<unknown>(`${basePath}/customers/${encodeURIComponent(customer.id)}`, session, { method: 'DELETE' });
      if (!result || typeof result !== 'object' || !('deleted' in result) || result.deleted !== true) {
        throw new Error('The server did not confirm customer deletion.');
      }
      loadingRef.current = true;
      setLoading(true);
      setRefresh(value => value + 1);
    } catch (error) {
      setLoadError(`Could not delete customer: ${errorMessage(error)}`);
    } finally {
      setBusy(false);
    }
  }

  function changeStatus(status: string) {
    if (busy || loadingRef.current || status === statusFilter) return;
    loadingRef.current = true;
    setLoading(true);
    setStatusFilter(status);
    setCursors(['']);
  }

  return <section className="crm-page" aria-labelledby="crm-title">
    {backLink && <a className="launch-back" href={backLink.href}><span aria-hidden="true">&larr;</span> {backLink.label}</a>}
    <header className="crm-heading">
      <div>
        <h2 id="crm-title">{title}</h2>
        <p>{description}</p>
      </div>
      {canManage && settings?.canToggle && <button type="button" className={settings.enabled ? 'secondary' : 'primary'}
        disabled={busy || loading} onClick={() => void toggle(!settings.enabled)}>
        {busy ? 'Saving…' : settings.enabled ? 'Disable CRM' : 'Enable CRM'}
      </button>}
    </header>
    {loadError && <p role="alert">{loadError}</p>}
    {loading && <p role="status">Loading CRM…</p>}
    {settings && !settings.enabled && <div className="crm-disabled" role="status">
      <h3>CRM is disabled</h3>
      <p>Customer records are preserved. Enable CRM to view and manage them again.</p>
    </div>}
    {settings?.enabled && !loading && <>
      {canManage && <form className="crm-intake" onSubmit={event => void addCustomer(event)}>
        <h3>Add a customer</h3>
        <p>Manual contacts can be added here; accounts are also tracked automatically.</p>
        <label>Name<input required maxLength={160} value={name} onChange={event => setName(event.target.value)} /></label>
        {Array.from(name).length > 160 && <p role="alert">Name must be at most 160 Unicode code points.</p>}
        <label>Email<input required type="email" maxLength={254} value={email} onChange={event => setEmail(event.target.value)} /></label>
        {allowTenantId && <label>Organization tenant ID<input required maxLength={64} pattern="[a-z0-9][a-z0-9_-]*" value={tenantId}
          onChange={event => setTenantId(event.target.value)} /></label>}
        <button type="submit" className="primary" disabled={busy || !name.trim() || Array.from(name).length > 160}>Add customer</button>
      </form>}
      <div className="crm-list-heading">
        <h3>Customers</h3>
        <label>Filter by status
          <select value={statusFilter} onChange={event => changeStatus(event.target.value)}>
            <option value="">All statuses</option>
            {statuses.map(status => <option key={status} value={status}>{status}</option>)}
          </select>
        </label>
      </div>
      {settings.customers.length > 0 ? <ul className="crm-customer-list">
        {settings.customers.map(customer => <CustomerRow key={JSON.stringify([customer.id, customer.status, customer.note])} customer={customer} canManage={canManage}
          busy={busy} onUpdate={updateCustomer} onDelete={deleteCustomer} />)}
      </ul> : <p className="crm-empty">No customers on this page.</p>}
      <nav className="crm-pagination" aria-label="Customer pages">
        <button type="button" className="secondary" disabled={busy || cursors.length <= 1}
          onClick={() => {
            if (loadingRef.current) return;
            loadingRef.current = true;
            setLoading(true);
            setCursors(previous => previous.slice(0, -1));
          }}>Previous</button>
        <span>Page {cursors.length}</span>
        <button type="button" className="secondary" disabled={busy || !settings.nextCursor}
          onClick={() => {
            if (loadingRef.current) return;
            loadingRef.current = true;
            setLoading(true);
            setCursors(previous => [...previous, settings.nextCursor]);
          }}>Next</button>
      </nav>
    </>}
  </section>;
}

function CustomerRow({ customer, canManage, busy, onUpdate, onDelete }: {
  customer: Customer;
  canManage: boolean;
  busy: boolean;
  onUpdate: (customer: Customer, status: CustomerStatus, note: string) => void;
  onDelete: (customer: Customer) => void;
}) {
  const [status, setStatus] = useState<CustomerStatus>(customer.status);
  const [note, setNote] = useState(customer.note);
  return <li className="crm-customer">
    <div className="crm-customer-identity">
      <strong>{customer.name || customer.identity || 'Automatically tracked account'}</strong>
      {customer.email && <span>{customer.email}</span>}
      {customer.identity && customer.name && <span>Account: {customer.identity}</span>}
      {customer.tenantId && <small>Organization: {customer.tenantId}</small>}
    </div>
    <p className="crm-customer-dates">Added <time dateTime={customer.createdAt}>{new Date(customer.createdAt).toLocaleDateString()}</time></p>
    {canManage ? <div className="crm-customer-edit">
      <label>Customer status<select value={status} disabled={busy} onChange={event => {
        if (isStatus(event.target.value)) setStatus(event.target.value);
      }}>
        {statuses.map(value => <option key={value} value={value}>{value}</option>)}
      </select></label>
      <label>Note<textarea rows={2} maxLength={2000} value={note} disabled={busy} onChange={event => setNote(event.target.value)} /></label>
      {Array.from(note).length > 1000 && <p role="alert">Note must be at most 1000 Unicode code points.</p>}
      <button type="button" className="secondary" disabled={busy || Array.from(note).length > 1000 || (status === customer.status && note === customer.note)}
        onClick={() => onUpdate(customer, status, note)}>Save update</button>
      <button type="button" className="secondary" disabled={busy} onClick={() => onDelete(customer)}>Delete</button>
    </div> : <p>Status: {customer.status}{customer.note && <span> — {customer.note}</span>}</p>}
  </li>;
}
