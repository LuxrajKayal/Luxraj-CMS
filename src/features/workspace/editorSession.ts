import { tempStorageLocation } from '../file-manager/editorStorage';
import type { OpenDocument, RepositoryScope, StorageLocation } from '../file-manager/editorStorage';
import type { EditorReviewTicket } from '../../../supabase/functions/_shared/editor-publication';
import type { EditorTheme } from './EditorTheme';
import type { EditorPosition } from './EditBuffers';

export type EditorDocument = { document: OpenDocument; current: string; comparisonBase: string; readOnly: boolean; position?: EditorPosition };
export type WorkspaceRoot = { location: StorageLocation; kind: 'file' | 'folder' };
export type PendingEditorCommit = { ticket: EditorReviewTicket; snapshots: { id: string; source: string; path: string; blob: string }[]; sha?: string };
export type UnifiedEditorSession = {
  documents: EditorDocument[]; active: string | null; root: WorkspaceRoot | null;
  activity: 'files' | 'search' | 'changes' | 'graph'; sidebar: boolean; focus: boolean;
  theme: EditorTheme; graphScope: RepositoryScope | null; pending: PendingEditorCommit | null;
};
export function emptyEditorSession(): UnifiedEditorSession {
  let theme: EditorTheme = 'dark';
  try { if (localStorage.getItem('luxraj-editor-theme') === 'light') theme = 'light'; } catch { /* optional preference */ }
  return { documents: [], active: null, root: null, activity: 'files', sidebar: true, focus: false, theme, graphScope: null, pending: null };
}
export const hasUnsavedEditorContent = (session: UnifiedEditorSession) => session.documents.some(item => item.current !== item.document.source);
export const hasEditorChange = (item: EditorDocument) => item.current !== item.comparisonBase;
export function displayLocation(document: OpenDocument): StorageLocation {
  return document.provider === 'repository' && document.temp ? tempStorageLocation(document.temp) : document.location;
}
export function sameStorage(a: StorageLocation, b: StorageLocation) {
  return a.provider === 'draft' ? b.provider === 'draft' : b.provider === 'repository' &&
    a.scope.repositoryId === b.scope.repositoryId && a.scope.branch === b.scope.branch;
}
export function withinRoot(root: WorkspaceRoot | null, location: StorageLocation) {
  return !!root && sameStorage(root.location, location) && root.location.path.every((part, index) => part === location.path[index]) &&
    (root.kind === 'folder' || root.location.path.length === location.path.length);
}
export function nameOf(item: EditorDocument) {
  return item.document.location.path.at(-1) ?? 'Untitled';
}
