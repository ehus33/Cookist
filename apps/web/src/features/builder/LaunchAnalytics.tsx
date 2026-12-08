import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';
import { FirstPublish } from './FirstPublish';

type Counts = { views: number; signups: number; clicks?: number; contacts?: number };
type Totals = Required<Counts>;
type DailyCounts = Totals & { date: string };
type ShareLink = { source: string; campaign: string; url: string };
type CampaignLinks = { canCreate: boolean; links: ShareLink[] };
type Report = { today: string; days: Record<string, Record<string, Counts>>; campaignLinks?: CampaignLinks };
type ReportState = { report: Report } | { error: string };
const datePattern = /^\d{4}-\d{2}-\d{2}$/;
const campaignPattern = /^(?:[a-z0-9][a-z0-9_-]{0,39})?\/(?:[a-z0-9][a-z0-9_-]{0,39})?$/;
const tagPattern = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const shortDate = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isCampaignLinks(value: unknown, deploymentId: string): value is CampaignLinks {
  return isRecord(value) && typeof value.canCreate === 'boolean' && Array.isArray(value.links)
    && value.links.every((link: unknown) => {
      if (!isRecord(link) || typeof link.source !== 'string' || !tagPattern.test(link.source)
        || typeof link.campaign !== 'string' || !tagPattern.test(link.campaign) || typeof link.url !== 'string'
        || !URL.canParse(link.url)) return false;
      const url = new URL(link.url);
      return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
        && url.pathname.startsWith(`/go/${deploymentId}/`)
        && /^[a-f0-9]{12}$/.test(url.pathname.slice(`/go/${deploymentId}/`.length));
    });
}

function isReport(value: unknown, deploymentId: string): value is Report {
  return isRecord(value) && typeof value.today === 'string' && datePattern.test(value.today)
    && Number.isFinite(Date.parse(value.today)) && isRecord(value.days)
    && Object.entries(value.days).every(([day, counts]) => datePattern.test(day) && isRecord(counts)
      && Object.entries(counts).every(([key, count]) => (key === '_other' || campaignPattern.test(key))
        && isRecord(count) && isCount(count.views) && isCount(count.signups)
        && (count.clicks === undefined || isCount(count.clicks))
        && (count.contacts === undefined || isCount(count.contacts))))
    && (value.campaignLinks === undefined || isCampaignLinks(value.campaignLinks, deploymentId));
}

function sum(rows: Counts[]): Totals {
  return rows.reduce<Totals>((total, row) => ({
    views: total.views + row.views, signups: total.signups + row.signups, clicks: total.clicks + (row.clicks ?? 0),
    contacts: total.contacts + (row.contacts ?? 0),
  }), { views: 0, signups: 0, clicks: 0, contacts: 0 });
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

function DailyChart({ daily, metric, label }: { daily: DailyCounts[]; metric: keyof Counts; label: string }) {
  const max = Math.max(...daily.map(day => day[metric]));
  return <div className={`launch-chart launch-chart-${metric}`}>
    <div className="launch-chart-heading"><strong>{label}</strong><span>Scale: 0–{max || 1}</span></div>
    {!max && <p>No {label.toLowerCase()} recorded.</p>}
    <div className="launch-chart-bars" aria-hidden="true">
      {daily.map(day => <div key={day.date} className="launch-chart-column" title={`${day.date}: ${day[metric]}`}>
        <span style={{ height: `${max ? day[metric] / max * 100 : 0}%` }} />
      </div>)}
    </div>
  </div>;
}

function CampaignLink({ siteUrl, initialLinks, deploymentId, session }: {
  siteUrl: string; initialLinks?: CampaignLinks; deploymentId: string; session: Session;
}) {
  const [source, setSource] = useState('newsletter');
  const [campaign, setCampaign] = useState('launch');
  const [feedback, setFeedback] = useState<{ text: string; error: boolean } | null>(null);
  const [saved, setSaved] = useState(initialLinks);
  const [creating, setCreating] = useState(false);
  const normalizedSource = source.trim().toLowerCase();
  const normalizedCampaign = campaign.trim().toLowerCase();
  const link = new URL(siteUrl);
  link.searchParams.set('utm_source', normalizedSource);
  link.searchParams.set('utm_campaign', normalizedCampaign);
  const taggedUrl = tagPattern.test(normalizedSource) && tagPattern.test(normalizedCampaign) ? link.href : '';

  async function copy(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setFeedback({ text: 'Campaign link copied.', error: false });
    } catch {
      setFeedback({ text: 'Could not copy automatically. Select and copy the campaign link below.', error: true });
    }
  }

  async function create() {
    setCreating(true);
    setFeedback(null);
    try {
      const result = await api<unknown>(`/api/deployments/${encodeURIComponent(deploymentId)}/submissions/campaign-links`, session, {
        method: 'POST', body: { source: normalizedSource, campaign: normalizedCampaign },
      });
      if (!isCampaignLinks(result, deploymentId)) throw new Error('The server returned invalid campaign links.');
      setSaved(result);
      setFeedback({ text: 'Your tracked campaign link is ready to share.', error: false });
    } catch (error) {
      setFeedback({ text: errorMessage(error), error: true });
    } finally {
      setCreating(false);
    }
  }

  return <div id="campaign-links" className="launch-campaign-link">
    <h4>Campaign links</h4>
    <p>Share a tagged link to see which campaign drives inquiries or signups. Use up to 40 letters, numbers, hyphens, or underscores per tag, starting with a letter or number. Don’t include personal information.</p>
    <div className="launch-campaign-fields">
      <label>UTM source<input value={source} maxLength={40} onChange={event => { setSource(event.target.value); setFeedback(null); }} /></label>
      <label>UTM campaign<input value={campaign} maxLength={40} onChange={event => { setCampaign(event.target.value); setFeedback(null); }} /></label>
    </div>
    <div className="launch-link-row">
      <label>{saved ? 'Direct campaign link (no click tracking)' : 'Campaign link'}<input readOnly value={taggedUrl} onFocus={event => event.currentTarget.select()} /></label>
      <button type="button" className="secondary" disabled={!taggedUrl} onClick={() => void copy(taggedUrl)}>{saved ? 'Copy direct link' : 'Copy campaign link'}</button>
    </div>
    {!taggedUrl && <p role="status">Enter a valid source and campaign to generate the link.</p>}
    {saved?.canCreate && <button type="button" className="primary" disabled={!taggedUrl || creating} onClick={() => void create()}>
      {creating ? 'Creating...' : 'Create tracked link'}
    </button>}
    {!!saved?.links.length && <ul className="launch-saved-links" aria-label="Saved campaign links">{saved.links.map(({ source, campaign, url }) => <li className="launch-link-row" key={url}>
      <label>{source} / {campaign}<input readOnly value={url} onFocus={event => event.currentTarget.select()} /></label>
      <button type="button" className="secondary" aria-label={`Copy tracked link for ${source} / ${campaign}`} onClick={() => void copy(url)}>Copy</button>
    </li>)}</ul>}
    {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
  </div>;
}

function AnalyticsReport({ report }: { report: Report }) {
  const today = Date.parse(report.today);
  const daily = Array.from({ length: 30 }, (_, offset) => {
    const date = new Date(today - offset * 86400000).toISOString().slice(0, 10);
    return { date, ...sum(Object.values(report.days[date] ?? {})) };
  });
  const total = sum(daily);
  if (!total.views && !total.signups && !total.clicks && !total.contacts) {
    return <div className="launch-empty">
      <h4>No launch analytics recorded yet</h4>
      <p>Share a tracked link to count redirects. To track page views and attribute form submissions to campaigns, publish or republish a builder page with a contact or waitlist form.</p>
    </div>;
  }
  const campaigns = new Map<string, Counts>();
  for (const day of daily) {
    for (const [tag, counts] of Object.entries(report.days[day.date] ?? {})) {
      const current = campaigns.get(tag);
      campaigns.set(tag, current ? sum([current, counts]) : counts);
    }
  }
  const ranked = [...campaigns].sort(([aTag, a], [bTag, b]) =>
    (b.signups + (b.contacts ?? 0)) - (a.signups + (a.contacts ?? 0))
    || b.views - a.views || (b.clicks ?? 0) - (a.clicks ?? 0) || aTag.localeCompare(bTag));
  const top = ranked.filter(([tag]) => tag !== '/' && tag !== '_other').slice(0, 3);
  const chronological = [...daily].reverse();
  return <>
    <dl className="launch-metrics">
      <div><dt>Redirect clicks</dt><dd>{total.clicks.toLocaleString()}</dd></div>
      <div><dt>Page views</dt><dd>{total.views.toLocaleString()}</dd></div>
      <div><dt>Contact submissions</dt><dd>{total.contacts.toLocaleString()}</dd></div>
      <div><dt>Waitlist signups</dt><dd>{total.signups.toLocaleString()}</dd></div>
      <div><dt>Waitlist conversion</dt><dd>{ratio(total)}</dd></div>
    </dl>
    <p>Redirect clicks can include bots and link previews. Contact submissions count saved messages. Waitlist conversion is signups divided by recorded page loads, not unique visitors. Blocked tracking or signups on a later day can skew this ratio.</p>
    <div className="launch-trends">
      <h4>Daily trends <small>UTC · Separate scales</small></h4>
      <DailyChart daily={chronological} metric="clicks" label="Redirect clicks" />
      <DailyChart daily={chronological} metric="views" label="Page views" />
      <DailyChart daily={chronological} metric="contacts" label="Contact submissions" />
      <DailyChart daily={chronological} metric="signups" label="Waitlist signups" />
      <div className="launch-chart-dates"><span>{shortDate.format(Date.parse(chronological[0].date))}</span><span>{shortDate.format(today)}</span></div>
    </div>
    <div className="launch-top-campaigns">
      <h4>Top campaigns</h4>
      {top.length ? <ol>{top.map(([tag, counts]) => <li key={tag}>
        <strong><CampaignName tag={tag} /></strong>
        <span>{(counts.clicks ?? 0).toLocaleString()} redirect clicks · {(counts.contacts ?? 0).toLocaleString()} {counts.contacts === 1 ? 'contact submission' : 'contact submissions'} · {counts.signups.toLocaleString()} {counts.signups === 1 ? 'signup' : 'signups'} · {counts.views.toLocaleString()} {counts.views === 1 ? 'view' : 'views'} · {ratio(counts)} waitlist conversion</span>
      </li>)}</ol> : <p>No tagged campaign activity yet.</p>}
    </div>
    <details>
      <summary>Daily activity</summary>
      <table>
        <caption>Last 30 days (UTC)</caption>
        <thead><tr><th scope="col">Date</th><th scope="col">Redirect clicks</th><th scope="col">Views</th><th scope="col">Contact submissions</th><th scope="col">Waitlist signups</th><th scope="col">Waitlist conversion</th></tr></thead>
        <tbody>{daily.map(day => <tr key={day.date}>
          <th scope="row">{day.date}</th><td>{day.clicks}</td><td>{day.views}</td><td>{day.contacts}</td><td>{day.signups}</td><td>{ratio(day)}</td>
        </tr>)}</tbody>
      </table>
    </details>
    <details>
      <summary>Campaign breakdown</summary>
      <table>
        <thead><tr><th scope="col">Source / campaign</th><th scope="col">Redirect clicks</th><th scope="col">Views</th><th scope="col">Contact submissions</th><th scope="col">Waitlist signups</th><th scope="col">Waitlist conversion</th></tr></thead>
        <tbody>{ranked.map(([tag, counts]) => <tr key={tag}>
          <th scope="row"><CampaignName tag={tag} /></th><td>{counts.clicks ?? 0}</td><td>{counts.views}</td><td>{counts.contacts ?? 0}</td><td>{counts.signups}</td><td>{ratio(counts)}</td>
        </tr>)}</tbody>
      </table>
    </details>
  </>;
}

export function LaunchAnalytics({ deploymentId, session, siteUrl }: { deploymentId: string; session: Session; siteUrl?: string }) {
  const [state, setState] = useState<ReportState | null>(null);
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void api<unknown>(`/api/deployments/${encodeURIComponent(deploymentId)}/submissions/analytics`, session, { signal: controller.signal })
      .then(result => {
        if (!isReport(result, deploymentId)) throw new Error('The server returned invalid launch analytics.');
        if (!controller.signal.aborted) setState({ report: result });
      })
      .catch(error => {
        if (!controller.signal.aborted) setState({ error: errorMessage(error) });
      });
    return () => controller.abort();
  }, [deploymentId, session, refresh]);
  return <section className="launch-analytics" aria-label="Launch analytics">
    {siteUrl && <FirstPublish deploymentId={deploymentId} session={session} siteUrl={siteUrl}
      campaignReady={!!state && 'report' in state} />}
    <div className="launch-analytics-heading">
      <h3>Last 30 days</h3>
      <button type="button" className="secondary" disabled={!state} onClick={() => {
        setState(null);
        setRefresh(current => current + 1);
      }}>Refresh analytics</button>
    </div>
    {!state ? <p role="status">Loading launch analytics...</p> : 'error' in state
      ? <p role="alert">{state.error}</p> : <>
        <AnalyticsReport report={state.report} />
        {siteUrl && <CampaignLink siteUrl={siteUrl} initialLinks={state.report.campaignLinks} deploymentId={deploymentId} session={session} />}
      </>}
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
