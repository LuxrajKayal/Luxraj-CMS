import { decodeBytes, encodeBytes, sha256 } from '../../../supabase/functions/_shared/file-bytes';
import type { NativeCalls, NativeRequest, NativeScope } from '../../../supabase/functions/_shared/native-app-contracts';
import type { FilePayload } from '../../../supabase/functions/_shared/workspace-contracts';
import { invokeWorkspace } from '../workspace/api';

export function nativeRequest<T extends NativeRequest>(body: T, signal?: AbortSignal) {
  return invokeWorkspace<NativeCalls[T['action']][1]>(body, signal);
}

const fileTypes: Record<string, string> = {
  html: 'text/html', htm: 'text/html', css: 'text/css', js: 'text/javascript', txt: 'text/plain', md: 'text/markdown',
  json: 'application/json', xml: 'application/xml', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg',
  webp: 'image/webp', svg: 'image/svg+xml', gif: 'image/gif', pdf: 'application/pdf', csv: 'text/csv',
};
export function mimeForName(name: string) { return fileTypes[name.split('.').at(-1)?.toLowerCase() ?? ''] ?? ''; }
export function acceptsType(name: string, accept: string, mime = mimeForName(name)) {
  const tokens = accept.toLowerCase().split(',').map(token => token.trim()).filter(Boolean);
  return !tokens.length || tokens.some(token => token.startsWith('.') ? name.toLowerCase().endsWith(token)
    : token.endsWith('/*') ? mime.startsWith(token.slice(0, -1)) : mime === token);
}

export async function unpackFile(name: string, payload: FilePayload) {
  if (payload.contents === null) throw new Error('file_too_large');
  const bytes = decodeBytes(payload.contents);
  if (bytes.length !== payload.size || await sha256(bytes) !== payload.sha256) throw new Error('file_integrity');
  return new File([bytes], name, { type: payload.mime || mimeForName(name) });
}

export async function packFile(id: string, name: string, blob: Blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return { id, name, size: bytes.length, sha256: await sha256(bytes), contents: encodeBytes(bytes), mime: blob.type || mimeForName(name) };
}

export type AppPreferences = { expanded?: boolean; input?: 'local' | 'repository' | 'draft'; output?: 'local' | 'draft';
  scope?: NativeScope; folder?: string; paths?: string[]; destination?: string; outputScope?: NativeScope };
const prefix = 'luxraj:app-engine:';
export const preferenceKey = (user: string, app: string) => prefix + user + ':' + app;

export function readPreference<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem(key) ?? 'null') ?? fallback; }
  catch { return fallback; }
}
export function writePreference(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* Browser storage can be unavailable. */ }
}
export function removePreferences(user: string, app: string) {
  try { localStorage.removeItem(preferenceKey(user, app)); } catch { /* Browser storage can be unavailable. */ }
}

type Entry = { user: string; app: string; time: number; message: string };
const logKey = prefix + 'log';
const maxLogBytes = 5_000_000;
function entries() {
  const value = readPreference<unknown>(logKey, []);
  return Array.isArray(value) ? value.filter((entry): entry is Entry =>
    entry && typeof entry.user === 'string' && typeof entry.app === 'string' && typeof entry.time === 'number' && typeof entry.message === 'string') : [];
}
export const appLogs = (user: string, app: string) => entries().filter(entry => entry.user === user && entry.app === app);
export function appendAppLog(user: string, app: string, message: string) {
  const entry = { user, app, time: Date.now(), message: message.slice(0, 2000) };
  const saved = [...entries(), entry];
  // Use UTF-16 bytes, including JSON delimiters, so the cap also holds with non-ASCII output.
  let bytes = 2 + saved.reduce((total, item) => total + JSON.stringify(item).length + 1, 0);
  while (bytes * 2 > maxLogBytes && saved.length > 1) bytes -= JSON.stringify(saved.shift()!).length + 1;
  while (saved.length) {
    try { localStorage.setItem(logKey, JSON.stringify(saved)); break; }
    catch { if (saved.length === 1) break; saved.splice(0, Math.max(1, Math.floor(saved.length / 4))); }
  }
  return saved.filter(item => item.user === user && item.app === app);
}
