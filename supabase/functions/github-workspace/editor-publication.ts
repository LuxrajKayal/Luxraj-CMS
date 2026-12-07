import type { EditorChange, EditorReview, EditorReviewFile, EditorSourceReference } from '../_shared/editor-publication.ts';
import type { DraftFile } from '../_shared/draft-filesystem.ts';
import { decodeBytes, encodeBytes, filePath } from '../_shared/file-bytes.ts';
import { draftText, supportsDraftText } from '../_shared/draft-text.ts';
import { maxFileBytes, type Repository } from '../_shared/workspace-contracts.ts';
import { isBranch, isCommit, WorkspaceError, type WorkspaceGit } from './git.ts';
import { writeCommit } from './commits.ts';
import { checkedDraftBytes } from './draft-filesystem.ts';

type Connection = {
  repositories(): Promise<Repository[]>;
  forRepository(id: number): Promise<WorkspaceGit>;
  checkConnection(): Promise<void>;
  write?(repositoryId: number, input: object, beforeWrite: () => Promise<void>): Promise<Response>;
};
type Dependencies = {
  openGit(): Promise<Connection>;
  isAdmin(actor: string): Promise<boolean>;
  maximumFiles(): Promise<number>;
  readDraft(id: string): Promise<DraftFile>;
  assertOrdinaryDraft(id: string): Promise<void>;
  validateTemp?(reference: import('../_shared/editor-temporary.ts').EditorTempReference, repositoryId: number, branch: string, path: string, blob: string): Promise<void>;
  cleanupTemp?(reference: import('../_shared/editor-temporary.ts').EditorTempReference, repositoryId: number, branch: string, path: string, blob: string, actor: string, repositoryName?: string): Promise<{ retained: boolean; cleanupPending: boolean }>;
};
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
const fail = (code = 'invalid_request', status = 400): never => { throw new WorkspaceError(code, status); };
const text = (value: string) => new TextEncoder().encode(value);

function normalizedSource(value: unknown): EditorSourceReference {
  if (!value || typeof value !== 'object') return fail();
  const source = value as EditorSourceReference;
  if (source.kind === 'repository' && isCommit(source.originalBlob)) {
    if (source.temp && (source.temp.storage === 'repository' ? (!isCommit(source.temp.generation) || typeof source.temp.id !== 'string' || !source.temp.id.startsWith('.temp/') || !filePath(source.temp.id.split('/'))) : (!uuid(source.temp.id) || !uuid(source.temp.generation)))) return fail();
    return { kind: 'repository', originalBlob: source.originalBlob, ...(source.temp ? { temp: { id: source.temp.id, generation: source.temp.generation, ...(source.temp.storage === 'repository' ? { storage: 'repository' as const } : {}) } } : {}) };
  }
  if (source.kind === 'draft' && uuid(source.id) && uuid(source.generation)) return { kind: 'draft', id: source.id, generation: source.generation };
  return fail();
}

export function createEditorPublication(secret: string, deps: Dependencies) {
  // Signed, content-addressed review tickets carry metadata only. Unsaved Monaco
  // bytes are supplied by the client at explicit review/confirm, not saved as drafts.
  const key = crypto.subtle.importKey('raw', text(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
  async function sign(actor: string, review: EditorReview) {
    const payload = encodeBytes(text(JSON.stringify({ actor, review })));
    const signature = encodeBytes(new Uint8Array(await crypto.subtle.sign('HMAC', await key, text('luxraj-editor-review:' + payload))));
    return payload + '.' + signature;
  }
  async function readTicket(actor: string, ticket: unknown): Promise<EditorReview> {
    if (typeof ticket !== 'string' || ticket.length > 400000) return fail();
    const parts = ticket.split('.');
    if (parts.length !== 2) return fail();
    try {
      if (!await crypto.subtle.verify('HMAC', await key, decodeBytes(parts[1]), text('luxraj-editor-review:' + parts[0]))) return fail();
      const data = JSON.parse(new TextDecoder().decode(decodeBytes(parts[0])));
      if (data.actor !== actor || !uuid(data.review?.id)) return fail('forbidden', 403);
      return data.review;
    } catch (error) {
      if (error instanceof WorkspaceError) throw error;
      return fail();
    }
  }
  async function scope(actor: string, repositoryId: unknown, branch: unknown) {
    if (typeof repositoryId !== 'number' || !Number.isSafeInteger(repositoryId) || repositoryId <= 0 || typeof branch !== 'string' || !isBranch(branch)) return fail();
    const remote = await deps.openGit();
    const repository = (await remote.repositories()).find(repo => repo.id === repositoryId);
    if (!repository) return fail('repository_out_of_scope', 403);
    const git = await remote.forRepository(repository.id);
    async function check() {
      await remote.checkConnection();
      if (!await deps.isAdmin(actor)) return fail('forbidden', 403);
    }
    await check();
    return { remote, repository, git, branch, check };
  }
  async function checkSource(source: EditorSourceReference, repositoryId: number, branch: string, path: string) {
    if (source.kind === 'repository') {
      if (source.temp) {
        if (!deps.validateTemp) return fail('editor_temp_invalid', 409);
        await deps.validateTemp(source.temp, repositoryId, branch, path, source.originalBlob);
      }
      return;
    }
    // Submission/profile-linked files must use the existing business-aware commit workflow.
    await deps.assertOrdinaryDraft(source.id);
    const draft = await deps.readDraft(source.id);
    if (draft.entry.generation !== source.generation) return fail('draft_changed', 409);
  }
  async function checkedFiles(value: unknown, maximum: number) {
    if (!Array.isArray(value) || !value.length || value.length > 100) return fail();
    if (value.length > maximum) throw new WorkspaceError('commit_limit_exceeded', 409, { maximumFiles: maximum });
    const paths = new Set<string>();
    const result: EditorChange[] = [];
    let total = 0;
    for (const item of value) {
      if (!item || typeof item.path !== 'string' || !item.path || !filePath(item.path.split('/'))) return fail('invalid_draft_path');
      const path = item.path.normalize('NFC').toLowerCase();
      if (paths.has(path)) return fail('file_path_collision', 409);
      paths.add(path);
      const source = normalizedSource(item.source);
      const { file, bytes } = await checkedDraftBytes(item.file);
      if (!supportsDraftText(item.path.split('/').at(-1)!, file.mime) || !draftText(bytes)) return fail('unsupported_file', 422);
      total += file.size;
      if (total > maxFileBytes) return fail('commit_too_large', 422);
      result.push({ path: item.path, source, file });
    }
    for (const path of paths) {
      const parts = path.split('/');
      for (let depth = 1; depth < parts.length; depth++) if (paths.has(parts.slice(0, depth).join('/'))) return fail('file_path_collision', 409);
    }
    return result;
  }
  async function verify(actor: string, review: EditorReview, sha: string) {
    if (!isCommit(sha)) return fail('commit_unverified', 409);
    const { repository, git, check } = await scope(actor, review.repositoryId, review.branch);
    if (repository.name !== review.repository) return fail('commit_unverified', 409);
    const head = await git.requireBranch(repository, review.branch);
    if (head !== sha) {
      const response = await git.get(git.repoPath(repository) + '/compare/' + sha + '...' + head + '?per_page=1');
      const result = response.ok ? await response.json() : null;
      if (result?.merge_base_commit?.sha !== sha || result?.status !== 'ahead') return fail('commit_unverified', 409);
    }
    const response = await git.get(git.repoPath(repository) + '/git/commits/' + sha);
    const commit = response.ok ? await response.json() : null;
    if (commit?.sha !== sha || commit.parents?.length !== 1 || commit.parents[0]?.sha !== review.head ||
        typeof commit.message !== 'string' || commit.message.trimEnd() !== review.message.trimEnd()) return fail('commit_unverified', 409);
    const detail = await git.get(git.repoPath(repository) + '/commits/' + sha + '?per_page=100');
    const value = detail.ok ? await detail.json() : null;
    const expected = new Set(review.files.map(file => file.path));
    if (detail.headers.get('Link')?.includes('rel="next"') || !Array.isArray(value?.files) ||
        value.files.length !== expected.size || !value.files.every((file: { filename: string }) => expected.delete(file.filename))) return fail('commit_unverified', 409);
    for (const file of review.files) {
      const remote = await git.fileAtCommit(repository, sha, file.path.split('/'));
      if (!remote || remote.sha256 !== file.digest || remote.size !== file.size) return fail('commit_unverified', 409);
    }
    await check();
    let cleanupPending = false;
    const retainedTemps: string[] = [];
    for (const file of review.files) {
      if (file.source.kind !== 'repository' || !file.source.temp) continue;
      try {
        if (!deps.cleanupTemp) { cleanupPending = true; continue; }
        const result = await deps.cleanupTemp(file.source.temp, repository.id, review.branch, file.path, file.source.originalBlob, actor, repository.name);
        cleanupPending ||= result.cleanupPending;
        if (result.retained) retainedTemps.push(file.path);
      } catch { cleanupPending = true; }
    }
    return { sha, url: 'https://github.com/' + review.repository + '/commit/' + sha, verified: true, fileCount: review.files.length, cleanupPending, retainedTemps };
  }
  return async (body: Record<string, unknown>, actor: string) => {
    if (body.action === 'editor_publish_review') {
      if (typeof body.message !== 'string' || !body.message.trim() || body.message.includes('\0') || body.message.length > 1000) return fail('invalid_commit_review');
      const files = await checkedFiles(body.files, await deps.maximumFiles());
      const { repository, branch, git, check } = await scope(actor, body.repositoryId, body.branch);
      const head = await git.requireBranch(repository, branch);
      const reviewed: EditorReviewFile[] = [];
      for (const item of files) {
        await checkSource(item.source, repository.id, branch, item.path);
        const target = await git.fileTarget(repository, branch, item.path.split('/'), head, true, true);
        if (item.source.kind === 'repository' && target.blob !== item.source.originalBlob) {
          throw new WorkspaceError('commit_file_conflict', 409, { path: item.path });
        }
        if (target.original?.sha256 === item.file.sha256) throw new WorkspaceError('file_unchanged', 422, { path: item.path });
        reviewed.push({ path: item.path, originalBlob: target.blob, size: item.file.size, digest: item.file.sha256, source: item.source });
      }
      await check();
      const [headline, ...rest] = body.message.replace(/\r\n?/g, '\n').trim().split('\n');
      const details = rest.join('\n').trim();
      const review: EditorReview = { id: crypto.randomUUID(), repositoryId: repository.id, repository: repository.name,
        branch, head, message: details ? headline.trimEnd() + '\n\n' + details : headline.trimEnd(), files: reviewed };
      return { review, ticket: await sign(actor, review) };
    }
    const review = await readTicket(actor, body.ticket);
    if (body.action === 'editor_publish_reconcile') {
      if (typeof body.sha !== 'string') return fail();
      return verify(actor, review, body.sha);
    }
    if (body.action !== 'editor_publish_confirm') return fail();
    const files = await checkedFiles(body.files, await deps.maximumFiles());
    if (files.length !== review.files.length) return fail('file_integrity', 409);
    const { repository, branch, git, remote, check } = await scope(actor, review.repositoryId, review.branch);
    if (!remote.write || repository.name !== review.repository) return fail('forbidden', 403);
    if (await git.requireBranch(repository, branch) !== review.head) return fail('branch_changed', 409);
    for (let index = 0; index < files.length; index++) {
      const item = files[index], expected = review.files[index];
      if (item.path !== expected.path || item.file.size !== expected.size || item.file.sha256 !== expected.digest ||
          JSON.stringify(item.source) !== JSON.stringify(expected.source)) return fail('file_integrity', 409);
      const target = await git.fileTarget(repository, branch, item.path.split('/'), review.head, false, true);
      if (target.blob !== expected.originalBlob) throw new WorkspaceError('commit_file_conflict', 409, { path: item.path });
      await checkSource(item.source, repository.id, branch, item.path);
    }
    await check();
    const sha = await writeCommit(input => remote.write!(repository.id, input, async () => {
      await check();
      if (files.length > await deps.maximumFiles()) return fail('commit_limit_exceeded', 409);
      for (const item of files) await checkSource(item.source, repository.id, branch, item.path);
    }), { id: review.id, repository: review.repository, branch, head: review.head, message: review.message,
      files: review.files.map(item => ({ path: item.path, revision: review.id })) },
      files.map(item => ({ path: item.path, contents: item.file.contents })));
    try { return await verify(actor, review, sha); }
    catch { return { sha, url: 'https://github.com/' + review.repository + '/commit/' + sha, verified: false, fileCount: files.length }; }
  };
}
