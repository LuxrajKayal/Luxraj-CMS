import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';

const digest = data => createHash('sha256').update(data).digest('hex');
const archived = row => row.committed_sha != null;
const readingRequired = row => row.storage_key != null && row.file_state !== 'saved';
const safeName = name => name && name === name.normalize('NFC').trim() && !name.endsWith('.') &&
  !/[\x00-\x1f\x7f/\\:*?"<>|]/.test(name) && Buffer.byteLength(name) <= 255 &&
  !/^(?:\.git$|con(?:\.|$)|prn(?:\.|$)|aux(?:\.|$)|nul(?:\.|$)|(?:com|lpt)[1-9¹²³](?:\.|$))/i.test(name);
const clean = name => Array.from(name.normalize('NFC').replace(/[^\p{L}\p{N}_.-]/gu, '_')).slice(0, 30).join('')
  .replace(/^\.+|\.+$/g, '') || 'renamed';

export function planDraftTransfers(rows) {
  const names = new Map();
  function allocate(parent, original, identity) {
    const key = JSON.stringify(parent);
    if (!names.has(key)) names.set(key, new Map());
    const used = names.get(key);
    let name = safeName(original) ? original : 'legacy-' + clean(original) + '-' + digest(identity).slice(0, 12);
    let ordinal = 0;
    while (used.has(name.toLowerCase()) && used.get(name.toLowerCase()) !== identity) {
      name = 'legacy-' + clean(original) + '-' + digest(identity + ':' + ordinal++).slice(0, 12);
    }
    used.set(name.toLowerCase(), identity);
    return name;
  }
  const result = [];
  for (const row of [...rows].sort((left, right) => left.revision.localeCompare(right.revision))) {
    if (archived(row) || readingRequired(row)) continue;
    const repo = 'repository-' + row.repository_id;
    const branch = clean(row.branch) + '-' + digest(row.branch).slice(0, 12);
    const path = ['Migrated drafts', repo, branch];
    const raw = row.path.split('/');
    for (const segment of raw.slice(0, -1)) {
      path.push(allocate(path, segment, 'folder:' + segment));
    }
    path.push(allocate(path, raw.at(-1), 'file:' + row.revision));
    if (path.length > 64 || path.join('/').length > 1024) {
      result.push({ revision: row.revision, blocker: 'path_exceeds_working_filesystem_limits' });
      continue;
    }
    result.push({ revision: row.revision, path });
  }
  return result;
}

function unpack(row, encoded) {
  const bytes = row.storage_key ? Buffer.from(encoded, 'base64') : Buffer.from(row.proposed_source, 'utf8');
  if (row.storage_key && (bytes.length !== row.file_size || digest(bytes) !== row.file_digest)) {
    throw new Error('Legacy object size or digest verification failed for ' + row.revision);
  }
  if (bytes.length > 8388608) throw new Error('File exceeds the working filesystem limit for ' + row.revision);
  return bytes;
}

function result(response) {
  if (response.error) throw new Error(response.error.message);
  return response.data;
}

async function all(table, stable, order) {
  const values = [];
  for (let offset = 0;; offset += 200) {
    const rows = result(await stable(table()).order(order).range(offset, offset + 199));
    values.push(...rows);
    if (rows.length < 200) return values;
  }
}

function settings(mode, file) {
  const origin = new URL(process.env.LUXRAJ_CUTOVER_URL ?? '');
  if (origin.pathname !== '/' || origin.search || origin.hash || origin.username || origin.password ||
    origin.origin !== process.env.LUXRAJ_CUTOVER_EXPECT_ORIGIN) throw new Error('Set an exact matching cutover origin.');
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname);
  if (!local && (origin.protocol !== 'https:' || !process.argv.includes('--allow-hosted-cutover'))) {
    throw new Error('Hosted projects require HTTPS and the explicit --allow-hosted-cutover argument.');
  }
  if (['copy', 'activate', 'purge'].includes(mode) && !process.argv.includes('--apply')) {
    throw new Error('A write operation requires --apply.');
  }
  if (!file || !isAbsolute(file)) throw new Error('Supply the absolute private backup path.');
  const repository = fileURLToPath(new URL('..', import.meta.url));
  const fromRepo = relative(repository, resolve(file));
  if (!isAbsolute(fromRepo) && fromRepo !== '..' && !fromRepo.startsWith('..' + sep)) {
    throw new Error('Store the backup outside the repository.');
  }
  const key = process.env.LUXRAJ_CUTOVER_SERVICE_KEY;
  if (!key) throw new Error('Set the dedicated cutover service credential outside the repository.');
  return { origin: origin.origin, key };
}

async function main() {
  const [, , mode, backupPath] = process.argv;
  if (!['inventory', 'backup', 'dry-run', 'copy', 'verify', 'activate', 'purge'].includes(mode)) {
    throw new Error('Usage: node scripts/draft-cutover.mjs inventory|backup|dry-run|copy|verify|activate|purge ABSOLUTE_BACKUP_PATH');
  }
  const target = settings(mode, backupPath);
  const client = createClient(target.origin, target.key, { auth: { persistSession: false, autoRefreshToken: false } });
  const bucket = client.storage.from('cms-working-files');
  const previous = client.storage.from('cms-file-drafts');
  const legacy = () => client.from('cms_change_set_files').select('*');
  const transfers = () => client.from('cms_working_transfers');
  const reviews = () => client.from('cms_commit_reviews').select('*');
  const rows = await all(legacy, query => query, 'revision');
  const legacyReviews = await all(reviews, query => query.eq('working', false), 'id');
  const unresolved = legacyReviews.filter(row => row.claimed && !row.commit_sha);
  const interrupted = rows.filter(readingRequired);
  const plans = planDraftTransfers(rows);
  const tooLong = plans.filter(entry => entry.blocker);
  const summary = { mode, count: rows.length, archived: rows.filter(archived).length,
    drafts: plans.length, unresolvedReviews: unresolved.length, interruptedUploads: interrupted.length, pathsRequiringRecovery: tooLong.length };
  if (mode === 'inventory') { console.log(summary); return; }

  if (mode === 'backup') {
    const files = {};
    const unavailable = [];
    for (const row of rows) {
      if (!row.storage_key) continue;
      const saved = await previous.download(row.storage_key);
      if (saved.error) {
        unavailable.push(row.revision);
        continue;
      }
      const encoded = Buffer.from(await saved.data.arrayBuffer()).toString('base64');
      unpack(row, encoded);
      files[row.revision] = encoded;
    }
    await writeFile(backupPath, JSON.stringify({ version: 1, origin: target.origin, rows, files, legacyReviews, unavailable }), { flag: 'wx', mode: 0o600 });
    console.log({ ...summary, backedUpObjects: Object.keys(files).length, unavailableObjects: unavailable.length });
    return;
  }
  const backup = JSON.parse(await readFile(backupPath, 'utf8'));
  if (backup.version !== 1 || backup.origin !== target.origin) throw new Error('The backup does not belong to this project.');
  const backedUp = new Map(backup.rows.map(row => [row.revision, row]));
  for (const row of rows) {
    const before = backedUp.get(row.revision);
    if (!before || JSON.stringify(row) !== JSON.stringify(before)) throw new Error('Legacy rows changed after the backup. Start with a fresh verified backup.');
    if (row.storage_key && !Object.hasOwn(backup.files, row.revision)) throw new Error('An object is missing from the backup.');
    if (row.storage_key) unpack(row, backup.files[row.revision]);
  }
  if (mode === 'dry-run') { console.log(summary); return; }
  if (unresolved.length || interrupted.length || tooLong.length) {
    console.log(summary);
    throw new Error('Resolve or export blocked legacy records before changing the cutover state.');
  }
  const planSource = planDraftTransfers(backup.rows);
  const tree = () => client.from('cms_working_entries');
  const blobs = () => client.from('cms_working_objects');
  async function verify(key, row, bytes) {
    const entry = result(await tree().select('origin,legacy').eq('id', key).single());
    const object = result(await blobs().select('digest,size,state').eq('id', entry.origin).single());
    if (entry.legacy || object.state !== 'live' || object.size !== bytes.length || object.digest !== digest(bytes)) {
      throw new Error('Working Origin verification failed for ' + row.revision);
    }
    const stored = result(await bucket.download(entry.origin));
    if (!bytes.equals(Buffer.from(await stored.arrayBuffer()))) throw new Error('Copied bytes differ for ' + row.revision);
    const stage = result(await client.from('cms_working_stage').select('revision').eq('entry_id', key).maybeSingle());
    if (stage) throw new Error('A migrated draft was staged before cutover for ' + row.revision);
  }
  async function ensurePath(path) {
    let directory = null;
    for (const name of path) {
      const byName = tree().select('id,kind').eq('name', name);
      if (directory) byName.eq('parent_id', directory);
      else byName.is('parent_id', null);
      const existing = result(await byName.maybeSingle());
      if (existing) {
        if (existing.kind !== 'folder') throw new Error('Draft directory collision: ' + name);
        directory = existing.id;
      } else {
        directory = result(await client.rpc('cms_working_create', { directory, entry_name: name, generation: null }));
      }
    }
    return directory;
  }
  async function copy(row, path, bytes) {
    const directory = await ensurePath(path.slice(0, -1));
    const mime = row.mime_hint || 'text/plain';
    const checksum = digest(bytes);
    const generation = result(await client.rpc('cms_working_reserve', { byte_count: bytes.length, sha: checksum, media_type: mime }));
    try {
      result(await bucket.upload(generation, bytes, { contentType: 'application/octet-stream', upsert: false }));
      const verified = result(await bucket.download(generation));
      if (!bytes.equals(Buffer.from(await verified.arrayBuffer()))) throw new Error('Uploaded bytes could not be verified.');
      const link = row.submission_id ? { submissionId: row.submission_id } : row.picture_id && row.picture_url ? {
        pictureId: row.picture_id, pictureUrl: row.picture_url, repositoryId: row.repository_id, branch: row.branch,
        path: row.path, digest: checksum,
      } : null;
      return result(await client.rpc('cms_working_import', { old_revision: row.revision, directory,
        entry_name: path.at(-1), generation, checksum, link }));
    } finally {
      const marked = await blobs().update({ state: 'trash' }).eq('id', generation).eq('state', 'writing').select('id').maybeSingle();
      if (marked.data && !(await bucket.remove([generation])).error) await blobs().delete().eq('id', generation).eq('state', 'trash');
    }
  }
  for (const row of rows.filter(row => !archived(row))) {
    const bytes = unpack(row, backup.files[row.revision]);
    const mapping = result(await transfers().select('entry_id,digest').eq('legacy_revision', row.revision).maybeSingle());
    if (mapping && mapping.digest !== digest(bytes)) throw new Error('A previous transfer uses different bytes.');
    let key = mapping?.entry_id;
    if (!key && mode === 'copy') key = await copy(row, planSource.find(plan => plan.revision === row.revision).path, bytes);
    if (!key) throw new Error('An unpublished legacy draft has not been copied.');
    await verify(key, row, bytes);
  }
  if (mode === 'activate') result(await client.rpc('cms_working_freeze_legacy'));
  if (mode === 'purge') {
    const state = result(await client.from('cms_working_cutover').select('detached').single());
    if (!state.detached) throw new Error('Activate and verify the cutover before purging legacy data.');
    if (!process.argv.includes('--verified-backup-and-cutover')) throw new Error('Purge requires --verified-backup-and-cutover.');
    let retained = 0;
    for (const row of rows) {
      if (archived(row) && row.picture_url) {
        const profiles = result(await client.from('cms_members').select('approved_picture_commit,approved_picture_digest')
          .eq('approved_picture_url', row.picture_url));
        if (profiles.some(profile => !/^[a-f0-9]{40}$/.test(profile.approved_picture_commit ?? '') ||
          !/^[a-f0-9]{64}$/.test(profile.approved_picture_digest ?? ''))) {
          retained++;
          continue;
        }
      }
      if (row.storage_key) result(await previous.remove([row.storage_key]));
      result(await client.from('cms_change_set_files').delete().eq('revision', row.revision));
    }
    if (!retained) {
      result(await client.from('cms_commit_reviews').delete().eq('working', false));
      for (const row of backup.rows) result(await transfers().delete().eq('legacy_revision', row.revision));
    }
    console.log({ ...summary, retainedForProfileProof: retained });
    if (retained) process.exitCode = 2;
    return;
  }
  console.log(summary);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
