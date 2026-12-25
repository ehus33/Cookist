import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { api, errorMessage } from '../../shared/api';
import type { Session } from '../../shared/types';
import { companyAgentHostingPath, companyBundle, companyPackages, isCompanyPackage, type CompanyPackage } from './companyPackages';
import { parseResult, type CompanyResult } from './companyAgentResults';

type CanvasNode<Draft> = {
  id: string; parentId: string; prompt: string; package: CompanyPackage;
  status: 'queued' | 'running' | 'completed' | 'failed'; error?: string;
  x: number; y: number; result?: CompanyResult<Draft>;
};
type Canvas<Draft> = { version: 1; nodes: CanvasNode<Draft>[]; purchasesAvailable: boolean; purchasedPackages: CompanyPackage[] };

function parseCanvas<Draft>(value: unknown, isDraft: (value: unknown) => value is Draft): Canvas<Draft> {
  const invalid = () => new Error('The server returned an invalid company canvas.');
  if (!value || typeof value !== 'object' || !('version' in value) || value.version !== 1 ||
      !('purchasesAvailable' in value) || typeof value.purchasesAvailable !== 'boolean' ||
      !('purchasedPackages' in value) || !Array.isArray(value.purchasedPackages) || !value.purchasedPackages.every(isCompanyPackage) ||
      !('nodes' in value) || !Array.isArray(value.nodes) || value.nodes.length > 60) throw invalid();
  const nodes = value.nodes.map((item: unknown): CanvasNode<Draft> => {
    if (!item || typeof item !== 'object' || !('id' in item) || typeof item.id !== 'string' || !item.id ||
        !('parentId' in item) || typeof item.parentId !== 'string' ||
        !('prompt' in item) || typeof item.prompt !== 'string' ||
        !('package' in item) || !isCompanyPackage(item.package) ||
        !('status' in item) || (item.status !== 'queued' && item.status !== 'running' && item.status !== 'completed' && item.status !== 'failed') ||
        !('x' in item) || typeof item.x !== 'number' || !Number.isInteger(item.x) || item.x < 0 || item.x > 12000 ||
        !('y' in item) || typeof item.y !== 'number' || !Number.isInteger(item.y) || item.y < 0 || item.y > 12000) throw invalid();
    const node: CanvasNode<Draft> = { id: item.id, parentId: item.parentId, prompt: item.prompt,
      package: item.package, status: item.status, x: item.x, y: item.y };
    if ('error' in item && typeof item.error === 'string') node.error = item.error;
    if (item.status === 'completed') {
      if (!('result' in item)) throw invalid();
      node.result = parseResult(item.result, isDraft);
      if (node.result.package !== node.package) throw invalid();
    }
    return node;
  });
  if (new Set(nodes.map(node => node.id)).size !== nodes.length ||
      nodes.some(node => node.parentId && !nodes.some(parent => parent.id === node.parentId))) throw invalid();
  const purchasedPackages: CompanyPackage[] = value.purchasedPackages;
  if ((!value.purchasesAvailable && (nodes.length || purchasedPackages.length)) ||
      nodes.some(node => !purchasedPackages.includes(node.package))) throw invalid();
  return { version: 1, nodes, purchasesAvailable: value.purchasesAvailable, purchasedPackages };
}

export function CompanyCanvas<Draft>({ session, path, isDraft, canApply, onApply, runtimePreview }: {
  session: Session; path: string; isDraft: (value: unknown) => value is Draft;
  canApply?: boolean; onApply?: (draft: Draft) => void; runtimePreview?: (draft: Draft) => ReactNode;
}) {
  const [canvas, setCanvas] = useState<Canvas<Draft>>();
  const [selected, setSelected] = useState('');
  const [prompt, setPrompt] = useState('');
  const [agent, setAgent] = useState<CompanyPackage>(companyBundle);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [reload, setReload] = useState(0);
  const active = useRef<AbortController | null>(null);
  const currentSession = useRef(session);
  const draftGuard = useRef(isDraft);
  const sequence = useRef(0);
  const drag = useRef<{ id: string; x: number; y: number; left: number; top: number } | null>(null);
  currentSession.current = session;
  draftGuard.current = isDraft;
  const selectedNode = canvas?.nodes.find(node => node.id === selected);
  const running = !!canvas?.nodes.some(node => node.status === 'queued' || node.status === 'running');
  const tooLong = new TextEncoder().encode(prompt.trim()).length > 1200;

  async function request(options?: { method?: string; body?: object }) {
    const signal = active.current?.signal;
    if (!signal || signal.aborted) return;
    const order = ++sequence.current;
    try {
      const value = await api<unknown>(path, currentSession.current, { ...options, signal });
      if (signal.aborted || order !== sequence.current) return;
      if (options?.method === 'DELETE') {
        if (value !== null) throw new Error('The server did not confirm that the canvas was cleared.');
        setCanvas(previous => previous && { ...previous, nodes: [] });
        setSelected('');
        setConfirmClear(false);
      } else {
        setCanvas(parseCanvas(value, draftGuard.current));
      }
      setError('');
    } catch (cause) {
      if (!signal.aborted && order === sequence.current) setError(errorMessage(cause));
      throw cause;
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    active.current = controller;
    setCanvas(undefined);
    setSelected('');
    setError('');
    setBusy(false);
    void request().catch(() => {});
    return () => controller.abort();
  }, [path, session.actorId, reload]);

  useEffect(() => {
    if (!running || busy) return;
    let stopped = false;
    let timer: number;
    const poll = () => {
      timer = window.setTimeout(() => {
        void request().catch(() => {}).finally(() => { if (!stopped) poll(); });
      }, 2000);
    };
    poll();
    return () => { stopped = true; window.clearTimeout(timer); };
  }, [running, busy]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !availableAgent || !prompt.trim() || tooLong || (selectedNode && selectedNode.status !== 'completed')) return;
    setBusy(true);
    try {
      await request({ method: 'POST', body: { parentId: selectedNode?.id ?? '', prompt: prompt.trim(),
        package: selectedNode?.package ?? availableAgent } });
      setPrompt('');
    } catch {
      // The request reports its error above.
    } finally { setBusy(false); }
  }

  async function move(node: CanvasNode<Draft>, x: number, y: number) {
    if (busy) return;
    setBusy(true);
    try {
      await request({ method: 'PATCH', body: { id: node.id, x: Math.max(0, Math.min(12000, Math.round(x))),
        y: Math.max(0, Math.min(12000, Math.round(y))) } });
    } catch {
      // The request reports its error above.
    } finally { setBusy(false); }
  }

  async function clear() {
    if (busy || running) return;
    setBusy(true);
    try { await request({ method: 'DELETE' }); } catch {
      // The request reports its error above.
    } finally { setBusy(false); }
  }

  const availableAgent = canvas?.purchasedPackages.includes(agent) ? agent : canvas?.purchasedPackages[0];
  const width = Math.max(700, ...(canvas?.nodes.map(node => node.x + 340) ?? []));
  const height = Math.max(240, ...(canvas?.nodes.map(node => node.y + 200) ?? []));
  return <section className="company-canvas" aria-label="Branching agent canvas">
    <h3>Branching agent canvas</h3>
    <p>Each branch uses its own ancestor history. Runs queue on the local runtime and continue if you leave this page.</p>
    {error && <p role="alert">{error}</p>}
    {!canvas ? <button type="button" className="secondary" onClick={() => setReload(value => value + 1)}>Reload canvas</button>
      : !canvas.purchasesAvailable ? <p role="status">Purchased agents will appear here. Agent purchases are not available yet.
        Existing canvas history has not been deleted.</p>
      : !canvas.purchasedPackages.length ? <p role="status"><span>You have no purchased agents yet.</span> <a href={companyAgentHostingPath}>Open the agent library</a>.</p> : <>
      <div className="company-canvas-viewport">
        <div className="company-canvas-board" style={{ width, height }}>
          <svg width={width} height={height} aria-hidden="true">
            {canvas.nodes.map(node => {
              const parent = canvas.nodes.find(candidate => candidate.id === node.parentId);
              return parent && <line key={node.id} x1={parent.x + 300} y1={parent.y + 45} x2={node.x} y2={node.y + 45} />;
            })}
          </svg>
          {canvas.nodes.map(node => <article key={node.id} className="company-canvas-node"
            style={{ left: node.x, top: node.y }} aria-label={`${companyPackages[node.package].name}: ${node.status}`}>
            <div className="company-canvas-handle" draggable={!busy}
              onDragStart={event => {
                drag.current = { id: node.id, x: event.clientX, y: event.clientY, left: node.x, top: node.y };
                event.dataTransfer.setData('text/plain', node.id);
              }}
              onDragEnd={event => {
                const start = drag.current;
                drag.current = null;
                if (start?.id === node.id && (event.clientX || event.clientY))
                  void move(node, start.left + event.clientX - start.x, start.top + event.clientY - start.y);
              }}>Drag to move</div>
            <button type="button" className="company-canvas-select" aria-pressed={selected === node.id}
              onClick={() => setSelected(node.id)}>
              <strong>{companyPackages[node.package].name}</strong>
              <span>{node.prompt}</span>
              <span>Status: {node.status}</span>
            </button>
            <div className="company-canvas-move" aria-label="Move node">
              <button type="button" disabled={busy} aria-label="Move left" onClick={() => void move(node, node.x - 40, node.y)}>←</button>
              <button type="button" disabled={busy} aria-label="Move right" onClick={() => void move(node, node.x + 40, node.y)}>→</button>
              <button type="button" disabled={busy} aria-label="Move up" onClick={() => void move(node, node.x, node.y - 40)}>↑</button>
              <button type="button" disabled={busy} aria-label="Move down" onClick={() => void move(node, node.x, node.y + 40)}>↓</button>
            </div>
          </article>)}
        </div>
      </div>
      <div className="company-canvas-actions">
        <button type="button" className="secondary" onClick={() => setSelected('')}>Start a new brief</button>
        {!confirmClear ? <button type="button" className="secondary" disabled={busy || running || !canvas.nodes.length}
          onClick={() => setConfirmClear(true)}>Clear canvas</button> : <>
          <span>Delete visible canvas branches? Hidden history is preserved.</span>
          <button type="button" disabled={busy || running} onClick={() => void clear()}>Confirm clear canvas</button>
          <button type="button" className="secondary" onClick={() => setConfirmClear(false)}>Cancel</button>
        </>}
      </div>
      {selectedNode && <section className="company-agent-result">
        <h4>Selected branch</h4>
        <p>{selectedNode.prompt}</p>
        <p role="status">Status: {selectedNode.status}</p>
        {selectedNode.error && <p role="alert">{selectedNode.error}</p>}
        {selectedNode.result?.positioning && <p>{selectedNode.result.positioning}</p>}
        {selectedNode.result?.plan && <ol>{selectedNode.result.plan.map((step, index) => <li key={index}>{step}</li>)}</ol>}
        {selectedNode.result?.draft !== undefined && (runtimePreview ? runtimePreview(selectedNode.result.draft) :
          onApply && <div>
            <button type="button" className="secondary" disabled={!canApply}
              onClick={() => { if (selectedNode.result?.draft !== undefined) onApply(selectedNode.result.draft); }}>
              Open draft in visual builder
            </button>
            {!canApply && <p>Finish or cancel the open editor before opening an AI draft.</p>}
          </div>)}
      </section>}
      <form className="company-agent-form" onSubmit={event => void submit(event)}>
        {!selectedNode && <label>Choose an agent or workflow <select value={availableAgent} disabled={busy}
          onChange={event => { if (isCompanyPackage(event.target.value)) setAgent(event.target.value); }}>
          {canvas.purchasedPackages.map(id => <option key={id} value={id}>{companyPackages[id].name}</option>)}
        </select></label>}
        <label>{selectedNode ? 'Branch revision' : 'New company brief'}
          <textarea value={prompt} onChange={event => setPrompt(event.target.value)}
            disabled={busy || (!!selectedNode && selectedNode.status !== 'completed')} />
        </label>
        {tooLong && <p role="alert">Keep your brief or revision within 1,200 UTF-8 bytes.</p>}
        <button type="submit" disabled={busy || !prompt.trim() || tooLong || (!!selectedNode && selectedNode.status !== 'completed')}>
          {selectedNode ? 'Create branch' : 'Run new brief'}
        </button>
      </form>
    </>}
  </section>;
}
