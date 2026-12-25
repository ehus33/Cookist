import { useEffect, useState } from 'react';
import { api, errorMessage } from '../../shared/api';
import { companyPackages, isCompanyPackage, type CompanyPackage } from './companyPackages';

type Catalog = Partial<Record<CompanyPackage, number>>;

function parseCatalog(value: unknown): Catalog {
  if (!value || typeof value !== 'object' || !('agents' in value) || !Array.isArray(value.agents)
    || value.agents.length !== Object.keys(companyPackages).length) throw new Error('Invalid agent catalog.');
  const prices: Catalog = {};
  const agents: unknown[] = value.agents;
  for (const agent of agents) {
    if (!agent || typeof agent !== 'object' || !('agentId' in agent) || !isCompanyPackage(agent.agentId)
      || prices[agent.agentId] !== undefined || !('publishPrice' in agent) || !agent.publishPrice
      || typeof agent.publishPrice !== 'object' || !('amount' in agent.publishPrice)
      || typeof agent.publishPrice.amount !== 'number' || !Number.isSafeInteger(agent.publishPrice.amount)
      || agent.publishPrice.amount <= 0 || !('currency' in agent.publishPrice) || agent.publishPrice.currency !== 'usd'
      || !('type' in agent.publishPrice) || agent.publishPrice.type !== 'one_time') {
      throw new Error('Invalid agent catalog.');
    }
    prices[agent.agentId] = agent.publishPrice.amount;
  }
  return prices;
}

export function formatAgentPrice(cents: number): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(cents / 100);
}

export function useCompanyAgentCatalog() {
  const [prices, setPrices] = useState<Catalog>();
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    api<unknown>('/api/company-agents/catalog', null, { signal: controller.signal }).then(value => {
      const catalog = parseCatalog(value);
      if (!controller.signal.aborted) setPrices(catalog);
    }).catch((failure: unknown) => {
      if (!controller.signal.aborted) setError(errorMessage(failure));
    });
    return () => controller.abort();
  }, []);
  return { prices, error };
}
