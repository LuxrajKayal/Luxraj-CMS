import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import { maxHandles, type LocalDirectory, type LocalFile, type LocalHandle, type PermissionMode, type Selection } from './store';

export type RestoredSelection = { kind: Selection['kind'] | null; access: PermissionMode; name: string | null;
  files: { path: string; file: File }[]; unavailable: { name: string; reason: string }[]; truncated: boolean };
export async function permission(handle: LocalHandle, mode: PermissionMode) {
  if (typeof handle.queryPermission !== 'function') return 'denied';
  return handle.queryPermission({ mode });
}
export async function restoreSelection(selection: Selection | null, signal: AbortSignal,
  readDirectory = false, extensions: string[] = []): Promise<RestoredSelection> {
  const result: RestoredSelection = { kind: selection?.kind ?? null, access: selection?.access ?? 'read',
    name: selection?.kind === 'directory' ? selection.handles[0]?.name ?? null : null, files: [], unavailable: [], truncated: false };
  if (!selection) return result;
  let visited = 0;
  let bytes = 0;
  const matches = (name: string) => !extensions.length || extensions.some(ext => name.toLowerCase().endsWith(ext));
  function check() { signal.throwIfAborted(); }
  async function read(handle: LocalFile, path: string) {
    check();
    if (!matches(handle.name)) return;
    try {
      const file = await handle.getFile();
      check();
      if (result.files.length >= maxHandles || bytes + file.size > 256 * 1024 * 1024) {
        result.truncated = true; return;
      }
      bytes += file.size;
      result.files.push({ path, file });
    } catch (error) {
      check(); result.unavailable.push({ name: path, reason: error instanceof Error ? error.name : 'unavailable' });
    }
  }
  async function walk(directory: LocalDirectory, path: string[]) {
    for await (const handle of directory.values()) {
      check();
      if (++visited > 20000 || result.truncated) { result.truncated = true; return; }
      const next = [...path, handle.name];
      if (!filePath(next)) continue;
      if (handle.kind === 'directory') await walk(handle, next);
      else await read(handle, next.join('/'));
    }
  }
  for (const handle of selection.handles) {
    check();
    try {
      if (await permission(handle, 'read') !== 'granted') {
        result.unavailable.push({ name: handle.name, reason: 'permission_required' }); continue;
      }
      if (handle.kind === 'file') await read(handle, handle.name);
      else if (readDirectory) await walk(handle, []);
      else if (selection.access === 'readwrite' && await permission(handle, 'readwrite') !== 'granted') {
        result.unavailable.push({ name: handle.name, reason: 'write_permission_required' });
      }
    } catch (error) {
      check(); result.unavailable.push({ name: handle.name, reason: error instanceof Error ? error.name : 'unavailable' });
    }
  }
  return result;
}
// Shared local writer; callers must hold a parent-authorized directory and enforce their own mode.
export async function writeLocalDirectory(root: Pick<LocalDirectory, 'getDirectoryHandle' | 'getFileHandle'>,
  path: string[], blob: Blob, signal: AbortSignal, create = true) {
  if (!path.length || !filePath(path) || blob.size > 8 * 1024 * 1024) throw new Error('Invalid output file or file exceeds 8 MiB.');
  signal.throwIfAborted();
  let target = root;
  for (const segment of path.slice(0, -1)) {
    target = await target.getDirectoryHandle(segment, { create });
    signal.throwIfAborted();
  }
  const file = await target.getFileHandle(path.at(-1)!, { create });
  signal.throwIfAborted();
  const writer = await file.createWritable();
  try { signal.throwIfAborted(); await writer.write(blob); signal.throwIfAborted(); await writer.close(); }
  catch (error) { await writer.abort().catch(() => undefined); throw error; }
}
