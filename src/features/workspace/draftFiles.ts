import type {
  DraftBytes, DraftFilesystemCalls, DraftFilesystemRequest,
} from '../../../supabase/functions/_shared/draft-filesystem';
import { decodeBytes, encodeBytes, sha256 } from '../../../supabase/functions/_shared/file-bytes';
import { invokeWorkspace, pendingChangesEvent } from './api';

export const draftFilesEvent = 'luxraj:draft-files';
const mutations = new Set(['fs_create', 'fs_mkdir', 'fs_save', 'fs_move', 'fs_restore', 'fs_delete', 'fs_stage', 'fs_unstage',
  'fs_publish_confirm', 'fs_publish_reconcile']);

export async function draftRequest<T extends DraftFilesystemRequest>(body: T, signal?: AbortSignal) {
  const result = await invokeWorkspace<DraftFilesystemCalls[T['action']][1]>(body, signal);
  if (mutations.has(body.action)) {
    window.dispatchEvent(new Event(draftFilesEvent));
    window.dispatchEvent(new Event(pendingChangesEvent));
  }
  return result;
}

export async function packDraft(bytes: Uint8Array<ArrayBuffer>, mime: string): Promise<DraftBytes> {
  return {
    contents: encodeBytes(bytes),
    size: bytes.length,
    sha256: await sha256(bytes),
    mime: /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(mime) ? mime : 'application/octet-stream',
  };
}

export async function importDraft(file: File, directory: string | null) {
  if (file.size > 8 * 1024 * 1024) throw new Error('invalid_file_upload');
  return draftRequest({ action: 'fs_create', directory, name: file.name,
    file: await packDraft(new Uint8Array(await file.arrayBuffer()), file.type) });
}

export function downloadDraft(name: string, file: DraftBytes) {
  const url = URL.createObjectURL(new Blob([decodeBytes(file.contents)], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
