import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';
import { positiveId } from '../github-connection/github.ts';
import { decodeBytes, encodeBytes, filePath, sha256 } from '../_shared/file-bytes.ts';
import { allowsNativePath, type NativeDraft, type NativeGrant, type NativeRequest, type NativeScope } from '../_shared/native-app-contracts.ts';
import { mockR2Bucket, mockR2Prefixes, isDraftId, validRelativePath, validDraftGrant, validMockR2Grant, type DraftGrant, type MockR2Grant, type UniversalDraft } from '../_shared/universal-drafts.ts';
import type { FilePayload } from '../_shared/workspace-contracts.ts';
import { validateFile } from './file-drafts.ts';
import { isBranch, isCommit, WorkspaceError } from './git.ts';
import type { Dependencies } from './handler.ts';
import { appColumns, appRecord, installation, invalidNative, nativeConflict,
  nativeDescription, nativeId, nativePublication, type NativeRow } from './native-publication.ts';

type GrantRow = { repository_id: number; branch: string; path: string; kind: NativeGrant['kind'] };
const fromGrant = (row: GrantRow): NativeGrant => ({ repositoryId: row.repository_id, branch: row.branch, path: row.path, kind: row.kind });
const forbidden = () => new WorkspaceError('forbidden', 403);
const revoked = () => new WorkspaceError('assignment_revoked', 403);
const missing = () => new WorkspaceError('native_draft_locked', 404);
const segments = (path: unknown) => {
  if (typeof path !== 'string') throw invalidNative();
  const parts = path ? path.split('/') : [];
  if (!filePath(parts)) throw invalidNative();
  return parts;
};
const scopeOf = (value: Partial<NativeScope>): NativeScope => {
  if (!positiveId(value.repositoryId) || !isBranch(value.branch)) throw invalidNative();
  return { repositoryId: value.repositoryId, branch: value.branch };
};
function value<T>(result: { data: T; error: { message: string } | null }): T {
  if (result.error) {
    const code = result.error.message;
    if (['forbidden', 'member_forbidden', 'assignment_revoked'].includes(code)) throw new WorkspaceError(code, 403);
    if (['native_conflict', 'member_file_conflict'].includes(code)) throw new WorkspaceError(code, 409);
    if (code === 'member_storage_limit') throw new WorkspaceError(code, 422);
    if (code === 'database_limit') throw new WorkspaceError(code, 422);
    throw result.error;
  }
  return result.data;
}

async function allRows<T>(read: (start: number, end: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const rows: T[] = [];
  for (let start = 0; ; start += 500) {
    const page = value(await read(start, start + 499)) ?? [];
    rows.push(...page);
    if (page.length < 500) return rows;
  }
}

export function createNativeApps(client: SupabaseClient) {
  const publication = nativePublication(client);
  const apps = () => client.from('cms_native_apps');
  const assignments = () => client.from('cms_native_app_assignments');
  const repositoryGrants = () => client.from('cms_native_repository_grants');
  const members = () => client.from('cms_members');

  async function activeMember(id: string) {
    return !!value(await members().select('user_id').eq('user_id', id).eq('disabled', false).maybeSingle());
  }
  async function grants(id: string) {
    return (await allRows<GrantRow>((first, last) => repositoryGrants().select('repository_id,branch,path,kind').eq('user_id', id)
      .order('repository_id').order('branch').order('path').order('kind').range(first, last))).map(fromGrant);
  }
  async function appIds(id: string) {
    return (await allRows<{ app_id: string }>((first, last) => assignments().select('app_id').eq('user_id', id)
      .order('app_id').range(first, last))).map(row => row.app_id);
  }

  return async (body: NativeRequest, actor: string, deps: Dependencies) => {
    const member = 'member' in body && body.member === true;
    const appId = 'appId' in body ? body.appId : undefined;
    async function authorize(requireApp = member && body.action !== 'native_list') {
      if (member) {
        if (!await activeMember(actor)) throw new WorkspaceError('member_forbidden', 403);
        if (requireApp && (!nativeId(appId) || !value(await assignments().select('app_id')
          .eq('user_id', actor).eq('app_id', appId).maybeSingle()))) throw revoked();
      } else if (!await deps.isAdmin(actor)) throw forbidden();
    }
    async function repoFor(repositoryId: number) {
      if (!positiveId(repositoryId)) throw invalidNative();
      const remote = await deps.openGit();
      const repo = (await remote.repositories()).find(item => item.id === repositoryId);
      if (!repo) throw new WorkspaceError('repository_out_of_scope', 403);
      return { remote, repo, git: await remote.forRepository(repo.id) };
    }
    async function checkScope(scope: NativeScope, path: string, directory: boolean) {
      if (!member) return [];
      const rules = await grants(actor);
      if (!rules.some(rule => allowsNativePath(rule, scope, path, directory))) throw forbidden();
      return rules;
    }
    function adminOnly() { if (member) throw forbidden(); }

    await authorize();
    switch (body.action) {
      case 'native_list': {
        const ids = member ? new Set(await appIds(actor)) : undefined;
        if (!member) {
          const pending = await allRows<NativeRow>((first, last) => apps().select(appColumns).not('pending', 'is', null).order('id').range(first, last));
          if (pending.length) {
            for (const record of pending) {
              const repos = await installation(deps, record.repository_id).catch(() => null);
              if (repos) await publication.reconcile(record, repos).catch(() => undefined);
            }
          }
        }
        const rows = await allRows<NativeRow>((first, last) => apps().select(appColumns).not('source_commit', 'is', null).order('name').order('id').range(first, last));
        await authorize();
        const current = member ? new Set(await appIds(actor)) : undefined;
        return { apps: rows.filter(row => !ids || (ids.has(row.id) && current!.has(row.id))).map(appRecord),
          pending: !member && !!value(await apps().select('id').not('pending', 'is', null).limit(1).maybeSingle()) };
      }
      case 'native_open': {
        if (!nativeId(body.appId)) throw invalidNative();
        const row = await publication.row(body.appId);
        if (!row?.source_commit) throw revoked();
        const { repo, git, remote } = await installation(deps, row.repository_id);
        if (row.repository_id !== repo.id) throw nativeConflict();
        const assets = body.iconOnly ? row.assets.filter(file => file.kind === 'icon') : row.assets;
        const files = await Promise.all(assets.map(async asset => {
          const file = await git.fileAtCommit(repo, row.source_commit!, [...row.folder.split('/'), asset.name]);
          if (!file || file.contents === null || file.blob !== asset.blob) throw new WorkspaceError('file_integrity', 409);
          return { ...asset, contents: file.contents };
        }));
        await remote.checkConnection();
        await authorize();
        return { app: appRecord(row), files };
      }
      case 'native_publish':
      case 'native_delete':
        adminOnly();
        return publication.publish(body, actor, deps);
      case 'native_description': {
        adminOnly();
        if (!nativeId(body.id)) throw invalidNative();
        const row = value(await apps().update({ description: nativeDescription(body.description) }).eq('id', body.id)
          .not('source_commit', 'is', null).is('pending', null).select(appColumns).maybeSingle()) as NativeRow | null;
        if (!row) throw nativeConflict();
        return { app: appRecord(row) };
      }
      case 'native_members': {
        adminOnly();
        const records = await allRows<{ user_id: string; full_name: string; role: string; approved_picture_url: string | null }>((first, last) =>
          members().select('user_id,full_name,role,approved_picture_url').eq('disabled', false).order('full_name').order('user_id').range(first, last));
        return { members: records.map(row => ({ id: row.user_id, name: row.full_name, role: row.role, avatar: row.approved_picture_url })) };
      }
      case 'native_assignment':
      case 'native_assign': {
        adminOnly();
        if (!nativeId(body.userId) || !await activeMember(body.userId)) throw invalidNative();
        if (body.action === 'native_assign') {
          const { appIds: selected, access } = body.assignment ?? {};
          if (!Array.isArray(selected) || selected.length > 500 || !selected.every(nativeId) ||
              !Array.isArray(access) || access.length > 500) throw invalidNative();
          const key = ({ repositoryId, branch, path, kind }: NativeGrant) => JSON.stringify([repositoryId, branch, path, kind]);
          const current = new Set((await grants(body.userId)).map(key));
          const scopes = new Map<number, Awaited<ReturnType<typeof repoFor>>>();
          for (const entry of access) {
            if (!entry || !['file', 'folder'].includes(entry.kind)) throw invalidNative();
            const scope = scopeOf(entry);
            const path = segments(entry.path);
            if (!path.length && entry.kind === 'file') throw invalidNative();
            // Assignment removal and unchanged grants do not depend on a GitHub round trip.
            if (current.has(key(entry))) continue;
            let repos = scopes.get(scope.repositoryId);
            if (!repos) { repos = await repoFor(scope.repositoryId); scopes.set(scope.repositoryId, repos); }
            if (entry.kind === 'folder') await repos.git.fileManagerTree(repos.repo, scope.branch, path, true);
            else {
              const directory = await repos.git.fileManagerTree(repos.repo, scope.branch, path.slice(0, -1), true);
              if (!directory.entries.some(file => file.name === path.at(-1) && file.kind === 'file')) throw invalidNative();
            }
          }
          for (const repos of scopes.values()) await repos.remote.checkConnection();
          const draftAccess = body.assignment.draftAccess;
          const r2Access = body.assignment.r2Access;
          if (draftAccess !== undefined && (!Array.isArray(draftAccess) || draftAccess.length > 500 ||
              !draftAccess.every(g => validDraftGrant(g) && selected.includes(g.appId)))) throw invalidNative();
          if (r2Access !== undefined && (!Array.isArray(r2Access) || r2Access.length > 500 ||
              !r2Access.every(g => validMockR2Grant(g) && selected.includes(g.appId)))) throw invalidNative();
          const params = { actor, target: body.userId, apps: [...new Set(selected)],
            grants: access.map(entry => ({ repository_id: entry.repositoryId, branch: entry.branch, path: entry.path, kind: entry.kind })) };
          if (draftAccess !== undefined || r2Access !== undefined) {
            value(await client.rpc('cms_set_native_assignment_v2', { ...params,
              draft_grants: draftAccess?.map(g => ({app_id:g.appId,owner_id:g.ownerId,origin:g.origin,kind:g.kind,file_id:g.fileId,folder_id:g.folderId,path:g.path})) ?? null,
              r2_grants: r2Access?.map(g => ({app_id:g.appId,bucket:g.bucket,path:g.path,kind:g.kind})) ?? null }));
          } else value(await client.rpc('cms_set_native_assignment', params));
        }
        const [assigned, access] = await Promise.all([appIds(body.userId), grants(body.userId)]);
        const draftRows = await allRows<{app_id:string;owner_id:string;origin:DraftGrant['origin'];kind:DraftGrant['kind'];file_id:string|null;folder_id:string|null;path:string}>((first,last) =>
          client.from('cms_native_draft_grants').select('app_id,owner_id,origin,kind,file_id,folder_id,path').eq('user_id',body.userId).order('app_id').order('path').range(first,last));
        const r2Rows = await allRows<{app_id:string;bucket:string;kind:MockR2Grant['kind'];path:string}>((first,last) =>
          client.from('cms_native_mock_r2_grants').select('app_id,bucket,kind,path').eq('user_id',body.userId).order('app_id').order('path').range(first,last));
        const draftAccess: DraftGrant[] = draftRows.map(g=>({appId:g.app_id,ownerId:g.owner_id,origin:g.origin,kind:g.kind,fileId:g.file_id,folderId:g.folder_id,path:g.path}));
        const r2Access: MockR2Grant[] = r2Rows.map(g=>({appId:g.app_id,bucket:g.bucket,path:g.path,kind:g.kind}));
        return { appIds: assigned, access, ...(draftAccess.length ? {draftAccess} : {}), ...(r2Access.length ? {r2Access} : {}) };
      }
      case 'native_repositories': {
        const remote = await deps.openGit();
        const all = await remote.repositories();
        const allowed = member ? new Set((await grants(actor)).map(rule => rule.repositoryId)) : undefined;
        await remote.checkConnection();
        await authorize();
        return { repositories: all.filter(repo => !allowed || allowed.has(repo.id)), selection: member ? null : await deps.getPreference(actor) };
      }
      case 'native_branches': {
        if (member) {
          const branches = [...new Set((await grants(actor)).filter(rule => rule.repositoryId === body.repositoryId).map(rule => rule.branch))];
          await authorize();
          return { branches };
        }
        const { repo, git, remote } = await repoFor(body.repositoryId);
        const branches = await git.branches(repo);
        await remote.checkConnection();
        await authorize();
        return { branches };
      }
      case 'native_tree':
      case 'native_read': {
        const scope = scopeOf(body);
        const path = segments(body.path);
        const directory = body.action === 'native_tree';
        if (!directory && !path.length) throw invalidNative();
        await checkScope(scope, body.path, directory);
        const { repo, git, remote } = await repoFor(scope.repositoryId);
        const result = directory ? await git.fileManagerTree(repo, scope.branch, path, true)
          : await git.websiteFile(repo, scope.branch, path, isCommit(body.commit) ? body.commit : await git.requireBranch(repo, scope.branch), true);
        await remote.checkConnection();
        await authorize();
        const rules = await checkScope(scope, body.path, directory);
        if (directory && result && 'entries' in result) return { ...result,
          entries: member ? result.entries.filter(item => rules.some(rule => allowsNativePath(rule, scope,
            [...path, item.name].join('/'), item.kind === 'folder'))) : result.entries };
        if (!result || !('contents' in result) || result.contents === null) throw new WorkspaceError('file_too_large', 422);
        return result;
      }
      case 'native_mock_r2_access': {
        if(!member)return {grants:mockR2Prefixes.map(path=>({appId:appId??'',bucket:mockR2Bucket,path,kind:'folder'}))};
        const rows=await allRows<{app_id:string;bucket:string;kind:MockR2Grant['kind'];path:string}>((first,last)=>
          client.from('cms_native_mock_r2_grants').select('app_id,bucket,kind,path').eq('user_id',actor).eq('app_id',appId!)
            .order('path').range(first,last));
        await authorize();
        return {grants:rows.map(g=>({appId:g.app_id,bucket:g.bucket,kind:g.kind,path:g.path}))};
      }
      case 'native_workspace_drafts': {
        type Row = { id:string; owner_id:string; owner_name:string; origin:UniversalDraft['origin']; name:string; path:string; folder_id:string|null; size_bytes:number; mime:string; digest:string; locked:boolean };
        const rows = await allRows<Row>((first,last) => client.rpc('cms_universal_draft_list',{actor,app:appId ?? null,member_mode:member})
          .order('origin').order('id').range(first,last));
        await authorize();
        const drafts: UniversalDraft[] = rows.map(row => ({id:row.id,ownerId:row.owner_id,ownerName:row.owner_name,origin:row.origin,
          name:row.name,path:row.path,folderId:row.folder_id,size:row.size_bytes,mime:row.mime,digest:row.digest,locked:row.locked}));
        return {drafts};
      }
      case 'native_workspace_draft': {
        if (!isDraftId(body.id) || !['member','admin'].includes(body.origin)) throw invalidNative();
        const draft = value(await client.rpc('cms_universal_draft_read',{actor,app:appId ?? null,member_mode:member,file_id:body.id,file_origin:body.origin}));
        if (!draft || typeof draft.contents !== 'string') throw missing();
        await validateFile(draft);
        await authorize();
        return draft;
      }
      case 'native_workspace_cleanup': {
        adminOnly();
        if(!isDraftId(body.id)||typeof body.digest!=='string'||!/^[a-f0-9]{64}$/.test(body.digest)||
          !Array.isArray(body.destinations)||!body.destinations.length||body.destinations.length>500)throw invalidNative();
        const row=value(await client.from('cms_admin_work_drafts').select('id,digest,size_bytes').eq('id',body.id).eq('user_id',actor).maybeSingle());
        if(!row||row.digest!==body.digest)throw missing();
        for(const dest of body.destinations){
          const scope=scopeOf(dest),path=segments(dest.path);
          if(!path.length)throw invalidNative();
          const {repo,git,remote}=await repoFor(scope.repositoryId);
          const head=await git.requireBranch(repo,scope.branch);
          const actual=await git.fileTarget(repo,scope.branch,path,head,true);
          if(!actual.original||actual.original.sha256!==row.digest||actual.original.size!==row.size_bytes)throw new WorkspaceError('file_integrity',409);
          await remote.checkConnection();
        }
        await authorize();
        const removed=value(await client.from('cms_admin_work_drafts').delete().eq('user_id',actor).eq('id',body.id).eq('digest',body.digest).select('id').maybeSingle());
        if(!removed)throw missing();
        return {deleted:true};
      }
      case 'native_workspace_save': {
        const f=body.file;
        if (!f || !isDraftId(f.id) || !filePath([f.name]) || !validRelativePath(f.path) ||
          f.path.split('/').at(-1)!==f.name || (f.path.includes('/') ? !isDraftId(f.folderId) : f.folderId!==null) ||
          (appId!==undefined && !isDraftId(appId))) throw invalidNative();
        const payload=await validateFile(f);
        try {
          const id=value(await client.rpc('cms_universal_draft_save',{actor,app:appId??null,member_mode:member,
            file_id:f.id,file_name:f.name,relative_path:f.path,folder_key:f.folderId,content_type:payload.mime,payload:f.contents,checksum:payload.sha256}));
          return {id};
        } catch (e) {
          if (e && typeof e==='object' && 'code' in e && e.code==='23505') throw new WorkspaceError('member_file_conflict',409);
          throw e;
        }
      }
      case 'native_member_save': {
        if (!member || !nativeId(body.file?.id) || !filePath([body.file.name])) throw invalidNative();
        const payload = await validateFile(body.file);
        const id = value(await client.rpc('cms_save_native_work', { actor, app: body.appId, file: body.file.id,
          file_name: body.file.name, content_type: payload.mime, payload: body.file.contents, checksum: payload.sha256 }));
        return { id };
      }
      case 'native_drafts':
      case 'native_draft': {
        if (member) {
          if (body.action === 'native_drafts') {
            const rows = await allRows<{ id: string; name: string }>((first, last) => client.rpc('cms_native_eligible_drafts',
              { actor, app: appId }).order('id').range(first, last));
            return { drafts: rows.map(row => ({ ...row, kind: 'member' })) };
          }
          if (body.draft?.kind !== 'member' || !nativeId(body.draft.id)) throw invalidNative();
          const draft = value(await client.rpc('cms_read_member_work', { actor, file: body.draft.id, app: appId }));
          if (!draft?.contents && draft?.contents !== '') throw missing();
          await validateFile(draft);
          await authorize();
          return draft;
        }
        const scope = { ...scopeOf(body), userId: actor };
        const { remote, repo, git } = await repoFor(scope.repositoryId);
        await git.requireBranch(repo, scope.branch);
        const files = deps.fileDrafts;
        const changes = deps.changes;
        if (!files || !changes) throw new WorkspaceError('unavailable', 503);
        let result: { drafts: NativeDraft[] } | FilePayload;
        if (body.action === 'native_drafts') {
          const [stored, text] = await Promise.all([files.list(scope), changes.list(scope)]);
          const binary = new Set(stored.filter(row => !row.committedSha).map(row => row.path));
          result = { drafts: [
            ...stored.filter(row => binary.has(row.path)).map(row => ({ id: row.revision, name: row.path.split('/').at(-1)!, path: row.path, kind: 'file' as const })),
            ...text.flatMap(row => !row.file && nativeId(row.revision) && !binary.has(row.path)
              ? [{ id: row.revision, name: row.path.split('/').at(-1)!, path: row.path, kind: 'text' as const }] : []),
          ] };
        } else {
          const draft = body.draft;
          if (!draft?.path || !segments(draft.path).length || !nativeId(draft.id) || !['file', 'text'].includes(draft.kind)) throw invalidNative();
          const target = { ...scope, path: draft.path };
          if (draft.kind === 'file') {
            const row = await files.get(target, draft.id);
            if (!row || row.committed_sha) throw missing();
            result = await files.loadBytes(row);
          } else {
            const row = await changes.get(target);
            if (row?.revision !== draft.id) throw missing();
            const bytes = new TextEncoder().encode(row.proposedSource);
            result = { contents: encodeBytes(bytes), size: bytes.length, sha256: await sha256(bytes), mime: 'text/plain' };
          }
        }
        await remote.checkConnection();
        await authorize();
        return result;
      }
      default: throw invalidNative();
    }
  };
}
