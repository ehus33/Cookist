import { useEffect, useRef, useState } from 'react';
import { editor, Uri } from 'monaco-editor/editor/editor.api.js';
import 'monaco-editor/languages/definitions/css/register.js';
import 'monaco-editor/languages/definitions/typescript/register.js';
import EditorWorker from 'monaco-editor/editor/editor.worker.js?worker';
import { errorMessage } from '../../shared/api';
import { compileReactSite, reactPreviewHTML } from './reactSite';
import type { ReactSite } from './reactSite';
import './reactSiteEditor.css';

export default function ReactSiteEditor({ site, onChange, disabled }: {
  site: ReactSite;
  onChange: (site: ReactSite) => void;
  disabled: boolean;
}) {
  const [file, setFile] = useState<'source' | 'css'>('source');
  const [preview, setPreview] = useState<{ html: string; source: string; css: string }>();
  const [error, setError] = useState('');
  const [building, setBuilding] = useState(false);
  const container = useRef<HTMLDivElement>(null);
  const editorRef = useRef<editor.IStandaloneCodeEditor | null>(null);
  const current = useRef({ site, onChange, disabled });
  const request = useRef(0);
  current.current = { site, onChange, disabled };

  useEffect(() => {
    const node = container.current;
    if (!node) return;
    globalThis.MonacoEnvironment = { getWorker: () => new EditorWorker() };
    const model = editor.createModel(current.current.site[file], file === 'source' ? 'typescript' : 'css',
      Uri.parse(`inmemory://cookist/${file === 'source' ? 'App.tsx' : 'styles.css'}`));
    const instance = editor.create(node, {
      model, automaticLayout: true, minimap: { enabled: false }, tabSize: 2,
      readOnly: current.current.disabled, ariaLabel: file === 'source' ? 'App.tsx editor' : 'styles.css editor',
      accessibilitySupport: 'auto', wordWrap: 'on', theme: 'vs-dark',
    });
    editorRef.current = instance;
    const change = model.onDidChangeContent(() => {
      const { site: previous, onChange: update } = current.current;
      const next = { ...previous, [file]: model.getValue() };
      current.current.site = next;
      update(next);
    });
    return () => { change.dispose(); instance.dispose(); model.dispose(); editorRef.current = null; };
  }, [file]);
  useEffect(() => { editorRef.current?.updateOptions({ readOnly: disabled }); }, [disabled]);
  useEffect(() => () => { request.current++; }, []);

  async function buildPreview() {
    const version = ++request.current;
    setBuilding(true);
    setError('');
    setPreview(undefined);
    try {
      const script = await compileReactSite(site);
      if (version === request.current) setPreview({ html: reactPreviewHTML(script), source: site.source, css: site.css });
    } catch (failure) {
      if (version === request.current) setError(errorMessage(failure));
    } finally {
      if (version === request.current) setBuilding(false);
    }
  }

  return <section className="react-site-editor" aria-label="React code editor">
    <div className="builder-draft-actions" role="group" aria-label="React files">
      <button type="button" className="secondary" aria-pressed={file === 'source'} onClick={() => setFile('source')}>App.tsx</button>
      <button type="button" className="secondary" aria-pressed={file === 'css'} onClick={() => setFile('css')}>styles.css</button>
    </div>
    <div className="react-site-code" ref={container} />
    <div className="builder-draft-actions">
      <button type="button" className="secondary" disabled={disabled || building} onClick={() => void buildPreview()}>{building ? 'Building preview...' : 'Run React preview'}</button>
      {preview && <button type="button" className="secondary" onClick={() => setPreview(undefined)}>Stop preview</button>}
    </div>
    {error && <p role="alert">{error}</p>}
    {preview && <>
      {(preview.source !== site.source || preview.css !== site.css) && <p role="status">Code changed. Run the preview again to see your edits.</p>}
      <iframe title="React site preview" sandbox="allow-scripts" referrerPolicy="no-referrer" srcDoc={preview.html} />
    </>}
  </section>;
}
