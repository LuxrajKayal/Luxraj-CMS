import { parse } from 'parse5';
import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import { identification, prepareBoilerplate } from './boilerplate';

export const managedAttributes = ['data-cms-website', 'data-cms-seo-type', 'data-cms-seo', 'data-cms-page-id', 'data-cms-ad'] as const;
export type Classification = { category: string; pageType: string };
export type BoilerplateSettings = { exclude: string[]; files: Record<string, Classification> };
export type Inspection = { values: Record<string, string>; duplicates: string[]; invalid?: string };
export type Status = 'No Boilerplate' | 'Partial' | 'Mismatch' | 'Partial + Mismatch' | 'Available' | 'Unmapped' | 'Invalid / Unreadable';
const html = /\.html?$/i;
const object = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const validPath = (p: string) => filePath(p.split('/')) && !p.includes('*') && !p.includes('?');

export function readBoilerplateSettings(source: string): BoilerplateSettings {
  const data: unknown = JSON.parse(source.replace(/^\uFEFF/, ''));
  if (!object(data) || !Array.isArray(data.exclude) || !object(data.files)) throw new Error('Settings must contain an exclude array and a files object.');
  const exclude = data.exclude.map((rule: unknown) => {
    if (typeof rule !== 'string' || !validPath(rule.endsWith('/**') ? rule.slice(0, -3) : rule) ||
      (!rule.endsWith('/**') && !html.test(rule))) throw new Error('Invalid exclusion rule: ' + String(rule));
    return rule;
  });
  const files: Record<string, Classification> = Object.create(null);
  for (const [path, value] of Object.entries(data.files)) {
    if (!validPath(path) || !html.test(path) || !object(value) || typeof value.category !== 'string' ||
      typeof value.pageType !== 'string' || !identification(value.category, value.pageType)) {
      throw new Error('Invalid classification mapping: ' + path);
    }
    files[path] = { category: value.category, pageType: value.pageType };
  }
  return { exclude, files };
}

export function isExcluded(path: string, rules: string[]) {
  return rules.some(rule => rule.endsWith('/**') ? path.startsWith(rule.slice(0, -2)) : path === rule);
}

export function inspectBoilerplate(source: string): Inspection {
  const values: Record<string, string> = {};
  const duplicates: string[] = [];
  try {
    // The same safety checks as actual injection; no implicit HTML roots or fragments.
    prepareBoilerplate(source, {});
    const clean = source.replace(/^\uFEFF/, '');
    const root = parse(clean, { sourceCodeLocationInfo: true }).childNodes.find(node => 'tagName' in node && node.tagName === 'html');
    const location = root && 'attrs' in root ? root.sourceCodeLocation?.startTag : undefined;
    if (!location) throw new Error('No explicit opening HTML tag.');
    const raw = clean.slice(location.startOffset, location.endOffset);
    // Parse only the explicit start tag so parser recovery cannot merge markers from later tags.
    const tag = parse(raw + '</html>').childNodes.find(node => 'tagName' in node && node.tagName === 'html');
    if (!tag || !('attrs' in tag)) throw new Error('Invalid opening HTML tag.');
    const token = /([\t\n\f\r ]+)([^\t\n\f\r "'<>/=]+)(?:[\t\n\f\r ]*=[\t\n\f\r ]*(?:"[^"]*"|'[^']*'|[^\t\n\f\r "'=<>]+))?/y;
    const seen = new Set<string>();
    let offset = 5;
    while (!/^[\t\n\f\r ]*>$/.test(raw.slice(offset))) {
      token.lastIndex = offset;
      const match = token.exec(raw);
      if (!match) throw new Error('Unsafe opening HTML tag.');
      offset = token.lastIndex;
      const name = match[2].toLowerCase();
      if (!managedAttributes.some(attr => attr === name)) continue;
      if (seen.has(name) && !duplicates.includes(name)) duplicates.push(name);
      seen.add(name);
      values[name] = tag.attrs.find(attr => attr.name === name)?.value ?? '';
    }
    return { values, duplicates };
  } catch (error) { return { values, duplicates, invalid: error instanceof Error ? error.message : 'Invalid HTML.' }; }
}

export function boilerplateStatus(inspection: Inspection, classification?: Classification): Status {
  if (inspection.invalid) return 'Invalid / Unreadable';
  const expected = classification && identification(classification.category, classification.pageType);
  if (!expected) return 'Unmapped';
  const present = managedAttributes.filter(name => Object.hasOwn(inspection.values, name));
  if (!present.length) return 'No Boilerplate';
  const partial = present.length !== managedAttributes.length;
  const mismatch = inspection.duplicates.length > 0 || present.some(name => inspection.values[name] !== expected[name]);
  return partial ? mismatch ? 'Partial + Mismatch' : 'Partial' : mismatch ? 'Mismatch' : 'Available';
}
