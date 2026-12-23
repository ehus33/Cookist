import { expect, it } from 'vitest';
import { compileReactSite, createReactSite, reactPreviewHTML } from './reactSite';

it('compiles paired visual content and stylesheet without interpolating editable text into HTML', async () => {
  const text = '</script><img src=x> café {hello}';
  const site = createReactSite('Test', [
    { id: 'intro', type: 'heading', text, url: '', alt: '', align: 'left', size: 'medium' },
    { id: 'link', type: 'button', text: 'Visit', url: 'https://example.com', alt: '', align: 'right', size: 'large', beside: true },
  ], 'warm');
  site.css += '\n/* </style> */';
  const script = await compileReactSite(site);
  const code = new TextDecoder().decode(Uint8Array.from(atob(script), char => char.charCodeAt(0)));
  expect(code).toContain(text);
  expect(code).toContain('page-row page-row-pair');
  expect(code).toContain('site-style-warm');
  const html = reactPreviewHTML(script);
  expect(html).not.toContain(text);
  expect(html.match(/<\/script>/g)).toHaveLength(1);
});

it('rejects bad syntax, missing default exports, unsupported imports and oversized UTF-8 source', async () => {
  const site = { enabled: true, css: '' };
  await expect(compileReactSite({ ...site, source: 'export default () => <h1>' })).rejects.toThrow();
  await expect(compileReactSite({ ...site, source: 'function App() { return null }' })).rejects.toThrow('default-export');
  await expect(compileReactSite({ ...site, source: "import 'other'; export default () => null" })).rejects.toThrow('Only imports from react');
  await expect(compileReactSite({ ...site, source: 'é'.repeat(16385) })).rejects.toThrow('32 KiB');
});
