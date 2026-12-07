import type { CommitReceipt, CommitReview, Directory, Repository } from './workspace-contracts.ts';

export const maxDraftFileBytes = 8 * 1024 * 1024;

export type DraftEntry = {
  id: string;
  parentId: string | null;
  name: string;
  kind: 'folder' | 'file';
  generation: string | null;
  legacy: string | null;
  updatedAt: string;
  size: number | null;
};

export type DraftBytes = { contents: string; size: number; sha256: string; mime: string };
export type DraftFile = { entry: DraftEntry; file: DraftBytes; editToken?: string };
export type DraftDirectory = { entries: DraftEntry[]; ancestors: DraftEntry[] };
export type DraftDeletePreview = { token: string; files: number; folders: number };
export type StagedDraft = { entryId: string; revision: string; path: string; size: number };
export type DraftCommitScope = { repositoryId: number; branch: string };
export type PendingDraftCommit = DraftCommitScope & { id: string; repository: string; sha: string | null };

export type DraftFilesystemCalls = {
  fs_list: [{ directory: string | null }, DraftDirectory];
  fs_list_path: [{ path: string[] }, { directory: string | null; entries: DraftEntry[] }];
  fs_read: [{ id: string; version?: 'origin' | 'legacy' }, DraftFile];
  fs_stat: [{ id: string }, { entry: DraftEntry }];
  fs_count: [object, { count: number }];
  fs_cutover_status: [object, { detached: boolean }];
  fs_mkdir: [{ directory: string | null; name: string }, { entry: DraftEntry }];
  fs_create: [{ directory: string | null; name: string; file: DraftBytes }, DraftFile];
  fs_submission_copy: [{ directory: string | null; name: string; file: DraftBytes;
    submissionId: string; submissionFileId: string }, DraftFile];
  fs_submission_output: [{ directory: string | null; name: string; file: DraftBytes; submissionId: string }, DraftFile];
  fs_save: [{ id: string; file: DraftBytes } & (
    { baseline: DraftBytes; editToken: string } | { replace: true; expected: string }
  ), DraftFile];
  fs_restore: [{ id: string; legacy: string }, { entry: DraftEntry; cleanupPending: boolean }];
  fs_move: [{ id: string; directory: string | null; name: string }, { entry: DraftEntry }];
  fs_delete_preview: [{ ids: string[] }, DraftDeletePreview];
  fs_delete: [{ ids: string[]; token: string }, DraftDeletePreview & { cleanupPending: boolean }];
  fs_clear_preview: [object, DraftDeletePreview];
  fs_clear: [{ token: string }, DraftDeletePreview & { cleanupPending: boolean }];
  fs_recover: [{ cancel?: string[] }, { unfinished: string[]; cleanupPending: boolean }];
  fs_stage_list: [object, { files: StagedDraft[] }];
  fs_stage: [{ ids: string[] }, { changed: number }];
  fs_unstage: [{ ids: string[] }, { changed: number }];
  fs_publish_repositories: [object, { repositories: Repository[] }];
  fs_publish_branches: [{ repositoryId: number }, { branches: string[] }];
  fs_publish_tree: [DraftCommitScope & { directory: string[] }, Directory];
  fs_publish_review: [DraftCommitScope & { directory: string[]; revisions: string[]; message: string }, CommitReview];
  fs_publish_confirm: [DraftCommitScope & { reviewId: string }, CommitReceipt];
  fs_publish_reconcile: [DraftCommitScope & { reviewId: string; sha: string }, CommitReceipt];
  fs_publish_release: [DraftCommitScope & { reviewId: string }, { released: true }];
  fs_publish_cancel: [{ reviewId: string }, { cancelled: boolean }];
  fs_publish_pending: [object, { reviews: PendingDraftCommit[] }];
  fs_profile_proof: [{ userId: string }, { url: string; sha256: string } | { url: string; sha256: null }];
  fs_profile_asset: [{ directory: string | null; name: string; file: DraftBytes }, DraftFile];
};

export type DraftFilesystemAction = keyof DraftFilesystemCalls;
export type DraftFilesystemRequest<A extends DraftFilesystemAction = DraftFilesystemAction> = {
  [K in A]: { action: K } & DraftFilesystemCalls[K][0]
}[A];
