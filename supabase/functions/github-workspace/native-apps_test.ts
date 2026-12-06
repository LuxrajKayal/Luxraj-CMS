import assert from 'node:assert/strict';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.119.2';
import { encodeBytes, gitBlobSha, sha256 } from '../_shared/file-bytes.ts';
import { allowsNativePath } from '../_shared/native-app-contracts.ts';
import { createNativeApps } from './native-apps.ts';
import { nativePublication, type NativeRow } from './native-publication.ts';
import type { Dependencies } from './handler.ts';

const app = '00000000-0000-4000-8000-000000000001';
const actor = '00000000-0000-4000-8000-000000000002';
const repo = { id: 43, name: 'LuxrajKayal/Luxraj-Blog', defaultBranch: 'main', private: false };
const installation = { repositoryId: repo.id, branch: 'development' };

Deno.test('native grants expose only scoped paths, plus navigable parent folders', () => {
  const scope = { repositoryId: 42, branch: 'main' };
  const file = { ...scope, path: 'site/A/index.html', kind: 'file' as const };
  assert.equal(allowsNativePath(file, scope, '', true), true);
  assert.equal(allowsNativePath(file, scope, 'site/A', true), true);
  assert.equal(allowsNativePath(file, scope, 'site/A', false), false);
  assert.equal(allowsNativePath(file, scope, 'site/AB', true), false);
  assert.equal(allowsNativePath(file, scope, 'site/A/index.html', false), true);
  assert.equal(allowsNativePath(file, { ...scope, branch: 'other' }, file.path, false), false);
  assert.equal(allowsNativePath({ ...scope, path: 'site/A', kind: 'folder' }, scope, 'site/A/image.png', false), true);
});

Deno.test('unauthorized native mutations and revoked reads are rejected before GitHub access', async () => {
  const client = { from(table: string) {
    const result = table === 'cms_members' ? { user_id: actor } : null;
    return { select() { return this; }, eq() { return this; }, maybeSingle() { return { data: result }; } };
  } } as unknown as SupabaseClient;
  const handle = createNativeApps(client);
  const deps = { isAdmin: async () => false, openGit() { throw new Error('GitHub must not be called'); } } as unknown as Dependencies;
  await assert.rejects(handle({ action: 'native_delete', id: app, revision: 'a'.repeat(40) }, actor, deps), { status: 403 });
  await assert.rejects(handle({ action: 'native_open', appId: app, member: true }, actor, deps), { message: 'assignment_revoked' });
  await assert.rejects(handle({ action: 'native_read', appId: app, member: true, repositoryId: 42, branch: 'main', path: 'index.html' }, actor, deps),
    { message: 'assignment_revoked' });
});

Deno.test('native installation reconciles an ambiguous GitHub response, replaces dependencies and deletes atomically', async () => {
  let record: NativeRow | null = null;
  type Where = { key: string; value: unknown; not?: boolean };
  class Query {
    where: Where[] = [];
    mutation?: Partial<NativeRow> | 'delete';
    select() { return this; }
    eq(key: string, value: unknown) { this.where.push({ key, value }); return this; }
    is(key: string, value: unknown) { return this.eq(key, value); }
    not(key: string, _comparison: string, value: unknown) { this.where.push({ key, value, not: true }); return this; }
    update(values: Partial<NativeRow>) { this.mutation = values; return this; }
    delete() { this.mutation = 'delete'; return this; }
    insert(values: NativeRow) { this.mutation = values; return this; }
    async maybeSingle() {
      const keys = record as Record<string, unknown> | null;
      if (this.where.some(({ key, value, not }) => {
        const actual = key === 'pending->>token' ? record?.pending?.token : keys?.[key];
        return not ? actual === value : actual !== value;
      })) return { data: null, error: null };
      if (this.mutation === 'delete') { const deleted = record; record = null; return { data: deleted, error: null }; }
      if (this.mutation) record = { ...record, ...this.mutation } as NativeRow;
      return { data: record && structuredClone(record), error: null };
    }
  }
  const client = { from() { return new Query(); } } as unknown as SupabaseClient;
  let head = 'a'.repeat(40);
  let target: { name: string; blob: string }[] | null = null;
  const writes: { branch: { branchName: string; repositoryNameWithOwner: string }; expectedHeadOid: string;
    fileChanges: { additions?: { path: string; contents: string }[]; deletions?: { path: string }[] } }[] = [];
  const deps = {
    isAdmin: async () => true,
    openGit: async () => ({
      repositories: async () => [repo],
      forRepository: async () => ({ requireBranch: async () => head, nativeFolder: async () => target }),
      checkConnection: async () => {},
      async write(id: number, { input }: { input: typeof writes[number] }, authorize: () => Promise<void>) {
        assert.equal(id, repo.id);
        assert.equal(input.expectedHeadOid, head);
        await authorize();
        writes.push(input);
        const files = new Map((target ?? []).map(file => [file.name, file]));
        for (const file of input.fileChanges.additions ?? []) {
          const name = file.path.split('/').at(-1)!;
          files.set(name, { name, blob: await gitBlobSha(Uint8Array.from(atob(file.contents), char => char.charCodeAt(0))) });
        }
        for (const file of input.fileChanges.deletions ?? []) files.delete(file.path.split('/').at(-1)!);
        target = files.size ? [...files.values()] : null;
        head = String(writes.length).repeat(40);
        if (writes.length === 1) throw new Error('Connection closed after write');
        return Response.json({ data: { createCommitOnBranch: { commit: { oid: head } } } });
      },
    }),
  } as unknown as Dependencies;
  const files = async (name: string, content: string) => {
    const bytes = new TextEncoder().encode(content);
    return { id: app, name, contents: encodeBytes(bytes), size: bytes.length, mime: 'text/plain', sha256: await sha256(bytes) };
  };
  const store = nativePublication(client);
  const entry = await files('Entry.HTML', '<p>Native application</p>');
  const style = await files('app.css', 'p { color: red }');
  await assert.rejects(store.publish({ action: 'native_publish', id: app, name: 'Writer', description: '',
    files: [entry, { ...entry, name: 'alternate.html' }] }, actor, deps), { message: 'native_package' });
  assert.equal(writes.length, 0);
  const installed = await store.publish({ action: 'native_publish', id: app, name: 'Writer', description: '', parent: 'apps',
    installation, files: [entry, style] }, actor, deps);
  assert.equal(installed.app?.revision, head);
  assert.equal(installed.app?.folder, 'apps/Writer');
  assert.equal(installed.app?.repositoryId, repo.id);
  assert.equal(installed.app?.branch, 'development');
  assert.deepEqual(writes[0].branch, { branchName: 'development', repositoryNameWithOwner: repo.name });
  assert.deepEqual(writes[0].fileChanges.additions?.map(file => file.path), ['apps/Writer/Entry.HTML', 'apps/Writer/app.css']);
  const modified = await store.publish({ action: 'native_publish', id: app, revision: head, name: 'Writer',
    description: 'Produce articles', files: [entry] }, actor, deps);
  assert.deepEqual(writes[1].fileChanges.deletions, [{ path: 'apps/Writer/app.css' }]);
  assert.equal(modified.app?.description, 'Produce articles');
  assert.deepEqual(await store.publish({ action: 'native_delete', id: app, revision: head }, actor, deps), { deleted: true });
  assert.equal(await store.row(app), null);
  assert.equal(target, null);
});
