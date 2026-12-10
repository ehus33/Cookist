import { useId, useRef, useState } from 'react';
import type { Session } from '../../shared/types';
import { LaunchAnalytics, type CampaignLeadFilter } from './LaunchAnalytics';
import { LaunchSubmissions } from './LaunchSubmissions';
import { WaitlistEmail } from './WaitlistEmail';

const tabs = ['Analytics', 'Leads'] as const;
type Tab = typeof tabs[number];

export function LaunchWorkspace({ deploymentId, session, siteUrl, hasLeads }: {
  deploymentId: string; session: Session; siteUrl?: string; hasLeads?: boolean;
}) {
  const id = useId();
  const buttons = useRef<Partial<Record<Tab, HTMLButtonElement>>>({});
  const [selected, setSelected] = useState<Tab>('Analytics');
  const [openedLeads, setOpenedLeads] = useState(false);
  const [leadFilter, setLeadFilter] = useState<CampaignLeadFilter>();
  const current = hasLeads ? selected : 'Analytics';
  const analytics = <LaunchAnalytics deploymentId={deploymentId} session={session} siteUrl={siteUrl}
    onViewLeads={hasLeads ? viewCampaignLeads : undefined} />;

  function open(tab: Tab) {
    setSelected(tab);
    if (tab === 'Leads') setOpenedLeads(true);
  }

  function viewCampaignLeads(filter: CampaignLeadFilter) {
    setLeadFilter(filter);
    open('Leads');
    buttons.current.Leads?.focus();
  }

  return <div className="launch-report-content">
    {hasLeads ? <>
      <div className="launch-tabs" role="tablist" aria-label="Deployment launch tools">
        {tabs.map(tab => <button key={tab} ref={element => {
          if (element) buttons.current[tab] = element;
          else delete buttons.current[tab];
        }} type="button" role="tab" id={`${id}-${tab}-tab`} aria-controls={`${id}-${tab}-panel`}
          aria-selected={current === tab} tabIndex={current === tab ? 0 : -1} onClick={() => open(tab)}
          onKeyDown={event => {
            const next = event.key === 'Home' ? 'Analytics' : event.key === 'End' ? 'Leads'
              : event.key === 'ArrowLeft' || event.key === 'ArrowRight' ? tabs.find(item => item !== tab) : undefined;
            if (!next) return;
            event.preventDefault();
            open(next);
            buttons.current[next]?.focus();
          }}>{tab}</button>)}
      </div>
      <div role="tabpanel" id={`${id}-Analytics-panel`} aria-labelledby={`${id}-Analytics-tab`} hidden={current !== 'Analytics'}>
        {analytics}
      </div>
      <div role="tabpanel" id={`${id}-Leads-panel`} aria-labelledby={`${id}-Leads-tab`} hidden={current !== 'Leads'}>
        {openedLeads && <>
          <LaunchSubmissions deploymentId={deploymentId} session={session} filter={leadFilter}
            onClearFilter={() => setLeadFilter(undefined)} />
          <div hidden={!!leadFilter}><WaitlistEmail deploymentId={deploymentId} session={session} /></div>
        </>}
      </div>
    </> : analytics}
  </div>;
}
