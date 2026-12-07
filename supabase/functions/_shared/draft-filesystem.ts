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
export type DraftFile = { entry: DraftEntry; file: DraftBytes };
export type DraftDirectory = { entries: DraftEntry[]; ancestors: DraftEntry[] };

export type DraftFilesystemCalls = {
  fs_list: [{ directory: string | null }, DraftDirectory];
  fs_read: [{ id: string; version?: 'origin' | 'legacy' }, DraftFile];
  fs_mkdir: [{ directory: string | null; name: string }, { entry: DraftEntry }];
  fs_create: [{ directory: string | null; name: string; file: DraftBytes }, DraftFile];
};

export type DraftFilesystemAction = keyof DraftFilesystemCalls;
export type DraftFilesystemRequest<A extends DraftFilesystemAction = DraftFilesystemAction> = {
  [K in A]: { action: K } & DraftFilesystemCalls[K][0]
}[A];
