export const editorTempMime = 'application/vnd.luxraj.editor-temp+json';
export const editorTempRoot = '.temp';
export type RepositoryOrigin = { repositoryId: number; repository: string; branch: string; path: string[]; commit: string; blob: string };
export type EditorTempReference = { id: string; generation: string };
export type EditorTempDocument = EditorTempReference & { path: string[]; origin: RepositoryOrigin; original: string; source: string };
export function isEditorTempPath(path: readonly string[]) {
  return path[0]?.toLowerCase() === editorTempRoot;
}
