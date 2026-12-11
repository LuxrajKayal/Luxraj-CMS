// The parent owns durable storage. Scope is supplied only by an authenticated runner.
export type StorageScope = readonly [user: string, engine: 'website-controls' | 'app-engine', app: string];
export type StorageEntries = [string, string][];
export type StorageMutation = { id: number; operation: 'set' | 'remove' | 'clear'; key?: string; value?: string };
export type StorageSnapshot = { entries: StorageEntries; error?: string };
export const storageLimit = 1024 * 1024; // UTF-16 bytes, per application; native origin quota also applies.
const prefix = 'luxraj:sandbox-storage:v1:';
const changed = new EventTarget();
export function storageKey(scope: StorageScope) {
  if (!scope[0] || !scope[2]) throw new Error('Authenticated application identity required.');
  return prefix + JSON.stringify(scope);
}
export function validEntries(value: unknown): value is StorageEntries {
  return Array.isArray(value) && value.length <= 16384 && value.every(row =>
    Array.isArray(row) && row.length === 2 && typeof row[0] === 'string' && typeof row[1] === 'string') &&
    new Set(value.map(row => row[0])).size === value.length &&
    value.reduce((n, row) => n + 2 * (row[0].length + row[1].length + 16), 0) <= storageLimit;
}
export function readStorage(scope: StorageScope): StorageSnapshot {
  try {
    const raw = localStorage.getItem(storageKey(scope));
    if (raw === null) return { entries: [] };
    const entries: unknown = JSON.parse(raw);
    if (!validEntries(entries)) throw new Error('Stored application preferences are invalid.');
    return { entries };
  } catch (error) {
    return { entries: [], error: error instanceof Error ? error.message : 'Application storage unavailable.' };
  }
}
export function validMutation(value: unknown): value is StorageMutation {
  if (!value || typeof value !== 'object') return false;
  const m = value as Record<string, unknown>;
  return typeof m.id === 'number' && Number.isSafeInteger(m.id) && m.id > 0 &&
    (m.operation === 'clear' || (typeof m.key === 'string' && m.key.length * 2 <= storageLimit &&
      (m.operation === 'remove' || (m.operation === 'set' && typeof m.value === 'string' &&
        (m.key.length + m.value.length) * 2 <= storageLimit))));
}
export function applyStorage(entries: StorageEntries, mutation: StorageMutation): StorageEntries {
  const values = new Map(entries);
  if (mutation.operation === 'clear') values.clear();
  else if (mutation.operation === 'remove') values.delete(mutation.key!);
  else values.set(mutation.key!, mutation.value!);
  const next = [...values];
  if (!validEntries(next)) throw new DOMException('Application storage quota exceeded.', 'QuotaExceededError');
  return next;
}
export function openStorage(scope: StorageScope, send: (data: unknown) => void, report: (message: string) => void) {
  const key = storageKey(scope);
  const source = crypto.randomUUID();
  let closed = false;
  let pending = 0;
  let lastId = 0;
  let queue = Promise.resolve();
  const snapshot = readStorage(scope);
  const notify = () => { if (!closed) send({ type: 'sandbox-storage-state', ...readStorage(scope) }); };
  const external = (event: StorageEvent) => { if (event.key === key || event.key === null) notify(); };
  const internal = (event: Event) => {
    const detail = (event as CustomEvent<{ key: string; source: string }>).detail;
    if (detail?.key === key && detail.source !== source) notify();
  };
  window.addEventListener('storage', external);
  changed.addEventListener('changed', internal);
  function commit(mutation: StorageMutation) {
    const run = () => {
      const current = readStorage(scope);
      if (current.error) throw new Error(current.error);
      const next = applyStorage(current.entries, mutation);
      if (next.length) localStorage.setItem(key, JSON.stringify(next));
      else localStorage.removeItem(key);
      changed.dispatchEvent(new CustomEvent('changed', { detail: { key, source } }));
      return next;
    };
    // Native Web Locks serializes concurrent tabs when available. Otherwise operations remain ordered within this tab.
    return typeof navigator.locks?.request === 'function' ? navigator.locks.request(key, run) : Promise.resolve().then(run);
  }
  return {
    snapshot,
    receive(message: unknown) {
      if (!message || typeof message !== 'object' || (message as { type?: unknown }).type !== 'sandbox-storage-mutation') return false;
      if (closed) return true;
      const m = message as Record<string, unknown>;
      if (!validMutation(m) || m.id <= lastId) return true;
      lastId = m.id;
      if (pending >= 256) {
        const error = 'Too many pending application storage writes.';
        send({ type: 'sandbox-storage-state', ...readStorage(scope), ack: m.id, writeError: error }); report(error);
        return true;
      }
      pending++;
      queue = queue.then(async () => {
        try {
          const entries = await commit(m);
          if (!closed) send({ type: 'sandbox-storage-state', entries, ack: m.id });
        } catch (failure) {
          const error = failure instanceof Error ? failure.message : 'Application storage write failed.';
          if (!closed) { send({ type: 'sandbox-storage-state', ...readStorage(scope), ack: m.id, writeError: error }); report(error); }
        } finally { pending--; }
      });
      return true;
    },
    // Writes already accepted by the parent finish even when the frame closes.
    close() {
      closed = true;
      window.removeEventListener('storage', external);
      changed.removeEventListener('changed', internal);
    },
  };
}
export function removeSandboxStorage(scope: StorageScope) {
  localStorage.removeItem(storageKey(scope));
}
