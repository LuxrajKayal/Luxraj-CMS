import { editorTempMime, editorTempRoot, editorTempRepository, editorTempRepositoryId, editorTempBranch, type EditorTempDocument, type RepositoryOrigin } from '../../../supabase/functions/_shared/editor-temporary';
import type { DraftFile, DraftDirectory, DraftEntry } from '../../../supabase/functions/_shared/draft-filesystem';
import type { FileVersion, Repository, Directory } from '../../../supabase/functions/_shared/workspace-contracts';
import { filePath } from '../../../supabase/functions/_shared/file-bytes';
import { supportsDraftText } from '../../../supabase/functions/_shared/draft-text';
import { draftRequest, readDraftText, saveDraftText } from '../workspace/draftFiles';
import { workspaceRequest } from '../workspace/api';

export type RepositoryScope = { repositoryId: number; repository: string; branch: string };
export type StorageLocation = { provider: 'repository'; scope: RepositoryScope; path: string[] } |
  { provider: 'draft'; path: string[] };
export type StorageEntry = StorageLocation & { name: string; kind: 'file' | 'folder'; id?: string };
export type OpenDocument =
  | { provider: 'repository'; id: string; location: StorageLocation & { provider: 'repository' }; source: string; version: FileVersion; temp?: EditorTempDocument }
  | { provider: 'draft'; id: string; location: StorageLocation & { provider: 'draft' }; source: string; draft: DraftFile };

export const repositories = (signal?: AbortSignal): Promise<{ repositories: Repository[] }> =>
  draftRequest({ action: 'fs_publish_repositories' }, signal);
export const branches = (repositoryId: number, signal?: AbortSignal) =>
  draftRequest({ action: 'fs_publish_branches', repositoryId }, signal);

export function repositoryDocumentKey(scope: RepositoryScope, path: string[]) {
  return JSON.stringify(['repository', scope.repositoryId, scope.branch, path]);
}

export async function resolveDraftDirectory(path: string[], signal?: AbortSignal) {
  if (!filePath(path)) throw new Error('invalid_draft_path');
  let directory: string | null = null;
  for (const name of path) {
    const listing: DraftDirectory = await draftRequest({ action: 'fs_list', directory }, signal);
    const entry = listing.entries.find(item => item.name === name && item.kind === 'folder');
    if (!entry) throw new Error('draft_missing');
    directory = entry.id;
  }
  return directory;
}

export async function listStorage(location: StorageLocation, signal?: AbortSignal): Promise<Directory> {
  if (!filePath(location.path)) throw new Error('invalid_draft_path');
  if (location.provider === 'repository') {
    const { repositoryId, branch } = location.scope;
    return draftRequest({ action: 'fs_publish_tree', repositoryId, branch, directory: location.path }, signal);
  }
  const directory = await resolveDraftDirectory(location.path, signal);
  const result = await draftRequest({ action: 'fs_list', directory }, signal);
  return { commit: '', entries: result.entries.map(({ name, kind }) => ({ name, kind })) };
}

export async function openDraftById(id: string, signal?: AbortSignal): Promise<OpenDocument> {
  const draft = await draftRequest({ action: 'fs_read', id }, signal);
  if (draft.file.mime === editorTempMime) return fromTemp(await workspaceRequest({ action: 'editor_temp_open', id }, signal));
  if (!supportsDraftText(draft.entry.name, draft.file.mime)) throw new Error('draft_text_encoding');
  const parent = await draftRequest({ action: 'fs_list', directory: draft.entry.parentId }, signal);
  const path = [...parent.ancestors.map(item => item.name), draft.entry.name];
  return { provider: 'draft', id: 'draft:' + draft.entry.id, location: { provider: 'draft', path }, source: readDraftText(draft).source, draft };
}

export async function openStorageFile(location: StorageLocation, signal?: AbortSignal): Promise<OpenDocument> {
  if (!filePath(location.path) || !location.path.length) throw new Error('invalid_draft_path');
  const parent = location.path.slice(0, -1);
  if (location.provider === 'repository') {
    const { repositoryId, branch } = location.scope;
    if (repositoryId === editorTempRepositoryId && branch === editorTempBranch && location.path[0] === editorTempRoot) {
      return fromTemp(await workspaceRequest({ action: 'editor_temp_open', storage: 'repository', id: location.path.join('/') }, signal));
    }
    const listing = await listStorage({ ...location, path: parent }, signal);
    const version = await workspaceRequest({ action: 'editor_read', repositoryId, branch, path: location.path, commit: listing.commit }, signal);
    return { provider: 'repository', id: repositoryDocumentKey(location.scope, location.path), location, source: version.source, version };
  }
  const directory = await resolveDraftDirectory(parent, signal);
  const listing = await draftRequest({ action: 'fs_list', directory }, signal);
  const entry = listing.entries.find(item => item.name === location.path.at(-1) && item.kind === 'file');
  if (!entry) throw new Error('draft_missing');
  return openDraftById(entry.id, signal);
}

// Ordinary draft saves retain the existing filesystem concurrency and version semantics.
export async function saveOpenedDraft(document: Extract<OpenDocument, { provider: 'draft' }>, source: string, signal?: AbortSignal) {
  const draft = await saveDraftText(source, { document: document.draft }, signal);
  return { ...document, draft, source: readDraftText(draft).source };
}

export type RepositoryDocument = Extract<OpenDocument, { provider: 'repository' }>;
export function fromTemp(temp: EditorTempDocument): RepositoryDocument {
  const { repositoryId, repository, branch, path, commit, blob } = temp.origin;
  const scope = { repositoryId, repository, branch };
  return { provider: 'repository', id: repositoryDocumentKey(scope, path), location: { provider: 'repository', scope, path },
    source: temp.source, version: { source: temp.original, commit, blob }, temp };
}
export function repositoryOrigin(document: RepositoryDocument): RepositoryOrigin {
  return { ...document.location.scope, path: document.location.path, commit: document.version.commit, blob: document.version.blob };
}
export function tempPath(document: RepositoryDocument) {
  return document.temp?.path ?? [editorTempRoot, ...document.location.scope.repository.split('/'),
    encodeURIComponent(document.location.scope.branch), ...document.location.path];
}
export function tempStorageLocation(temp: EditorTempDocument): StorageLocation {
  return temp.storage === 'repository' ? { provider: 'repository', scope: { repositoryId: editorTempRepositoryId, repository: editorTempRepository, branch: editorTempBranch }, path: temp.path } : { provider: 'draft', path: temp.path };
}
export async function reopenTemp(temp: EditorTempDocument, signal?: AbortSignal) {
  return fromTemp(await workspaceRequest({ action: 'editor_temp_open', id: temp.id, ...(temp.storage ? { storage: temp.storage } : {}) }, signal));
}
export async function saveRepositoryTemp(document: RepositoryDocument, source: string, provider: 'draft' | 'repository' = 'draft') {
  const temp = await workspaceRequest({ action: 'editor_temp_save', origin: repositoryOrigin(document), source,
    ...(provider === 'repository' ? { storage: 'repository' as const } : {}),
    ...(document.temp && (document.temp.storage ?? 'draft') === provider ? { existing: { id: document.temp.id, generation: document.temp.generation, ...(document.temp.storage ? { storage: document.temp.storage } : {}) } } : {}) });
  window.dispatchEvent(new Event('luxraj:draft-files'));
  return fromTemp(temp);
}
