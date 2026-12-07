import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';
import { decodeBytes, encodeBytes, filePath, sha256 } from '../_shared/file-bytes.ts';
import { maxDraftFileBytes, type DraftBytes, type DraftEntry } from '../_shared/draft-filesystem.ts';
import { WorkspaceError } from './git.ts';

type ObjectRow = { id: string; size: number; digest: string; mime: string };
type EntryRow = {
  id: string; parent_id: string | null; name: string; kind: DraftEntry['kind'];
  origin: string | null; legacy: string | null; updated_at: string; current: { size: number } | null;
};
const entryColumns = 'id,parent_id,name,kind,origin,legacy,updated_at,current:cms_working_objects!cms_working_entries_origin_fkey(size)';
const uuidPattern = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i;
function id(value: unknown): string {
  if (typeof value !== 'string' || !uuidPattern.test(value)) throw new WorkspaceError('invalid_request', 400);
  return value.toLowerCase();
}
function name(value: unknown): string {
  if (typeof value !== 'string' || !filePath([value]) || value.normalize() !== value || value.trim() !== value ||
    /[:*?"<>|]|\.$|^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(value)) {
    throw new WorkspaceError('invalid_draft_path', 400);
  }
  return value;
}
function entry(row: EntryRow): DraftEntry {
  return {
    id: row.id, parentId: row.parent_id, name: row.name, kind: row.kind,
    generation: row.origin, legacy: row.legacy, updatedAt: row.updated_at, size: row.current?.size ?? null,
  };
}

function databaseError(error: { code?: string; message: string; details?: string | null }): never {
  if (error.code === '23505') throw new WorkspaceError('file_path_collision', 409);
  if (error.code === '23514') throw new WorkspaceError('invalid_draft_path', 400);
  if (error.message === 'draft_missing') throw new WorkspaceError('draft_missing', 404);
  if (error.message === 'invalid_draft_path') throw new WorkspaceError(error.message, 400);
  if (error.message === 'database_limit' || error.message === 'file_limit') {
    const details: object = error.details ? JSON.parse(error.details) : {};
    throw new WorkspaceError(error.message, 409, details);
  }
  if (error.message === 'file_usage_unavailable' || error.message === 'file_integrity') {
    throw new WorkspaceError(error.message, 503);
  }
  throw error;
}

export async function checkedDraftBytes(input: unknown) {
  const file = input as DraftBytes | null;
  if (!file || typeof file.contents !== 'string' || typeof file.mime !== 'string' ||
    !/^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/i.test(file.mime) || file.mime.length > 128 ||
    !Number.isInteger(file.size) || file.size < 0 || file.size > maxDraftFileBytes ||
    file.contents.length !== 4 * Math.ceil(file.size / 3) || !/^[a-f0-9]{64}$/.test(file.sha256)) {
    throw new WorkspaceError('invalid_file_upload', 400);
  }
  let bytes: Uint8Array<ArrayBuffer>;
  try { bytes = decodeBytes(file.contents); } catch { throw new WorkspaceError('invalid_file_upload', 400); }
  if (bytes.length !== file.size || await sha256(bytes) !== file.sha256) throw new WorkspaceError('file_integrity', 400);
  return { file, bytes };
}

export function createDraftFilesystem(client: SupabaseClient) {
  const entries = client.from('cms_working_entries');
  const objects = client.from('cms_working_objects');
  const bucket = client.storage.from('cms-working-files');

  async function getEntry(fileId: string) {
    const { data, error } = await entries.select(entryColumns).eq('id', fileId).maybeSingle<EntryRow>();
    if (error) databaseError(error);
    if (!data) throw new WorkspaceError('draft_missing', 404);
    return entry(data);
  }
  async function download(object: ObjectRow) {
    const { data, error } = await bucket.download(object.id);
    if (error || data.size !== object.size) throw new WorkspaceError('file_integrity', 503);
    const bytes = new Uint8Array(await data.arrayBuffer());
    if (await sha256(bytes) !== object.digest) throw new WorkspaceError('file_integrity', 503);
    return bytes;
  }
  async function read(fileId: string, legacy: boolean) {
    const record = await getEntry(fileId);
    const generation = legacy ? record.legacy : record.generation;
    if (!generation) throw new WorkspaceError('draft_missing', 404);
    const { data, error } = await objects.select('id,size,digest,mime').eq('id', generation).maybeSingle<ObjectRow>();
    if (error) databaseError(error);
    if (!data) throw new WorkspaceError('draft_missing', 404);
    const bytes = await download(data);
    return { entry: record, file: { contents: encodeBytes(bytes), size: data.size, sha256: data.digest, mime: data.mime } };
  }
  async function discard(generation: string) {
    const { data, error } = await objects.update({ state: 'trash' }).eq('id', generation).eq('state', 'writing')
      .select('id').maybeSingle();
    if (error || !data) return;
    const removed = await bucket.remove([generation]);
    if (!removed.error) await objects.delete().eq('state', 'trash').eq('id', generation);
  }
  async function upload(file: DraftBytes, bytes: Uint8Array<ArrayBuffer>) {
    const { data, error } = await client.rpc('cms_working_reserve', {
      byte_count: file.size, sha: file.sha256, media_type: file.mime,
    });
    if (error) databaseError(error);
    const generation = data as string;
    try {
      const result = await bucket.upload(generation, bytes, { contentType: 'application/octet-stream', upsert: false });
      if (result.error) throw new WorkspaceError('file_upload_failed', 503);
      await download({ id: generation, size: file.size, digest: file.sha256, mime: file.mime });
      return generation;
    } catch (error) {
      await discard(generation).catch(() => undefined);
      throw error;
    }
  }
  async function create(directory: string | null, entryName: string, generation?: string) {
    const { data, error } = await client.rpc('cms_working_create', {
      directory, entry_name: entryName, generation: generation ?? null,
    });
    if (error) databaseError(error);
    return await getEntry(data as string);
  }

  return async (body: Record<string, unknown>) => {
    switch (body.action) {
      case 'fs_list': {
        const directory = body.directory === null ? null : id(body.directory);
        const ancestors: DraftEntry[] = [];
        let current = directory;
        while (current) {
          const folder = await getEntry(current);
          if (folder.kind !== 'folder') throw new WorkspaceError('draft_missing', 404);
          ancestors.unshift(folder);
          current = folder.parentId;
        }
        const result = entries.select(entryColumns).order('name').order('id');
        if (directory) result.eq('parent_id', directory);
        else result.is('parent_id', null);
        const files: DraftEntry[] = [];
        for (let offset = 0;; offset += 500) {
          const { data, error } = await result.range(offset, offset + 499).returns<EntryRow[]>();
          if (error) databaseError(error);
          files.push(...data.map(entry));
          if (data.length < 500) break;
        }
        return { entries: files, ancestors };
      }
      case 'fs_read':
        if (body.version !== undefined && body.version !== 'origin' && body.version !== 'legacy') {
          throw new WorkspaceError('invalid_request', 400);
        }
        return await read(id(body.id), body.version === 'legacy');
      case 'fs_mkdir':
        return { entry: await create(body.directory === null ? null : id(body.directory), name(body.name)) };
      case 'fs_create': {
        const directory = body.directory === null ? null : id(body.directory);
        const entryName = name(body.name);
        const { file, bytes } = await checkedDraftBytes(body.file);
        const generation = await upload(file, bytes);
        try {
          return { entry: await create(directory, entryName, generation), file };
        } catch (error) {
          await discard(generation).catch(() => undefined);
          throw error;
        }
      }
      default:
        throw new WorkspaceError('invalid_request', 400);
    }
  };
}
