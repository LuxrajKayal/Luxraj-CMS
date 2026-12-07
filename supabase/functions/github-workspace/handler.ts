import type { DraftDeletion, DraftIdentity, ManagedDraft, Selection, StorageUsage } from '../_shared/workspace-contracts.ts';
import { positiveId } from '../github-connection/github.ts';
import { isBranch, isCommit, isPath, type WorkspaceGit, WorkspaceError } from './git.ts';
import type { ChangeSets } from './change-sets.ts';
import type { CommitReviews } from './commits.ts';
import { createHistory } from './history.ts';
import { fileManager } from './file-manager.ts';
import type { FileDrafts } from './file-drafts.ts';
import { scanInjectorHtml, type createInjectorStore } from './injector.ts';
import { websiteControls, runMaintenance, type createWebsiteStore, type createMaintenanceStore } from './website-controls.ts';
import type { MemberRequest } from '../_shared/member-contracts.ts';
import type { createMembers } from './members.ts';
import type { createNativeApps } from './native-apps.ts';
import { filePath } from '../_shared/file-bytes.ts';
import type { DraftPublication } from './draft-publication.ts';
import type { createDraftFilesystem } from './draft-filesystem.ts';
import { validateFile } from './file-drafts.ts';

export interface Dependencies {
  origin: string;
  authenticate(token: string): Promise<string | null>;
  isAdmin(userId: string): Promise<boolean>;
  openGit(): Promise<{
    repositories: WorkspaceGit['repositories'];
    forRepository(repositoryId: number): Promise<WorkspaceGit>;
    checkConnection(): Promise<void>;
    write?(repositoryId: number, input: object, beforeWrite: () => Promise<void>): Promise<Response>;
  }>;
  getPreference(userId: string): Promise<Selection | null>;
  savePreference(userId: string, selection: Selection): Promise<void>;
  changes?: ChangeSets;
  fileDrafts?: FileDrafts;
  filesystem?(body: Record<string, unknown>): Promise<object>;
  draftPublication?: DraftPublication;
  createWorkingFile?: ReturnType<typeof createDraftFilesystem>['createFile'];
  commits?: CommitReviews;
  editorPublication?: (body: Record<string, unknown>, userId: string) => Promise<object>;
  editorTemps?: (body: Record<string, unknown>, userId: string) => Promise<object>;
  injector?: ReturnType<typeof createInjectorStore>;
  website?: ReturnType<typeof createWebsiteStore>;
  members?: ReturnType<typeof createMembers>;
  nativeApps?: ReturnType<typeof createNativeApps>;
  maintenance?: ReturnType<typeof createMaintenanceStore>;
  commitLimit?: { get(): Promise<number>; set(value: number): Promise<number> };
  storage?: { usage(): Promise<StorageUsage>; set(databaseLimitMb: number, fileLimitMb: number): Promise<StorageUsage> };
}

const isRevision = (value: unknown) => typeof value === 'string' &&
  /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);

function isDraftIdentity(value: unknown): value is DraftIdentity {
  if (!value || typeof value !== 'object') return false;
  const { repositoryId, branch, path, revision } = value as DraftIdentity;
  return positiveId(repositoryId) && isBranch(branch) && typeof path === 'string' &&
    path.length <= 1024 && isPath(path.split('/')) && isRevision(revision);
}

function validLimit(value: unknown, ceiling: number) {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= ceiling;
}

export function createWorkspaceHandler(deps: Dependencies) {
  const headers = {
    'Access-Control-Allow-Origin': deps.origin,
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Cache-Control': 'no-store',
    Vary: 'Origin',
  };
  const json = (body: object, status = 200) => Response.json(body, { status, headers });

  return async (request: Request) => {
    const origin = request.headers.get('Origin');
    if (origin && origin !== deps.origin) return json({ error: 'forbidden' }, 403);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

    try {
      const bearer = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i);
      const userId = bearer ? await deps.authenticate(bearer[1]) : null;
      if (!userId) return json({ error: 'unauthenticated' }, 401);
      const body = await request.json().catch(() => null);
      const action = body?.action;
      if (typeof action === 'string' && action.startsWith('native_')) {
        if (!deps.nativeApps) return json({ error: 'unavailable' }, 503);
        if (body.member !== true && deps.filesystem && (action === 'native_drafts' || action === 'native_draft') &&
          await deps.isAdmin(userId)) {
          const status = await deps.filesystem({ action: 'fs_cutover_status' }) as { detached?: boolean };
          if (status.detached) return json({ error: 'legacy_drafts_retired' }, 410);
        }
        return json(await deps.nativeApps(body, userId, deps));
      }
      const members = deps.members;
      const memberDeps = {
        isAdmin: deps.isAdmin, openGit: deps.openGit,
        stagePicture: (payload: Record<string, unknown>, actor: string) => fileManager(payload, actor, deps),
        pictureLocation: async () => await deps.fileDrafts?.location() ?? null,
      };
      if (typeof action === 'string' && action.startsWith('member_')) {
        if (!members) return json({ error: 'forbidden' }, 403);
        const result = await members.member(body as MemberRequest, userId, memberDeps);
        return result ? json(result) : json({ error: 'invalid_request' }, 400);
      }
      if (!await deps.isAdmin(userId)) return json({ error: 'forbidden' }, 403);
      if (typeof action === 'string' && action.startsWith('editor_temp_')) {
        if (!deps.editorTemps) return json({ error: 'unavailable' }, 503);
        return json(await deps.editorTemps(body, userId));
      }
      if (typeof action === 'string' && action.startsWith('editor_publish_')) {
        if (!deps.editorPublication) return json({ error: 'unavailable' }, 503);
        return json(await deps.editorPublication(body, userId));
      }
      if (action === 'fs_profile_asset') {
        if (!deps.createWorkingFile || typeof body.name !== 'string' || !/\.webp$/i.test(body.name) ||
          !body.file || typeof body.file !== 'object') return json({ error: 'invalid_profile_image' }, 422);
        await validateFile(body.file, true);
        return json(await deps.createWorkingFile(body.directory, body.name, body.file));
      }
      if (typeof action === 'string' && deps.filesystem &&
        (['open_draft', 'save_draft', 'file_save', 'review_commit', 'confirm_commit', 'reconcile_commit', 'release_commit',
          'file_drafts', 'delete_drafts', 'draft_catalog', 'diff'].includes(action) ||
          (action === 'website_maintenance' && body.mode !== 'controls'))) {
        const status = await deps.filesystem({ action: 'fs_cutover_status' }) as { detached?: boolean };
        if (status.detached) {
          if (action === 'file_drafts') return json({ drafts: [] });
          if (action === 'draft_catalog') return json({ files: [] });
          throw new WorkspaceError('legacy_drafts_retired', 410);
        }
      }
      if (action === 'fs_profile_proof') {
        if (!members || !isRevision(body.userId)) return json({ error: 'invalid_request' }, 400);
        const proof = await members.approvedPictureProof(body.userId);
        if (!proof?.approved_picture_url) throw new WorkspaceError('profile_image_uncommitted', 409);
        const { approved_picture_url: url } = proof;
        let { approved_picture_repo_id: repoId, approved_picture_branch: branch,
          approved_picture_commit: commit, approved_picture_path: path, approved_picture_digest: digest } = proof;
        const fromLegacy = !commit;
        if (fromLegacy) {
          const legacy = await members.legacyPictureProof(url);
          if (legacy) ({ repository_id: repoId, branch, committed_sha: commit, path, file_digest: digest } = legacy);
        }
        if (!commit) return json({ url, sha256: null });
        if (!positiveId(repoId) || !isBranch(branch) || !isCommit(commit) || typeof path !== 'string' || !filePath(path.split('/')) ||
          typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) {
          throw new WorkspaceError('file_integrity', 409);
        }
        const remote = await deps.openGit();
        const repo = (await remote.repositories()).find(item => item.id === repoId);
        if (!repo) throw new WorkspaceError('repository_out_of_scope', 403);
        const git = await remote.forRepository(repoId);
        const segments = path.split('/');
        const published = await git.fileAtCommit(repo, commit, segments);
        const head = await git.requireBranch(repo, branch);
        const current = await git.fileTarget(repo, branch, segments, head);
        if (!published?.blob || current.blob !== published.blob || published.sha256 !== digest) {
          throw new WorkspaceError('file_integrity', 409);
        }
        await remote.checkConnection();
        if (fromLegacy) await members.keepPictureProof(body.userId, url, { repositoryId: repoId, branch, path, commit, sha256: digest });
        return json({ url, sha256: digest });
      }
      if (action === 'fs_submission_copy' || action === 'fs_submission_output') {
        if (!members || !deps.createWorkingFile || !isRevision(body.submissionId) ||
          (action === 'fs_submission_copy' && !isRevision(body.submissionFileId))) {
          return json({ error: 'invalid_request' }, 400);
        }
        await members.validateSubmission(body.submissionId);
        if (action === 'fs_submission_copy') await members.submissionFileRow(body.submissionId, body.submissionFileId);
        return json(await deps.createWorkingFile(body.directory, body.name, body.file, { submissionId: body.submissionId }));
      }
      // Editor reads use the document's explicit repository scope, not the global
      // workspace preference. Every read still requires a connected installation
      // and the same super-admin role, checked before and after the remote request.
      if (['editor_read', 'editor_history', 'editor_commit_detail', 'editor_commit_diff'].includes(action)) {
        if (!positiveId(body.repositoryId) || !isBranch(body.branch)) return json({ error: 'invalid_request' }, 400);
        if (action === 'editor_read' && (!isPath(body.path) || !body.path.length || !isCommit(body.commit))) {
          return json({ error: 'invalid_request' }, 400);
        }
        if (action === 'editor_history' && (!Number.isInteger(body.page) || body.page < 1 || body.page > 10000 ||
            ((body.page !== 1 || body.head !== undefined) && !isCommit(body.head)))) return json({ error: 'invalid_request' }, 400);
        if ((action === 'editor_commit_detail' || action === 'editor_commit_diff') &&
            (!isCommit(body.sha) || (action === 'editor_commit_diff' &&
              (typeof body.path !== 'string' || !body.path || body.path.length > 1024 || !isPath(body.path.split('/')))))) {
          return json({ error: 'invalid_request' }, 400);
        }
        const remote = await deps.openGit();
        const repository = (await remote.repositories()).find(item => item.id === body.repositoryId);
        if (!repository) return json({ error: 'repository_out_of_scope' }, 403);
        const git = await remote.forRepository(repository.id);
        const history = createHistory(git, repository, body.branch);
        const result = action === 'editor_read' ? await git.fileVersion(repository, body.branch, body.path, body.commit)
          : action === 'editor_history' ? await history.list(body.page, body.head)
          : action === 'editor_commit_detail' ? await history.detail(body.sha) : await history.diff(body.sha, body.path);
        await remote.checkConnection();
        if (!await deps.isAdmin(userId)) return json({ error: 'forbidden' }, 403);
        return json(result);
      }
      if (typeof action === 'string' && action.startsWith('fs_publish_')) {
        const working = deps.draftPublication;
        if (!working) throw new Error('Draft publication unavailable.');
        if (action === 'fs_publish_pending') return json({ reviews: await working.pending(userId) });
        if (action === 'fs_publish_cancel') {
          if (!isRevision(body.reviewId)) return json({ error: 'invalid_request' }, 400);
          return json({ cancelled: await working.cancel(body.reviewId, userId) });
        }
        if (action !== 'fs_publish_repositories' && !positiveId(body.repositoryId)) return json({ error: 'invalid_request' }, 400);
        const remote = await deps.openGit();
        const repositories = await remote.repositories();
        if (action === 'fs_publish_repositories') {
          await remote.checkConnection();
          return json({ repositories });
        }
        const repository = repositories.find(item => item.id === body.repositoryId);
        if (!repository) return json({ error: 'repository_out_of_scope' }, 403);
        const git = await remote.forRepository(repository.id);
        async function check() {
          await remote.checkConnection();
          if (!await deps.isAdmin(userId!)) throw new WorkspaceError('forbidden', 403);
        }
        if (action === 'fs_publish_branches') {
          const branches = await git.branches(repository);
          await check();
          return json({ branches });
        }
        if (!isBranch(body.branch)) return json({ error: 'invalid_request' }, 400);
        if (action === 'fs_publish_tree' || action === 'fs_publish_review') {
          if (!filePath(body.directory)) return json({ error: 'invalid_draft_path' }, 400);
          if (action === 'fs_publish_tree') {
            const result = await git.fileManagerTree(repository, body.branch, body.directory);
            await check();
            return json(result);
          }
        }
        const { commits, changes } = deps;
        if (!commits || !changes) throw new Error('Commit service unavailable.');
        const input = { repository, git, changes, working, check, scope: { userId, repositoryId: repository.id, branch: body.branch } };
        if (action === 'fs_publish_review') {
          if (typeof body.message !== 'string' || !body.message.trim() || body.message.length > 1000 ||
            !Array.isArray(body.revisions) || body.revisions.length < 1 || !body.revisions.every(isRevision) ||
            new Set(body.revisions).size !== body.revisions.length) return json({ error: 'invalid_commit_review' }, 400);
          const maximumFiles = await deps.commitLimit?.get() ?? 20;
          if (body.revisions.length > maximumFiles) return json({ error: 'commit_limit_exceeded', maximumFiles }, 409);
          return json(await commits.prepare(input, await working.select(body.revisions, body.directory), body.message));
        }
        if (!isRevision(body.reviewId)) return json({ error: 'invalid_request' }, 400);
        if (action === 'fs_publish_reconcile' && isCommit(body.sha)) return json(await commits.reconcile(input, body.reviewId, body.sha));
        if (action === 'fs_publish_release' && commits.release) return json(await commits.release(input, body.reviewId));
        if (action === 'fs_publish_confirm' && remote.write) return json(await commits.confirm(input, body.reviewId,
          (variables, beforeWrite) => remote.write!(repository.id, variables, async () => {
            await check();
            await beforeWrite?.();
          })));
        return json({ error: 'invalid_request' }, 400);
      }
      if (typeof action === 'string' && action.startsWith('fs_')) {
        if (!deps.filesystem) throw new Error('Draft filesystem unavailable.');
        return json(await deps.filesystem(body));
      }
      if (typeof action === 'string' && action.startsWith('people_')) {
        if (!members) throw new Error('Users and Permissions unavailable.');
        const result = await members.admin(body as MemberRequest, userId, memberDeps);
        return result ? json(result) : json({ error: 'invalid_request' }, 400);
      }
      const managedFile = await fileManager(body, userId, deps);
      if (managedFile) return json(managedFile);
      const website = await websiteControls(body, userId, deps);
      if (website) return json(website);
      if (action === 'pending_count' || action === 'website_maintenance') {
        const store = deps.maintenance;
        if (!store) throw new Error('Maintenance unavailable.');
        if (action === 'pending_count') {
          if (deps.filesystem) {
            const working = await deps.filesystem({ action: 'fs_count' }) as { count: number };
            return json(working);
          }
          const selected = await deps.getPreference(userId);
          return json({ count: selected?.branch ? await store.count(userId, selected) : 0 });
        }
        const changes = deps.changes;
        const fileDrafts = deps.fileDrafts;
        if (!changes?.remove || !fileDrafts) throw new Error('Draft maintenance unavailable.');
        return json(await runMaintenance(body, userId, store, async (item, stored) =>
          stored ? await fileDrafts.remove(userId, item) : await changes.remove!(userId, item), () => deps.isAdmin(userId)));
      }
      if (action === 'commit_limit' || action === 'save_commit_limit') {
        if (!deps.commitLimit) throw new Error('Commit limit unavailable.');
        if (action === 'save_commit_limit' && !validLimit(body.maximumFiles, 100)) {
          return json({ error: 'invalid_commit_limit' }, 400);
        }
        const maximumFiles = action === 'commit_limit' ? await deps.commitLimit.get() : await deps.commitLimit.set(body.maximumFiles);
        return json({ maximumFiles });
      }
      if (['injector_catalog', 'injector_template_add', 'injector_template_update', 'injector_group_add'].includes(action)) {
        if (!deps.injector) throw new Error('Code catalog unavailable.');
        if (action === 'injector_catalog') return json(await deps.injector.load(userId));
        const name = typeof body.name === 'string' ? body.name.trim() : '';
        if (!name || name.length > 100 || name.includes('\0')) return json({ error: 'invalid_catalog_input' }, 400);
        if (action === 'injector_template_add' || action === 'injector_template_update') {
          if (action === 'injector_template_update' && !isRevision(body.id)) {
            return json({ error: 'invalid_catalog_input' }, 400);
          }
          const { kind, source } = body;
          if (!['html', 'script', 'css'].includes(kind) || typeof source !== 'string' || !source.trim() ||
              source.includes('\0') || new TextEncoder().encode(source).length > 1048576) {
            return json({ error: 'invalid_catalog_input' }, 400);
          }
          return json(action === 'injector_template_add'
            ? await deps.injector.addTemplate(userId, { name, kind, source })
            : await deps.injector.updateTemplate(userId, body.id, { name, kind, source }));
        }
        if (!Array.isArray(body.templateIds) || !body.templateIds.length || !body.templateIds.every(isRevision)) {
          return json({ error: 'invalid_catalog_input' }, 400);
        }
        const ids = [...new Set<string>(body.templateIds.map((id: string) => id.toLowerCase()))];
        return json(await deps.injector.addGroup(userId, name, ids));
      }
      if (action === 'storage_status' || action === 'storage_save') {
        if (!deps.storage) throw new Error('Storage policy unavailable.');
        if (action === 'storage_status') return json(await deps.storage.usage());
        if (!validLimit(body.databaseLimitMb, 450) || !validLimit(body.fileLimitMb, 900)) {
          return json({ error: 'invalid_storage_limits' }, 400);
        }
        return json(await deps.storage.set(body.databaseLimitMb, body.fileLimitMb));
      }
      if (['review_commit', 'confirm_commit', 'reconcile_commit', 'release_commit', 'history', 'commit_detail', 'commit_diff'].includes(action)) {
        if (!positiveId(body.repositoryId) || !isBranch(body.branch)) return json({ error: 'invalid_request' }, 400);
        const path = (value: unknown) => typeof value === 'string' && !!value && value.length <= 1024 && isPath(value.split('/'));
        if (action === 'review_commit') {
          if (typeof body.message !== 'string' || !body.message.trim() || body.message.trim().length > 1000 ||
              body.message.includes('\0') || !Array.isArray(body.files) || !body.files.length || body.files.length > 100 ||
              !body.files.every((file: any) => path(file?.path) && isRevision(file?.revision)) ||
              new Set(body.files.map((file: { path: string }) => file.path)).size !== body.files.length) {
            return json({ error: 'invalid_commit_review' }, 400);
          }
          const maximumFiles = await deps.commitLimit?.get() ?? 20;
          if (body.files.length > maximumFiles) return json({ error: 'commit_limit_exceeded', maximumFiles }, 409);
        }
        if ((action === 'confirm_commit' || action === 'reconcile_commit' || action === 'release_commit') &&
            (!isRevision(body.reviewId) || (action === 'reconcile_commit' && !isCommit(body.sha)))) {
          return json({ error: 'invalid_request' }, 400);
        }
        if (action === 'history' && (!Number.isInteger(body.page) || body.page < 1 || body.page > 10000 ||
            ((body.page !== 1 || body.head !== undefined) && !isCommit(body.head)))) {
          return json({ error: 'invalid_request' }, 400);
        }
        if ((action === 'commit_detail' || action === 'commit_diff') &&
            (!isCommit(body.sha) || (action === 'commit_diff' && !path(body.path)))) {
          return json({ error: 'invalid_request' }, 400);
        }
        async function checkSelection() {
          const selected = await deps.getPreference(userId!);
          if (!selected || selected.repositoryId !== body.repositoryId || selected.branch !== body.branch) {
            throw new WorkspaceError('selection_changed', 409);
          }
        }
        await checkSelection();
        const remote = await deps.openGit();
        const repository = (await remote.repositories()).find(repo => repo.id === body.repositoryId);
        if (!repository) return json({ error: 'repository_out_of_scope' }, 403);
        const git = await remote.forRepository(repository.id);
        async function check() {
          await remote.checkConnection();
          await checkSelection();
          if (!await deps.isAdmin(userId!)) throw new WorkspaceError('forbidden', 403);
        }
        if (action === 'review_commit' || action === 'confirm_commit' || action === 'reconcile_commit' || action === 'release_commit') {
          if (!deps.commits || !deps.changes || (action === 'confirm_commit' && !remote.write)) {
            throw new Error('Commit service unavailable.');
          }
          const input = { repository, git, changes: deps.changes, fileDrafts: deps.fileDrafts, check,
            scope: { userId, repositoryId: repository.id, branch: body.branch } };
          if (action === 'review_commit') {
            return json(await deps.commits.prepare(input,
              body.files.map(({ path, revision }: { path: string; revision: string }) => ({ path, revision })),
              body.message));
          }
          if (action === 'reconcile_commit') {
            return json(await deps.commits.reconcile(input, body.reviewId, body.sha));
          }
          if (action === 'release_commit') {
            if (!deps.commits.release) throw new Error('Review recovery unavailable.');
            return json(await deps.commits.release(input, body.reviewId));
          }
          return json(await deps.commits.confirm(input, body.reviewId, async variables =>
            remote.write!(repository.id, variables, check)));
        }
        const history = createHistory(git, repository, body.branch);
        const result = action === 'history' ? await history.list(body.page, body.head)
          : action === 'commit_detail' ? await history.detail(body.sha) : await history.diff(body.sha, body.path);
        await check();
        return json(result);
      }
      if (action === 'draft_catalog' || action === 'delete_drafts') {
        if (action === 'delete_drafts' &&
            (!Array.isArray(body.drafts) || !body.drafts.length || body.drafts.length > 50 ||
              !body.drafts.every(isDraftIdentity))) return json({ error: 'invalid_request' }, 400);
        const changes = deps.changes;
        if (!changes?.catalog || !changes.remove) throw new Error('Draft management unavailable.');

        if (action === 'draft_catalog') {
          // Drafts belong to the authenticated Super Admin, even when their GitHub
          // repository was disconnected or the branch was deleted. GitHub is used
          // only to enrich the display, never to decide which drafts are visible.
          const catalog = await changes.catalog(userId);
          const repositories = new Map<number, { name: string; branches: string[] }>();
          try {
            const remote = await deps.openGit();
            const accessible = await remote.repositories();
            for (const repositoryId of new Set(catalog.map(item => item.repositoryId))) {
              const repository = accessible.find(item => item.id === repositoryId);
              if (!repository) continue;
              try {
                const git = await remote.forRepository(repositoryId);
                const branches = await git.branches(repository);
                repositories.set(repositoryId, { name: repository.name, branches });
              } catch {
                // The saved draft is still visible and removable even if GitHub fails.
              }
            }
            await remote.checkConnection();
          } catch {
            // GitHub App may be disconnected; Supabase draft cleanup must still work.
            repositories.clear();
          }
          const files: ManagedDraft[] = catalog.map(item => {
            const repository = repositories.get(item.repositoryId);
            return {
              ...item,
              repository: repository?.name ?? `Repository #${item.repositoryId} (unavailable)`,
              available: repository?.branches.includes(item.branch) ?? false,
            };
          });
          return json({ files });
        }

        // Removing a Supabase-only draft does not require GitHub access. The
        // service-role query is scoped to userId + repository + branch + path
        // and guarded by the exact revision to prevent stale/foreign deletes.
        const results: DraftDeletion[] = [];
        for (const { repositoryId, branch, path, revision } of body.drafts as DraftIdentity[]) {
          const item = { repositoryId, branch, path, revision };
          let result: DraftDeletion['result'];
          try {
            result = (await changes.remove(userId, item) || await deps.fileDrafts?.remove(userId, item)) ? 'deleted' : 'conflict';
          } catch {
            result = 'unavailable';
          }
          results.push({ ...item, result });
        }
        return json({ results });
      }
      if (action === 'select') {
        if (!positiveId(body.repositoryId) || (body.branch !== undefined && !isBranch(body.branch))) {
          return json({ error: 'invalid_request' }, 400);
        }
      } else if (action === 'discover_html' || action === 'discover_sources' || action === 'scan_injector_html') {
        if (!positiveId(body.repositoryId) || !isBranch(body.branch)) return json({ error: 'invalid_request' }, 400);
        if (action === 'scan_injector_html' && (!isCommit(body.commit) || !Array.isArray(body.files) || body.files.length > 12 ||
            !body.files.every((file: unknown) => typeof file === 'string' && file.length <= 1024 && /\.html?$/i.test(file) &&
              isPath(file.split('/'))) || typeof body.category !== 'string' || !/^[\w-]{1,100}$/.test(body.category) ||
            typeof body.page !== 'string' || !/^[\w-]{1,100}$/.test(body.page))) {
          return json({ error: 'invalid_request' }, 400);
        }
      } else if (action === 'tree' || action === 'file') {
        if (!positiveId(body.repositoryId) || !isBranch(body.branch) || !isPath(body.path) ||
            ((action === 'file' || body.path.length > 0 || body.commit !== undefined) && !isCommit(body.commit)) ||
            (action === 'file' && !body.path.length)) {
          return json({ error: 'invalid_request' }, 400);
        }
      } else if (['open_draft', 'save_draft', 'changes', 'diff'].includes(action)) {
        if (!positiveId(body.repositoryId) || !isBranch(body.branch) ||
            (action !== 'changes' && (!isPath(body.path) || !body.path.length || body.path.join('/').length > 1024)) ||
            ((action === 'open_draft' || action === 'save_draft') && !isCommit(body.commit)) ||
            (action === 'save_draft' && (
              typeof body.source !== 'string' || body.source.includes('\0') ||
              new TextEncoder().encode(body.source).length > 1024 * 1024 ||
              (body.revision !== null && !isRevision(body.revision))
            ))) return json({ error: 'invalid_request' }, 400);
      } else if (action !== 'load') {
        return json({ error: 'invalid_request' }, 400);
      }

      const remote = await deps.openGit();
      const repositories = await remote.repositories();
      const saved = await deps.getPreference(userId);
      if (action === 'load') {
        const repository = repositories.find(repo => repo.id === saved?.repositoryId);
        const branches = repository
          ? await remote.forRepository(repository.id).then(git => git.branches(repository)).catch(error => {
            if (error instanceof WorkspaceError && error.code === 'remote_missing') return null;
            throw error;
          })
          : null;
        await remote.checkConnection();
        return json({
          repositories,
          branches: branches ?? [],
          selection: repository && branches
            ? { repositoryId: repository.id, branch: saved?.branch && branches.includes(saved.branch) ? saved.branch : null }
            : null,
        });
      }

      const repository = repositories.find(repo => repo.id === body.repositoryId);
      if (!repository) return json({ error: 'repository_out_of_scope' }, 403);
      if (action === 'select') {
        const git = await remote.forRepository(repository.id);
        const branches = await git.branches(repository);
        if (body.branch !== undefined && !branches.includes(body.branch)) {
          return json({ error: 'branch_not_found' }, 404);
        }
        // Selecting a repository may pick its live default. Restoring a deleted branch does not.
        const preferred = body.branch ?? (saved?.repositoryId === repository.id ? saved?.branch : null);
        const branch = preferred && branches.includes(preferred)
          ? preferred
          : branches.includes(repository.defaultBranch) ? repository.defaultBranch : branches[0] ?? null;
        const selection = { repositoryId: repository.id, branch };
        await remote.checkConnection();
        await deps.savePreference(userId, selection);
        return json({ repositories, selection, branches });
      }

      const matches = (selection: Selection | null) =>
        selection?.repositoryId === repository.id && selection.branch === body.branch;
      if (!matches(saved)) return json({ error: 'selection_changed' }, 409);
      const git = await remote.forRepository(repository.id);
      if (action === 'discover_html' || action === 'discover_sources' || action === 'scan_injector_html') {
        const result = action === 'scan_injector_html'
          ? await scanInjectorHtml(git, repository, body.branch, body.commit, body.files, body.category, body.page)
          : await git.discoverHtml(repository, body.branch, action === 'discover_sources');
        await remote.checkConnection();
        if (!await deps.isAdmin(userId)) return json({ error: 'forbidden' }, 403);
        if (!matches(await deps.getPreference(userId))) return json({ error: 'selection_changed' }, 409);
        return json(result);
      }
      if (['open_draft', 'save_draft', 'changes', 'diff'].includes(action)) {
        const changes = deps.changes;
        if (!changes) throw new Error('Change sets are unavailable.');
        const scope = { userId, repositoryId: repository.id, branch: body.branch };
        const fileScope = { ...scope, path: action === 'changes' ? '' : body.path.join('/') };
        if (action === 'save_draft' || action === 'open_draft') {
          const current = await git.fileVersion(repository, body.branch, body.path, body.commit);
          await remote.checkConnection();
          if (!matches(await deps.getPreference(userId))) return json({ error: 'selection_changed' }, 409);
          return action === 'save_draft'
            ? json({ draft: await changes.save(fileScope, current, body.source, body.revision) })
            : json({ current, draft: await changes.get(fileScope) });
        }
        await git.requireBranch(repository, body.branch);
        let result: unknown = action === 'changes' ? await changes.list(scope) : await changes.get(fileScope);
        if (action === 'diff' && !result) {
          const binary = await deps.fileDrafts?.get(fileScope);
          if (binary) result = { kind: 'file', revision: binary.revision };
        }
        await remote.checkConnection();
        if (!matches(await deps.getPreference(userId))) return json({ error: 'selection_changed' }, 409);
        if (action === 'changes') return json({ files: result, maximumFiles: await deps.commitLimit?.get() });
        return result ? json(result) : json({ error: 'remote_missing' }, 404);
      }
      const result = action === 'tree'
        ? await git.tree(repository, body.branch, body.path, body.commit)
        : await git.file(repository, body.branch, body.path, body.commit);
      await remote.checkConnection();
      if (!matches(await deps.getPreference(userId))) return json({ error: 'selection_changed' }, 409);
      return json(result);
    } catch (error) {
      if (error instanceof WorkspaceError) return json({ error: error.code, ...error.details }, error.status);
      return json({ error: 'unavailable' }, 503);
    }
  };
}
