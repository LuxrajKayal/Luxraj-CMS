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
// Prune only the committed editing file's generated ancestors. The existing
// database preview token covers the complete subtree, so a concurrent child
// creation between preview and deletion invalidates the deletion.
export async function pruneEmptyTempParents(filesystem: (body: Record<string, unknown>) => Promise<unknown>, path: string[]) {
  if (path[0] !== editorTempRoot || !filePath(path)) throw new WorkspaceError('editor_temp_invalid', 409);
  const folders: string[] = [];
  let parent: string | null = null;
  for (const name of path) {
    try {
      const listing = await filesystem({ action: 'fs_list', directory: parent }) as DraftDirectory;
      const folder = listing.entries.find(item => item.kind === 'folder' && item.name === name);
      if (!folder) break;
      folders.push(folder.id);
      parent = folder.id;
    } catch (error) {
      if (error instanceof WorkspaceError && error.code === 'draft_missing') break;
      throw error;
    }
  }
  let cleanupPending = false;
  // Index zero is the reserved .temp root and must always survive.
  for (const folder of folders.slice(1).reverse()) {
    try {
      const preview = await filesystem({ action: 'fs_delete_preview', ids: [folder] }) as { token: string; files: number; folders: number };
      if (preview.files !== 0 || preview.folders !== 1) break;
      const result = await filesystem({ action: 'fs_delete', ids: [folder], token: preview.token }) as { cleanupPending: boolean };
      cleanupPending ||= result.cleanupPending;
    } catch (error) {
      if (error instanceof WorkspaceError && error.code === 'draft_missing') continue;
      if (error instanceof WorkspaceError && error.code === 'draft_changed') break;
      throw error;
    }
  }
  return cleanupPending;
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
    // fileAtCommit already verifies the Git blob digest and bytes. Decode the
    // same verified payload rather than traversing and downloading it again.
    const bytes = decodeBytes(file.contents);
    if (bytes.length > 1024 * 1024) return fail('file_too_large', 422);
    let source: string;
    try {
      if (bytes.includes(0)) return fail('unsupported_file', 422);
      source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    } catch { return fail('unsupported_file', 422); }
    await remote.checkConnection();
    if (!await isAdmin(actor)) return fail('forbidden', 403);
    return source;
  }
  type VerifiedOriginal = { origin: RepositoryOrigin; source: string };
  function checkedOriginal(envelope: Envelope, verified: VerifiedOriginal) {
    if (JSON.stringify(envelope.origin) !== JSON.stringify(verified.origin)) return fail('draft_changed', 409);
    return verified.source;
  }
  async function opened(document: DraftFile, actor: string, verified?: VerifiedOriginal, savedPath?: string[]): Promise<EditorTempDocument> {
    const envelope = parse(document);
    const path = savedPath ?? await filesystem.entryPath(document.entry.id);
    if (path[0] !== editorTempRoot || !document.entry.generation) return fail('editor_temp_invalid', 409);
    return { id: document.entry.id, generation: document.entry.generation, path, origin: envelope.origin, source: envelope.source,
      original: verified ? checkedOriginal(envelope, verified) : await original(envelope.origin, actor) };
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
  async function repoOpen(id: string, actor: string, verified?: VerifiedOriginal): Promise<EditorTempDocument> {
    const saved = await repoRead(id);
    return { storage: 'repository', id, generation: saved.generation, path: saved.path, origin: saved.envelope.origin,
      source: saved.envelope.source, original: verified ? checkedOriginal(saved.envelope, verified) : await original(saved.envelope.origin, actor) };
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
    await validateDraft(reference, repositoryId, branch, path, blob);
  }
  async function validateDraft(reference: EditorTempReference, repositoryId: number, branch: string, path: string, blob: string) {
    if (!uuid(reference.id) || !uuid(reference.generation)) return fail();
    const document = await filesystem.read(reference.id, false);
    const envelope = parse(document);
    if (document.entry.generation !== reference.generation || !matches(envelope, repositoryId, branch, path, blob)) return fail('draft_changed', 409);
    const savedPath = pathFor(envelope.origin);
    const parent = await filesystem.resolveDirectory(savedPath.slice(0, -1));
    if (document.entry.parentId !== parent || document.entry.name !== savedPath.at(-1)) return fail('draft_changed', 409);
    return { document, savedPath };
  }
  return {
    validate,
    async cleanup(reference: EditorTempReference, repositoryId: number, branch: string, path: string, blob: string, actor: string, repositoryName?: string) {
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
      // Keep the original folder path for a cleanup retry even if the file
      // has already been deleted. The publication engine supplies the verified
      // repository name; prefer the actual saved path when it still exists.
      let parents = repositoryName
        ? [editorTempRoot, ...repositoryName.split('/'), encodeURIComponent(branch), ...path.split('/').slice(0, -1)]
        : undefined;
      try {
        await validate(reference, repositoryId, branch, path, blob);
        parents = (await filesystem.entryPath(reference.id)).slice(0, -1);
      } catch (error) {
        if (error instanceof WorkspaceError && error.code === 'draft_changed') return { retained: true, cleanupPending: false };
        if (!(error instanceof WorkspaceError && error.code === 'draft_missing')) throw error;
      }
      const removed = await filesystem.deleteExact(reference.id, reference.generation);
      if (removed.retained || !parents) return removed;
      try {
        const pending = await pruneEmptyTempParents(filesystem, parents);
        return { retained: false, cleanupPending: removed.cleanupPending || pending };
      } catch {
        return { retained: false, cleanupPending: true };
      }
    },
    async handle(body: Record<string, unknown>, actor: string) {
      if (body.action === 'editor_temp_open' && body.storage === 'repository' && typeof body.id === 'string') return repoOpen(body.id, actor);
      if (body.action === 'editor_temp_open' && uuid(body.id)) return opened(await filesystem.read(body.id, false), actor);
      if (body.action !== 'editor_temp_save' || !validSource(body.source)) return fail();
      const origin = normalizeOrigin(body.origin);
      const baseline = await original(origin, actor);
      const verified = { origin, source: baseline };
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
        const saved = await repoOpen(id, actor, verified);
        if (saved.generation !== generation) return fail('draft_changed', 409);
        return saved;
      }
      let saved: DraftFile;
      let savedPath = pathFor(origin);
      if (body.existing !== undefined) {
        const reference = body.existing as EditorTempReference;
        if (!reference || !uuid(reference.id) || !uuid(reference.generation)) return fail();
        const validated = await validateDraft(reference, origin.repositoryId, origin.branch, origin.path.join('/'), origin.blob);
        savedPath = validated.savedPath;
        saved = await filesystem.save({ id: reference.id, replace: true, expected: reference.generation, file }, validated.document);
      } else {
        // Use an unambiguous source-based hierarchy within the selected provider.
        const branch = encodeURIComponent(origin.branch);
        const folders = [editorTempRoot, ...origin.repository.split('/'), branch, ...origin.path.slice(0, -1)];
        if (!filePath([...folders, origin.path.at(-1)!])) return fail('invalid_draft_path');
        // A simultaneous verified commit may prune an empty directory while
        // this new editing file is being saved. Rebuild the generated path
        // and retry only a missing parent, never a conflicting existing file.
        let created: DraftFile | undefined;
        for (let attempt = 0; attempt < 3; attempt++) {
          try {
            const parent = await filesystem.resolveDirectory(folders, true);
            created = await filesystem.createFile(parent, origin.path.at(-1), file);
            break;
          } catch (error) {
            if (!(error instanceof WorkspaceError && error.code === 'draft_missing') || attempt === 2) throw error;
          }
        }
        if (!created) return fail('draft_missing', 404);
        saved = created;
      }
      return opened(saved, actor, verified, savedPath);
    },
  };
}
