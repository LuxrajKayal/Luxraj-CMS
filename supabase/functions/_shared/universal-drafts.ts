import { filePath } from './file-bytes.ts';
import type { MemberOutput } from './member-contracts.ts';

export type DraftOrigin = 'member' | 'admin';
export type UniversalDraft = {
  id: string; ownerId: string; ownerName: string; origin: DraftOrigin; name: string; path: string;
  folderId: string | null; size: number; mime: string; locked: boolean; digest: string;
};
export type DraftGrant = {
  appId: string; ownerId: string; origin: DraftOrigin; kind: 'file' | 'folder';
  fileId: string | null; folderId: string | null; path: string;
};
export type MockR2Grant = { appId: string; bucket: string; path: string; kind: 'file' | 'folder' };
export type DraftOutput = MemberOutput & { path: string; folderId: string | null };
export const officialPublishingTemplate = {
  schemaVersion: 1, publicationName: '', publicationMode: '', sourceRoot: '.',
  repository: {
    uploadMode: '',
    fileUploads: [{ sourceFile: '', destinationRepository: '', destinationBranch: '', destinationPath: '', namingMode: 'original', preferredFilename: '' }],
    folderUploads: [{ sourceFolder: '', destinationRepository: '', destinationBranch: '', destinationPath: '', namingMode: 'original', preferredFolderName: '' }],
  },
  r2: {
    uploadMode: '',
    fileUploads: [{ sourceFile: '', destinationBucket: '', destinationPath: '', namingMode: 'original', preferredFilename: '' }],
    folderUploads: [{ sourceFolder: '', destinationBucket: '', destinationPath: '', namingMode: 'original', preferredFolderName: '' }],
  },
};
export const publishingTemplateText = JSON.stringify(officialPublishingTemplate, null, 2) + '\n';
export const mockR2Bucket = 'luxraj-assets';
export const mockR2Prefixes = ['luxraj-blog/images', 'luxraj-blog/authors', 'luxraj-blog/pioneers', 'luxraj-blog/other', 'luxraj-main/images'];
export function validRelativePath(path: unknown): path is string {
  return typeof path === 'string' && !!path && filePath(path.split('/'));
}
export function validDirectory(path: unknown): path is string {
  return typeof path === 'string' && (path === '' || validRelativePath(path));
}
export const isDraftId = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
export function validDraftGrant(grant: DraftGrant): boolean {
  return !!grant && isDraftId(grant.appId) && isDraftId(grant.ownerId) && ['member','admin'].includes(grant.origin) &&
    validRelativePath(grant.path) && (grant.kind === 'file' ? isDraftId(grant.fileId) && (grant.folderId === null || isDraftId(grant.folderId)) :
      grant.kind === 'folder' && grant.fileId === null && isDraftId(grant.folderId));
}
export function matchesDraftGrant(grant: DraftGrant, draft: UniversalDraft, appId: string) {
  return grant.appId === appId && grant.ownerId === draft.ownerId && grant.origin === draft.origin &&
    (grant.kind === 'file' ? grant.fileId === draft.id : grant.folderId === draft.folderId && draft.path.startsWith(grant.path + '/'));
}
export function validMockR2Grant(grant: MockR2Grant) {
  return !!grant && isDraftId(grant.appId) && grant.bucket === mockR2Bucket && validRelativePath(grant.path) &&
    ['file','folder'].includes(grant.kind);
}
