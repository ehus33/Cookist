import { useState } from 'react';
import { SiteEditor } from './SiteEditor';
import { demoDraftKey, demoHandoffKey, readPortableDesign, siteStarters, type PortableDesign } from './siteStarters';

function restoreSample() {
  try {
    const saved = window.localStorage.getItem(demoDraftKey);
    return { design: saved ? readPortableDesign(saved) : siteStarters[0].design, error: '' };
  } catch {
    return { design: siteStarters[0].design, error: 'Could not restore the sample saved in this browser.' };
  }
}

export function SampleSite() {
  const [initial] = useState(restoreSample);
  const [design, setDesign] = useState(initial.design);
  const [error, setError] = useState(initial.error);
  const [revision, setRevision] = useState(0);

  function update(next: PortableDesign) {
    setDesign(next);
    try {
      window.localStorage.setItem(demoDraftKey, JSON.stringify(next));
      setError('');
    } catch {
      setError('Could not save your sample in this browser. You can still edit it here.');
    }
  }

  function continueToAccount() {
    try {
      window.sessionStorage.setItem(demoHandoffKey, JSON.stringify(design));
    } catch {
      setError('Could not keep your sample for sign-in. Allow this site to use browser storage and try again.');
      return;
    }
    location.assign('/');
  }

  return <main className="workspace has-page-builder sample-site">
    <header>
      <div>
        <p><a className="app-action-link" href="/"><span aria-hidden="true">&larr;</span> Roolinx home</a></p>
        <h1>Try a sample site</h1>
      </div>
      <button className="primary" type="button" onClick={continueToAccount}>Continue with this design</button>
    </header>
    <section className="deployment-form" aria-label="Sample site editor">
      <p>Pick a starter, edit the headline, and try Phone preview. Nothing is published or sent to AWS.</p>
      <p>Your edits stay in this browser. To open this design in your workspace, continue and sign in or create an account in this tab.</p>
      <fieldset>
        <legend>Replace sample with a starter</legend>
        <div className="builder-draft-actions">
          {siteStarters.map(starter => <button key={starter.id} type="button" onClick={() => {
            update(starter.design);
            setRevision(value => value + 1);
          }}>{starter.label}</button>)}
        </div>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      <SiteEditor key={revision} blocks={design.blocks} style={design.style} disabled={false} sample
        catalog={<p>Configure products in your workspace after signing in.</p>}
        onChange={blocks => update({ ...design, blocks })} />
    </section>
  </main>;
}
