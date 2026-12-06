import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';
import { filePath, gitBlobSha } from '../_shared/file-bytes.ts';
import { nativeDependency, type NativeApp, type NativeAsset, type NativeRequest } from '../_shared/native-app-contracts.ts';
import { maxFileBytes } from '../_shared/workspace-contracts.ts';
import { writeCommit } from './commits.ts';
import { validateFile } from './file-drafts.ts';
import { isBranch, WorkspaceError } from './git.ts';
import { positiveId } from '../github-connection/github.ts';
import type { Dependencies } from './handler.ts';

export const nativeId = (value: unknown): value is string =>
  typeof value === 'string' && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);
export const nativeConflict = () => new WorkspaceError('native_conflict', 409);
export const nativePending = () => new WorkspaceError('native_pending', 409);
export const invalidNative = () => new WorkspaceError('invalid_request', 400);
const badPackage = () => new WorkspaceError('native_package', 422);
type Metadata = { name: string; description: string; assets: NativeAsset[] };
type Pending = { token: string; head: string; next: Metadata | null };
export type NativeRow = Metadata & { id: string; repository_id: number; branch: string; source_commit: string | null; folder: string; pending: Pending | null };
export const appColumns = 'id,name,description,repository_id,branch,folder,source_commit,assets,pending';

export function appRecord(row: NativeRow): NativeApp {
  return { id: row.id, repositoryId: row.repository_id, branch: row.branch, name: row.name, description: row.description, folder: row.folder, revision: row.source_commit!, assets: row.assets };
}

export function nativeDescription(description: unknown) {
  if (typeof description !== 'string' || description.length > 2000 || description.includes('\0')) throw invalidNative();
  return description.trim();
}

type ManifestEntry = Pick<NativeAsset, 'name' | 'blob'>;
function matches(actual: ManifestEntry[] | null, wanted: ManifestEntry[]) {
  const entries = actual ?? [];
  return entries.length === wanted.length && wanted.every(file =>
    entries.some(entry => entry.name === file.name && entry.blob === file.blob));
}

async function validateBundle(body: Extract<NativeRequest, { action: 'native_publish' }>) {
  const name = typeof body.name === 'string' ? body.name.trim().normalize('NFC') : '';
  if (!name || name.length > 120 || !filePath([name]) || !Array.isArray(body.files) || body.files.length > 4) throw badPackage();
  const description = nativeDescription(body.description);
  const assets: NativeAsset[] = [];
  const names = new Set<string>();
  const kinds = new Set<NativeAsset['kind']>();
  let size = 0;
  for (const file of body.files) {
    const kind = file?.icon === true ? 'icon' : typeof file?.name === 'string' ? nativeDependency(file.name) : undefined;
    if (!kind || !filePath([file.name]) || kinds.has(kind)) throw badPackage();
    const key = file.name.normalize('NFC').toLowerCase();
    if (names.has(key)) throw badPackage();
    names.add(key);
    kinds.add(kind);
    const data = await validateFile(file);
    size += data.size;
    if (size > maxFileBytes || (kind === 'icon' && (!data.mime.startsWith('image/') || data.size > 1024 * 1024))) throw badPackage();
    if (kind !== 'icon') {
      try {
        if (data.bytes.includes(0)) throw badPackage();
        new TextDecoder('utf-8', { fatal: true }).decode(data.bytes);
      } catch { throw badPackage(); }
    }
    assets.push({ name: file.name, kind, mime: data.mime, blob: await gitBlobSha(data.bytes) });
  }
  if (!kinds.has('html')) throw badPackage();
  return { name, description, assets };
}

export async function installation(deps: Pick<Dependencies, 'openGit'>, repositoryId: number) {
  const remote = await deps.openGit();
  const repo = (await remote.repositories()).find(value => value.id === repositoryId);
  if (!repo) throw new WorkspaceError('native_installation', 409);
  return { remote, repo, git: await remote.forRepository(repo.id) };
}

export function nativePublication(client: SupabaseClient) {
  const table = () => client.from('cms_native_apps');
  async function row(id: string) {
    const { data, error } = await table().select(appColumns).eq('id', id).maybeSingle();
    if (error) throw error;
    return data as NativeRow | null;
  }

  async function release(record: NativeRow) {
    const query = record.source_commit ? table().update({ pending: null }) : table().delete();
    const { error } = await query.eq('id', record.id).eq('pending->>token', record.pending!.token);
    if (error) throw error;
  }

  async function finish(record: NativeRow, head: string) {
    const { next, token } = record.pending!;
    const query = next ? table().update({ ...next, source_commit: head, pending: null }) : table().delete();
    const { data, error } = await query.eq('id', record.id).eq('pending->>token', token).select(appColumns).maybeSingle();
    if (error) throw error;
    if (data && !next) return null;
    return (data as NativeRow | null) ?? await row(record.id);
  }

  async function verify(record: NativeRow, repos: Awaited<ReturnType<typeof installation>>) {
    if (record.repository_id !== repos.repo.id) throw nativeConflict();
    const head = await repos.git.requireBranch(repos.repo, record.branch);
    const manifest = await repos.git.nativeFolder(repos.repo, record.branch, record.folder.split('/'), head);
    return { head, manifest };
  }

  async function reconcile(record: NativeRow, repos: Awaited<ReturnType<typeof installation>>) {
    const pending = record.pending;
    if (!pending) return record;
    const { head, manifest } = await verify(record, repos);
    if (head !== pending.head && matches(manifest, pending.next?.assets ?? [])) return await finish(record, head);
    if (head !== pending.head && matches(manifest, record.assets)) {
      await release(record);
      return await row(record.id);
    }
    return record;
  }

  async function publish(body: Extract<NativeRequest, { action: 'native_publish' | 'native_delete' }>, actor: string,
    deps: Pick<Dependencies, 'openGit' | 'isAdmin' | 'commitLimit'>) {
    if (!nativeId(body.id)) throw invalidNative();
    const deletion = body.action === 'native_delete';
    const desired = deletion ? null : await validateBundle(body);
    const parent = !deletion && typeof body.parent === 'string' ? body.parent : '';
    const proposedFolder = parent ? parent + '/' + desired?.name : desired?.name ?? '';
    let record = await row(body.id);
    if (!record && deletion) return { deleted: true };
    if (!record && body.revision !== undefined) throw nativeConflict();
    const selected = !deletion ? body.installation : undefined;
    if (!record && (!selected || !positiveId(selected.repositoryId) || !isBranch(selected.branch))) throw invalidNative();
    const repositoryId = record?.repository_id ?? selected!.repositoryId;
    const branch = record?.branch ?? selected!.branch;
    if (selected && (selected.repositoryId !== repositoryId || selected.branch !== branch)) throw nativeConflict();
    const repos = await installation(deps, repositoryId);
    if (!isBranch(branch)) throw invalidNative();
    if (!record && desired && !body.revision && filePath(proposedFolder.split('/'))) {
      // A new form after a refresh can resume the same pending installation.
      const { data, error } = await table().select(appColumns).eq('repository_id', repos.repo.id)
        .eq('branch', branch).eq('folder', proposedFolder).is('source_commit', null).not('pending', 'is', null).maybeSingle();
      if (error) throw error;
      record = data as NativeRow | null;
    }
    if (record?.pending) {
      const before = record;
      record = await reconcile(record, repos);
      if (before.pending!.next === null && !record && deletion) return { deleted: true };
    }
    if (!record && deletion) return { deleted: true };
    if (!record && body.revision !== undefined) throw nativeConflict();
    const creating = !record?.source_commit;
    const folder = record?.folder ?? proposedFolder;
    if (!folder || !filePath(folder.split('/')) || (creating && folder !== proposedFolder)) throw badPackage();
    const base: NativeRow = record ?? { id: body.id, name: desired!.name, description: '', assets: [], folder,
      repository_id: repos.repo.id, branch, source_commit: null, pending: null };
    if (base.source_commit && body.revision !== base.source_commit) {
      if (desired && !base.pending && base.name === desired.name && base.description === desired.description && matches(base.assets, desired.assets)) {
        return { app: appRecord(base) };
      }
      throw nativeConflict();
    }
    const { head, manifest } = await verify(base, repos);
    if (!matches(manifest, base.assets) || (creating && manifest !== null)) throw nativeConflict();
    const next = desired?.assets ?? [];
    if (desired && !creating && matches(base.assets, next) && !base.pending) {
      const { data, error } = await table().update(desired).eq('id', base.id).eq('source_commit', base.source_commit!)
        .is('pending', null).select(appColumns).maybeSingle();
      if (error) throw error;
      if (!data) throw nativeConflict();
      return { app: appRecord(data as NativeRow) };
    }
    const additions = next.flatMap(file => {
      if (base.assets.some(old => old.name === file.name && old.blob === file.blob) || deletion) return [];
      return [{ path: folder + '/' + file.name, contents: body.files.find(item => item.name === file.name)!.contents! }];
    });
    const deletions = base.assets.filter(old => !next.some(file => file.name === old.name))
      .map(file => ({ path: folder + '/' + file.name }));
    const maximumFiles = await deps.commitLimit?.get();
    if (maximumFiles !== undefined && additions.length + deletions.length > maximumFiles)
      throw new WorkspaceError('commit_limit_exceeded', 409, { maximumFiles });
    if (!repos.remote.write) throw new WorkspaceError('unavailable', 503);
    if (base.pending) {
      if (base.pending.head !== head || (!desired !== !base.pending.next) || !matches(next, base.pending.next?.assets ?? []) ||
          desired?.name !== base.pending.next?.name || desired?.description !== base.pending.next?.description) throw nativePending();
    } else {
      const pending = { token: crypto.randomUUID(), head, next: desired };
      const claim = record
        ? await table().update({ pending }).eq('id', base.id).eq('source_commit', base.source_commit!).is('pending', null).select('id').maybeSingle()
        : await table().insert({ ...base, pending }).select('id').maybeSingle();
      if (claim.error?.code === '23505' || (!claim.error && !claim.data)) throw nativeConflict();
      if (claim.error) throw claim.error;
      base.pending = pending;
    }
    const token = base.pending!.token;
    let sha: string;
    try {
      sha = await writeCommit(async variables => await repos.remote.write!(repos.repo.id, variables, async () => {
        if (!await deps.isAdmin(actor)) throw new WorkspaceError('forbidden', 403);
        await repos.remote.checkConnection();
        if ((await row(base.id))?.pending?.token !== token) throw nativeConflict();
      }), { id: token, repository: repos.repo.name, branch: base.branch, head, files: [],
        message: (deletion ? 'Remove native app: ' : creating ? 'Install native app: ' : 'Update native app: ') + base.name },
      additions, deletions);
    } catch (error) {
      // Another retry may have succeeded. Never clear a claim on an ambiguous GitHub response.
      const recovered = await reconcile(base, repos).catch(() => base);
      if (!recovered && deletion) return { deleted: true };
      if (recovered?.source_commit && !recovered.pending && desired && matches(recovered.assets, desired.assets) &&
          recovered.name === desired.name && recovered.description === desired.description) return { app: appRecord(recovered) };
      throw error instanceof WorkspaceError && error.code !== 'commit_unknown' ? error : nativePending();
    }
    try {
      const saved = await finish(base, sha);
      if (deletion && !saved) return { deleted: true };
      if (desired && saved?.source_commit && !saved.pending && matches(saved.assets, desired.assets) &&
          saved.name === desired.name && saved.description === desired.description) return { app: appRecord(saved) };
    } catch { /* A later list or retry can reconcile the recorded manifest against GitHub. */ }
    throw nativePending();
  }
  return { row, reconcile, publish };
}
