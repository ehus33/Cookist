import { blockRows, isSafeWebURL } from './pageBlocks';
import type { PageBlock } from './pageBlocks';
import type { SiteStyle } from './siteStarters';
import visualStyles from '../../../../../services/gateway/assets/site_styles.css?inline';

export type ReactSite = { enabled: boolean; source: string; css: string; script?: string };

const reactSourceLimit = 32_768;
const reactScriptLimit = 360_000;
const staticTypes = new Set(['heading', 'text', 'image', 'button', 'divider', 'spacer']);

export function isReactSite(value: unknown): value is ReactSite {
  return !!value && typeof value === 'object'
    && 'enabled' in value && typeof value.enabled === 'boolean'
    && 'source' in value && typeof value.source === 'string'
    && 'css' in value && typeof value.css === 'string'
    && (!('script' in value) || typeof value.script === 'string');
}

export function canConvertToReact(blocks: PageBlock[]): boolean {
  return blocks.every(block => staticTypes.has(block.type));
}

function blockSource(block: PageBlock): string {
  const text = `{${JSON.stringify(block.text.trim())}}`;
  const url = `{${JSON.stringify(isSafeWebURL(block.url) ? block.url : '')}}`;
  switch (block.type) {
    case 'heading': return `<h2>${text}</h2>`;
    case 'text': return `<p>${text}</p>`;
    case 'image': return `<img src=${url} alt={${JSON.stringify(block.alt.trim())}} loading="lazy" referrerPolicy="no-referrer" />`;
    case 'button': return `<a className="page-button" href=${url} rel="noreferrer">${text}</a>`;
    case 'divider': return '<hr />';
    case 'spacer': return '<div className="page-spacer" aria-hidden="true" />';
    default: throw new Error('React mode supports static blocks only.');
  }
}

export function createReactSite(name: string, blocks: PageBlock[], style: SiteStyle): ReactSite {
  const rows = blockRows(blocks).map(row => [
    `      <div className="page-row${row.length > 1 ? ' page-row-pair' : ''}">`,
    ...row.map(block => `        <div className="page-block page-block-${block.type} page-align-${block.align} page-size-${block.size}">${blockSource(block)}</div>`),
    '      </div>',
  ].join('\n')).join('\n');

  return {
    enabled: true,
    source: `import React from 'react';\n\nexport default function App() {\n  return (\n    <div className="generated-site site-style-${style}">\n      <main>\n${rows ? rows.split('\n').map(line => `  ${line}`).join('\n') : `        <h1>{${JSON.stringify(name.trim() || 'Your site')}}</h1>`}\n      </main>\n    </div>\n  );\n}\n`,
    css: `body { margin: 0; }\n\n${visualStyles}`,
  };
}

export async function compileReactSite(site: ReactSite): Promise<string> {
  const encoder = new TextEncoder();
  if (!site.source.trim() || [site.source, site.css].some(text => encoder.encode(text).length > reactSourceLimit)) {
    throw new Error('Enter React source and keep App.tsx and styles.css under 32 KiB each.');
  }
  const [ts, { default: runtime }] = await Promise.all([import('typescript'), import('virtual:react-site-runtime')]);
  const { outputText, diagnostics } = ts.transpileModule(site.source, {
    fileName: 'App.tsx', reportDiagnostics: true,
    compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2020, module: ts.ModuleKind.CommonJS, esModuleInterop: true },
  });
  const error = diagnostics?.find(item => item.category === ts.DiagnosticCategory.Error);
  if (error) throw new Error(ts.flattenDiagnosticMessageText(error.messageText, '\n'));
  const file = ts.createSourceFile('App.tsx', site.source, ts.ScriptTarget.Latest, false, ts.ScriptKind.TSX);
  const isDefault = file.statements.some(statement => ts.isExportAssignment(statement) && !statement.isExportEquals
    || (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement))
      && statement.modifiers?.some(modifier => modifier.kind === ts.SyntaxKind.DefaultKeyword)
    || ts.isExportDeclaration(statement) && statement.exportClause && ts.isNamedExports(statement.exportClause)
      && statement.exportClause.elements.some(element => element.name.text === 'default'));
  if (!isDefault) throw new Error('App.tsx must default-export a React component.');
  if (file.statements.some(statement => (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement))
    && statement.moduleSpecifier && (!ts.isStringLiteral(statement.moduleSpecifier) || statement.moduleSpecifier.text !== 'react')
    || ts.isImportEqualsDeclaration(statement))) {
    throw new Error('Only imports from react are supported.');
  }
  const code = `${runtime}
const style = document.createElement('style');
style.textContent = ${JSON.stringify(site.css)};
document.head.appendChild(style);
const root = document.getElementById('root');
const showError = error => { root.textContent = 'React site error: ' + (error?.message || String(error)); };
try {
  const module = { exports: {} };
  const require = name => {
    if (name === 'react') return CookistSite.React;
    throw new Error('Only imports from react are supported.');
  };
  ((module, exports, require, React) => {
${outputText}
  })(module, module.exports, require, CookistSite.React);
  CookistSite.createRoot(root, {onUncaughtError: showError}).render(CookistSite.React.createElement(module.exports.default));
} catch (error) { showError(error); }`;
  const bytes = encoder.encode(code);
  if (Math.ceil(bytes.length / 3) * 4 > reactScriptLimit) throw new Error('The compiled React site exceeds the publish size limit.');
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export function reactPreviewHTML(script: string): string {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src data:; style-src 'unsafe-inline'; img-src https: data:; form-action 'none'; base-uri 'none'"><meta name="referrer" content="no-referrer"><title>React preview</title></head><body><div id="root"></div><script src="data:text/javascript;base64,${script}"></script></body></html>`;
}
