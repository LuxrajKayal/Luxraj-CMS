import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// Run with a disposable PGlite installation. The fixture intentionally has no
// network clients or production credentials.
const { PGlite } = await import(process.env.LUXRAJ_PGLITE_MODULE
  ? pathToFileURL(resolve(process.env.LUXRAJ_PGLITE_MODULE)).href
  : '@electric-sql/pglite');
const db = new PGlite();
try {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create schema auth;
    create table auth.users(id uuid primary key);
    create schema storage;
    create table storage.buckets(id text primary key, name text, public boolean, file_size_limit integer);
    create table storage.objects(bucket_id text, name text, metadata jsonb, primary key(bucket_id, name));
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon, authenticated, service_role;
    grant select on storage.objects to anon, authenticated, service_role;
    create policy fixture_allow_read on storage.objects for select using (true);
  `);
  const migration = async filename => db.exec(await readFile(new URL('../../supabase/migrations/' + filename, import.meta.url), 'utf8'));
  await migration('20261120095603_cms_change_set_files.sql');
  await migration('20261120124323_cms_storage_policy_and_draft_retention.sql');
  await migration('20261120155510_cms_commit_reviews_and_retained_drafts.sql');
  await db.exec('alter table cms_commit_reviews add column claimed_at timestamptz; grant update (claimed_at) on cms_commit_reviews to service_role');
  await migration('20261207144518_cms_independent_draft_filesystem.sql');
  await migration('20261207144915_cms_working_file_lifecycle.sql');
  await migration('20261207145757_cms_working_file_staging.sql');
  await migration('20261207150012_cms_working_file_publication.sql');
  await db.exec('set role service_role');
  const value = async (sql, params = []) => Object.values((await db.query(sql, params)).rows[0])[0];
  const create = (parent, name, generation = null) => value('select public.cms_working_create($1,$2,$3)', [parent, name, generation]);
  const reserve = size => value("select public.cms_working_reserve($1, repeat('a',64), 'text/plain')", [size]);
  const folder = await create(null, 'Projects');
  const child = await create(folder, 'Empty');
  assert.ok(child);
  await assert.rejects(create(null, 'projects'), /unique constraint/);
  for (const badName of ['..', 'a/b', 'a\\b', '.git', 'nul.txt', 'trail.']) {
    await assert.rejects(create(folder, badName), /check constraint/);
  }
  const generation = await reserve(5);
  await assert.rejects(create(folder, 'test.txt', generation), /file_integrity/);
  await db.exec('reset role');
  await db.query("insert into storage.objects values ('cms-working-files',$1,'{\"size\":5}')", [generation]);
  await db.exec('set role service_role');
  const file = await create(folder, 'test.txt', generation);
  await assert.rejects(create(file, 'invalid-child'), /draft_missing/);
  assert.equal(await value('select origin from cms_working_entries where id=$1', [file]), generation);
  const stage = (ids, stage = true) => value('select public.cms_working_stage_edit($1,$2)', [ids, stage]);
  const staged = () => value('select count(*) from public.cms_working_stage');
  assert.equal(await staged(), 0);
  assert.equal(await stage([child]), 0);
  assert.equal(await stage([folder, file]), 1);
  assert.equal(await value('select path from public.cms_working_stage'), 'Projects/test.txt');
  const revision = await value('select revision from public.cms_working_stage');
  assert.notEqual(revision, generation);
  assert.equal(await stage([file]), 0);
  assert.equal(await value('select revision from public.cms_working_stage'), revision);
  assert.equal(await stage([folder], false), 1);
  assert.equal(await staged(), 0);
  assert.equal(await value('select origin from cms_working_entries where id=$1', [file]), generation);
  await stage([file]);
  await db.exec('update public.cms_storage_policy set file_limit_mb = 1 where singleton');
  await reserve(999990);
  await assert.rejects(reserve(6), /file_limit/);
  await db.exec('reset role; set role authenticated');
  assert.equal(await value("select count(*) from storage.objects where bucket_id = 'cms-working-files'"), 0);
  await assert.rejects(create(null, 'Unauthorized'), /permission denied/);
  await assert.rejects(value('select count(*) from cms_working_entries'), /permission denied/);
  await db.exec('reset role; set role service_role');
  await db.exec('update public.cms_storage_policy set file_limit_mb = 2 where singleton');
  async function upload() {
    const key = await reserve(5);
    await db.exec('reset role');
    await db.query("insert into storage.objects values ('cms-working-files',$1,'{\"size\":5}')", [key]);
    await db.exec('set role service_role');
    return key;
  }
  const second = await upload();
  const third = await upload();
  const save = (expected, replacement) => value('select public.cms_working_save($1,$2,$3)', [file, expected, replacement]);
  assert.equal(await save(generation, second), true);
  assert.equal(await staged(), 0);
  assert.equal(await save(generation, third), false);
  assert.equal(await save(second, null), true);
  await stage([file]);
  assert.equal(await save(second, null), true);
  assert.equal(await staged(), 1);
  assert.equal(await value('select legacy from cms_working_entries where id=$1', [file]), generation);
  assert.equal(await save(second, third), true);
  assert.equal(await staged(), 0);
  assert.equal(await value('select legacy from cms_working_entries where id=$1', [file]), second);
  assert.equal(await value('select state from cms_working_objects where id=$1', [generation]), 'trash');
  await stage([file]);
  await db.query('select public.cms_working_restore($1,$2)', [file, second]);
  assert.equal(await staged(), 0);
  assert.deepEqual((await db.query('select origin,legacy from cms_working_entries where id=$1', [file])).rows, [
    { origin: second, legacy: null },
  ]);
  const cancelled = await reserve(2);
  await db.query("update cms_working_objects set state='trash' where id=$1", [cancelled]);
  await db.exec('reset role');
  await assert.rejects(db.query("insert into storage.objects values ('cms-working-files',$1,'{\"size\":2}')", [cancelled]),
    /working_upload_cancelled/);
  await db.exec('set role service_role');
  await assert.rejects(db.query("select public.cms_working_move($1,$2,'Cycle')", [folder, child]), /invalid_draft_path/);
  const deletion = await value('select public.cms_working_delete($1)', [[folder, file]]);
  assert.deepEqual([deletion.files, deletion.folders], [1, 2]);
  await stage([file]);
  await db.query("select public.cms_working_move($1,$2,'Renamed folder')", [folder, null]);
  assert.equal(await staged(), 0);
  await stage([file]);
  await db.query("select public.cms_working_move($1,$2,'Moved.txt')", [file, folder]);
  assert.equal(await staged(), 0);
  await assert.rejects(db.query('select public.cms_working_delete($1,$2)', [[folder, file], deletion.token]), /draft_changed/);
  const confirmed = await value('select public.cms_working_delete($1)', [[folder, file]]);
  await stage([file]);
  await db.query('select public.cms_working_delete($1,$2)', [[folder, file], confirmed.token]);
  assert.equal(await staged(), 0);
  await assert.rejects(save(second, null), /draft_missing/);
  const recreated = await create(null, 'Projects');
  assert.notEqual(recreated, folder);
  const published = await upload();
  const edited = await upload();
  const unchanged = await upload();
  const afterDelete = await upload();
  const first = await create(recreated, 'A.txt', published);
  const secondFile = await create(recreated, 'B.txt', unchanged);
  const discarded = await create(recreated, 'C.txt', afterDelete);
  await stage([recreated]);
  const reviewed = (await db.query('select entry_id, path, generation, revision from cms_working_stage order by path')).rows;
  const actor = '90000000-0000-4000-a000-000000000001';
  await db.exec('reset role');
  await db.query('insert into auth.users(id) values ($1)', [actor]);
  await db.exec('set role service_role');
  const reviewId = await value(`insert into cms_commit_reviews(user_id, repository_id, repository, branch, head, message, files, claimed, working)
    values ($1, 42, 'fixture/site', 'test', repeat('a',40), 'Test', $2, true, true) returning id`,
  [actor, JSON.stringify(reviewed.map(row => ({ path: row.path, revision: row.revision,
    working: { entryId: row.entry_id, generation: row.generation, path: row.path },
    file: { size: 5, sha256: 'a'.repeat(64), originalBlob: null } })))]);
  await db.query('select public.cms_working_dispatch($1,$2)', [reviewId, actor]);
  await db.query('select public.cms_working_save($1,$2,$3)', [first, published, edited]);
  let latest = await value('select public.cms_working_delete($1)', [[discarded]]);
  await db.query('select public.cms_working_delete($1,$2)', [[discarded], latest.token]);
  const newFile = await create(recreated, 'C.txt', await upload());
  const args = [reviewId, actor, 'b'.repeat(40)];
  const completed = await value('select public.cms_working_record($1,$2,$3)', args);
  assert.deepEqual(completed, { removed: 1, objects: [unchanged] });
  assert.deepEqual(await value('select public.cms_working_record($1,$2,$3)', args), completed);
  assert.equal(await value('select origin from cms_working_entries where id=$1', [first]), edited);
  assert.equal(await value('select legacy from cms_working_entries where id=$1', [first]), published);
  assert.equal(await value('select count(*) from cms_working_entries where id=$1', [secondFile]), 0);
  assert.equal(await value('select count(*) from cms_working_entries where id=$1', [newFile]), 1);
  assert.equal(await value('select public.cms_working_finish($1,$2,$3)', args), false);
  await db.exec('reset role');
  await db.query('delete from storage.objects where name=$1', [unchanged]);
  await db.exec('set role service_role');
  await db.query('delete from cms_working_objects where id=$1', [unchanged]);
  assert.equal(await value('select public.cms_working_finish($1,$2,$3)', args), true);
  assert.equal(await value('select count(*) from cms_commit_reviews where id=$1', [reviewId]), 0);
  console.log('Verified filesystem hierarchy, private access, quota, saves, restore, staging, recursive delete and generation-conditional publication cleanup.');
} finally {
  await db.close();
}
