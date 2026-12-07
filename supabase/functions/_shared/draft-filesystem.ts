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

export type DraftFilesystemCalls = {
  fs_list: [{ directory: string | null }, DraftDirectory];
  fs_read: [{ id: string; version?: 'origin' | 'legacy' }, DraftFile];
  fs_stat: [{ id: string }, { entry: DraftEntry }];
  fs_mkdir: [{ directory: string | null; name: string }, { entry: DraftEntry }];
  fs_create: [{ directory: string | null; name: string; file: DraftBytes }, DraftFile];
  fs_save: [{ id: string; file: DraftBytes } & (
    { baseline: DraftBytes; editToken: string } | { replace: true; expected: string }
  ), DraftFile];
  fs_restore: [{ id: string; legacy: string }, { entry: DraftEntry; cleanupPending: boolean }];
  fs_move: [{ id: string; directory: string | null; name: string }, { entry: DraftEntry }];
  fs_delete_preview: [{ ids: string[] }, DraftDeletePreview];
  fs_delete: [{ ids: string[]; token: string }, DraftDeletePreview & { cleanupPending: boolean }];
  fs_recover: [{ cancel?: string[] }, { unfinished: string[]; cleanupPending: boolean }];
  fs_stage_list: [object, { files: StagedDraft[] }];
  fs_stage: [{ ids: string[] }, { changed: number }];
  fs_unstage: [{ ids: string[] }, { changed: number }];
};

export type DraftFilesystemAction = keyof DraftFilesystemCalls;
export type DraftFilesystemRequest<A extends DraftFilesystemAction = DraftFilesystemAction> = {
  [K in A]: { action: K } & DraftFilesystemCalls[K][0]
}[A];
