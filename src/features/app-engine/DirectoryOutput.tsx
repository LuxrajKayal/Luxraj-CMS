import { useRef, useState } from 'react';
import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import type { DraftFile } from '../../../supabase/functions/_shared/draft-filesystem';
import { DraftDirectoryPicker } from '../workspace/DraftExplorer';
import { draftFolderAt, draftRequest, packDraft, writeDraftFile } from '../workspace/draftFiles';
import { workspaceError } from '../workspace/api';

type LocalDirectory = {
  name: string;
  getDirectoryHandle(name: string, options: { create: boolean }): Promise<LocalDirectory>;
  getFileHandle(name: string, options: { create: boolean }): Promise<{
    createWritable(): Promise<{ write(blob: Blob): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>;
  }>;
};
type Root = { kind: 'draft'; id: string | null; written: Map<string, DraftFile> } | { kind: 'local'; handle: LocalDirectory };
type Picker = { id: number; mode: 'draft' | 'local' };

export function useDirectoryOutput(send: (data: unknown) => void) {
  const roots = useRef(new Map<number, Root>());
  const request = useRef<Picker | null>(null);
  const [picker, setPicker] = useState<Picker | null>(null);
  function reply(id: number, value?: unknown, error?: string, name?: string) {
    send({ type: 'directory-result', id, value, error, name });
  }
  function choose(active: Picker, root?: Root) {
    if (request.current !== active) return;
    request.current = null;
    setPicker(null);
    if (!root) { reply(active.id, null, 'Directory selection cancelled.', 'AbortError'); return; }
    roots.current.set(active.id, root);
    reply(active.id, { root: active.id, name: root.kind === 'local' ? root.handle.name : 'Draft output' });
  }
  async function local(active: Picker) {
    const browser = window as Window & { showDirectoryPicker?(options: { mode: 'readwrite' }): Promise<LocalDirectory> };
    if (!browser.showDirectoryPicker) {
      request.current = null;
      setPicker(null);
      reply(active.id, null, 'This browser does not support choosing a local output folder.', 'NotSupportedError');
      return;
    }
    try { choose(active, { kind: 'local', handle: await browser.showDirectoryPicker({ mode: 'readwrite' }) }); }
    catch { choose(active); }
  }
  function receive(data: Record<string, unknown>, mode: 'draft' | 'local', signal: AbortSignal) {
    if (typeof data.type !== 'string' || !data.type.startsWith('directory-')) return false;
    if (typeof data.id !== 'number' || !Number.isSafeInteger(data.id) || data.id < 1) return true;
    const id = data.id;
    if (data.type === 'directory-pick') {
      if (request.current || roots.current.size >= 32) reply(id, null, 'An output folder is already open or the selection limit was reached.');
      else {
        const active = { id, mode };
        request.current = active;
        setPicker(active);
      }
      return true;
    }
    const root = typeof data.root === 'number' ? roots.current.get(data.root) : undefined;
    if (!root || root.kind !== mode || !filePath(data.path) || !data.path.length) {
      reply(id, null, 'The output folder or relative path is invalid.');
      return true;
    }
    const path = data.path;
    const directory = data.type === 'directory-mkdir';
    const blob = data.data;
    if (!directory && (data.type !== 'directory-write' || !(blob instanceof Blob) || blob.size > 8388608)) {
      reply(id, null, 'The output file is invalid or exceeds 8 MiB.');
      return true;
    }
    void (async () => {
      signal.throwIfAborted();
      if (root.kind === 'draft') {
        if (directory) {
          if (data.create === true) await draftFolderAt(root.id, path, signal);
          else {
            let directoryId = root.id;
            for (const name of path) {
              const entry = (await draftRequest({ action: 'fs_list', directory: directoryId }, signal)).entries
                .find(entry => entry.kind === 'folder' && entry.name === name);
              if (!entry) throw new Error('draft_missing');
              directoryId = entry.id;
            }
          }
        } else {
          const key = path.join('/');
          const existing = root.written.get(key);
          const output = blob as Blob;
          const result = existing?.entry.generation ? await draftRequest({
            action: 'fs_save', id: existing.entry.id, expected: existing.entry.generation, replace: true,
            file: await packDraft(new Uint8Array(await output.arrayBuffer()), output.type),
          }, signal) : await writeDraftFile(root.id, path, output, signal);
          root.written.set(key, result);
        }
      } else {
        let target = root.handle;
        for (const name of directory ? path : path.slice(0, -1)) {
          target = await target.getDirectoryHandle(name, { create: !directory || data.create === true });
        }
        if (!directory) {
          const file = await target.getFileHandle(path.at(-1)!, { create: true });
          const writer = await file.createWritable();
          try { await writer.write(blob as Blob); await writer.close(); }
          catch (error) { await writer.abort().catch(() => undefined); throw error; }
        }
      }
      reply(id);
    })().catch(error => reply(id, null, workspaceError(error)));
    return true;
  }
  const panel = picker?.mode === 'draft' ? <DraftDirectoryPicker label="Use this folder for application output"
    cancel={() => choose(picker)} choose={id => choose(picker, { kind: 'draft', id, written: new Map() })} />
    : picker && <section className="app-engine-panel" aria-label="Choose local output folder">
      <button type="button" onClick={() => void local(picker)}>Choose local output folder</button>
      <button type="button" onClick={() => choose(picker)}>Cancel</button>
    </section>;
  return { receive, panel };
}
