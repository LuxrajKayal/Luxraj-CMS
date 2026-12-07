import type { DraftBytes } from './draft-filesystem.ts';
export type EditorSourceReference =
  | { kind: 'repository'; originalBlob: string; temp?: import('./editor-temporary.ts').EditorTempReference }
  | { kind: 'draft'; id: string; generation: string };
export type EditorChange = { path: string; file: DraftBytes; source: EditorSourceReference };
export type EditorReviewFile = { path: string; size: number; digest: string; originalBlob: string | null; source: EditorSourceReference };
export type EditorReview = { id: string; repositoryId: number; repository: string; branch: string; head: string; message: string; files: EditorReviewFile[] };
export type EditorReviewTicket = { review: EditorReview; ticket: string };
export type EditorCommitResult = { sha: string; url: string; verified: boolean; fileCount: number; cleanupPending?: boolean; retainedTemps?: string[] };
