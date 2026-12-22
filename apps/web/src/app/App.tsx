import { useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { api, ApiError, errorMessage } from '../shared/api';
import type { Session } from '../shared/types';
import { SiteEditor } from '../features/builder/SiteEditor';
import { CompanyAgents } from '../features/builder/CompanyAgents';
import { ClientReview } from '../features/builder/ClientReview';
import { CompanyAgentHosting } from '../features/builder/CompanyAgentHosting';
import { companyAgentHostingPath, companyMarketplacePath } from '../features/builder/companyPackages';
import { LaunchWorkspace } from '../features/builder/LaunchWorkspace';
import { PublishHistory } from '../features/builder/PublishHistory';
import { WorkspaceFeedback } from '../features/feedback/WorkspaceFeedback';
import { isPaymentLink, PublishChecklist } from '../features/builder/PublishChecklist';
import { deploymentLaunchPath, launchDeploymentId } from '../shared/launchRoute';
import { blockError, isPageBlock, removeBlock } from '../features/builder/pageBlocks';
import type { PageBlock } from '../features/builder/pageBlocks';
import { demoHandoffKey, isSiteStyle, readPortableDesign, siteStarters, type PortableDesign, type SiteStyle } from '../features/builder/siteStarters';
import '../../../../services/gateway/assets/site_styles.css';
import { SiteBilling, SiteBillingAccounts } from '../features/billing/SiteBilling';
import { MoneyAccount } from '../features/money/MoneyAccount';
import { SiteDomain } from '../features/domains/SiteDomain';
import { DeploymentAlerts, deploymentAnchor, type AlertDeployment } from '../features/deployments/DeploymentAlerts';
import { DeploymentCity } from '../features/deployments/DeploymentCity';
import { readDeploymentAccessOverride } from '../features/launch/DevFeatureFlags';
import { DynamicEditor } from '../features/builder/DynamicEditor';
import { DynamicAdmin } from '../features/builder/DynamicAdmin';
import { dynamicError, isDynamicConfig, type DynamicConfig } from '../features/builder/dynamicApps';

type DeploymentTemplate = 'blank' | 'business' | 'storefront' | 'builder';
type ProductDraft = { id: number; name: string; description: string; price: string; paymentLink: string };
type StoreProduct = { name: string; description: string; priceCents: number; paymentLink: string };
const deploymentViewStorageKey = 'roolinx.deployment-view';
function focusDeleteConfirmation(element: HTMLElement | null) {
  element?.focus();
}

function newProduct(id: number): ProductDraft {
  return { id, name: '', description: '', price: '', paymentLink: '' };
}
function productPriceCents(price: string): number | null {
  if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(price)) return null;
  const [dollars, cents = ''] = price.split('.');
  const value = Number(dollars) * 100 + Number(cents.padEnd(2, '0'));
  return value >= 1 && value <= 99999999 ? value : null;
}
const siteStyles: { id: SiteStyle; name: string; description: string }[] = [
  { id: 'classic', name: 'Classic', description: 'Simple, familiar, and distraction-free.' },
  { id: 'modern', name: 'Modern', description: 'Clean blue accents and rounded cards.' },
  { id: 'warm', name: 'Warm', description: 'Cream tones and elegant serif typography.' },
  { id: 'bold', name: 'Bold', description: 'Dark surfaces and vivid purple accents.' },
];
type Deployment = AlertDeployment & { region: string; style?: SiteStyle; canEdit?: boolean; canData?: boolean; hasLeads?: boolean };
type BuilderDesign = { name: string; region: string; template: 'builder'; style: SiteStyle; businessName: string; listTitle: string; items: string; blocks: PageBlock[]; products?: StoreProduct[]; draftProducts?: Omit<ProductDraft, 'id'>[]; draftDeploymentId?: string; billingSiteId?: string; dynamic?: DynamicConfig };
type DraftPreview = { url: string; expiresAt: string };
function isDraftPreview(value: unknown): value is DraftPreview {
  if (!value || typeof value !== 'object' || !('url' in value) || typeof value.url !== 'string' || !URL.canParse(value.url)
    || !('expiresAt' in value) || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))) return false;
  const url = new URL(value.url);
  return url.protocol === 'https:' && !url.username && !url.password && !url.search && !url.hash
    && /^\/preview\/[a-f0-9]{64}\/[a-f0-9]{64}$/.test(url.pathname);
}
function isBuilderDesign(value: unknown): value is BuilderDesign {
  if (!value || typeof value !== 'object') return false;
  const design = value as Record<string, unknown>;
  return ['name', 'region', 'businessName', 'listTitle', 'items'].every(key => typeof design[key] === 'string')
    && design.template === 'builder' && isSiteStyle(design.style)
    && (design.draftDeploymentId === undefined || (typeof design.draftDeploymentId === 'string' && /^[a-f0-9]{32}$/.test(design.draftDeploymentId)))
    && (design.billingSiteId === undefined || (typeof design.billingSiteId === 'string' && /^[a-f0-9]{32}$/.test(design.billingSiteId)))
    && (design.dynamic === undefined || isDynamicConfig(design.dynamic))
    && Array.isArray(design.blocks) && design.blocks.length <= 40 && design.blocks.every(isPageBlock)
    && (design.products === undefined || (Array.isArray(design.products) && design.products.every(product =>
      product && typeof product === 'object' && typeof product.name === 'string' && typeof product.description === 'string'
      && typeof product.priceCents === 'number' && Number.isInteger(product.priceCents) && typeof product.paymentLink === 'string')))
    && (design.draftProducts === undefined || (Array.isArray(design.draftProducts) && design.draftProducts.every(product =>
      product && typeof product === 'object' && ['name', 'description', 'price', 'paymentLink'].every(key => typeof product[key] === 'string'))));
}
type DeploymentAccess = { role: string; subscribed: boolean; paymentRequired: boolean; canList: boolean; canCreate: boolean; canDelete: boolean; canCheckout?: boolean; canManageBilling?: boolean; canConnectDomain?: boolean; canEmailFeedback?: boolean; canUseCompanyAgents?: boolean; canCheckAws?: boolean; billingModel?: 'site-features'; dynamicEnabled?: boolean; canUseDynamic?: boolean };

function isDeploymentAccess(value: unknown): value is DeploymentAccess {
  if (!value || typeof value !== 'object') return false;
  const access = value as Record<string, unknown>;
  return typeof access.role === 'string'
    && ['platform_owner', 'customer_admin', 'deployer', 'viewer', 'none'].includes(access.role)
    && typeof access.subscribed === 'boolean' && typeof access.canList === 'boolean'
    && typeof access.canCreate === 'boolean' && typeof access.canDelete === 'boolean'
    && typeof access.paymentRequired === 'boolean'
    && (access.canCheckout === undefined || typeof access.canCheckout === 'boolean')
    && (access.canManageBilling === undefined || typeof access.canManageBilling === 'boolean')
    && (access.canConnectDomain === undefined || typeof access.canConnectDomain === 'boolean')
    && (access.canEmailFeedback === undefined || typeof access.canEmailFeedback === 'boolean')
    && (access.canUseCompanyAgents === undefined || typeof access.canUseCompanyAgents === 'boolean')
    && (access.canCheckAws === undefined || typeof access.canCheckAws === 'boolean')
    && (access.dynamicEnabled === undefined || typeof access.dynamicEnabled === 'boolean')
    && (access.canUseDynamic === undefined || typeof access.canUseDynamic === 'boolean')
    && (access.billingModel === undefined || access.billingModel === 'site-features');
}

type AwsReadiness = { status: 'connected' } | { status: 'sign_in_required' | 'unavailable'; message: string };
function isAwsReadiness(value: unknown): value is AwsReadiness {
  return !!value && typeof value === 'object' && 'status' in value
    && (value.status === 'connected' || ((value.status === 'sign_in_required' || value.status === 'unavailable')
      && 'message' in value && typeof value.message === 'string' && value.message.trim() !== ''));
}

function isDeployment(value: unknown): value is Deployment {
  if (!value || typeof value !== 'object') return false;
  const d = value as Record<string, unknown>;
  return typeof d.id === 'string' && typeof d.name === 'string' && typeof d.region === 'string'
    && (d.status === 'running' || d.status === 'ready' || d.status === 'failed' || d.status === 'deleting' || d.status === 'cleanup_failed')
    && (d.style === undefined || isSiteStyle(d.style))
    && (d.canEdit === undefined || typeof d.canEdit === 'boolean')
    && (d.canData === undefined || typeof d.canData === 'boolean')
    && (d.hasLeads === undefined || typeof d.hasLeads === 'boolean')
    && (d.publishVersion === undefined || (typeof d.publishVersion === 'number' && Number.isSafeInteger(d.publishVersion) && d.publishVersion > 0))
    && (d.lastUpdateError === undefined || typeof d.lastUpdateError === 'string')
    && (d.url === undefined || (typeof d.url === 'string' && /^https:\/\/[a-z0-9-]+\.cloudfront\.net$/.test(d.url)));
}

const awsRegions = [
  ['us-east-1', 'US East (N. Virginia)'],
  ['us-east-2', 'US East (Ohio)'],
  ['us-west-1', 'US West (N. California)'],
  ['us-west-2', 'US West (Oregon)'],
  ['af-south-1', 'Africa (Cape Town)'],
  ['ap-east-1', 'Asia Pacific (Hong Kong)'],
  ['ap-east-2', 'Asia Pacific (Taipei)'],
  ['ap-south-1', 'Asia Pacific (Mumbai)'],
  ['ap-south-2', 'Asia Pacific (Hyderabad)'],
  ['ap-southeast-1', 'Asia Pacific (Singapore)'],
  ['ap-southeast-2', 'Asia Pacific (Sydney)'],
  ['ap-southeast-3', 'Asia Pacific (Jakarta)'],
  ['ap-southeast-4', 'Asia Pacific (Melbourne)'],
  ['ap-southeast-5', 'Asia Pacific (Malaysia)'],
  ['ap-southeast-6', 'Asia Pacific (New Zealand)'],
  ['ap-southeast-7', 'Asia Pacific (Thailand)'],
  ['ap-northeast-1', 'Asia Pacific (Tokyo)'],
  ['ap-northeast-2', 'Asia Pacific (Seoul)'],
  ['ap-northeast-3', 'Asia Pacific (Osaka)'],
  ['ca-central-1', 'Canada (Central)'],
  ['ca-west-1', 'Canada West (Calgary)'],
  ['eu-central-1', 'Europe (Frankfurt)'],
  ['eu-central-2', 'Europe (Zurich)'],
  ['eu-west-1', 'Europe (Ireland)'],
  ['eu-west-2', 'Europe (London)'],
  ['eu-west-3', 'Europe (Paris)'],
  ['eu-south-1', 'Europe (Milan)'],
  ['eu-south-2', 'Europe (Spain)'],
  ['eu-north-1', 'Europe (Stockholm)'],
  ['il-central-1', 'Israel (Tel Aviv)'],
  ['mx-central-1', 'Mexico (Central)'],
  ['me-south-1', 'Middle East (Bahrain)'],
  ['me-central-1', 'Middle East (UAE)'],
  ['sa-east-1', 'South America (São Paulo)'],
];

export function App({ authenticatedSession, onSignOut, authError }: {
  authenticatedSession?: Session; onSignOut?: () => void; authError?: string;
} = {}) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [region, setRegion] = useState('us-west-2');
  const [template, setTemplate] = useState<DeploymentTemplate>('blank');
  const [siteStyle, setSiteStyle] = useState<SiteStyle>('classic');
  const [businessName, setBusinessName] = useState('');
  const [listTitle, setListTitle] = useState('Services');
  const [items, setItems] = useState('');
  const [products, setProducts] = useState<ProductDraft[]>([newProduct(1)]);
  const [blocks, setBlocks] = useState<PageBlock[]>([]);
  const [dynamic, setDynamic] = useState<DynamicConfig>();
  const [dataTarget, setDataTarget] = useState<Deployment | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [billingSiteId, setBillingSiteId] = useState('');
  const [draftBusy, setDraftBusy] = useState(false);
  const [draftPreview, setDraftPreview] = useState<DraftPreview | null>(null);
  const [reviewRevision, setReviewRevision] = useState(0);
  const [editorRevision, setEditorRevision] = useState(0);
  const nextProductId = useRef(2);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [deployments, setDeployments] = useState<Deployment[]>([]);
  const [deploymentView, setDeploymentView] = useState<'ui' | 'city'>(() =>
    window.sessionStorage.getItem(deploymentViewStorageKey) === 'city' ? 'city' : 'ui');
  const [selectedCityDeployment, setSelectedCityDeployment] = useState<string | null>(null);
  const [loadError, setLoadError] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Deployment | null>(null);
  const [access, setAccess] = useState<DeploymentAccess | null>(null);
  const [awsReadiness, setAwsReadiness] = useState<AwsReadiness | null>(null);
  const [awsCheck, setAwsCheck] = useState(0);
  const awsRequestVersion = useRef(0);
  const [loadedActor, setLoadedActor] = useState<string | null>(null);
  const [billingPending, setBillingPending] = useState(false);
  const [billingLink, setBillingLink] = useState<{ url: string; portal: boolean } | null>(null);
  const [deploymentAccessOverride] = useState(readDeploymentAccessOverride);
  const accountAccess = loadedActor === authenticatedSession?.actorId ? access : null;
  const readOnlyPreview = deploymentAccessOverride.readOnly && accountAccess?.canList;
  const currentAccess: DeploymentAccess | null = readOnlyPreview && accountAccess ? {
    ...accountAccess, role: 'viewer', canCreate: false, canDelete: false,
    canCheckout: false, canManageBilling: false, canConnectDomain: false, canCheckAws: false,
  } : accountAccess;
  const canCheckAws = currentAccess?.canCheckAws === true;
  const previewItems = items.split('\n').map(item => item.trim()).filter(Boolean);
  const usesProducts = template === 'storefront' || (template === 'builder' && blocks.some(block => block.type === 'products'));
  const visibleDeployments = loadedActor === authenticatedSession?.actorId ? deployments : [];
  const launchId = launchDeploymentId(location.pathname);
  const moneyAccountPage = location.pathname === '/money';
  const companyHostingPage = location.pathname === companyAgentHostingPath;
  const launchSite = currentAccess?.canDelete ? visibleDeployments.find(site => site.id === launchId) : undefined;
  const newDeploymentButton = useRef<HTMLButtonElement>(null);
  const requestVersion = useRef(0);
  const sessionVersion = useRef(0);

  useEffect(() => {
    window.sessionStorage.setItem(deploymentViewStorageKey, deploymentView);
  }, [deploymentView]);

  useEffect(() => {
    setAwsReadiness(null);
    if (!authenticatedSession || !canCheckAws) return;
    const controller = new AbortController();
    const version = ++awsRequestVersion.current;
    const isCurrent = () => !controller.signal.aborted && version === awsRequestVersion.current;
    void api<unknown>('/api/deployments/aws-readiness', authenticatedSession, { signal: controller.signal }).then(result => {
      if (!isAwsReadiness(result)) throw new Error('The server returned an invalid AWS access status.');
      if (isCurrent()) setAwsReadiness(result);
    }).catch(error => {
      if (isCurrent()) setAwsReadiness({ status: 'unavailable', message: errorMessage(error) });
    });
    return () => controller.abort();
  }, [authenticatedSession, canCheckAws, awsCheck]);

  useEffect(() => {
    if (!currentAccess?.canCreate || launchId) return;
    try {
      const pending = window.sessionStorage.getItem(demoHandoffKey);
      if (!pending) return;
      window.sessionStorage.removeItem(demoHandoffKey);
      openDesignCopy(readPortableDesign(pending), 'Sample opened. Save it as a private draft to keep editing later.');
    } catch (error) {
      setMessage({ text: `Could not open your sample: ${errorMessage(error)}`, error: true });
    }
  }, [currentAccess?.canCreate, launchId]);

  useEffect(() => {
    sessionVersion.current++;
    requestVersion.current++;
    setAccess(null);
    setLoadedActor(null);
    setDeployments([]);
    setSelectedCityDeployment(null);
    setCreating(false);
    setDeleteTarget(null);
    setMessage(null);
    setLoadError('');
    setSubmitting(false);
    setDeleting(null);
    setBillingPending(false);
    setBillingLink(null);
    setProducts([newProduct(1)]);
    setBlocks([]);
    setDynamic(undefined);
    setDataTarget(null);
    setEditingId(null);
    setBillingSiteId('');
    setDraftBusy(false);
    setDraftPreview(null);
    setName('');
    setBusinessName('');
    setListTitle('Services');
    setItems('');
    setTemplate('blank');
    setSiteStyle('classic');
    setRegion('us-west-2');
    if (!authenticatedSession || moneyAccountPage) return;
    const session = authenticatedSession;
    const controller = new AbortController();
    let loading = false;
    async function load() {
      if (loading) return;
      loading = true;
      const version = ++requestVersion.current;
      try {
        const permissions = await api<unknown>('/api/deployment-access', session, { signal: controller.signal });
        if (!isDeploymentAccess(permissions)) throw new Error('The server returned invalid access permissions.');
        const result = permissions.canList
          ? await api<unknown>('/api/deployments', session, { signal: controller.signal }) : [];
        if (!Array.isArray(result) || !result.every(isDeployment)) throw new Error('The server returned an invalid deployment list.');
        if (!controller.signal.aborted && version === requestVersion.current) {
          setDeployments(result);
          setAccess(permissions);
          setLoadedActor(session.actorId);
          if (!permissions.canCreate) setCreating(false);
          if (!permissions.canDelete) setDeleteTarget(null);
          if (!permissions.canCheckout && !permissions.canManageBilling) setBillingLink(null);
          setLoadError('');
        }
      } catch (error) {
        if (!controller.signal.aborted && version === requestVersion.current) {
          setAccess(null);
          setDeployments([]);
          setCreating(false);
          setDeleteTarget(null);
          setBillingLink(null);
          setLoadError(errorMessage(error));
        }
      } finally {
        loading = false;
      }
    }
    void load();
    const timer = window.setInterval(() => { void load(); }, 5000);
    return () => { sessionVersion.current++; controller.abort(); window.clearInterval(timer); };
  }, [authenticatedSession, moneyAccountPage]);

  function recordAwsBlock(error: unknown) {
    if (!canCheckAws || !(error instanceof ApiError)) return false;
    const status = error.code === 'aws_sign_in_required' ? 'sign_in_required'
      : error.code === 'aws_unavailable' ? 'unavailable' : null;
    if (!status) return false;
    awsRequestVersion.current++;
    setAwsReadiness({ status, message: error.message });
    return true;
  }

  function startNewDeployment() {
    setCreating(true);
    setEditingId(null);
    setBillingSiteId('');
    setSelectedCityDeployment(null);
    setMessage(null);
    setDynamic(undefined);
    setBlocks(previous => previous.reduce((result, block) =>
      ['data-list', 'data-form', 'member-account'].includes(block.type) ? removeBlock(result, block.id) : result, previous));
  }

  async function deploy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!name.trim() || !region.trim() || (template === 'business' && (!businessName.trim() || !listTitle.trim()))) {
      setMessage({ text: 'Complete all required fields before deploying.', error: true });
      return;
    }
    if (!awsRegions.some(([code]) => code === region)) {
      setMessage({ text: 'Select an available AWS region.', error: true });
      return;
    }
    const submittedProducts: StoreProduct[] = [];
    if (template === 'builder') {
      const error = dynamicError(dynamic) ?? blockError(blocks, dynamic?.collections);
      if (error) {
        setMessage({ text: error, error: true });
        return;
      }
    }
    if (usesProducts) {
      if (!businessName.trim() || products.length < 1 || products.length > 20) {
        setMessage({ text: 'Enter a store name and between 1 and 20 products.', error: true });
        return;
      }
      for (const [index, product] of products.entries()) {
        const priceCents = productPriceCents(product.price);
        if (!product.name.trim() || priceCents === null || !isPaymentLink(product.paymentLink.trim())) {
          setMessage({ text: `Product ${index + 1} needs a name, a USD price from $0.01 to $999999.99, and a plain https://buy.stripe.com/ Payment Link.`, error: true });
          return;
        }
        submittedProducts.push({ name: product.name, description: product.description, priceCents, paymentLink: product.paymentLink.trim() });
      }
    }
    if (!authenticatedSession || !currentAccess?.canCreate) {
      setMessage({ text: 'Your account does not currently have permission to deploy.', error: true });
      return;
    }
    if (template === 'builder' && dynamic?.collections.length && !currentAccess.canUseDynamic) {
      setMessage({ text: 'Dynamic apps are not currently available for publishing.', error: true });
      return;
    }
    setSubmitting(true);
    setMessage(null);
    const version = sessionVersion.current;
    try {
      const result = await api<unknown>(editingId ? `/api/deployments/${editingId}/design` : '/api/deployments', authenticatedSession, {
        method: editingId ? 'PATCH' : 'POST', body: { name, region, template, style: siteStyle, businessName, listTitle, items,
          ...(currentAccess.billingModel === 'site-features' ? { billingSiteId: editingId ?? billingSiteId } : {}),
          ...(usesProducts ? { products: submittedProducts } : {}),
          ...(template === 'builder' ? { blocks, ...(dynamic ? { dynamic } : {}) } : {}) },
      });
      if (version !== sessionVersion.current) return;
      if (!isDeployment(result)) throw new Error('The server returned an invalid deployment.');
      requestVersion.current++;
      setDeployments(previous => [result, ...previous.filter(item => item.id !== result.id)]);
      setCreating(false);
      setEditingId(null);
      setLoadError('');
      setMessage({ text: editingId ? 'Site update started. The existing URL and infrastructure are retained.' : 'Deployment started. It may take several minutes.', error: false });
    } catch (error) {
      if (version === sessionVersion.current) setMessage({ text: recordAwsBlock(error)
        ? 'Deployment not started. Check AWS access before trying again.'
        : `Could not confirm deployment: ${errorMessage(error)} Check the deployment list before trying again.`, error: true });
    } finally {
      if (version === sessionVersion.current) setSubmitting(false);
    }
  }

  function loadDesign(design: BuilderDesign) {
    if (!awsRegions.some(([code]) => code === design.region)) throw new Error('The saved design has an unsupported region.');
    setName(design.name);
    setRegion(design.region);
    setTemplate('builder');
    setSiteStyle(design.style);
    setBusinessName(design.businessName);
    setListTitle(design.listTitle);
    setItems(design.items);
    setBlocks(design.blocks);
    setDynamic(design.dynamic);
    setBillingSiteId(design.billingSiteId ?? '');
    const savedProducts = design.draftProducts ?? design.products?.map(product => ({
      name: product.name, description: product.description, price: (product.priceCents / 100).toFixed(2), paymentLink: product.paymentLink,
    })) ?? [];
    setProducts(savedProducts.length ? savedProducts.map((product, index) => ({ ...product, id: index + 1 })) : [newProduct(1)]);
    nextProductId.current = Math.max(2, savedProducts.length + 1);
    setCreating(true);
    setEditorRevision(value => value + 1);
  }

  function builderDraftBody(): BuilderDesign {
    return { name, region, template: 'builder', style: siteStyle, businessName, listTitle, items, blocks,
      ...(dynamic ? { dynamic } : {}),
      ...(editingId ? { draftDeploymentId: editingId } : {}),
      ...(billingSiteId ? { billingSiteId } : {}),
      draftProducts: products.map(({ name, description, price, paymentLink }) => ({ name, description, price, paymentLink })) };
  }

  function openDesignCopy(design: PortableDesign, notice: string) {
    loadDesign({ name: design.name, region: 'us-west-2', template: 'builder', style: design.style,
      businessName: design.name, listTitle: 'Services', items: '', blocks: design.blocks });
    setEditingId(null);
    setDraftPreview(null);
    setSelectedCityDeployment(null);
    setMessage({ text: notice, error: false });
  }

  async function importDesign(file: File) {
    const version = sessionVersion.current;
    setDraftBusy(true);
    try {
      if (file.size > 2 * 1024 * 1024) throw new Error('Choose a Roolinx design file under 2 MB.');
      const design = readPortableDesign(await file.text());
      if (version === sessionVersion.current) openDesignCopy(design, 'Editable copy opened. No live site or subscription was transferred.');
    } catch (error) {
      if (version === sessionVersion.current) setMessage({ text: `Could not import the design: ${errorMessage(error)}`, error: true });
    } finally {
      if (version === sessionVersion.current) setDraftBusy(false);
    }
  }

  async function previewAction(action: 'create' | 'review' | 'revoke') {
    if (!authenticatedSession || draftBusy || !currentAccess?.canCreate) return;
    const version = sessionVersion.current;
    setDraftBusy(true);
    setMessage(null);
    try {
      const result = await api<unknown>(`/api/builder-draft/preview${action === 'review' ? '?review=1' : ''}`, authenticatedSession,
        action !== 'revoke' ? { method: 'PUT', body: builderDraftBody() } : { method: 'DELETE' });
      if (version !== sessionVersion.current) return;
      if (action !== 'revoke') {
        if (!isDraftPreview(result)) throw new Error('The server did not confirm a valid preview link.');
        setDraftPreview(result);
      } else {
        if (!result || typeof result !== 'object' || !('revoked' in result) || result.revoked !== true) {
          throw new Error('The server did not confirm preview revocation.');
        }
        setDraftPreview(null);
        setMessage({ text: 'Preview link revoked.', error: false });
      }
      setReviewRevision(value => value + 1);
    } catch (error) {
      if (version === sessionVersion.current) setMessage({ text: errorMessage(error), error: true });
    } finally {
      if (version === sessionVersion.current) setDraftBusy(false);
    }
  }

  async function copyDraftPreview(url: string) {
    const version = sessionVersion.current;
    try {
      await navigator.clipboard.writeText(url);
      if (version === sessionVersion.current) setMessage({ text: 'Preview link copied.', error: false });
    } catch {
      if (version === sessionVersion.current) setMessage({ text: 'Could not copy automatically. Select and copy the preview link.', error: true });
    }
  }

  async function draftAction(action: 'save' | 'load' | 'delete') {
    if (!authenticatedSession || draftBusy || !currentAccess?.canCreate) return;
    const version = sessionVersion.current;
    setDraftBusy(true);
    setMessage(null);
    try {
      const result = await api<unknown>('/api/builder-draft', authenticatedSession, {
        method: action === 'save' ? 'PUT' : action === 'delete' ? 'DELETE' : 'GET',
        ...(action === 'save' ? { body: builderDraftBody() } : {}),
      });
      if (version !== sessionVersion.current) return;
      if (action === 'save' && (!result || typeof result !== 'object' || !('draft' in result) || !isBuilderDesign(result.draft))) {
        throw new Error('The server did not confirm a valid saved draft.');
      }
      if (action === 'delete' && (!result || typeof result !== 'object' || !('draft' in result) || result.draft !== null)) {
        throw new Error('The server did not confirm draft deletion.');
      }
      if (action === 'load') {
        if (!result || typeof result !== 'object' || !('draft' in result)) throw new Error('The server returned an invalid draft.');
        if (result.draft === null) throw new Error('You do not have a saved draft yet.');
        const draft = result.draft;
        if (!isBuilderDesign(draft)) throw new Error('The server returned an invalid draft.');
        if (draft.draftDeploymentId && !visibleDeployments.some(deployment => deployment.id === draft.draftDeploymentId && deployment.canEdit)) {
          throw new Error('The saved draft targets a site that is unavailable for editing. Check its deployment status.');
        }
        loadDesign(draft);
        setEditingId(draft.draftDeploymentId ?? null);
      }
      setMessage({ text: action === 'save' ? 'Draft saved to your account. It does not change the published site.' : action === 'load' ? 'Saved draft loaded. Review it before publishing.' : 'Saved draft deleted.', error: false });
    } catch (error) {
      if (version === sessionVersion.current) setMessage({ text: errorMessage(error), error: true });
    } finally {
      if (version === sessionVersion.current) setDraftBusy(false);
    }
  }

  async function editSite(target: Deployment) {
    if (!authenticatedSession || draftBusy || !currentAccess?.canCreate) return;
    const version = sessionVersion.current;
    setDraftBusy(true);
    setMessage(null);
    try {
      const design = await api<unknown>(`/api/deployments/${target.id}/design`, authenticatedSession);
      if (version !== sessionVersion.current) return;
      if (!isBuilderDesign(design)) throw new Error('The server returned an invalid saved design.');
      loadDesign(design);
      setEditingId(target.id);
    } catch (error) {
      if (version === sessionVersion.current) setMessage({ text: errorMessage(error), error: true });
    } finally {
      if (version === sessionVersion.current) setDraftBusy(false);
    }
  }

  function updateProduct(id: number, field: 'name' | 'description' | 'price' | 'paymentLink', value: string) {
    setProducts(previous => previous.map(product => product.id === id ? { ...product, [field]: value } : product));
  }

  async function deleteDeployment(target: Deployment) {
    if (!authenticatedSession || !currentAccess?.canDelete || deleting) return;
    setDeleting(target.id);
    setMessage(null);
    const version = sessionVersion.current;
    try {
      const result = await api<unknown>(`/api/deployments/${encodeURIComponent(target.id)}`, authenticatedSession, { method: 'DELETE' });
      if (version !== sessionVersion.current) return;
      if (!isDeployment(result) || result.id !== target.id || result.status !== 'deleting') {
        throw new Error('The server returned an invalid cleanup response.');
      }
      requestVersion.current++;
      setDeployments(previous => previous.map(item => item.id === result.id ? result : item));
      setDeleteTarget(null);
      setMessage({ text: 'Resource deletion started. CloudFront cleanup may take several minutes. The deployment disappears only after cleanup succeeds.', error: false });
    } catch (error) {
      if (version === sessionVersion.current) setMessage({ text: recordAwsBlock(error)
        ? 'Cleanup not started. Check AWS access before trying again.'
        : `Could not confirm cleanup: ${errorMessage(error)} Check the deployment list before trying again.`, error: true });
    } finally {
      if (version === sessionVersion.current) setDeleting(null);
    }
  }

  async function startBilling(portal: boolean) {
    if (!authenticatedSession || billingPending ||
      !(portal ? currentAccess?.canManageBilling : currentAccess?.canCheckout)) return;
    const version = sessionVersion.current;
    setBillingPending(true);
    setBillingLink(null);
    setMessage(null);
    try {
      const result = await api<unknown>(`/api/billing/${portal ? 'portal' : 'checkout'}`, authenticatedSession, { method: 'POST' });
      if (version !== sessionVersion.current) return;
      if (!result || typeof result !== 'object' || !('url' in result) || typeof result.url !== 'string') {
        throw new Error('The server returned an invalid billing link.');
      }
      const url = new URL(result.url);
      if (url.protocol !== 'https:' || url.host !== (portal ? 'billing.stripe.com' : 'checkout.stripe.com') || url.username || url.password) {
        throw new Error('The server returned an invalid Stripe URL.');
      }
      setBillingLink({ url: result.url, portal });
    } catch (error) {
      if (version === sessionVersion.current) setMessage({ text: `Could not start billing: ${errorMessage(error)}`, error: true });
    } finally {
      if (version === sessionVersion.current) setBillingPending(false);
    }
  }

  const catalogPreview = <>
    <p className="store-checkout-note">Secure checkout by Stripe. Final price, availability, shipping and taxes are confirmed at checkout.</p>
    <ul className="store-products">{products.map(product => {
      const priceCents = productPriceCents(product.price);
      return <li key={product.id}>
        <h3>{product.name.trim() || 'Your product'}</h3>
        <p className="store-description">{product.description.trim()}</p>
        <p className="store-price">{priceCents === null ? 'Enter a price' : `$${(priceCents / 100).toFixed(2)} USD`}</p>
        {product.paymentLink.trim().startsWith('https://buy.stripe.com/test_') && <p className="store-test-notice">Test checkout - no real charge</p>}
        <button type="button" className="store-buy" disabled>Buy now</button>
      </li>;
    })}</ul>
  </>;

  function deploymentActions(deployment: Deployment) {
    return <>
      {deployment.style && <small className="site-style-label">Style: {deployment.style}</small>}
      {deployment.lastUpdateError && <small role="alert">{deployment.lastUpdateError}</small>}
      {deployment.canEdit && currentAccess?.canCreate && <button type="button" disabled={draftBusy || submitting} onClick={() => void editSite(deployment)}>Edit {deployment.name}</button>}
      {deployment.canData && currentAccess?.canDelete && <button type="button" onClick={() => setDataTarget(deployment)}>Data for {deployment.name}</button>}
      {currentAccess?.billingModel === 'site-features' && currentAccess.role === 'customer_admin' && authenticatedSession &&
        <SiteBilling key={`${authenticatedSession.actorId}-${deployment.id}`} session={authenticatedSession} siteId={deployment.id} portalOnly />}
      {currentAccess?.canDelete && <a className="deployment-action-link" href={deploymentLaunchPath(deployment.id)} aria-label={`Launch analytics for ${deployment.name}`}>Launch analytics</a>}
      {currentAccess?.canDelete && deployment.publishVersion !== undefined &&
        <a className="deployment-action-link" href={`${deploymentLaunchPath(deployment.id)}#publish-history`} aria-label={`Publish history for ${deployment.name}`}>Publish history</a>}
      {currentAccess?.canDelete && deployment.status === 'ready' && deployment.url &&
        <a className="deployment-action-link" href={`${deploymentLaunchPath(deployment.id)}#first-publish`} aria-label={`First publish guide for ${deployment.name}`}>First publish guide</a>}
      {deployment.url && currentAccess && !currentAccess.paymentRequired &&
        <a className="deployment-action-link deployment-action-link-external" href={deployment.url} target="_blank" rel="noreferrer">Open site</a>}
      {deployment.status === 'ready' && deployment.url && currentAccess?.canConnectDomain && authenticatedSession &&
        <SiteDomain key={`${authenticatedSession.actorId}:${deployment.id}`} session={authenticatedSession} siteId={deployment.id} />}
      {deployment.status === 'failed' && <small>Deployment failed. An operator must inspect the private Terraform log and state.</small>}
      {deployment.status === 'running' && <small>If the server was interrupted, an operator must check the worker and state before trying again.</small>}
      {deployment.status === 'deleting' && <small>Deleting AWS resources. State is retained until cleanup succeeds.</small>}
      {deployment.status === 'cleanup_failed' && <small>Cleanup failed. State is retained; inspect the private Terraform log, fix the cause, then retry cleanup.</small>}
      {currentAccess?.canDelete && (deployment.status === 'ready' || deployment.status === 'failed' || deployment.status === 'cleanup_failed') &&
        <button type="button" disabled={!!deleting} onClick={() => { setDeleteTarget(deployment); setMessage(null); }}
          aria-label={`${deployment.status === 'cleanup_failed' ? 'Retry cleanup for' : 'Delete'} ${deployment.name}`}>
          {deployment.status === 'cleanup_failed' ? 'Retry cleanup' : 'Delete resources'}
        </button>}
    </>;
  }

  function deleteConfirmation(target: Deployment, inCity = false) {
    return <section role="region" aria-label={`Confirm deletion of ${target.name}`}
      tabIndex={inCity ? -1 : undefined} ref={inCity ? focusDeleteConfirmation : undefined}>
      <div className="delete-confirmation-details">
        <h3>Delete {target.name}?</h3>
        {inCity && message?.error && <p role="alert">{message.text}</p>}
        <p>This permanently deletes this deployment's AWS resources, site content, saved design, submissions, and launch analytics. After successful cleanup,
          its saved state is removed and its deployment slot is freed. Previously incurred AWS charges are not refunded.</p>
      </div>
      <div className="delete-confirmation-buttons">
        <button type="button" className="primary" disabled={!!deleting} onClick={() => void deleteDeployment(target)}>
          {deleting ? 'Starting cleanup...' : 'Confirm delete'}
        </button>
        <button type="button" disabled={!!deleting} onClick={() => setDeleteTarget(null)}>Cancel deletion</button>
      </div>
    </section>;
  }

  const selectedCitySite = visibleDeployments.find(site => site.id === selectedCityDeployment);
  const cityDeleteTarget = deploymentView === 'city' && currentAccess?.canDelete &&
    deleteTarget && deleteTarget.id === selectedCitySite?.id ? deleteTarget : null;

  return <main className={`workspace${creating && template === 'builder' ? ' has-page-builder' : ''}${!moneyAccountPage && !companyHostingPage && !launchId && deploymentView === 'city' ? ' has-city-view' : ''}${moneyAccountPage ? ' has-money-page' : ''}${companyHostingPage ? ' has-company-workspace' : ''}`}>
    <header>
      <div className="workspace-brand">
        <img src="/roolinx-mascot.svg" width={64} height={64} alt="Roolinx catgirl mascot" />
        <div>
          <h1>Roolinx</h1>
          <p>By Machi</p>
        </div>
      </div>
      {authenticatedSession && <button type="button" onClick={onSignOut}>Sign out</button>}
    </header>
    <p>
      <a className="app-action-link" href={companyMarketplacePath}>Company Agents marketplace <span aria-hidden="true">&rarr;</span></a>
      {authenticatedSession && <> <a className="app-action-link" href="/money">Savings and subscription payments</a></>}
    </p>
    {authError && <p className="error" role="alert">{authError}</p>}
    {companyHostingPage ? <section className="company-agent-workspace" aria-labelledby="worker-hosting-title">
      <h2 id="worker-hosting-title">Agent worker hosting</h2>
      <p>Publish a managed uptime worker for one of your sites. It runs on the server after you close this page.</p>
      {!authenticatedSession ? <p>Sign in to manage your site workers.</p>
        : loadError ? <p role="alert">{loadError}</p>
        : !currentAccess ? <p role="status">Checking deployment access...</p>
        : <CompanyAgentHosting key={authenticatedSession.actorId} session={authenticatedSession}
          sites={currentAccess.canDelete ? visibleDeployments.filter(site => site.url && (site.status === 'ready' || site.status === 'running')) : []} />}
    </section>
      : moneyAccountPage ? authenticatedSession
      ? <MoneyAccount key={`money:${authenticatedSession.actorId}`} session={authenticatedSession} />
      : <section aria-label="Savings and subscription payments">
        <h2>Savings and subscription payments</h2>
        <p>Sign in to check account availability.</p>
      </section>
      : launchId ? <section className="launch-report-page">
      <a className="launch-back" href="/"><span aria-hidden="true">&larr;</span> Back to deployments</a>
      <h2>{launchSite ? `Launch analytics for ${launchSite.name}` : 'Launch analytics'}</h2>
      {!authenticatedSession ? <p>Sign in with an authorized account to view launch analytics.</p>
        : loadError ? <p role="alert">{loadError}</p>
        : !currentAccess ? <p role="status">Checking deployment access...</p>
        : !launchSite ? <p role="alert">This deployment is unavailable or your account does not have access to its launch analytics.</p>
        : <>
          <LaunchWorkspace key={`${authenticatedSession.actorId}:${launchSite.id}`} deploymentId={launchSite.id}
            session={authenticatedSession} siteUrl={launchSite.status === 'ready' ? launchSite.url : undefined} hasLeads={launchSite.hasLeads} />
          {launchSite.status === 'ready' && launchSite.url && currentAccess.canConnectDomain &&
            <section id="first-publish-domain" className="launch-empty" aria-label="Connect a domain">
              <h3>Connect a domain (optional)</h3>
              <p>Your CloudFront URL works independently. Use the domain setup to verify DNS ownership, routing, and HTTPS.</p>
              <SiteDomain key={`launch-domain:${authenticatedSession.actorId}:${launchSite.id}`} session={authenticatedSession} siteId={launchSite.id} />
            </section>}
          {launchSite.publishVersion !== undefined && <PublishHistory key={`history:${authenticatedSession.actorId}:${launchSite.id}`}
            deploymentId={launchSite.id} session={authenticatedSession} publishedVersion={launchSite.publishVersion}
            status={launchSite.status} updateError={launchSite.lastUpdateError} canRestore={currentAccess.canCreate}
            onStarted={() => {
              requestVersion.current++;
              setDeployments(previous => previous.map(site => site.id === launchSite.id
                ? { ...site, status: 'running', lastUpdateError: undefined, canEdit: false } : site));
            }} />}
        </>}
    </section> : <section className="deployments">
      <div className="section-heading">
        <div><h2>Deployments</h2><p>Create and manage deployments in your AWS account.</p></div>
        <button ref={newDeploymentButton} type="button" className="primary" disabled={!!authenticatedSession && !currentAccess?.canCreate}
          onClick={startNewDeployment}>
          <span aria-hidden="true">+</span> New deployment
        </button>
      </div>
      {canCheckAws && <div className="deployment-aws-status deployment-notice" aria-label="AWS access">
        <div role="status">
          <strong>{!awsReadiness ? 'Checking AWS access...' : awsReadiness.status === 'connected' ? 'AWS connected'
            : awsReadiness.status === 'sign_in_required' ? 'AWS sign-in required' : 'Unable to verify AWS access'}</strong>
          {awsReadiness && awsReadiness.status !== 'connected' && <p>{awsReadiness.message}</p>}
        </div>
        <button type="button" className="secondary" disabled={!awsReadiness} onClick={() => setAwsCheck(previous => previous + 1)}>Recheck AWS access</button>
      </div>}
      <div className="deployment-view-switch" role="group" aria-label="Deployment view">
        <button type="button" aria-pressed={deploymentView === 'ui'} onClick={() => setDeploymentView('ui')}>UI view</button>
        <button type="button" aria-pressed={deploymentView === 'city'} onClick={() => setDeploymentView('city')}>City view</button>
      </div>
      {!authenticatedSession && <p className="deployment-notice">Managed deployments require signing in with an authorized account.</p>}
      {authenticatedSession && !currentAccess && !loadError && <p role="status">Checking deployment access...</p>}
      {currentAccess && !currentAccess.canList && <section aria-label="Access required">
        <h3>{currentAccess.paymentRequired ? 'Paid access required' : 'Access required'}</h3>
        <p>Your account has not been assigned to an organization. Contact the operator for membership and billing permissions.</p>
      </section>}
      {currentAccess?.canList && currentAccess.paymentRequired && <section aria-label="Payment required">
        <h3>Paid access required</h3>
        <p className="deployment-notice">An active subscription is required to use deployment features.
          Existing deployment records remain available for recovery and, if your role permits,
          deletion to stop further usage charges.
          {!currentAccess.canCheckout && !currentAccess.canManageBilling && ' Ask your organization administrator to arrange payment.'}</p>
      </section>}
      {currentAccess?.billingModel === 'site-features' && <p className="deployment-notice">
        Your account, editor and drafts are free. Pay only for hosting and add-ons on each published site.
      </p>}
      {currentAccess?.billingModel === 'site-features' && currentAccess.role === 'customer_admin' && authenticatedSession &&
        <SiteBillingAccounts key={`billing-accounts:${authenticatedSession.actorId}`} session={authenticatedSession} onResume={id => {
          const existing = visibleDeployments.find(site => site.id === id);
          if (existing) {
            if (existing.canEdit) void editSite(existing);
            else setMessage({ text: 'This site already exists. Use its deployment record or billing portal.', error: true });
          } else {
            startNewDeployment(); setBillingSiteId(id);
            setMessage({ text: 'Billing site selected. Reconstruct its design or load the matching saved draft before publishing.', error: false });
          }
        }} />}
      {currentAccess?.canCheckout && currentAccess.billingModel !== 'site-features' && <button type="button" disabled={billingPending} onClick={() => void startBilling(false)}>
        {billingPending ? 'Preparing billing...' : 'Subscribe with Stripe'}
      </button>}
      {currentAccess?.canManageBilling && <button type="button" disabled={billingPending} onClick={() => void startBilling(true)}>
        Manage or cancel subscription
      </button>}
      {billingLink && currentAccess && <p>
        <a className="app-action-link" href={billingLink.url} rel="noreferrer">{billingLink.portal ? 'Continue to Stripe billing portal' : 'Continue to secure Stripe checkout'}</a>
        {!billingLink.portal && ' Access unlocks only after Stripe confirms payment, not when you return from checkout.'}
      </p>}
      {readOnlyPreview ? <p className="deployment-notice">Local read-only deployment preview is on. <a className="app-inline-link" href="/feature-flags">Change deployment access</a></p>
        : currentAccess?.role === 'viewer' && <p className="deployment-notice">Your role provides read-only deployment access.</p>}
      {deploymentAccessOverride.error && authenticatedSession && <p role="alert">{deploymentAccessOverride.error}</p>}
      {currentAccess?.canCreate && !creating && <button type="button" className="secondary" disabled={draftBusy} onClick={() => void draftAction('load')}>Load saved builder draft</button>}
      {currentAccess?.canCreate && !creating && <details>
        <summary>Start from an industry starter or editable copy</summary>
        <div className="builder-draft-actions">
          {siteStarters.map(starter => <button key={starter.id} type="button" className="secondary" disabled={draftBusy}
            onClick={() => openDesignCopy(starter.design, 'Starter opened. Replace the sample details before publishing.')}>
            Use {starter.label.toLowerCase()} starter
          </button>)}
          <label>Import editable copy <input type="file" accept=".json,application/json" disabled={draftBusy} onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void importDesign(file);
          }} /></label>
        </div>
      </details>}
      {loadError && <p role="alert">{loadError}</p>}
      {authenticatedSession && currentAccess?.canList && <DeploymentAlerts key={authenticatedSession.actorId}
        sites={visibleDeployments} session={authenticatedSession} canCheck={currentAccess.canDelete}
        onOpenDeployment={deploymentView === 'city' ? setSelectedCityDeployment : undefined} />}
      {deploymentView === 'city' && <DeploymentCity key={`city:${authenticatedSession?.actorId}`} sites={visibleDeployments} actorId={authenticatedSession?.actorId}
        emptyMessage={loadError ? 'Deployment data is unavailable.' : !authenticatedSession ? 'Sign in to see your deployments.'
          : !currentAccess ? 'Checking deployment access...' : !currentAccess.canList ? 'Deployment access is required.'
          : 'Your city is empty. Create a deployment to add a building.'}
        selectedSiteId={selectedCityDeployment}
        canCreate={currentAccess?.canCreate === true && !creating}
        onCreate={startNewDeployment}
        selectionContent={selectedCitySite ? deploymentActions(selectedCitySite) : null}
        confirmationContent={cityDeleteTarget ? deleteConfirmation(cityDeleteTarget, true) : null}
        onSelect={setSelectedCityDeployment} onCloseSelection={() => { setSelectedCityDeployment(null); setDeleteTarget(null); }} />}
      {visibleDeployments.length > 0 && deploymentView === 'ui' && <ul className="deployment-list">
        {visibleDeployments.map(deployment => <li key={deployment.id} id={deploymentAnchor(deployment.id)} tabIndex={-1}>
          <strong>{deployment.name}</strong> <span>{deployment.region} &mdash; {deployment.status}</span>
          {deploymentActions(deployment)}
        </li>)}
      </ul>}
      {dataTarget && authenticatedSession && currentAccess?.canDelete && visibleDeployments.some(site => site.id === dataTarget.id && site.canData) &&
        <DynamicAdmin deployment={dataTarget} session={authenticatedSession} onClose={() => setDataTarget(null)} />}
      {deploymentView === 'ui' && deleteTarget && currentAccess?.canDelete && deleteConfirmation(deleteTarget)}
      {deploymentView === 'ui' && !creating && visibleDeployments.length === 0 && (!authenticatedSession || currentAccess?.canList) && <div className="empty-state">
        <h3>Start with a blank slate</h3>
        <p>Choose a business listing, or sell products with a Stripe-powered storefront.</p>
      </div>}
      {!creating && message && !(cityDeleteTarget && message.error) && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
      {authenticatedSession && currentAccess?.canCreate && currentAccess.canUseCompanyAgents &&
        <CompanyAgents key={`company-agents:${authenticatedSession.actorId}`} session={authenticatedSession} canApply={!creating && !draftBusy} isDraft={isBuilderDesign}
          onApply={draft => {
            try {
              loadDesign(draft);
              setEditingId(null);
              setSelectedCityDeployment(null);
              setDraftPreview(null);
              setMessage({ text: 'AI draft opened. Review it and save a draft if you want to keep your edits.', error: false });
            } catch (error) {
              setMessage({ text: errorMessage(error), error: true });
            }
          }} />}
      {creating && (!authenticatedSession || currentAccess?.canCreate) && <form className="deployment-form" onSubmit={event => void deploy(event)}>
        <h3>{editingId ? 'Edit existing site' : 'Create a Terraform deployment'}</h3>
        <label>Deployment name<input required maxLength={80} value={name} onChange={event => setName(event.target.value)} /></label>
        <label>AWS region
          <select required value={region} disabled={!!editingId} onChange={event => setRegion(event.target.value)}>
            {awsRegions.map(([code, location]) => <option key={code} value={code}>{location} ({code})</option>)}
          </select>
        </label>
        <p>Some regions must be enabled in your AWS account. CloudFront serves the site globally.</p>
        <fieldset disabled={!!editingId}>
          <legend>Choose a template</legend>
          <label className="template-choice">
            <input type="radio" name="template" checked={template === 'blank'} onChange={() => setTemplate('blank')} />
            <span><strong>Blank slate</strong><small>Start with an empty site.</small></span>
          </label>
          <label className="template-choice">
            <input type="radio" name="template" checked={template === 'business'} onChange={() => setTemplate('business')} />
            <span><strong>Business listing</strong><small>A simple menu, service list, or other offering.</small></span>
          </label>
          <label className="template-choice">
            <input type="radio" name="template" checked={template === 'storefront'} onChange={() => setTemplate('storefront')} />
            <span><strong>Storefront</strong><small>Sell products using your own Stripe Payment Links.</small></span>
          </label>
          <label className="template-choice">
            <input type="radio" name="template" checked={template === 'builder'} onChange={() => setTemplate('builder')} />
            <span><strong>Visual builder</strong><small>Drag and drop elements to design your own page.</small></span>
          </label>
        </fieldset>
        {template === 'business' && <div className="business-fields">
          <label>Business name<input required maxLength={80} value={businessName} onChange={event => setBusinessName(event.target.value)} /></label>
          <label>List title<input required maxLength={80} value={listTitle} onChange={event => setListTitle(event.target.value)} /></label>
          <label>Items, one per line<textarea maxLength={2000} rows={4} value={items} onChange={event => setItems(event.target.value)} /></label>
        </div>}
        {usesProducts && <div className="storefront-fields">
          <label>Store name<input required maxLength={80} value={businessName} onChange={event => setBusinessName(event.target.value)} /></label>
          <p>Create a one-time Payment Link for each product in <a className="app-inline-link" href="https://dashboard.stripe.com/payment_links" target="_blank" rel="noreferrer">your Stripe account</a>,
            then paste it below. Sales go to that Stripe account, not to Roolinx subscription billing.
            Match the displayed price to the link. Configure shipping, taxes, receipts and inventory limits in Stripe; fulfill orders and manage refunds there.
            Test links do not collect real money; use live links only when your seller account is ready.</p>
          {products.map((product, index) => <fieldset className="product-editor" key={product.id} disabled={submitting}>
            <legend>Product {index + 1}</legend>
            <label>Product {index + 1} name<input required maxLength={80} value={product.name} onChange={event => updateProduct(product.id, 'name', event.target.value)} /></label>
            <label>Product {index + 1} description<textarea maxLength={500} rows={3} value={product.description} onChange={event => updateProduct(product.id, 'description', event.target.value)} /></label>
            <label>Product {index + 1} price (USD)<input required inputMode="decimal" placeholder="19.99" maxLength={9} pattern="[0-9]{1,6}([.][0-9]{1,2})?" value={product.price} onChange={event => updateProduct(product.id, 'price', event.target.value)} /></label>
            <label>Product {index + 1} Stripe Payment Link<input required type="url" maxLength={200} placeholder="https://buy.stripe.com/..." value={product.paymentLink} onChange={event => updateProduct(product.id, 'paymentLink', event.target.value)} /></label>
            {product.paymentLink.trim().startsWith('https://buy.stripe.com/test_') && <small>Test checkout - no real charge</small>}
            <button type="button" className="secondary" disabled={products.length === 1} onClick={() => setProducts(previous => previous.filter(item => item.id !== product.id))}>Remove product {index + 1}</button>
          </fieldset>)}
          <button type="button" className="secondary" disabled={submitting || products.length >= 20} onClick={() => {
            const product = newProduct(nextProductId.current++);
            setProducts(previous => [...previous, product]);
          }}>Add product</button>
        </div>}
        <fieldset>
          <legend>Choose a site style</legend>
          <div className="site-style-options">
            {siteStyles.map(style => <label key={style.id} className={`site-style-choice${siteStyle === style.id ? ' is-selected' : ''}`}>
              <span className={`site-style-swatch generated-site site-style-${style.id}`} aria-hidden="true">
                <span className="swatch-title">Your site</span>
                <span className="swatch-card"><span /><span /></span>
              </span>
              <span className="site-style-choice-heading">
                <input type="radio" name="siteStyle" checked={siteStyle === style.id} disabled={submitting} onChange={() => setSiteStyle(style.id)} />
                <strong>{style.name}</strong>
              </span>
              <small>{style.description}</small>
            </label>)}
          </div>
        </fieldset>
        {template === 'builder' && <div className="builder-draft-actions">
          <button type="button" className="secondary" disabled={draftBusy || submitting} onClick={() => void draftAction('save')}>Save draft</button>
          <button type="button" className="secondary" disabled={draftBusy || submitting} onClick={() => void draftAction('load')}>Load draft</button>
          <button type="button" className="secondary" disabled={draftBusy || submitting} onClick={() => void draftAction('delete')}>Delete saved draft</button>
          <p>One private draft per account and organization. Saving is explicit; unsaved changes are lost on reload.</p>
        </div>}
        {template === 'builder' && <section className="builder-share-preview" aria-label="Share draft preview">
          <h4>Share draft preview</h4>
          <p>Anyone with the link can view a read-only snapshot of your current edits for 24 hours. Creating another link replaces the previous one. This does not save or publish your draft.</p>
          <p>Use a client review link to let anyone holding it comment, approve the snapshot, and download an editable copy. Only share it directly with your client. This never grants access to the live site or its billing.</p>
          {dynamic && <p>Client review copies do not support connected data. Save a private draft instead.</p>}
          <div className="builder-draft-actions">
            <button type="button" className="secondary" disabled={draftBusy || submitting || !blocks.length}
              onClick={() => void previewAction('create')}>Create preview link</button>
            <button type="button" className="secondary" disabled={draftBusy || submitting || !blocks.length || !!dynamic}
              onClick={() => void previewAction('review')}>Create client review link</button>
            <button type="button" className="secondary" disabled={draftBusy || submitting}
              onClick={() => void previewAction('revoke')}>Revoke preview link</button>
          </div>
          {draftPreview && <div className="launch-link-row">
            <label>Shareable preview URL<input readOnly value={draftPreview.url} onFocus={event => event.currentTarget.select()} /></label>
            <button type="button" className="secondary" disabled={draftBusy} onClick={() => void copyDraftPreview(draftPreview.url)}>Copy preview link</button>
            <a className="app-action-link" href={draftPreview.url} target="_blank" rel="noreferrer">Open draft preview</a>
            <small>Expires <time dateTime={draftPreview.expiresAt}>{new Date(draftPreview.expiresAt).toLocaleString()}</time></small>
          </div>}
          {authenticatedSession && <ClientReview key={`${authenticatedSession.actorId}:${reviewRevision}`} session={authenticatedSession} disabled={draftBusy || submitting} />}
        </section>}
        {template === 'builder' && <>
          {!currentAccess?.dynamicEnabled && <p className="deployment-notice">Dynamic apps require the operator to configure the managed data and visitor identity services. Static pages and drafts remain available.</p>}
          {currentAccess?.dynamicEnabled && !currentAccess.canUseDynamic && <p className="deployment-notice">Dynamic apps are not currently available for publishing. Contact your administrator.</p>}
          <DynamicEditor key={`${editingId ?? 'new-design'}-${editorRevision}`} value={dynamic} onChange={setDynamic} disabled={submitting || draftBusy || !currentAccess?.canUseDynamic} editing={!!editingId} />
        </>}
        {template === 'builder' ? <SiteEditor key={`${editingId ?? 'new-design'}-${editorRevision}`} blocks={blocks} onChange={setBlocks} style={siteStyle} disabled={submitting || draftBusy} catalog={catalogPreview} dynamic={dynamic} /> : <div className="site-preview-block">
          <h4>Site preview</h4>
          <div className={`site-preview generated-site site-style-${siteStyle}`} role="region" aria-label="Site preview">
            <div className="site-content">
              <h4 className="site-title">{template !== 'blank' ? businessName.trim() || (template === 'storefront' ? 'Your store' : 'Your business') : name.trim() || 'Your site'}</h4>
              {template === 'storefront' ? catalogPreview : <>
                <h5 className="site-list-title">{template === 'business' ? listTitle.trim() || 'Your offerings' : 'Your next big idea'}</h5>
                <ul>{(template === 'business' && previewItems.length ? previewItems : ['Your first offering', 'Something your customers will love']).map((item, index) =>
                  <li key={index}>{item}</li>)}</ul>
              </>}
            </div>
          </div>
          <p className="site-preview-note">{template === 'blank'
            ? 'Sample content previews the style only. Your blank site stays empty.'
            : template === 'storefront' ? "Buy buttons are disabled in this preview. Your deployed site opens each product's Stripe checkout."
            : 'Your business details update this preview. Empty lists show sample items here only.'}</p>
        </div>}
        {!editingId && <section className="publish-checklist" aria-label="First publish overview">
          <h4>Before your first publish</h4>
          <ol>
            <li><strong>Confirm the destination:</strong> {awsRegions.find(([code]) => code === region)?.[1]} ({region}). Publishing creates a public static site on AWS S3 and CloudFront in the configured AWS account.</li>
            <li><strong>Review charges:</strong> {currentAccess?.billingModel === 'site-features'
              ? 'Your Roolinx package price is shown below.' : 'If your Roolinx account requires a subscription, Stripe shows the configured price before you pay.'}
              {' AWS bills separately for its resources, which may incur charges until deleted. No AWS cost estimate is included.'}</li>
            <li><strong>Check the result:</strong> Open your CloudFront URL when the deployment is ready. Use the First publish guide to verify the public page and forms. A custom domain is optional; where enabled, the domain setup shows DNS and HTTPS status.</li>
          </ol>
        </section>}
        <p className="deployment-notice">Anyone with the site URL can access it; it is not Tailscale-private.
          Business listings are static lists; storefronts link to seller-owned Stripe checkout.
          Roolinx does not store card details or process storefront orders.</p>
        {currentAccess?.billingModel === 'site-features' && authenticatedSession && <SiteBilling
          key={`${authenticatedSession.actorId}-${editingId ?? 'new'}`}
          session={authenticatedSession} siteId={editingId ?? billingSiteId}
          contact={template === 'builder' && blocks.some(block => block.type === 'contact')}
          waitlist={template === 'builder' && blocks.some(block => block.type === 'waitlist')}
          catalog={usesProducts} canPurchase={currentAccess.role === 'customer_admin'}
          onSiteId={setBillingSiteId} />}
        <PublishChecklist pageTitle={template === 'business' || template === 'storefront' ? businessName : name}
          blocks={template === 'builder' ? blocks : []}
          paymentLinks={usesProducts ? products.map(product => product.paymentLink.trim()) : []}
          emptyContent={template === 'blank' ? 'This template publishes an empty page.'
            : template === 'business' && !previewItems.length ? 'Add items if you want visitors to see a list of offerings.'
              : template === 'builder' && !blocks.length ? 'Add at least one element.' : ''} />
        <div className="form-actions"><button className="primary" type="submit" disabled={submitting || draftBusy || !authenticatedSession}>{submitting ? 'Starting...' : editingId ? 'Publish changes' : 'Deploy site'}</button>
          <button type="button" className="secondary" disabled={submitting} onClick={() => { setCreating(false); setMessage(null); newDeploymentButton.current?.focus(); }}>Cancel</button></div>
        {message && <p role={message.error ? 'alert' : 'status'}>{message.text}</p>}
      </form>}
    </section>}
    {authenticatedSession && <WorkspaceFeedback key={authenticatedSession.actorId} session={authenticatedSession} canReview={accountAccess?.role === 'platform_owner'} canEmail={accountAccess?.canEmailFeedback === true} />}
  </main>;
}
