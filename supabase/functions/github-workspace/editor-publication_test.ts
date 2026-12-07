import assert from 'node:assert/strict';
import { createEditorPublication } from './editor-publication.ts';
import { encodeBytes, sha256 } from '../_shared/file-bytes.ts';
import type { EditorReviewTicket, EditorChange } from '../_shared/editor-publication.ts';
import type { DraftFile } from '../_shared/draft-filesystem.ts';
import type { WorkspaceGit } from './git.ts';

const repo = { id: 7, name: 'owner/site', private: true, defaultBranch: 'main' };
const head = 'a'.repeat(40), blob = 'b'.repeat(40), commit = 'c'.repeat(40);
const id = '10000000-0000-4000-8000-000000000001', generation = '10000000-0000-4000-8000-000000000002';
async function bytes(source: string) {
  const data = new TextEncoder().encode(source);
  return { contents: encodeBytes(data), size: data.length, sha256: await sha256(data), mime: 'text/plain' };
}
async function fixture() {
  const original = await bytes('original');
  const modified = await bytes('modified');
  const state = { head, digest: modified.sha256, writes: 0, cleanup: 0, admin: true, fail: false, retained: false, generation };
  const git = {
    requireBranch: async () => state.head,
    repoPath: () => '/repos/owner/site',
    fileTarget: async () => ({ commit: state.head, blob, original }),
    fileAtCommit: async () => ({ size: modified.size, sha256: state.digest }),
    get: async (path: string) => Response.json(path.includes('/git/commits/')
      ? { sha: commit, parents: [{ sha: head }], message: 'Edit page' }
      : { files: [{ filename: 'index.html' }] }),
  } as unknown as WorkspaceGit;
  const service = createEditorPublication('fixture-signing-key', {
    openGit: async () => ({
      repositories: async () => [repo], forRepository: async () => git, checkConnection: async () => {},
      async write(repositoryId, input, beforeWrite) {
        assert.equal(repositoryId, repo.id);
        await beforeWrite();
        assert.equal((input as { input: { expectedHeadOid: string } }).input.expectedHeadOid, head);
        state.writes++;
        state.head = commit;
        if (state.fail) throw new Error('lost remote response');
        return Response.json({ data: { createCommitOnBranch: { commit: { oid: commit } } } });
      },
    }),
    isAdmin: async () => state.admin, maximumFiles: async () => 20,
    readDraft: async () => ({ entry: { generation: state.generation } } as DraftFile),
    assertOrdinaryDraft: async () => {},
    validateTemp: async (ref, repositoryId, branch, path, originalBlob) => {
      assert.deepEqual(ref, { id, generation }); assert.equal(repositoryId, repo.id);
      assert.equal(branch, 'main'); assert.equal(path, 'index.html'); assert.equal(originalBlob, blob);
    },
    cleanupTemp: async () => { state.cleanup++; return { retained: state.retained, cleanupPending: false }; },
  });
  const files: EditorChange[] = [{ path: 'index.html', file: modified, source: { kind: 'repository', originalBlob: blob, temp: { id, generation } } }];
  const review = async (changes = files) => await service({ action: 'editor_publish_review', repositoryId: repo.id,
    branch: 'main', message: 'Edit page', files: changes }, 'owner') as EditorReviewTicket;
  const confirm = (ticket: string, changes = files, actor = 'owner') => service({ action: 'editor_publish_confirm', ticket, files: changes }, actor);
  const reconcile = (ticket: string) => service({ action: 'editor_publish_reconcile', ticket, sha: commit }, 'owner');
  return { state, files, review, confirm, reconcile };
}
Deno.test('editor direct publication authenticates the reviewed bytes and removes temporary copies only after verification', async () => {
  const f = await fixture();
  const { ticket } = await f.review();
  await assert.rejects(f.confirm(ticket, f.files, 'other-user'), /forbidden/);
  await assert.rejects(f.confirm(ticket, [{ ...f.files[0], file: await bytes('changed after review') }]), /file_integrity/);
  assert.equal(f.state.writes, 0);
  assert.equal(f.state.cleanup, 0);
  f.state.retained = true;
  const result = await f.confirm(ticket);
  assert.equal('verified' in result && result.verified, true);
  assert.deepEqual('retainedTemps' in result && result.retainedTemps, ['index.html']);
  assert.equal(f.state.cleanup, 1);
  await assert.rejects(f.confirm(ticket), /branch_changed/);
  assert.equal(f.state.writes, 1);
});
Deno.test('unknown commit outcome preserves temporary copy until remote exact bytes are verified', async () => {
  const f = await fixture();
  const { ticket } = await f.review();
  f.state.fail = true;
  await assert.rejects(f.confirm(ticket), /commit_unknown/);
  assert.equal(f.state.cleanup, 0);
  f.state.digest = '0'.repeat(64);
  await assert.rejects(f.reconcile(ticket), /commit_unverified/);
  assert.equal(f.state.cleanup, 0);
  f.state.digest = f.files[0].file.sha256;
  const result = await f.reconcile(ticket);
  assert.equal('verified' in result && result.verified, true);
  assert.equal(f.state.cleanup, 1);
});
Deno.test('ordinary draft can publish unsaved changes but never stale source generations', async () => {
  const f = await fixture();
  const changes: EditorChange[] = [{ ...f.files[0], source: { kind: 'draft', id, generation } }];
  const { ticket } = await f.review(changes);
  f.state.generation = '10000000-0000-4000-8000-000000000003';
  await assert.rejects(f.confirm(ticket, changes), /draft_changed/);
  assert.equal(f.state.writes, 0);
  f.state.generation = generation;
  const result = await f.confirm(ticket, changes);
  assert.equal('verified' in result && result.verified, true);
  assert.equal(f.state.cleanup, 0);
});
