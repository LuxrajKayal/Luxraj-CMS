import type {
  DraftBytes, DraftFile, DraftFilesystemCalls, DraftFilesystemRequest,
} from '../../../supabase/functions/_shared/draft-filesystem';
import { decodeBytes, encodeBytes, filePath, sha256 } from '../../../supabase/functions/_shared/file-bytes';
import { draftText, draftTextBytes } from '../../../supabase/functions/_shared/draft-text';
import { invokeWorkspace, pendingChangesEvent } from './api';

export const draftFilesEvent = 'luxraj:draft-files';
const mutations = new Set(['fs_create', 'fs_profile_asset', 'fs_submission_copy', 'fs_submission_output', 'fs_mkdir', 'fs_save', 'fs_move', 'fs_restore', 'fs_delete', 'fs_clear', 'fs_stage', 'fs_unstage',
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

export function readDraftText(document: DraftFile) {
  const text = draftText(decodeBytes(document.file.contents));
  if (!text) throw new Error('draft_text_encoding');
  return text;
}

export async function saveDraftText(source: string, target: { document: DraftFile } | {
  directory: string | null; name: string; mime: string;
}, signal?: AbortSignal) {
  if ('document' in target) {
    const { document } = target;
    if (!document.editToken) throw new Error('draft_baseline_invalid');
    const file = await packDraft(draftTextBytes(source, readDraftText(document)), document.file.mime);
    return draftRequest({ action: 'fs_save', id: document.entry.id, file, baseline: document.file, editToken: document.editToken }, signal);
  }
  const file = await packDraft(new TextEncoder().encode(source), target.mime);
  return draftRequest({ action: 'fs_create', directory: target.directory, name: target.name, file }, signal);
}

export async function draftFolderAt(root: string | null, path: string[], signal?: AbortSignal) {
  if (!filePath(path)) throw new Error('invalid_draft_path');
  let directory = root;
  for (const name of path) {
    const lookup = async () => (await draftRequest({ action: 'fs_list', directory }, signal)).entries
      .find(item => item.name === name);
    let found = await lookup();
    if (!found) {
      try { found = (await draftRequest({ action: 'fs_mkdir', directory, name }, signal)).entry; }
      catch (error) {
        if (!(error instanceof Error) || error.message !== 'file_path_collision') throw error;
        found = await lookup();
      }
    }
    if (!found || found.kind !== 'folder') throw new Error('file_path_collision');
    directory = found.id;
  }
  return directory;
}

export async function writeDraftFile(root: string | null, path: string[], blob: Blob, signal?: AbortSignal) {
  if (!path.length || !filePath(path)) throw new Error('invalid_draft_path');
  if (blob.size > 8 * 1024 * 1024) throw new Error('invalid_file_upload');
  const directory = await draftFolderAt(root, path.slice(0, -1), signal);
  return draftRequest({ action: 'fs_create', directory, name: path.at(-1)!,
    file: await packDraft(new Uint8Array(await blob.arrayBuffer()), blob.type) }, signal);
}

export async function updateDraftFromOutput(document: DraftFile, blob: Blob, signal?: AbortSignal) {
  if (!document.editToken) throw new Error('draft_baseline_invalid');
  if (blob.size > 8 * 1024 * 1024) throw new Error('invalid_file_upload');
  const file = await packDraft(new Uint8Array(await blob.arrayBuffer()), blob.type || document.file.mime);
  return draftRequest({ action: 'fs_save', id: document.entry.id, file, baseline: document.file, editToken: document.editToken }, signal);
}

export function downloadDraft(name: string, file: DraftBytes) {
  const url = URL.createObjectURL(new Blob([decodeBytes(file.contents)], { type: 'application/octet-stream' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
