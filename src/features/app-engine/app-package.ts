import { parse, type DefaultTreeAdapterMap } from 'parse5';
import { decodeBytes } from '../../../supabase/functions/_shared/file-bytes';
import type { NativeBundle } from '../../../supabase/functions/_shared/native-app-contracts';

type Node = DefaultTreeAdapterMap['node'];
type Edit = { start: number; end: number; value: string };

export function prepareAppDocument(bundle: NativeBundle): string {
  const entry = bundle.files.find(file => file.kind === 'html');
  if (!entry) throw new Error('Application HTML is missing.');
  const source = new TextDecoder('utf-8', { fatal: true }).decode(decodeBytes(entry.contents));
  const assets = bundle.files.filter(file => file.kind === 'css' || file.kind === 'js');
  if (!assets.length) return source;
  const parsed = parse(source, { sourceCodeLocationInfo: true });
  const edits: Edit[] = [];
  const used = new Set<string>();
  let headEnd = -1, bodyEnd = -1;
  function match(reference: string, kind: 'css' | 'js') {
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/|#)/i.test(reference)) return;
    let name: string;
    try { name = decodeURIComponent(reference.split(/[?#]/)[0].replace(/^\.\//, '')); } catch { return; }
    return assets.find(file => file.kind === kind && file.name === name);
  }
  function url(file: typeof assets[number]) {
    return 'data:' + (file.kind === 'css' ? 'text/css' : 'text/javascript') + ';charset=utf-8;base64,' + file.contents;
  }
  function visit(node: Node) {
    if ('tagName' in node) {
      const loc = node.sourceCodeLocation;
      if (node.tagName === 'head' && loc?.endTag) headEnd = loc.endTag.startOffset;
      if (node.tagName === 'body' && loc?.endTag) bodyEnd = loc.endTag.startOffset;
      const attrs = new Map(node.attrs.map(attr => [attr.name, attr.value]));
      const key = node.tagName === 'script' ? 'src' : node.tagName === 'link' && attrs.get('rel')?.toLowerCase().split(/\s+/).includes('stylesheet') ? 'href' : undefined;
      if (key && attrs.has(key)) {
        const file = match(attrs.get(key)!, key === 'src' ? 'js' : 'css');
        const position = loc?.attrs?.[key];
        if (file && position) {
          edits.push({ start: position.startOffset, end: position.endOffset, value: key + '="' + url(file) + '"' });
          used.add(file.name);
        }
      }
    }
    if ('childNodes' in node) node.childNodes.forEach(visit);
  }
  visit(parsed);
  // Preserve the existing optional-dependency convention when HTML contains no reference.
  for (const file of assets) if (!used.has(file.name)) {
    const offset = file.kind === 'css' ? (headEnd >= 0 ? headEnd : (/<\!doctype[^>]*>/i.exec(source)?.[0].length ?? 0)) : (bodyEnd >= 0 ? bodyEnd : source.length);
    const tag = file.kind === 'css' ? '<link rel="stylesheet" href="' + url(file) + '">' : '<script src="' + url(file) + '"></script>';
    edits.push({ start: offset, end: offset, value: tag });
  }
  let result = source;
  for (const edit of edits.sort((a, b) => b.start - a.start)) result = result.slice(0, edit.start) + edit.value + result.slice(edit.end);
  return result;
}
