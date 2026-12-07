import assert from 'node:assert/strict';
import { createEditorTemps, pruneEmptyTempParents } from './editor-temporary.ts';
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
  let originalReads = 0;
  const sourceGit = {
    requireBranch: async () => origin.commit,
    fileAtCommit: async () => { originalReads++; return { blob: originalBlob, contents: encodeBytes(original) }; },
    atCommit: async () => { throw new Error('Redundant GitHub source download'); },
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
  assert.equal(originalReads, 1, 'one verified source download per save');
  assert.equal(first.storage, 'repository'); assert.equal(first.id, path); assert.equal(first.original, 'original');
  assert.equal((await service.handle({ action: 'editor_temp_open', storage: 'repository', id: path }, 'owner') as EditorTempDocument).source, 'first edit');
  assert.equal(originalReads, 2, 'reopening still validates original source');
  await service.validate(first, sourceRepo.id, 'main', 'site/page.html', originalBlob);
  const newer = await service.handle({ action: 'editor_temp_save', storage: 'repository', origin, source: 'second edit',
    existing: { storage: 'repository', id: first.id, generation: first.generation } }, 'owner') as EditorTempDocument;
  assert.equal(originalReads, 3, 'subsequent save downloads original once');
  assert.notEqual(first.generation, newer.generation);
  assert.deepEqual(await service.cleanup(first, sourceRepo.id, 'main', 'site/page.html', originalBlob, 'owner'), { retained: true, cleanupPending: false });
  assert.equal(writes, 2);
  assert.deepEqual(await service.cleanup(newer, sourceRepo.id, 'main', 'site/page.html', originalBlob, 'owner'), { retained: false, cleanupPending: false });
  assert.equal(writes, 3); assert.equal(saved, null);
  await assert.rejects(service.handle({ action: 'editor_temp_open', storage: 'repository', id: path }, 'owner'), /draft_missing/);
});

import { WorkspaceError } from './git.ts';

function pruneFixture() {
  type Entry = { id: string; name: string; kind: 'file' | 'folder'; parentId: string | null };
  const nodes: Entry[] = [
    { id: 'root', name: '.temp', kind: 'folder', parentId: null },
    { id: 'owner', name: 'owner', kind: 'folder', parentId: 'root' },
    { id: 'repo', name: 'site', kind: 'folder', parentId: 'owner' },
    { id: 'branch', name: 'main', kind: 'folder', parentId: 'repo' },
    { id: 'nested', name: 'nested', kind: 'folder', parentId: 'branch' },
    { id: 'ordinary', name: 'Ordinary draft folder', kind: 'folder', parentId: null },
  ];
  const path = ['.temp', 'owner', 'site', 'main', 'nested'];
  const deleted: string[] = [];
  let beforeDelete: (() => void) | undefined;
  function subtree(id: string): Entry[] {
    const root = nodes.find(node => node.id === id);
    if (!root) throw new WorkspaceError('draft_missing', 404);
    return [root, ...nodes.filter(node => node.parentId === id).flatMap(node => subtree(node.id))];
  }
  async function filesystem(body: Record<string, unknown>) {
    if (body.action === 'fs_list') return { entries: nodes.filter(node => node.parentId === body.directory) };
    const id = (body.ids as string[])[0];
    if (body.action === 'fs_delete') beforeDelete?.();
    const selected = subtree(id);
    const token = JSON.stringify(selected);
    if (body.action === 'fs_delete_preview') return { token, files: selected.filter(node => node.kind === 'file').length, folders: selected.filter(node => node.kind === 'folder').length };
    if (body.action === 'fs_delete') {
      if (token !== body.token) throw new WorkspaceError('draft_changed', 409);
      assert.equal(selected.length, 1, 'must never delete a subtree with children');
      deleted.push(id);
      nodes.splice(nodes.findIndex(node => node.id === id), 1);
      return { cleanupPending: false };
    }
    throw new Error('Unexpected action ' + body.action);
  }
  return { nodes, path, deleted, filesystem, race(fn: () => void) { beforeDelete = fn; } };
}

Deno.test('Supabase .temp cleanup prunes empty ancestors but preserves root and ordinary empty folders', async () => {
  const f = pruneFixture();
  assert.equal(await pruneEmptyTempParents(f.filesystem, f.path), false);
  assert.deepEqual(f.deleted, ['nested', 'branch', 'repo', 'owner']);
  assert.deepEqual(f.nodes.map(node => node.id), ['root', 'ordinary']);
  await pruneEmptyTempParents(f.filesystem, f.path);
  assert.deepEqual(f.nodes.map(node => node.id), ['root', 'ordinary']);
  await assert.rejects(pruneEmptyTempParents(f.filesystem, ['Ordinary draft folder']), /editor_temp_invalid/);
});

Deno.test('Supabase .temp cleanup stops at a folder containing another unfinished file', async () => {
  const f = pruneFixture();
  f.nodes.push({ id: 'other', name: 'other.html', kind: 'file', parentId: 'branch' });
  await pruneEmptyTempParents(f.filesystem, f.path);
  assert.deepEqual(f.deleted, ['nested']);
  assert.ok(f.nodes.some(node => node.id === 'other'));
  assert.ok(f.nodes.some(node => node.id === 'branch'));
});

Deno.test('Supabase .temp cleanup cannot delete a file created after the empty folder preview', async () => {
  const f = pruneFixture();
  f.race(() => f.nodes.push({ id: 'new', name: 'new.html', kind: 'file', parentId: 'nested' }));
  await pruneEmptyTempParents(f.filesystem, f.path);
  assert.deepEqual(f.deleted, []);
  assert.ok(f.nodes.some(node => node.id === 'new'));
});

Deno.test('Supabase .temp cleanup retries surviving empty ancestors after the leaf is already gone', async () => {
  const f = pruneFixture();
  f.nodes.splice(f.nodes.findIndex(node => node.id === 'nested'), 1);
  await pruneEmptyTempParents(f.filesystem, f.path);
  assert.deepEqual(f.deleted, ['branch', 'repo', 'owner']);
});
