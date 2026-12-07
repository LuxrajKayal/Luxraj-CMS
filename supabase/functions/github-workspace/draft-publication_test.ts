import assert from 'node:assert/strict';
import { createWorkspaceGit } from './git.ts';
import { createCommitReviews } from './commits.ts';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';
import type { DraftPublication } from './draft-publication.ts';
import type { ReviewFile } from '../_shared/workspace-contracts.ts';

const repository = { name: 'fixture/site', id: 17, defaultBranch: 'test', private: true };
const parent = '1'.repeat(40);
const tree = '2'.repeat(40);
const commit = '3'.repeat(40);
const digest = 'a'.repeat(64);

Deno.test('publication accepts new directories and rejects case mismatches, symlinks and unsafe paths', async () => {
  let root = [] as { path: string; type: string; mode: string; sha: string }[];
  const git = createWorkspaceGit(async path => {
    if (path.endsWith('/branches/test')) return Response.json({ name: 'test', commit: { sha: parent, commit: { tree: { sha: tree } } } });
    if (path.endsWith('/git/trees/' + tree)) return Response.json({ tree: root, truncated: false });
    throw new Error(path);
  });
  assert.equal((await git.fileTarget(repository, 'test', ['new', 'nest', 'page.html'], parent, false, true)).blob, null);
  await assert.rejects(git.fileTarget(repository, 'test', ['new', '..', 'page.html'], parent, false, true), /invalid_draft_path/);
  root = [{ path: 'New', type: 'tree', mode: '040000', sha: tree }];
  await assert.rejects(git.fileTarget(repository, 'test', ['new', 'page.html'], parent, false, true), /file_path_collision/);
  root = [{ path: 'new', type: 'blob', mode: '120000', sha: tree }];
  await assert.rejects(git.fileTarget(repository, 'test', ['new', 'page.html'], parent, false, true), /file_path_collision/);
});

Deno.test('lost GitHub write response preserves drafts until the exact committed contents are verified', async () => {
  const file: ReviewFile = { path: 'new/nest/page.html', revision: 'revision', file: { size: 5, sha256: digest, originalBlob: null },
    working: { entryId: 'draft', generation: 'generation', path: 'nest/page.html' } };
  const review = { id: 'review', repository: repository.name, branch: 'test', head: parent, message: 'Publish page', files: [file],
    claimed: true, commit_sha: null, working_dispatched: false };
  const db = { from: () => {
    const query = { match: () => query, eq: () => query, select: () => query, update: () => query,
      maybeSingle: () => Promise.resolve({ data: review, error: null }) };
    return query;
  } } as unknown as SupabaseClient;
  let reachable = parent;
  let remoteDigest = 'b'.repeat(64);
  let recorded = 0;
  const working = {
    check: () => Promise.resolve([{ contents: btoa('hello'), size: 5, reviewFile: file }]),
    async dispatch() { review.working_dispatched = true; },
    record: () => { recorded++; return Promise.resolve({ removed: 1, cleanupPending: false }); },
    cancel: () => { throw new Error('Unknown-outcome review must be retained'); },
  } as unknown as DraftPublication;
  const git = {
    requireBranch: () => Promise.resolve(reachable),
    repoPath: () => '/repos/fixture/site',
    get(path: string) {
      return Promise.resolve(Response.json(path.includes('/git/commits/') ? {
        sha: commit, parents: [{ sha: parent }], message: review.message,
      } : { files: [{ filename: file.path }] }));
    },
    fileAtCommit: () => Promise.resolve({ size: 5, sha256: remoteDigest }),
  } as unknown as ReturnType<typeof createWorkspaceGit>;
  const service = createCommitReviews(db);
  const input = { repository, git, working, changes: {} as never,
    scope: { userId: 'owner', repositoryId: repository.id, branch: 'test' }, check: () => Promise.resolve() };
  await assert.rejects(service.confirm(input, review.id, async (_variables, beforeWrite) => {
    await beforeWrite!();
    throw new Error('response lost');
  }), /commit_unknown/);
  assert.equal(recorded, 0);
  reachable = commit;
  await assert.rejects(service.reconcile(input, review.id, commit), /commit_unverified/);
  assert.equal(recorded, 0);
  remoteDigest = digest;
  const receipt = await service.reconcile(input, review.id, commit);
  assert.equal(recorded, 1);
  assert.equal(receipt.cleanupPending, false);
  assert.equal(receipt.retained, 0);
});
