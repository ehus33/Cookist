import { useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';

export function FirstPublish({ deploymentId, session, siteUrl, campaignReady }: {
  deploymentId: string; session: Session; siteUrl: string; campaignReady: boolean;
}) {
  const [hasForm, setHasForm] = useState<boolean | null>(null);
  const [tested, setTested] = useState(false);
  const [pending, setPending] = useState<'page' | 'lead' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const path = `/api/deployments/${encodeURIComponent(deploymentId)}/publish-check`;

  async function run(step: 'page' | 'lead') {
    setPending(step);
    setError(null);
    setTested(false);
    if (step === 'page') setHasForm(null);
    try {
      const result = await api<unknown>(path, session, { method: step === 'page' ? 'GET' : 'POST' });
      if (result && typeof result === 'object') {
        if (step === 'page' && 'hasForm' in result && typeof result.hasForm === 'boolean') {
          setHasForm(result.hasForm);
          return;
        }
        if (step === 'lead' && 'tested' in result && result.tested === true) {
          setTested(true);
          return;
        }
      }
      throw new Error('The server returned an invalid publish check result.');
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setPending(null);
    }
  }

  return <section id="first-publish" className="launch-empty" aria-label="First publish guide">
    <h3>First publish guide</h3>
    <ol>
      <li>
        <p><strong>Verify your public page.</strong> <a className="app-inline-link" href={siteUrl} target="_blank" rel="noreferrer">Open the published page</a> to review how it looks.</p>
        <button type="button" className="secondary" disabled={pending !== null} onClick={() => void run('page')}>
          {pending === 'page' ? 'Checking public page...' : 'Check public page'}
        </button>
        {hasForm !== null && <p role="status">The public page returned successfully.</p>}
      </li>
      <li>
        <p><strong>Send a test lead.</strong> Roolinx checks the first matching published form in the gateway without saving a lead, sending email, or changing analytics.</p>
        {hasForm === false ? <p>No contact or waitlist form to test. You can skip this step.</p> :
          <button type="button" className="secondary" disabled={hasForm !== true || pending !== null} onClick={() => void run('lead')}>
            {pending === 'lead' ? 'Testing form...' : 'Send test lead'}
          </button>}
        {tested && <p role="status">Test lead passed form validation. No lead was saved.</p>}
      </li>
      <li><p><strong>Share your first campaign.</strong> {campaignReady ?
        <><a className="app-inline-link" href="#campaign-links">Go to Campaign links</a> to copy a tagged link, or create and copy a tracked link if available.</> :
        'Campaign links are available when launch analytics loads.'}</p></li>
    </ol>
    {error && <p role="alert">{error}</p>}
  </section>;
}
