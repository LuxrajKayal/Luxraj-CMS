import assert from 'node:assert/strict';
import { createEditorTemps } from './editor-temporary.ts';
import { editorTempBranch, editorTempRepository, editorTempRepositoryId } from '../_shared/editor-temporary.ts';
import { decodeBytes, encodeBytes, gitBlobSha, sha256 } from '../_shared/file-bytes.ts';
import type { createDraftFilesystem } from './draft-filesystem.ts';
import type { WorkspaceGit } from './git.ts';
import type { EditorTempDocument } from '../_shared/editor-temporary.ts';

Deno.test('CMS repository .temp saves, reopens and deletes only the reviewed generation, including public repositories', async () => {
  const sourceRepo = { id: 7, name: 'owner/site', defaultBranch: 'main', private: true };
  const cms = { id: editorTempRepositoryId, name: editorTempRepository, defaultBranch: 'main', private: false };
  const original = new TextEncoder().encode('original');
  const originalBlob = await gitBlobSha(original);
  const origin = { repositoryId: sourceRepo.id, repository: sourceRepo.name, branch: 'main', path: ['site','page.html'], commit: 'a'.repeat(40), blob: originalBlob };
  let head = 'b'.repeat(40), saved: string | null = null, blob: string | null = null, writes = 0;
  const path = '.temp/owner/site/main/site/page.html';
  const sourceGit = {
    requireBranch: async () => origin.commit,
    fileAtCommit: async () => ({ blob: originalBlob, contents: encodeBytes(original) }),
    atCommit: async () => 'original',
  } as unknown as WorkspaceGit;
  const tempGit = {
    requireBranch: async (_repo: unknown, branch: string) => { assert.equal(branch, editorTempBranch); return head; },
    fileTarget: async (_repo: unknown, branch: string, parts: string[], expected: string, read: boolean) => {
      assert.equal(branch, editorTempBranch); assert.equal(parts.join('/'), path); assert.equal(expected, head);
      return { blob, original: saved && read ? { contents: saved, size: decodeBytes(saved).length, sha256: await sha256(decodeBytes(saved)) } : null };
    },
  } as unknown as WorkspaceGit;
  const service = createEditorTemps({} as ReturnType<typeof createDraftFilesystem>, async () => ({
    repositories: async () => [sourceRepo, cms],
    forRepository: async id => id === cms.id ? tempGit : sourceGit,
    checkConnection: async () => {},
    async write(id, variables, beforeWrite) {
      assert.equal(id, cms.id);
      await beforeWrite();
      const input = (variables as { input: { branch: { branchName: string }; expectedHeadOid: string; fileChanges: { additions: { path: string; contents: string }[]; deletions?: { path: string }[] } } }).input;
      assert.equal(input.branch.branchName, editorTempBranch);
      assert.equal(input.expectedHeadOid, head);
      if (input.fileChanges.deletions?.length) {
        assert.equal(input.fileChanges.deletions[0].path, path);
        saved = null; blob = null;
      } else {
        assert.equal(input.fileChanges.additions[0].path, path);
        saved = input.fileChanges.additions[0].contents;
        blob = await gitBlobSha(decodeBytes(saved));
      }
      writes++; head = writes.toString(16).padStart(40, '0');
      return Response.json({ data: { createCommitOnBranch: { commit: { oid: head } } } });
    },
  }), async () => true);
  const first = await service.handle({ action: 'editor_temp_save', storage: 'repository', origin, source: 'first edit' }, 'owner') as EditorTempDocument;
  assert.equal(first.storage, 'repository'); assert.equal(first.id, path); assert.equal(first.original, 'original');
  assert.equal((await service.handle({ action: 'editor_temp_open', storage: 'repository', id: path }, 'owner') as EditorTempDocument).source, 'first edit');
  await service.validate(first, sourceRepo.id, 'main', 'site/page.html', originalBlob);
  const newer = await service.handle({ action: 'editor_temp_save', storage: 'repository', origin, source: 'second edit',
    existing: { storage: 'repository', id: first.id, generation: first.generation } }, 'owner') as EditorTempDocument;
  assert.notEqual(first.generation, newer.generation);
  assert.deepEqual(await service.cleanup(first, sourceRepo.id, 'main', 'site/page.html', originalBlob, 'owner'), { retained: true, cleanupPending: false });
  assert.equal(writes, 2);
  assert.deepEqual(await service.cleanup(newer, sourceRepo.id, 'main', 'site/page.html', originalBlob, 'owner'), { retained: false, cleanupPending: false });
  assert.equal(writes, 3); assert.equal(saved, null);
  await assert.rejects(service.handle({ action: 'editor_temp_open', storage: 'repository', id: path }, 'owner'), /draft_missing/);
});
