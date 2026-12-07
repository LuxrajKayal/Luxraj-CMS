import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';
import { decodeBytes, encodeBytes, filePath, sha256 } from '../_shared/file-bytes.ts';
import { maxDraftFileBytes, type DraftBytes, type DraftEntry } from '../_shared/draft-filesystem.ts';
import { supportsDraftText } from '../_shared/draft-text.ts';
import { WorkspaceError } from './git.ts';
import { mergeDraftText } from './draft-merge.ts';

type ObjectRow = { id: string; size: number; digest: string; mime: string };
export type WorkingLink = { submissionId: string } | {
  pictureId: string; pictureUrl: string; repositoryId: number; branch: string; path: string; digest: string; originalBlob?: string | null;
};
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
function identifiers(value: unknown): string[] {
  if (!Array.isArray(value) || value.length === 0 || value.length > 1000) throw new WorkspaceError('invalid_request', 400);
  return [...new Set(value.map(id))];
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
  if (error.message === 'draft_changed') throw new WorkspaceError('draft_changed', 409);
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

import { editorTempMime, editorTempRoot } from '../_shared/editor-temporary.ts';

export function createDraftFilesystem(client: SupabaseClient, serviceKey: string) {
  const entries = client.from('cms_working_entries');
  const objects = client.from('cms_working_objects');
  const stages = client.from('cms_working_stage');
  const bucket = client.storage.from('cms-working-files');
  let signingKey: Promise<CryptoKey> | undefined;
  function tokenKey() {
    return signingKey ??= crypto.subtle.importKey('raw', new TextEncoder().encode(serviceKey),
      { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  }
  const tokenMessage = (fileId: string, digest: string) => new TextEncoder().encode('luxraj-draft-edit:' + fileId + ':' + digest);
  async function document(record: DraftEntry, file: DraftBytes, legacy: boolean) {
    if (legacy) return { entry: record, file };
    const signature = await crypto.subtle.sign('HMAC', await tokenKey(), tokenMessage(record.id, file.sha256));
    return { entry: record, file, editToken: encodeBytes(new Uint8Array(signature)) };
  }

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
    for (let attempt = 0; attempt < 5; attempt++) {
      const record = await getEntry(fileId);
      const generation = legacy ? record.legacy : record.generation;
      if (!generation) throw new WorkspaceError('draft_missing', 404);
      const { data, error } = await objects.select('id,size,digest,mime').eq('id', generation).maybeSingle<ObjectRow>();
      if (error) databaseError(error);
      try {
        if (!data) throw new WorkspaceError('file_integrity', 503);
        const bytes = await download(data);
        return await document(record, { contents: encodeBytes(bytes), size: data.size, sha256: data.digest, mime: data.mime }, legacy);
      } catch (error) {
        const latest = await getEntry(fileId);
        if ((legacy ? latest.legacy : latest.generation) === generation) throw error;
      }
    }
    throw new WorkspaceError('draft_busy', 409);
  }
  async function purge(generations: string[]) {
    if (!generations.length) return false;
    const removed = await bucket.remove(generations);
    if (removed.error) return true;
    const deleted = await objects.delete().eq('state', 'trash').in('id', generations);
    return !!deleted.error;
  }
  async function recover() {
    try {
      while (true) {
        const { data, error } = await objects.select('id').eq('state', 'trash').order('id').limit(100);
        if (error) return true;
        if (!data.length) return false;
        if (await purge(data.map(item => item.id as string))) return true;
      }
    } catch { return true; }
  }
  async function discard(generation: string) {
    const { data, error } = await objects.update({ state: 'trash' }).eq('id', generation).eq('state', 'writing')
      .select('id').maybeSingle();
    if (error || !data) return;
    await purge([generation]);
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
  async function create(directory: string | null, entryName: string, generation?: string, link?: WorkingLink) {
    const { data, error } = await client.rpc(link ? 'cms_working_create_link' : 'cms_working_create', {
      directory, entry_name: entryName, generation: generation ?? null, ...(link ? { link } : {}),
    });
    if (error) databaseError(error);
    return await getEntry(data as string);
  }
  async function resolveDirectory(path: unknown, createMissing = false): Promise<string | null> {
    if (!filePath(path)) throw new WorkspaceError('invalid_draft_path', 400);
    path.forEach(name);
    if (createMissing && path[0] !== editorTempRoot) throw new WorkspaceError('editor_temp_reserved', 409);
    if (!path.length) return null;
    const { data, error } = await client.rpc('cms_working_resolve_directory', {
      segments: path, create_missing: createMissing,
    });
    if (error) databaseError(error);
    return id(data);
  }
  async function listChildren(directory: string | null) {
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
    return files;
  }
  async function createFile(directoryValue: unknown, entryNameValue: unknown, payload: unknown, link?: WorkingLink) {
    const directory = directoryValue === null ? null : id(directoryValue);
    const entryName = name(entryNameValue);
    const { file, bytes } = await checkedDraftBytes(payload);
    await recover();
    const generation = await upload(file, bytes);
    try {
      const created = await create(directory, entryName, generation, link);
      return created.generation === generation ? await document(created, file, false) : await read(created.id, false);
    } catch (error) {
      await discard(generation).catch(() => undefined);
      throw error;
    }
  }

  async function save(body: Record<string, unknown>, validatedCurrent?: Awaited<ReturnType<typeof read>>) {
    const fileId = id(body.id);
    const submitted = await checkedDraftBytes(body.file);
    const baseline = body.replace === true ? null : await checkedDraftBytes(body.baseline);
    const expected = baseline ? null : id(body.expected);
    if (baseline) {
      const signature = body.editToken;
      if (typeof signature !== 'string' || !/^[A-Za-z0-9+/]{43}=$/.test(signature) ||
        !await crypto.subtle.verify('HMAC', await tokenKey(), decodeBytes(signature), tokenMessage(fileId, baseline.file.sha256))) {
        throw new WorkspaceError('draft_baseline_invalid', 409);
      }
    }
    await recover();
    for (let attempt = 0; attempt < 16; attempt++) {
      const current = attempt === 0 && validatedCurrent?.entry.id === fileId ? validatedCurrent : await read(fileId, false);
      if (expected && expected !== current.entry.generation) throw new WorkspaceError('draft_changed', 409);
      let { file, bytes } = submitted;
      if (baseline?.file.sha256 === file.sha256) return current;
      if (baseline && baseline.file.sha256 !== current.file.sha256 && supportsDraftText(current.entry.name, current.file.mime)) {
        bytes = mergeDraftText(baseline.bytes, decodeBytes(current.file.contents), bytes);
        if (bytes.length > maxDraftFileBytes) throw new WorkspaceError('invalid_file_upload', 422);
        file = { ...file, contents: encodeBytes(bytes), size: bytes.length, sha256: await sha256(bytes) };
      }
      const generation = file.sha256 === current.file.sha256 ? null : await upload(file, bytes);
      try {
        const { data, error } = await client.rpc('cms_working_save', {
          file_id: fileId, expected: current.entry.generation, generation,
        });
        if (error) databaseError(error);
        if (data) {
          if (!generation) return current;
          await recover();
          return await read(fileId, false);
        }
      } finally {
        if (generation) await discard(generation).catch(() => undefined);
      }
    }
    throw new WorkspaceError('draft_busy', 409);
  }

  async function entryPath(fileId: string) {
    const path: string[] = [];
    let current: string | null = fileId;
    while (current) {
      if (path.length >= 64) throw new WorkspaceError('draft_changed', 409);
      const record = await getEntry(current);
      path.unshift(record.name);
      current = record.parentId;
    }
    return path;
  }
  async function assertNotTemp(fileId: string) {
    if ((await entryPath(fileId))[0]?.toLowerCase() === editorTempRoot) {
      throw new WorkspaceError('editor_temp_reserved', 409);
    }
    const record = await getEntry(fileId);
    if (record.generation) {
      const { data, error } = await objects.select('mime').eq('id', record.generation).maybeSingle();
      if (error) databaseError(error);
      if (data?.mime === editorTempMime) throw new WorkspaceError('editor_temp_reserved', 409);
    }
  }
  async function assertOrdinaryDestination(directory: unknown, nameValue: unknown) {
    const entryName = name(nameValue);
    if (directory === null) {
      if (entryName.toLowerCase() === editorTempRoot) throw new WorkspaceError('editor_temp_reserved', 409);
    } else await assertNotTemp(id(directory));
  }
  async function assertStageable(ids: string[]) {
    for (const root of ids) await assertNotTemp(root);
    // The publication adapter rechecks MIME and the reserved path as well,
    // so a concurrent move/save cannot make an editing envelope publishable.
    for (let offset = 0;; offset += 500) {
      const { data, error } = await client.rpc('cms_working_subtree', { root_ids: ids }).range(offset, offset + 499);
      if (error) databaseError(error);
      const generations = [...new Set((data as { origin: string | null }[]).flatMap(row => row.origin ? [row.origin] : []))];
      for (let start = 0; start < generations.length; start += 100) {
        const result = await objects.select('id').eq('mime', editorTempMime).in('id', generations.slice(start, start + 100)).limit(1);
        if (result.error) databaseError(result.error);
        if (result.data?.length) throw new WorkspaceError('editor_temp_reserved', 409);
      }
      if (data.length < 500) break;
    }
  }
  async function deleteExact(fileId: string, generation: string) {
    // The existing deletion token includes Origin and Legacy generation IDs.
    // Preview first, recheck the generation, then delete using the exact token.
    try {
      const preview = await request({ action: 'fs_delete_preview', ids: [fileId] }) as { token: string };
      const current = await getEntry(fileId);
      if (current.generation !== generation) return { retained: true, cleanupPending: false };
      const result = await request({ action: 'fs_delete', ids: [fileId], token: preview.token }) as { cleanupPending: boolean };
      return { retained: false, cleanupPending: result.cleanupPending };
    } catch (error) {
      if (error instanceof WorkspaceError && error.code === 'draft_changed') return { retained: true, cleanupPending: false };
      if (error instanceof WorkspaceError && error.code === 'draft_missing') return { retained: false, cleanupPending: await recover() };
      throw error;
    }
  }
  const request = async (body: Record<string, unknown>) => {
    switch (body.action) {
      case 'fs_list': {
        const directory = body.directory === null ? null : id(body.directory);
        const ancestors: DraftEntry[] = [];
        let current = directory;
        while (current) {
          if (ancestors.length >= 64 || ancestors.some(folder => folder.id === current)) {
            throw new WorkspaceError('draft_changed', 409);
          }
          const folder = await getEntry(current);
          if (folder.kind !== 'folder') throw new WorkspaceError('draft_missing', 404);
          ancestors.unshift(folder);
          current = folder.parentId;
        }
        return { entries: await listChildren(directory), ancestors };
      }
      case 'fs_list_path': {
        const directory = await resolveDirectory(body.path);
        return { directory, entries: await listChildren(directory) };
      }
      case 'fs_read':
        if (body.version !== undefined && body.version !== 'origin' && body.version !== 'legacy') {
          throw new WorkspaceError('invalid_request', 400);
        }
        return await read(id(body.id), body.version === 'legacy');
      case 'fs_stat':
        return { entry: await getEntry(id(body.id)) };
      case 'fs_count': {
        const { count, error } = await entries.select('id', { count: 'exact', head: true }).eq('kind', 'file');
        if (error) databaseError(error);
        return { count: count ?? 0 };
      }
      case 'fs_cutover_status': {
        const { data, error } = await client.from('cms_working_cutover').select('detached').eq('singleton', true).single();
        if (error) databaseError(error);
        return { detached: data.detached as boolean };
      }
      case 'fs_mkdir':
        await assertOrdinaryDestination(body.directory, body.name);
        return { entry: await create(body.directory === null ? null : id(body.directory), name(body.name)) };
      case 'fs_create':
        await assertOrdinaryDestination(body.directory, body.name);
        if ((body.file as DraftBytes | undefined)?.mime === editorTempMime) throw new WorkspaceError('editor_temp_reserved', 409);
        return await createFile(body.directory, body.name, body.file);
      case 'fs_save':
        await assertNotTemp(id(body.id));
        if ((body.file as DraftBytes | undefined)?.mime === editorTempMime) throw new WorkspaceError('editor_temp_reserved', 409);
        return await save(body);
      case 'fs_restore': {
        const fileId = id(body.id);
        await assertNotTemp(fileId);
        const { error } = await client.rpc('cms_working_restore', { file_id: fileId, expected: id(body.legacy) });
        if (error) databaseError(error);
        return { entry: await getEntry(fileId), cleanupPending: await recover() };
      }
      case 'fs_move': {
        const entryId = id(body.id);
        const directory = body.directory === null ? null : id(body.directory);
        await assertNotTemp(entryId);
        await assertOrdinaryDestination(directory, body.name);
        const { error } = await client.rpc('cms_working_move', { entry_id: entryId, directory, entry_name: name(body.name) });
        if (error) databaseError(error);
        return { entry: await getEntry(entryId) };
      }
      case 'fs_delete_preview':
      case 'fs_delete': {
        const preview = body.action === 'fs_delete_preview';
        if (!preview && (typeof body.token !== 'string' || !/^[a-f0-9]{32}$/.test(body.token))) {
          throw new WorkspaceError('invalid_request', 400);
        }
        const { data, error } = await client.rpc('cms_working_delete', {
          root_ids: identifiers(body.ids), expected: preview ? null : body.token,
        });
        if (error) databaseError(error);
        return preview ? data : { ...data, cleanupPending: await recover() };
      }
      case 'fs_clear_preview':
      case 'fs_clear': {
        const preview = body.action === 'fs_clear_preview';
        if (!preview && (typeof body.token !== 'string' || !/^[a-f0-9]{32}$/.test(body.token))) {
          throw new WorkspaceError('invalid_request', 400);
        }
        // Clearing ordinary drafts must not silently discard saved editor work.
        // Recompute the selected ordinary roots at confirmation; the existing
        // subtree token still protects against intervening modifications.
        const rootIds: string[] = [];
        for (let offset = 0;; offset += 500) {
          const roots = await entries.select('id,name').is('parent_id', null).order('id').range(offset, offset + 499);
          if (roots.error) databaseError(roots.error);
          rootIds.push(...roots.data.filter(row => row.name.toLowerCase() !== editorTempRoot).map(row => row.id));
          if (roots.data.length < 500) break;
        }
        const { data, error } = await client.rpc('cms_working_delete', { root_ids: rootIds, expected: preview ? null : body.token });
        if (error) databaseError(error);
        return preview ? data : { ...data, cleanupPending: await recover() };
      }
      case 'fs_recover': {
        if (body.cancel !== undefined) {
          const { error } = await objects.update({ state: 'trash' }).eq('state', 'writing').in('id', identifiers(body.cancel));
          if (error) databaseError(error);
        }
        const cleanupPending = await recover();
        const { data, error } = await objects.select('id').eq('state', 'writing').order('id').limit(100);
        if (error) databaseError(error);
        return { cleanupPending, unfinished: data.map(item => item.id) };
      }
      case 'fs_stage_list': {
        type StageRow = { entry_id: string; revision: string; path: string; entry: { current: { size: number } } };
        const files = [];
        const query = stages.select(
          'entry_id,revision,path,entry:cms_working_entries!inner(current:cms_working_objects!cms_working_entries_origin_fkey(size))',
        ).order('path').order('entry_id');
        for (let offset = 0;; offset += 500) {
          const { data, error } = await query.range(offset, offset + 499).returns<StageRow[]>();
          if (error) databaseError(error);
          files.push(...data.map(row => ({ entryId: row.entry_id, path: row.path, revision: row.revision, size: row.entry.current.size })));
          if (data.length < 500) break;
        }
        return { files };
      }
      case 'fs_stage':
      case 'fs_unstage': {
        if (body.version !== undefined || body.generation !== undefined) throw new WorkspaceError('invalid_request', 400);
        const ids = identifiers(body.ids);
        if (body.action === 'fs_stage') await assertStageable(ids);
        const { data, error } = await client.rpc('cms_working_stage_edit', {
          root_ids: ids, stage: body.action === 'fs_stage',
        });
        if (error) databaseError(error);
        return { changed: data as number };
      }
      default:
        throw new WorkspaceError('invalid_request', 400);
    }
  };
  return Object.assign(request, { read, purge, createFile, save, entryPath, resolveDirectory, assertNotTemp, deleteExact, createDirectory: async (directory: string | null, entryName: string) => create(directory, name(entryName)) });
}
