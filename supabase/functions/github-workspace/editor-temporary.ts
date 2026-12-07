import type { DraftBytes, DraftDirectory, DraftFile } from '../_shared/draft-filesystem.ts';
import { editorTempMime, editorTempRoot, editorTempRepository, editorTempRepositoryId, editorTempBranch, type EditorTempDocument, type EditorTempReference, type RepositoryOrigin } from '../_shared/editor-temporary.ts';
import { decodeBytes, encodeBytes, filePath, sha256, gitBlobSha } from '../_shared/file-bytes.ts';
import { isBranch, isCommit, WorkspaceError, type WorkspaceGit } from './git.ts';
import type { createDraftFilesystem } from './draft-filesystem.ts';
import { writeCommit } from './commits.ts';
import type { Repository } from '../_shared/workspace-contracts.ts';

type Connection = { repositories(): Promise<Repository[]>; forRepository(id: number): Promise<WorkspaceGit>; checkConnection(): Promise<void>; write?(repositoryId: number, input: object, beforeWrite: () => Promise<void>): Promise<Response> };
type Envelope = { format: 'luxraj-editor-temp-v1'; origin: RepositoryOrigin; source: string };
const uuid = (value: unknown): value is string => typeof value === 'string' && /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(value);
function fail(code = 'invalid_request', status = 400): never { throw new WorkspaceError(code, status); }
function normalizeOrigin(value: unknown): RepositoryOrigin {
  if (!value || typeof value !== 'object') return fail();
  const origin = value as RepositoryOrigin;
  if (!Number.isSafeInteger(origin.repositoryId) || origin.repositoryId <= 0 ||
      typeof origin.repository !== 'string' || !/^[a-z\d_.-]+\/[a-z\d_.-]+$/i.test(origin.repository) ||
      !isBranch(origin.branch) || !filePath(origin.path) || !origin.path.length ||
      !isCommit(origin.commit) || !isCommit(origin.blob)) return fail();
  return { repositoryId: origin.repositoryId, repository: origin.repository, branch: origin.branch, path: origin.path, commit: origin.commit, blob: origin.blob };
}
function validSource(value: unknown): value is string {
  return typeof value === 'string' && !value.includes('\0') && new TextEncoder().encode(value).length <= 1024 * 1024;
}
function parseEnvelope(contents: string): Envelope {
  try {
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(decodeBytes(contents))) as Envelope;
    if (value.format !== 'luxraj-editor-temp-v1' || !validSource(value.source)) return fail('editor_temp_invalid', 409);
    return { format: value.format, origin: normalizeOrigin(value.origin), source: value.source };
  } catch { return fail('editor_temp_invalid', 409); }
}
function parse(document: DraftFile): Envelope {
  if (document.file.mime !== editorTempMime) return fail('editor_temp_invalid', 409);
  return parseEnvelope(document.file.contents);
}
function pathFor(origin: RepositoryOrigin) {
  const path = [editorTempRoot, ...origin.repository.split('/'), encodeURIComponent(origin.branch), ...origin.path];
  if (!filePath(path)) return fail('invalid_draft_path');
  return path;
}
function repositoryPath(id: unknown) {
  if (typeof id !== 'string' || !filePath(id.split('/')) || !id.startsWith(editorTempRoot + '/') || id.split('/').length < 5) return fail();
  return id.split('/');
}
async function packed(envelope: Envelope): Promise<DraftBytes> {
  const bytes = new TextEncoder().encode(JSON.stringify(envelope));
  return { contents: encodeBytes(bytes), size: bytes.length, sha256: await sha256(bytes), mime: editorTempMime };
}
export function createEditorTemps(filesystem: ReturnType<typeof createDraftFilesystem>, openGit: () => Promise<Connection>, isAdmin: (actor: string) => Promise<boolean>) {
  async function original(origin: RepositoryOrigin, actor: string) {
    const remote = await openGit();
    const repository = (await remote.repositories()).find(item => item.id === origin.repositoryId);
    if (!repository || repository.name !== origin.repository) return fail('repository_out_of_scope', 403);
    const git = await remote.forRepository(repository.id);
    await git.requireBranch(repository, origin.branch);
    const file = await git.fileAtCommit(repository, origin.commit, origin.path);
    if (!file || file.blob !== origin.blob || file.contents === null) return fail('editor_temp_invalid', 409);
    const source = await git.atCommit(repository, origin.commit, origin.path);
    await remote.checkConnection();
    if (!await isAdmin(actor)) return fail('forbidden', 403);
    return source;
  }
  async function directory(path: string[]) {
    let id: string | null = null;
    for (const name of path) {
      const list = async () => (await filesystem({ action: 'fs_list', directory: id }) as DraftDirectory).entries.find(item => item.name === name);
      let entry = await list();
      if (!entry) {
        try { entry = await filesystem.createDirectory(id, name); }
        catch (error) {
          if (!(error instanceof WorkspaceError) || error.code !== 'file_path_collision') throw error;
          entry = await list();
        }
      }
      if (!entry || entry.kind !== 'folder') return fail('file_path_collision', 409);
      id = entry.id;
    }
    return id;
  }
  async function opened(document: DraftFile, actor: string): Promise<EditorTempDocument> {
    const envelope = parse(document);
    const path = await filesystem.entryPath(document.entry.id);
    if (path[0] !== editorTempRoot || !document.entry.generation) return fail('editor_temp_invalid', 409);
    return { id: document.entry.id, generation: document.entry.generation, path, origin: envelope.origin, source: envelope.source,
      original: await original(envelope.origin, actor) };
  }
  async function repoScope() {
    const remote = await openGit();
    const repository = (await remote.repositories()).find(item => item.id === editorTempRepositoryId && item.name.toLowerCase() === editorTempRepository.toLowerCase());
    if (!repository || !remote.write) return fail('repository_out_of_scope', 403);
    const git = await remote.forRepository(repository.id);
    const head = await git.requireBranch(repository, editorTempBranch);
    await remote.checkConnection();
    return { remote, repository, git, head };
  }
  async function repoRead(id: string) {
    const path = repositoryPath(id);
    const scope = await repoScope();
    const target = await scope.git.fileTarget(scope.repository, editorTempBranch, path, scope.head, true, true);
    if (!target.blob || !target.original || target.original.contents === null) return fail('draft_missing', 404);
    const envelope = parseEnvelope(target.original.contents);
    if (pathFor(envelope.origin).join('/') !== id) return fail('editor_temp_invalid', 409);
    return { ...scope, path, envelope, generation: target.blob };
  }
  async function repoOpen(id: string, actor: string): Promise<EditorTempDocument> {
    const saved = await repoRead(id);
    return { storage: 'repository', id, generation: saved.generation, path: saved.path, origin: saved.envelope.origin,
      source: saved.envelope.source, original: await original(saved.envelope.origin, actor) };
  }
  async function repoWrite(scope: Awaited<ReturnType<typeof repoScope>>, path: string, actor: string, contents?: string) {
    await scope.remote.checkConnection();
    if (!await isAdmin(actor)) return fail('forbidden', 403);
    const review = { id: crypto.randomUUID(), repository: scope.repository.name, branch: editorTempBranch,
      head: scope.head, message: contents === undefined ? 'Remove committed editor temporary file' : 'Save editor temporary file',
      files: [] };
    return writeCommit(input => scope.remote.write!(scope.repository.id, input, async () => {
      await scope.remote.checkConnection();
      if (!await isAdmin(actor)) return fail('forbidden', 403);
    }), review, contents === undefined ? [] : [{ path, contents }], contents === undefined ? [{ path }] : []);
  }
  function matches(envelope: Envelope, repositoryId: number, branch: string, path: string, blob: string) {
    return envelope.origin.repositoryId === repositoryId && envelope.origin.branch === branch &&
      envelope.origin.path.join('/') === path && envelope.origin.blob === blob;
  }
  async function validate(reference: EditorTempReference, repositoryId: number, branch: string, path: string, blob: string) {
    if (reference.storage === 'repository') {
      const saved = await repoRead(reference.id);
      if (saved.generation !== reference.generation || !matches(saved.envelope, repositoryId, branch, path, blob)) return fail('draft_changed', 409);
      return;
    }
    if (!uuid(reference.id) || !uuid(reference.generation)) return fail();
    const document = await filesystem.read(reference.id, false);
    const envelope = parse(document);
    if (document.entry.generation !== reference.generation || envelope.origin.repositoryId !== repositoryId ||
      envelope.origin.branch !== branch || envelope.origin.path.join('/') !== path || envelope.origin.blob !== blob ||
      (await filesystem.entryPath(reference.id))[0] !== editorTempRoot) return fail('draft_changed', 409);
  }
  return {
    validate,
    async cleanup(reference: EditorTempReference, repositoryId: number, branch: string, path: string, blob: string, actor: string) {
      if (reference.storage === 'repository') {
        try {
          const saved = await repoRead(reference.id);
          if (saved.generation !== reference.generation || !matches(saved.envelope, repositoryId, branch, path, blob)) return { retained: true, cleanupPending: false };
          const sha = await repoWrite(saved, reference.id, actor);
          const target = await saved.git.fileTarget(saved.repository, editorTempBranch, saved.path, sha, false, true);
          if (target.blob) return { retained: false, cleanupPending: true };
          return { retained: false, cleanupPending: false };
        } catch (error) {
          if (error instanceof WorkspaceError && error.code === 'draft_missing') return { retained: false, cleanupPending: false };
          // A concurrent branch change or uncertain write is retried by reconciliation.
          return { retained: false, cleanupPending: true };
        }
      }
      try { await validate(reference, repositoryId, branch, path, blob); }
      catch (error) {
        if (error instanceof WorkspaceError && error.code === 'draft_missing') return filesystem.deleteExact(reference.id, reference.generation);
        if (error instanceof WorkspaceError && error.code === 'draft_changed') return { retained: true, cleanupPending: false };
        throw error;
      }
      return filesystem.deleteExact(reference.id, reference.generation);
    },
    async handle(body: Record<string, unknown>, actor: string) {
      if (body.action === 'editor_temp_open' && body.storage === 'repository' && typeof body.id === 'string') return repoOpen(body.id, actor);
      if (body.action === 'editor_temp_open' && uuid(body.id)) return opened(await filesystem.read(body.id, false), actor);
      if (body.action !== 'editor_temp_save' || !validSource(body.source)) return fail();
      const origin = normalizeOrigin(body.origin);
      const baseline = await original(origin, actor);
      if (baseline === body.source) return fail('file_unchanged', 422);
      const envelope: Envelope = { format: 'luxraj-editor-temp-v1', origin, source: body.source };
      const file = await packed(envelope);
      if (body.storage === 'repository') {
        const path = pathFor(origin);
        const id = path.join('/');
        const scope = await repoScope();
        const target = await scope.git.fileTarget(scope.repository, editorTempBranch, path, scope.head, true, true);
        const existing = body.existing as EditorTempReference | undefined;
        if (existing) {
          if (existing.storage !== 'repository' || existing.id !== id || existing.generation !== target.blob ||
              !target.original?.contents || !matches(parseEnvelope(target.original.contents), origin.repositoryId, origin.branch, origin.path.join('/'), origin.blob)) return fail('draft_changed', 409);
        } else if (target.blob) return fail('file_path_collision', 409);
        const generation = await gitBlobSha(decodeBytes(file.contents));
        if (generation !== target.blob) {
          await repoWrite(scope, id, actor, file.contents);
        }
        const saved = await repoOpen(id, actor);
        if (saved.generation !== generation) return fail('draft_changed', 409);
        return saved;
      }
      let saved: DraftFile;
      if (body.existing !== undefined) {
        const reference = body.existing as EditorTempReference;
        if (!reference || !uuid(reference.id) || !uuid(reference.generation)) return fail();
        await validate(reference, origin.repositoryId, origin.branch, origin.path.join('/'), origin.blob);
        saved = await filesystem.save({ id: reference.id, replace: true, expected: reference.generation, file });
      } else {
        // Use an unambiguous source-based hierarchy within the selected provider.
        const branch = encodeURIComponent(origin.branch);
        const folders = [editorTempRoot, ...origin.repository.split('/'), branch, ...origin.path.slice(0, -1)];
        if (!filePath([...folders, origin.path.at(-1)!])) return fail('invalid_draft_path');
        const parent = await directory(folders);
        saved = await filesystem.createFile(parent, origin.path.at(-1), file);
      }
      return opened(saved, actor);
    },
  };
}
