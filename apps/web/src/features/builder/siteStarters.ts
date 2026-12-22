import { isPageBlock, type PageBlock } from './pageBlocks';

export const demoPath = '/demo';
export const demoDraftKey = 'roolinx.sample-draft.v1';
export const demoHandoffKey = 'roolinx.sample-handoff.v1';
const styles = ['classic', 'modern', 'warm', 'bold'] as const;
export type SiteStyle = typeof styles[number];
export type PortableDesign = { name: string; style: SiteStyle; blocks: PageBlock[] };

export function isSiteStyle(value: unknown): value is SiteStyle {
  return styles.some(style => style === value);
}

export function readPortableDesign(json: string): PortableDesign {
  const design: unknown = JSON.parse(json);
  if (!design || typeof design !== 'object' || !('name' in design) ||
    typeof design.name !== 'string' || design.name.length > 80 ||
    !('style' in design) || !isSiteStyle(design.style) || !('blocks' in design) ||
    !Array.isArray(design.blocks) || design.blocks.length > 40 || !design.blocks.every(isPageBlock) ||
    new Set(design.blocks.map(block => block.id)).size !== design.blocks.length) {
    throw new Error('This file does not contain a valid Roolinx design.');
  }
  if (design.blocks.some(block => ['data-list', 'data-form', 'member-account'].includes(block.type))) {
    throw new Error('Editable copies do not support connected data. Load the private draft instead.');
  }
  return {
    name: design.name, style: design.style,
    blocks: design.blocks.map(({ id, type, text, url, alt, align, size, beside }) =>
      ({ id, type, text, url, alt, align, size, ...(beside ? { beside } : {}) })),
  };
}

function starter(name: string, style: SiteStyle, content: [PageBlock['type'], string][]): PortableDesign {
  return {
    name, style, blocks: content.map(([type, text], index) => ({
      id: `starter-${index + 1}`, type, text, url: '', alt: '', align: 'left', size: index ? 'medium' : 'large',
    })),
  };
}

export const siteStarters = [
  { id: 'restaurant', label: 'Restaurant', design: starter('Juniper Table', 'warm', [
    ['heading', 'Juniper Table'],
    ['text', 'A neighborhood kitchen serving seasonal plates and fresh-baked bread.'],
    ['heading', 'Sample menu'],
    ['text', 'Roasted squash toast | Lemon herb chicken | Chocolate olive oil cake'],
    ['heading', 'Hours'],
    ['text', 'Tuesday–Friday, 5–9 p.m. | Saturday–Sunday, noon–9 p.m.'],
  ]) },
  { id: 'contractor', label: 'Contractor', design: starter('Northline Home Works', 'modern', [
    ['heading', 'Northline Home Works'],
    ['text', 'Repairs and renovations for homes in your neighborhood.'],
    ['heading', 'Services'],
    ['text', 'Kitchen updates | Finish carpentry | Deck repairs'],
    ['contact', 'Request a quote'],
  ]) },
] as const;
