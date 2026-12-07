export const editorTempMime = 'application/vnd.luxraj.editor-temp+json';
export const editorTempRoot = '.temp';
export type RepositoryOrigin = { repositoryId: number; repository: string; branch: string; path: string[]; commit: string; blob: string };
export const editorTempRepository = 'LuxrajKayal/Luxraj-CMS';
export const editorTempRepositoryId = 1463721918;
export const editorTempBranch = 'luxraj-editor-temp';
export type EditorTempReference = { id: string; generation: string; storage?: 'repository' };
export type EditorTempDocument = EditorTempReference & { path: string[]; origin: RepositoryOrigin; original: string; source: string };
export function isEditorTempPath(path: readonly string[]) {
  return path[0]?.toLowerCase() === editorTempRoot;
}
