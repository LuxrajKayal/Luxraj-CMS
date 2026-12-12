import { expect, test, vi } from 'vitest';
import { openSandboxFiles } from '../src/features/website-controls/sandbox-files-host';

type Entry = { name: string; kind: 'file' | 'directory'; children?: Entry[] };
const file = (name: string): Entry => ({ name, kind: 'file' });
const dir = (name: string, children: Entry[]): Entry => ({ name, kind: 'directory', children });
function fixture(root: Entry) {
  let readable = true;
  // Each native lookup creates a different JS object for the same entry.
  const identity = new WeakMap<object, Entry>();
  function native(entry: Entry): any {
    const handle = {
      name: entry.name, kind: entry.kind,
      queryPermission: async () => readable ? 'granted' : 'denied',
      isSameEntry: async (other: object) => identity.get(other) === entry,
      getDirectoryHandle: async (name: string) => child(name, 'directory'),
      getFileHandle: async (name: string) => child(name, 'file'),
      async *values() { for (const child of entry.children ?? []) yield native(child); },
      getFile: async () => new File(['test'], entry.name),
    };
    function child(name: string, kind: Entry['kind']) {
      const found = entry.children?.find(item => item.name === name && item.kind === kind);
      if (!found) throw new DOMException('Missing entry', 'NotFoundError');
      return native(found);
    }
    identity.set(handle, entry);
    return handle;
  }
  vi.stubGlobal('showDirectoryPicker', async () => native(root));
  let seq = 0;
  const pending = new Map<number, { resolve(value: any): void; reject(reason: unknown): void }>();
  const bridge = openSandboxFiles('fixture', 'fixture', message => {
    const data = message as any;
    const request = pending.get(data.id);
    if (!request) throw Error('Unexpected response');
    pending.delete(data.id);
    if (data.error) request.reject(new DOMException(data.error.message, data.error.name));
    else request.resolve(data.value);
  }, { canRead: () => true, canWrite: () => true, show: picker => { if (picker) queueMicrotask(picker.choose); } });
  const rpc = (operation: string, values: Record<string, unknown> = {}) => new Promise<any>((resolve, reject) => {
    const id = ++seq; pending.set(id, { resolve, reject });
    bridge.receive({ type: 'sandbox-fs', id, operation, ...values });
  });
  return { rpc, deny: () => { readable = false; }, close: () => { bridge.close(); vi.unstubAllGlobals(); } };
}

test('repeated nested scans and reads reuse references across more than 4096 lookups', async () => {
  const groups = Array.from({ length: 10 }, (_, i) => dir('group-' + i,
    [dir('articles', Array.from({ length: 50 }, (_, j) => file('page-' + j + '.html')))]));
  const f = fixture(dir('site', [dir('categories', groups)]));
  try {
    const root = await f.rpc('directoryPicker');
    const sameRoot = await f.rpc('directoryPicker');
    expect(sameRoot.id).toBe(root.id);
    const seen = new Map<string, string>();
    // Each pass enumerates and looks up 500 files. Five passes exceed 4096 references.
    for (let pass = 0; pass < 5; pass++) {
      for (let i = 0; i < 10; i++) {
        const cat = await f.rpc('getDirectoryHandle', { handle: root.id, name: 'categories' });
        const group = await f.rpc('getDirectoryHandle', { handle: cat.id, name: 'group-' + i });
        const articles = await f.rpc('getDirectoryHandle', { handle: group.id, name: 'articles' });
        const entries = new Map<string, any>(await f.rpc('entries', { handle: articles.id }));
        for (let j = 0; j < 50; j++) {
          const name = 'page-' + j + '.html';
          const handle = await f.rpc('getFileHandle', { handle: articles.id, name });
          expect(handle.id).toBe(entries.get(name).id);
          const key = i + '/' + j;
          if (pass === 0) seen.set(key, handle.id);
          else expect(handle.id).toBe(seen.get(key));
          expect((await f.rpc('getFile', { handle: handle.id })).name).toBe(name);
        }
      }
    }
    expect(new Set(seen.values()).size).toBe(500);
    // Concurrent requests must also converge to the same native entry.
    const cat = await f.rpc('getDirectoryHandle', { handle: root.id, name: 'categories' });
    const repeated = await Promise.all(Array.from({ length: 32 }, () => f.rpc('getDirectoryHandle', { handle: cat.id, name: 'group-0' })));
    expect(new Set(repeated.map(h => h.id)).size).toBe(1);
    f.deny();
    await expect(f.rpc('getFile', { handle: seen.get('0/0') })).rejects.toHaveProperty('name', 'NotAllowedError');
  } finally { f.close(); }
}, 30000);

test('unique entry quota remains enforced but existing entries stay accessible', async () => {
  const files = Array.from({ length: 4096 }, (_, i) => file('unique-' + i + '.html'));
  const f = fixture(dir('site', files));
  try {
    const root = await f.rpc('directoryPicker');
    for (let i = 0; i < 4095; i++) await f.rpc('getFileHandle', { handle: root.id, name: files[i].name });
    await expect(f.rpc('getFileHandle', { handle: root.id, name: files[4095].name })).rejects.toHaveProperty('name', 'QuotaExceededError');
    const first = await f.rpc('getFileHandle', { handle: root.id, name: files[0].name });
    expect((await f.rpc('getFile', { handle: first.id })).name).toBe(files[0].name);
    files.splice(0, 1);
    await expect(f.rpc('getFileHandle', { handle: root.id, name: 'unique-0.html' })).rejects.toHaveProperty('name', 'NotFoundError');
  } finally { f.close(); }
}, 30000);
