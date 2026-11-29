import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';

type Counts = { views: number; signups: number };
type Report = { today: string; days: Record<string, Record<string, Counts>> };
type ReportState = { report: Report } | { error: string };
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const campaignPattern = /^(?:[a-z0-9][a-z0-9_-]{0,39})?\/(?:[a-z0-9][a-z0-9_-]{0,39})?$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isReport(value: unknown): value is Report {
  return isRecord(value) && typeof value.today === 'string' && datePattern.test(value.today)
    && Number.isFinite(Date.parse(value.today)) && isRecord(value.days)
    && Object.entries(value.days).every(([day, counts]) => datePattern.test(day) && isRecord(counts)
      && Object.entries(counts).every(([key, count]) => (key === '_other' || campaignPattern.test(key))
        && isRecord(count) && isCount(count.views) && isCount(count.signups)));
}

function sum(rows: Counts[]): Counts {
  return rows.reduce((total, row) => ({ views: total.views + row.views, signups: total.signups + row.signups }),
    { views: 0, signups: 0 });
}

function ratio({ views, signups }: Counts) {
  return views === 0 ? '—' : `${(100 * signups / views).toFixed(1)}%`;
}

function CampaignName({ tag }: { tag: string }) {
  if (tag === '/') return <>Untagged</>;
  if (tag === '_other') return <>Other campaigns</>;
  const [source, campaign] = tag.split('/');
  return <>{source || 'No source'} / {campaign || 'No campaign'}</>;
}

function AnalyticsReport({ report }: { report: Report }) {
  const today = Date.parse(report.today);
  const daily = Array.from({ length: 30 }, (_, offset) => {
    const date = new Date(today - offset * 86400000).toISOString().slice(0, 10);
    return { date, ...sum(Object.values(report.days[date] ?? {})) };
  });
  const total = sum(daily);
  if (!total.views && !total.signups) {
    return <p>No launch analytics recorded in the last 30 days. Publish or republish a page with a waitlist to start tracking.</p>;
  }
  const campaigns = new Map<string, Counts>();
  for (const day of daily) {
    for (const [tag, counts] of Object.entries(report.days[day.date] ?? {})) {
      const current = campaigns.get(tag);
      campaigns.set(tag, current ? sum([current, counts]) : counts);
    }
  }
  const ranked = [...campaigns].sort(([aTag, a], [bTag, b]) =>
    b.signups - a.signups || b.views - a.views || aTag.localeCompare(bTag));
  return <>
    <p><strong>{total.views}</strong> page views · <strong>{total.signups}</strong> waitlist signups · <strong>{ratio(total)}</strong> conversion</p>
    <p>Conversion is successful submissions divided by recorded page loads, not unique visitors. Blocked tracking or signups on a later day can skew this ratio.</p>
    <details>
      <summary>Daily activity</summary>
      <table>
        <caption>Last 30 days (UTC)</caption>
        <thead><tr><th scope="col">Date</th><th scope="col">Views</th><th scope="col">Signups</th><th scope="col">Conversion</th></tr></thead>
        <tbody>{daily.map(day => <tr key={day.date}>
          <th scope="row">{day.date}</th><td>{day.views}</td><td>{day.signups}</td><td>{ratio(day)}</td>
        </tr>)}</tbody>
      </table>
    </details>
    <details open>
      <summary>Campaign breakdown</summary>
      <table>
        <thead><tr><th scope="col">Source / campaign</th><th scope="col">Views</th><th scope="col">Signups</th><th scope="col">Conversion</th></tr></thead>
        <tbody>{ranked.map(([tag, counts]) => <tr key={tag}>
          <th scope="row"><CampaignName tag={tag} /></th><td>{counts.views}</td><td>{counts.signups}</td><td>{ratio(counts)}</td>
        </tr>)}</tbody>
      </table>
    </details>
  </>;
}

export function LaunchAnalytics({ deploymentId, session }: { deploymentId: string; session: Session }) {
  const [state, setState] = useState<ReportState | null>(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void api<unknown>(`/api/deployments/${encodeURIComponent(deploymentId)}/submissions/analytics`, session, { signal: controller.signal })
      .then(result => {
        if (!isReport(result)) throw new Error('The server returned invalid launch analytics.');
        if (!controller.signal.aborted) setState({ report: result });
      })
      .catch(error => {
        if (!controller.signal.aborted) setState({ error: errorMessage(error) });
      });
    return () => controller.abort();
  }, [deploymentId, session, refresh]);
  return <section className="launch-analytics" aria-label="Launch analytics">
    <h3>Last 30 days</h3>
    <button type="button" className="secondary" disabled={!state} onClick={() => {
      setState(null);
      setRefresh(current => current + 1);
    }}>Refresh analytics</button>
    {!state ? <p role="status">Loading launch analytics...</p> : 'error' in state
      ? <p role="alert">{state.error}</p> : <AnalyticsReport report={state.report} />}
  </section>;
}

type ExportLead = { kind: string; name: string; email: string; createdAt: string; campaign?: string };

function csvCell(value: string) {
  const safe = /^[=+\-@\t\r\n＝＋－＠]/u.test(value.replace(/^[\p{Z}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F\uFEFF]+/u, '')) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}

export function waitlistCsv(leads: ExportLead[]) {
  const rows = leads.filter(lead => lead.kind === 'waitlist').map(lead => [
    lead.name, lead.email, lead.createdAt, ...(campaignPattern.test(lead.campaign ?? '') ? (lead.campaign ?? '').split('/') : ['', '']),
  ]);
  return [['Name', 'Email', 'Submitted at (UTC)', 'UTM source', 'UTM campaign'], ...rows]
    .map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function downloadWaitlist(leads: ExportLead[]) {
  const url = URL.createObjectURL(new Blob([waitlistCsv(leads)], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'waitlist-signups.csv';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
