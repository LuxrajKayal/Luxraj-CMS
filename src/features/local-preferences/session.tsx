import { useState } from 'react';
import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import { maxHandles, preferenceId, preferenceKey, preferenceStore, type LocalDirectory, type LocalFile, type PermissionMode,
  type PreferenceScope, type Selection } from './store';
import { permission, restoreSelection, writeLocalDirectory } from './local-files';

type Picker = { title: string; description: string; action: string; choose(): void; cancel(): void };
type Browser = { showOpenFilePicker?(options: { multiple: boolean }): Promise<LocalFile[]>;
  showDirectoryPicker?(options: { mode: PermissionMode }): Promise<LocalDirectory> };
type Policy = { canWrite(): boolean };
type Reply = (message: unknown) => void;

// A session is bound to the authenticated parent runner, not to IDs supplied by the sandbox.
export function createPreferenceSession(scope: PreferenceScope, appName: string, signal: AbortSignal,
  send: Reply, show: (picker: Picker | null) => void, policy: Policy) {
  const store = preferenceStore(scope, signal);
  const pending = new Set<number>();
  let picker: Picker | null = null;
  const check = () => signal.throwIfAborted();
  signal.addEventListener('abort', () => { picker?.cancel(); pending.clear(); }, { once: true });
  function ask<T>(description: string, action: string, choose: () => Promise<T>): Promise<T> {
    check();
    if (picker) return Promise.reject(new Error('Another local selection is open.'));
    return new Promise((resolve, reject) => {
      const clear = () => { if (picker === active) { picker = null; show(null); } };
      let started = false;
      const active: Picker = {
        title: appName + ' · Local file access', description, action,
        choose() {
          if (started || signal.aborted || picker !== active) return;
          started = true;
          // Invoke the browser picker synchronously in a trusted parent click.
          let operation: Promise<T>;
          try { operation = choose(); }
          catch (error) { clear(); reject(error); return; }
          operation.then(value => { clear(); if (signal.aborted) reject(signal.reason); else resolve(value); },
            error => { clear(); reject(error); });
        },
        cancel() { clear(); reject(new DOMException('Local selection cancelled.', 'AbortError')); },
      };
      picker = active; show(active);
    });
  }
  async function execute(data: Record<string, unknown>): Promise<unknown> {
    check();
    preferenceId(scope);
    const operation = data.operation;
    if (operation === 'getAll') return store.all();
    if (operation === 'clear') return store.clear();
    if (operation === 'forgetAll') return store.forgetAll();
    const key = preferenceKey(data.key);
    if (operation === 'getItem') return store.get(key);
    if (operation === 'has') return store.has(key);
    if (operation === 'setItem') return store.set(key, data.value);
    if (operation === 'removeItem') return store.remove(key);
    if (operation === 'forget') return store.forget(key);
    const browser = window as unknown as Browser;
    if (operation === 'selectFiles' || operation === 'selectDirectory') {
      const directory = operation === 'selectDirectory';
      const access: PermissionMode = directory && data.mode === 'readwrite' ? 'readwrite' : 'read';
      if (access === 'readwrite' && !policy.canWrite()) throw new Error('Select local output mode to choose a writable folder.');
      const chosen = await ask('Allow this application to remember ' + (directory ? 'a local folder' : 'local input files') +
        ' for “' + key + '”' + (access === 'readwrite' ? ' with read/write access.' : ' with read access.'),
        directory ? 'Choose folder' : 'Choose files', async () => {
          if (access === 'readwrite' && !policy.canWrite()) throw new Error('Local output mode changed.');
          if (directory) {
            if (!browser.showDirectoryPicker) throw new Error('This browser does not support persistent folder selection.');
            return { kind: 'directory', access, handles: [await browser.showDirectoryPicker({ mode: access })] } as Selection;
          }
          if (!browser.showOpenFilePicker) throw new Error('This browser does not support persistent file selection.');
          return { kind: 'files', access, handles: await browser.showOpenFilePicker({ multiple: data.multiple !== false }) } as Selection;
        });
      check();
      if (!chosen.handles.length || chosen.handles.length > maxHandles) throw new Error('Invalid file selection or selection exceeds 2,000 handles.');
      await store.saveSelection(key, chosen);
      return restoreSelection(chosen, signal);
    }
    if (operation === 'restore' || operation === 'readDirectory' || operation === 'reconnect' || operation === 'writeFile') {
      const selection = await store.selection(key);
      check();
      if (operation === 'restore') return restoreSelection(selection, signal);
      if (operation === 'readDirectory') {
        if (!selection || selection.kind !== 'directory') throw new Error('No remembered directory for this key.');
        const extensions = data.extensions === undefined ? [] : data.extensions;
        if (!Array.isArray(extensions) || extensions.length > 64 ||
            !extensions.every(ext => typeof ext === 'string' && /^\.[a-z0-9._-]{1,24}$/i.test(ext))) throw new Error('Invalid extension filter.');
        return restoreSelection(selection, signal, true, extensions.map(ext => ext.toLowerCase()));
      }
      if (operation === 'reconnect') {
        if (!selection) return restoreSelection(null, signal);
        const access = selection.access === 'readwrite' && policy.canWrite() ? 'readwrite' : 'read';
        const missing = [];
        for (const handle of selection.handles) {
          check();
          try { if (await permission(handle, access) !== 'granted') missing.push(handle); }
          catch { missing.push(handle); }
        }
        // Browsers may require a separate gesture for each handle. Never silently reselect or discard the group.
        for (const handle of missing) {
          check();
          await ask('Reconnect “' + handle.name + '” for “' + key + '”.', 'Reconnect', () => {
            if (access === 'readwrite' && !policy.canWrite()) throw new Error('Local output mode changed.');
            return handle.requestPermission({ mode: access });
          });
        }
        return restoreSelection(selection, signal);
      }
      if (!selection || selection.kind !== 'directory' || selection.access !== 'readwrite' || !policy.canWrite()) {
        throw new Error('A remembered writable directory and local output mode are required.');
      }
      if (!filePath(data.path) || !data.path.length || !(data.data instanceof Blob) || data.data.size > 8 * 1024 * 1024) {
        throw new Error('Invalid output file.');
      }
      const root = selection.handles[0];
      if (!root || root.kind !== 'directory' || await permission(root, 'readwrite') !== 'granted') throw new Error('Write permission required. Reconnect the directory.');
      check();
      if (!policy.canWrite()) throw new Error('Local output mode changed.');
      await writeLocalDirectory(root, data.path, data.data, signal);
      return null;
    }
    throw new Error('Unknown local preference operation.');
  }
  return {
    receive(message: unknown) {
      if (!message || typeof message !== 'object') return false;
      const data = message as Record<string, unknown>;
      if (data.type !== 'local-preference') return false;
      if (signal.aborted || typeof data.id !== 'number' || !Number.isSafeInteger(data.id) || data.id < 1 || pending.has(data.id)) return true;
      const id = data.id;
      if (pending.size >= 32) {
        send({ type: 'local-preference-result', id, error: 'Too many pending local preference operations.' }); return true;
      }
      pending.add(id);
      void execute(data).then(value => {
        if (!signal.aborted) send({ type: 'local-preference-result', id, value });
      }, error => {
        if (!signal.aborted) send({ type: 'local-preference-result', id,
          error: error instanceof Error ? error.message : String(error), name: error instanceof Error ? error.name : 'Error' });
      }).finally(() => pending.delete(id));
      return true;
    },
  };
}

export function usePreferencePanel() {
  const [picker, setPicker] = useState<Picker | null>(null);
  const panel = picker && <section className="app-engine-panel website-window-error" role="dialog" aria-label="Local preference file access">
    <h3>{picker.title}</h3><p>{picker.description}</p>
    <button type="button" onClick={picker.choose}>{picker.action}</button>
    <button type="button" onClick={picker.cancel}>Cancel</button>
  </section>;
  return { show: setPicker, panel };
}
