// Parent-origin storage only. Never expose an IndexedDB record or native handle to the frame.
export type PreferenceScope = readonly [user: string, module: 'app-engine' | 'website-controls', app: string];
export type PermissionMode = 'read' | 'readwrite';
export type LocalHandle = {
  kind: 'file' | 'directory'; name: string;
  queryPermission(options: { mode: PermissionMode }): Promise<PermissionState>;
  requestPermission(options: { mode: PermissionMode }): Promise<PermissionState>;
};
export type LocalFile = LocalHandle & { kind: 'file'; getFile(): Promise<File>;
  createWritable(): Promise<{ write(data: Blob): Promise<void>; close(): Promise<void>; abort(): Promise<void> }> };
export type LocalDirectory = LocalHandle & { kind: 'directory';
  values(): AsyncIterableIterator<LocalFile | LocalDirectory>;
  getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<LocalDirectory>;
  getFileHandle(name: string, options?: { create?: boolean }): Promise<LocalFile> };
export type Selection = { kind: 'files' | 'directory'; access: PermissionMode; handles: (LocalFile | LocalDirectory)[] };
type RecordValue = { id: string; values: Record<string, unknown>; selections: Record<string, Selection> };
const databaseName = 'luxraj-cms-local-preferences';
const storeName = 'applications';
const maxBytes = 1024 * 1024;
export const maxHandles = 2000;
export const maxSlots = 64;
export function preferenceId(scope: PreferenceScope) {
  if (!scope[0] || !scope[2]) throw new Error('An authenticated application is required.');
  return JSON.stringify(scope);
}
export function preferenceKey(value: unknown): string {
  if (typeof value !== 'string' || !value.length || value.length > 128 || /[\x00-\x1f\x7f]/.test(value) ||
      ['__proto__', 'constructor', 'prototype'].includes(value)) throw new Error('Invalid preference key.');
  return value;
}
export function jsonValue(value: unknown): unknown {
  // Only JSON values; no handles, blobs, executable values or coercion of unsupported types.
  const encoded = JSON.stringify(value, (_key, item: unknown) => {
    if (item === null || typeof item === 'string' || typeof item === 'boolean' ||
        (typeof item === 'number' && Number.isFinite(item))) return item;
    if (Array.isArray(item) || (item && typeof item === 'object' &&
        (Object.getPrototypeOf(item) === Object.prototype || Object.getPrototypeOf(item) === null))) return item;
    throw new Error('Preferences must contain JSON-compatible values.');
  });
  if (typeof encoded !== 'string' || new TextEncoder().encode(encoded).length > maxBytes) throw new Error('Preference storage limit exceeded (1 MiB).');
  return JSON.parse(encoded);
}
let opening: Promise<IDBDatabase> | undefined;
function database() {
  if (!opening) {
    opening = new Promise<IDBDatabase>((resolve, reject) => {
      if (!globalThis.indexedDB) { reject(new Error('Local preference storage is unavailable.')); return; }
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'id' });
      request.onerror = () => reject(request.error ?? new Error('Cannot open local preference storage.'));
      request.onblocked = () => reject(new Error('Local preference storage is blocked by another tab.'));
      request.onsuccess = () => {
        const db = request.result;
        db.onversionchange = () => { db.close(); opening = undefined; };
        resolve(db);
      };
    });
    opening.catch(() => { opening = undefined; });
  }
  return opening;
}
async function access<T>(scope: PreferenceScope, write: boolean, signal: AbortSignal | undefined,
  operation: (record: RecordValue) => T, erase = false): Promise<T> {
  const id = preferenceId(scope);
  signal?.throwIfAborted();
  const db = await database();
  signal?.throwIfAborted();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction(storeName, write ? 'readwrite' : 'readonly');
    const store = tx.objectStore(storeName);
    let value: T;
    let failure: unknown;
    const abort = () => { try { tx.abort(); } catch { /* already complete */ } };
    signal?.addEventListener('abort', abort, { once: true });
    const finish = () => signal?.removeEventListener('abort', abort);
    tx.oncomplete = () => { finish(); resolve(value); };
    tx.onabort = () => { finish(); reject(failure ?? tx.error ?? signal?.reason ?? new Error('Local preference transaction cancelled.')); };
    const request = store.get(id);
    request.onsuccess = () => {
      try {
        signal?.throwIfAborted();
        const record = (request.result as RecordValue | undefined) ?? { id, values: {}, selections: {} };
        value = operation(record);
        if (write) {
          if (erase) store.delete(id);
          else {
            jsonValue(record.values);
            const selections = Object.values(record.selections);
            if (selections.length > maxSlots || selections.reduce((sum, item) => sum + item.handles.length, 0) > maxHandles) {
              throw new Error('Remembered file selection limit exceeded.');
            }
            store.put(record);
          }
        }
      } catch (error) { failure = error; abort(); }
    };
  });
}
export function preferenceStore(scope: PreferenceScope, signal?: AbortSignal) {
  return {
    get: (key: string) => access(scope, false, signal, record => Object.hasOwn(record.values, key) ? record.values[key] : null),
    has: (key: string) => access(scope, false, signal, record => Object.hasOwn(record.values, key)),
    all: () => access(scope, false, signal, record => record.values),
    set: (key: string, value: unknown) => access(scope, true, signal, record => { record.values[preferenceKey(key)] = jsonValue(value); }),
    remove: (key: string) => access(scope, true, signal, record => { delete record.values[preferenceKey(key)]; }),
    clear: () => access(scope, true, signal, record => { record.values = {}; }),
    selection: (key: string) => access(scope, false, signal, record => Object.hasOwn(record.selections, key) ? record.selections[key] : null),
    saveSelection: (key: string, selection: Selection) => access(scope, true, signal, record => { record.selections[preferenceKey(key)] = selection; }),
    forget: (key: string) => access(scope, true, signal, record => { delete record.selections[preferenceKey(key)]; }),
    forgetAll: () => access(scope, true, signal, record => { record.selections = {}; }),
    reset: () => access(scope, true, signal, () => undefined, true),
  };
}
