import type { MemberOutput, MemberRole } from './member-contracts.ts';
import type { DraftGrant, DraftOrigin, DraftOutput, MockR2Grant, UniversalDraft } from './universal-drafts.ts';
import type { Directory, FilePayload, Repository, Selection } from './workspace-contracts.ts';

export type NativeScope = { repositoryId: number; branch: string };
export type NativeGrant = NativeScope & { path: string; kind: 'file' | 'folder' };
export type NativeAssignment = { appIds: string[]; access: NativeGrant[]; draftAccess?: DraftGrant[]; r2Access?: MockR2Grant[] };
export type NativeMember = { id: string; name: string; role: MemberRole; avatar: string | null };
export type NativeAsset = { name: string; kind: 'html' | 'css' | 'js' | 'icon'; mime: string; blob: string };
export type NativeApp = NativeScope & { id: string; name: string; description: string; folder: string; revision: string; assets: NativeAsset[] };
export type NativeBundle = { app: NativeApp; files: (NativeAsset & { contents: string })[] };
export type NativeDraft = { id: string; name: string; path?: string; kind: 'member' | 'file' | 'text' };
type Mode = { member?: boolean; appId?: string };
type Publish = { id: string; revision?: string; parent?: string; installation?: NativeScope; name: string; description: string;
  files: (MemberOutput & { icon?: boolean })[] };

export type NativeCalls = {
  native_list: [Mode, { apps: NativeApp[]; pending: boolean }];
  native_open: [Mode & { appId: string; iconOnly?: boolean }, NativeBundle];
  native_publish: [Publish, { app: NativeApp }];
  native_description: [{ id: string; description: string }, { app: NativeApp }];
  native_delete: [{ id: string; revision: string }, { deleted: true }];
  native_members: [object, { members: NativeMember[] }];
  native_assignment: [{ userId: string }, NativeAssignment];
  native_assign: [{ userId: string; assignment: NativeAssignment }, NativeAssignment];
  native_repositories: [Mode, { repositories: Repository[]; selection: Selection | null }];
  native_branches: [Mode & { repositoryId: number }, { branches: string[] }];
  native_tree: [Mode & NativeScope & { path: string }, Directory];
  native_read: [Mode & NativeScope & { path: string; commit?: string }, FilePayload];
  native_drafts: [Mode & Partial<NativeScope>, { drafts: NativeDraft[] }];
  native_draft: [Mode & Partial<NativeScope> & { draft: NativeDraft }, FilePayload];
  native_mock_r2_access: [Mode, { grants: MockR2Grant[] }];
  native_workspace_drafts: [Mode, { drafts: UniversalDraft[] }];
  native_workspace_draft: [Mode & { id: string; origin: DraftOrigin }, FilePayload];
  native_workspace_cleanup: [{ id:string; digest:string; destinations:(NativeScope & {path:string})[] }, {deleted:true}];
  native_workspace_save: [Mode & { file: DraftOutput }, { id: string }];
  native_member_save: [{ member: true; appId: string; file: MemberOutput }, { id: string }];
};
export type NativeRequest = { [A in keyof NativeCalls]: { action: A } & NativeCalls[A][0] }[keyof NativeCalls];

export function nativeDependency(name: string): 'html' | 'css' | 'js' | undefined {
  if (/\.html?$/i.test(name)) return 'html';
  if (/\.css$/i.test(name)) return 'css';
  if (/\.js$/i.test(name)) return 'js';
}

export function allowsNativePath(grant: NativeGrant, scope: NativeScope, path: string, directory: boolean) {
  return grant.repositoryId === scope.repositoryId && grant.branch === scope.branch &&
    ((path === grant.path && (!directory || grant.kind === 'folder')) ||
      (grant.kind === 'folder' && (!grant.path || path.startsWith(grant.path + '/'))) ||
      (directory && (!path || grant.path.startsWith(path + '/'))));
}
