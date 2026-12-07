import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';
import { maxFileBytes, type Repository, type ReviewFile } from '../_shared/workspace-contracts.ts';
import { filePath } from '../_shared/file-bytes.ts';
import { editorTempMime, isEditorTempPath } from '../_shared/editor-temporary.ts';
import { WorkspaceError, type WorkspaceGit } from './git.ts';
import type { createDraftFilesystem } from './draft-filesystem.ts';
import type { DraftLink } from '../_shared/member-contracts.ts';

type Stage = { revision: string; entry_id: string; path: string; generation: string };
type LinkRow = {
  entry_id: string; submission_id: string | null; picture_id: string | null; picture_url: string | null;
  repository_id: number | null; branch: string | null; path: string | null; digest: string | null;
  original_blob: string | null; original_blob_pinned: boolean;
};

export function createDraftPublication(client: SupabaseClient, filesystem: ReturnType<typeof createDraftFilesystem>) {
  const reviews = client.from('cms_commit_reviews');
  async function candidates(revisions: string[]) {
    const { data, error } = await client.from('cms_working_stage').select('revision,entry_id,path,generation').in('revision', revisions);
    if (error) throw error;
    const indexed = new Map((data as Stage[]).map(row => [row.revision, row]));
    return revisions.map(revision => {
      const row = indexed.get(revision);
      if (!row) throw new WorkspaceError('draft_changed', 409);
      return row;
    });
  }

  return {
    async select(revisions: string[], directory: string[]): Promise<ReviewFile[]> {
      const rows = await candidates(revisions);
      const pictures = await client.from('cms_working_links').select('entry_id,path').in('entry_id', rows.map(row => row.entry_id))
        .not('picture_id', 'is', null);
      if (pictures.error) throw pictures.error;
      const publishingPaths = new Map(pictures.data.map(row => [row.entry_id, row.path as string]));
      const files = rows.map(item => {
        if (isEditorTempPath(item.path.split('/'))) throw new WorkspaceError('editor_temp_reserved', 409);
        const expected = publishingPaths.get(item.entry_id)?.split('/');
        if (expected && expected.slice(0, -1).join('/') !== directory.join('/')) {
          throw new WorkspaceError('invalid_profile_destination', 409);
        }
        const path = expected ?? [...directory, ...item.path.split('/')];
        if (!filePath(path)) throw new WorkspaceError('invalid_draft_path', 400);
        return { path: path.join('/'), revision: item.revision,
          working: { entryId: item.entry_id, generation: item.generation, path: item.path } };
      });
      const paths = new Set(files.map(file => file.path.normalize('NFC').toLowerCase()));
      if (paths.size !== files.length) throw new WorkspaceError('file_path_collision', 409);
      for (const path of paths) {
        const parts = path.split('/');
        for (let depth = 1; depth < parts.length; depth++) {
          if (paths.has(parts.slice(0, depth).join('/'))) throw new WorkspaceError('file_path_collision', 409);
        }
      }
      return files;
    },
    async check(files: ReviewFile[], git: WorkspaceGit, repository: Repository, branch: string, head: string) {
      const rows = await candidates(files.map(file => file.revision));
      const linked = await client.from('cms_working_links').select('*').in('entry_id', rows.map(row => row.entry_id));
      if (linked.error) throw linked.error;
      const byEntry = new Map((linked.data as LinkRow[]).map(link => [link.entry_id, link]));
      let size = 0;
      const checked = [];
      for (const [index, item] of rows.entries()) {
        const file = files[index];
        if (file.working?.entryId !== item.entry_id || file.working.generation !== item.generation ||
          file.working.path !== item.path) throw new WorkspaceError('draft_changed', 409);
        const remote = await git.fileTarget(repository, branch, file.path.split('/'), head, false, true);
        if (file.file && file.file.originalBlob !== remote.blob) {
          throw new WorkspaceError('commit_file_conflict', 409, { path: file.path });
        }
        const origin = await filesystem.read(item.entry_id, false);
        if (origin.file.mime === editorTempMime || isEditorTempPath(item.path.split('/'))) throw new WorkspaceError('editor_temp_reserved', 409);
        if (origin.entry.generation !== item.generation) throw new WorkspaceError('draft_changed', 409);
        const association = byEntry.get(item.entry_id);
        let link: DraftLink | undefined;
        if (association?.submission_id) link = { submissionId: association.submission_id };
        if (association?.picture_id && association.picture_url) {
          if (association.repository_id !== repository.id || association.branch !== branch || association.path !== file.path ||
            association.digest !== origin.file.sha256) throw new WorkspaceError('invalid_profile_destination', 409);
          if (association.original_blob_pinned && association.original_blob !== remote.blob) {
            throw new WorkspaceError('commit_file_conflict', 409, { path: file.path });
          }
          link = { pictureId: association.picture_id, pictureUrl: association.picture_url };
        }
        if (file.file && (file.file.sha256 !== origin.file.sha256 || file.file.size !== origin.file.size)) {
          throw new WorkspaceError('file_integrity', 409);
        }
        size += origin.file.size;
        if (size > maxFileBytes) throw new WorkspaceError('commit_too_large', 422);
        const reviewFile = {
          ...file, file: { size: origin.file.size, sha256: origin.file.sha256, originalBlob: remote.blob },
          ...(association?.picture_id ? { working: { ...file.working, pictureId: association.picture_id } } : {}),
        };
        checked.push({ contents: origin.file.contents, size: origin.file.size, reviewFile, link });
      }
      return checked;
    },
    async dispatch(reviewId: string, userId: string) {
      const { error } = await client.rpc('cms_working_dispatch_linked', { review_id: reviewId, actor_id: userId });
      if (error && ['draft_changed', 'review_expired', 'task_review_stale', 'picture_review_stale', 'review_in_progress'].includes(error.message)) {
        throw new WorkspaceError(error.message, 409);
      }
      if (error) throw error;
    },
    async record(reviewId: string, userId: string, sha: string) {
      const args = { review_id: reviewId, actor_id: userId, github_sha: sha };
      const { data, error } = await client.rpc('cms_working_record_verified', args);
      if (error) throw error;
      const { objects, removed } = data as { objects: string[]; removed: number };
      for (let index = 0; index < objects.length; index += 100) {
        if (await filesystem.purge(objects.slice(index, index + 100))) return { cleanupPending: true, removed };
      }
      const done = await client.rpc('cms_working_finish', args);
      return { cleanupPending: !!done.error || !done.data, removed };
    },
    async cancel(reviewId: string, userId: string, definitive = false) {
      const { data, error } = await client.rpc('cms_working_cancel', { review_id: reviewId, actor_id: userId, definitive });
      if (error) throw error;
      return !!data;
    },
    async pending(userId: string) {
      const { data, error } = await reviews.select('id,repository_id,repository,branch,commit_sha')
        .eq('user_id', userId).eq('working', true).eq('working_dispatched', true).order('id');
      if (error) throw error;
      return data.map(row => ({ id: row.id as string, repositoryId: row.repository_id as number, repository: row.repository as string,
        branch: row.branch as string, sha: row.commit_sha as string | null }));
    },
  };
}
export type DraftPublication = ReturnType<typeof createDraftPublication>;
