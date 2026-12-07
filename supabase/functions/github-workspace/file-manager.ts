import { positiveId } from '../github-connection/github.ts';
import { encodeBytes, filePath, gitBlobSha } from '../_shared/file-bytes.ts';
import type { Selection } from '../_shared/workspace-contracts.ts';
import { picturePublicUrl, type DraftLink } from '../_shared/member-contracts.ts';
import type { createMembers } from './members.ts';
import { isBranch, isCommit, WorkspaceError, type WorkspaceGit } from './git.ts';
import { publicPrefix, toStored, validateFile, type FileDrafts } from './file-drafts.ts';
import type { createDraftFilesystem } from './draft-filesystem.ts';

const actions = new Set(['file_manager_tree', 'file_inspect', 'file_save', 'file_drafts', 'file_comparison',
  'profile_picture_location', 'save_profile_picture_location', 'profile_picture_stage', 'verify_profile_picture']);
const uuid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

export async function fileManager(body: Record<string, unknown> | null, userId: string, deps: {
  fileDrafts?: FileDrafts;
  members?: ReturnType<typeof createMembers>;
  createWorkingFile?: ReturnType<typeof createDraftFilesystem>['createFile'];
  isAdmin(id: string): Promise<boolean>;
  getPreference(id: string): Promise<Selection | null>;
  openGit(): Promise<{
    repositories: WorkspaceGit['repositories'];
    forRepository(id: number): Promise<WorkspaceGit>;
    checkConnection(): Promise<void>;
  }>;
}) {
  const action = body?.action;
  if (typeof action !== 'string' || !actions.has(action)) return;
  if (!body || !deps.fileDrafts) throw new Error('File Manager unavailable.');
  const files = deps.fileDrafts;
  if (action === 'profile_picture_location') return { location: await files.location() };
  const { repositoryId, branch, commit, revision, originalBlob } = body;
  const path = typeof body.folder === 'string' && action === 'save_profile_picture_location'
    ? body.folder.split('/') : body.path;
  if (!positiveId(repositoryId) || !isBranch(branch) ||
      (action !== 'file_drafts' && (!filePath(path) ||
        (!path.length && action !== 'file_manager_tree'))) ||
      (['file_inspect', 'file_save', 'profile_picture_stage'].includes(action) && !isCommit(commit)) ||
      (['file_comparison', 'verify_profile_picture'].includes(action) && (typeof revision !== 'string' || !uuid.test(revision))) ||
      (['file_save', 'profile_picture_stage'].includes(action) && originalBlob !== null && !isCommit(originalBlob)) ||
      (body.origin !== undefined && (action !== 'file_save' || !['website_control','member_submission'].includes(String(body.origin)))) ||
      (body.origin === 'member_submission' && (typeof body.submissionId !== 'string' || typeof body.submissionFileId !== 'string')) ||
      (body.submissionFileId !== undefined && body.origin !== 'member_submission')) {
    throw new WorkspaceError('invalid_request', 400);
  }
  const segments = filePath(path) ? path : [];
  const target = segments.join('/');
  const locationOperation = action === 'save_profile_picture_location';
  const profile = action === 'profile_picture_stage' || action === 'verify_profile_picture';
  async function checkRole() {
    if (!await deps.isAdmin(userId)) throw new WorkspaceError('forbidden', 403);
    if (locationOperation) return;
    const selection = await deps.getPreference(userId);
    if (!selection || selection.repositoryId !== repositoryId || selection.branch !== branch) throw new WorkspaceError('selection_changed', 409);
  }
  await checkRole();
  const remote = await deps.openGit();
  const repository = (await remote.repositories()).find(repo => repo.id === repositoryId);
  if (!repository) throw new WorkspaceError('repository_out_of_scope', 403);
  const git = await remote.forRepository(repository.id);
  async function check() {
    await remote.checkConnection();
    await checkRole();
  }
  if (locationOperation) {
    const prefix = publicPrefix(body.publicPrefix);
    const base = body.publicBase === undefined ? undefined : publicPrefix(body.publicBase);
    if (base && (!prefix.startsWith(base) || prefix === base)) throw new WorkspaceError('invalid_public_prefix', 422);
    await git.fileManagerTree(repository, branch, segments);
    await check();
    return { location: await files.saveLocation({ repositoryId: repository.id, branch, folder: target, publicPrefix: prefix, ...(base ? { publicBase: base } : {}) }) };
  }

  const scope = { userId, repositoryId: repository.id, branch };
  const fileScope = { ...scope, path: target };
  const location = profile ? await files.location() : null;
  if (profile && (!location || location.repositoryId !== repository.id || location.branch !== branch ||
      !picturePublicUrl(location, target) || !/\.webp$/i.test(segments.at(-1)!))) {
    throw new WorkspaceError('invalid_profile_destination', 422);
  }
  switch (action) {
    case 'file_manager_tree': {
      const result = await git.fileManagerTree(repository, branch, segments, body.includeExecutables === true);
      await check();
      return result;
    }
    case 'file_drafts': {
      const drafts = await files.list(scope);
      await check();
      return { drafts };
    }
    case 'file_inspect': {
      const inspected = await git.fileTarget(repository, branch, segments, commit as string, true);
      await check();
      return { commit: inspected.commit, original: inspected.original };
    }
    case 'file_save':
    case 'profile_picture_stage': {
      const payload = await validateFile({ size: body.size, sha256: body.sha256, contents: body.contents, mime: body.mime }, profile);
      async function validateLink(): Promise<DraftLink | undefined> {
        if (body?.submissionId !== undefined) {
          if (action !== 'file_save' || !['website_control','member_submission'].includes(String(body.origin)) || typeof body.submissionId !== 'string' ||
              body.pictureId !== undefined || !deps.members) throw new WorkspaceError('member_invalid', 400);
          await deps.members.validateSubmission(body.submissionId);
          if(body.origin==='member_submission') await deps.members.submissionFileRow(body.submissionId,body.submissionFileId as string);
          return { submissionId: body.submissionId };
        }
        if (body?.pictureId === undefined) return;
        if (!location || action !== 'profile_picture_stage' || typeof body.pictureActor !== 'string' ||
            typeof body.pictureId !== 'string' || !deps.members) throw new WorkspaceError('member_invalid', 400);
        const approved = await deps.members.pendingPicture(body.pictureActor, body.pictureId);
        const filename = segments.at(-1)!;
        if (approved.sha256 !== payload.sha256 || !/\.webp$/i.test(filename)) {
          throw new WorkspaceError('picture_review_stale', 409);
        }
        return { pictureId: body.pictureId, pictureUrl: picturePublicUrl(location, target) };
      }
      const link = await validateLink();
      const inspected = await git.fileTarget(repository, branch, segments, commit as string);
      if (inspected.blob !== originalBlob) throw new WorkspaceError('commit_file_conflict', 409, { path: target });
      if (originalBlob && await gitBlobSha(payload.bytes) === originalBlob) throw new WorkspaceError('file_unchanged', 422);
      await check();
      if (deps.createWorkingFile && link && 'pictureId' in link) {
        await validateLink();
        return await deps.createWorkingFile(null, segments.at(-1)!, {
          contents: encodeBytes(payload.bytes), size: payload.size, sha256: payload.sha256, mime: payload.mime,
        }, { ...link, repositoryId, branch, path: target, digest: payload.sha256, originalBlob: inspected.blob });
      }
      const draft = await files.save(fileScope, inspected.commit, inspected.blob, payload, async () => {
        if (await git.requireBranch(repository, branch) !== inspected.commit) throw new WorkspaceError('branch_changed', 409);
        if (profile) {
          const current = await files.location();
          if (JSON.stringify(current) !== JSON.stringify(location)) throw new WorkspaceError('invalid_profile_destination', 409);
        }
        await check();
        if (link) await validateLink();
      }, body.origin === 'website_control' || body.origin === 'member_submission' ? body.origin : undefined, link);
      return { draft };
    }
    case 'file_comparison': {
      const row = await files.get(fileScope, revision as string);
      if (!row) throw new WorkspaceError('file_unavailable', 404);
      const [original, proposed] = await Promise.all([
        row.original_blob ? git.fileAtCommit(repository, row.original_commit, segments) : null,
        files.loadBytes(row),
      ]);
      if (row.original_blob && original?.blob !== row.original_blob) throw new WorkspaceError('file_integrity', 409);
      await check();
      return { draft: toStored(row), original, proposed };
    }
    case 'verify_profile_picture': {
      const row = await files.get(fileScope, revision as string);
      if (!row?.committed_sha || row.mime_hint !== 'image/webp') throw new WorkspaceError('profile_image_uncommitted', 409);
      const committed = await git.fileAtCommit(repository, row.committed_sha, segments);
      const head = await git.requireBranch(repository, branch);
      const actual = await git.fileTarget(repository, branch, segments, head);
      if (!committed?.blob || committed.blob !== actual.blob || committed.sha256 !== row.file_digest) {
        throw new WorkspaceError('file_integrity', 409);
      }
      await check();
      return { url: picturePublicUrl(location!, target), sha256: row.file_digest, committedSha: row.committed_sha };
    }
  }
}
