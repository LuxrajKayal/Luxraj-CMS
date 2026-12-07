begin;

create table public.cms_working_cutover (
  singleton boolean primary key default true check (singleton),
  detached boolean not null default false
);
insert into public.cms_working_cutover default values;
create table public.cms_working_transfers (
  legacy_revision uuid primary key,
  entry_id uuid not null,
  digest text not null check (digest ~ '^[a-f0-9]{64}$')
);
alter table public.cms_working_cutover enable row level security;
alter table public.cms_working_transfers enable row level security;
revoke all on public.cms_working_cutover, public.cms_working_transfers from public, anon, authenticated, service_role;
grant select, update on public.cms_working_cutover to service_role;
grant select, insert, delete on public.cms_working_transfers to service_role;

create function public.cms_working_import(old_revision uuid, directory uuid, entry_name text, generation uuid,
  checksum text, link jsonb default null) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare target uuid;
begin
  perform pg_advisory_xact_lock(631297403);
  select entry_id into target from public.cms_working_transfers where legacy_revision = old_revision and digest = checksum;
  if found then return target; end if;
  if not exists (select 1 from public.cms_working_objects where id = generation and digest = checksum) then
    raise exception 'file_integrity';
  end if;
  if link is null then target := public.cms_working_create(directory, entry_name, generation);
  else target := public.cms_working_create_link(directory, entry_name, generation, link); end if;
  insert into public.cms_working_transfers values (old_revision, target, checksum);
  return target;
end
$$;

create function public.cms_working_freeze_legacy() returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  lock table public.cms_change_set_files in share row exclusive mode;
  lock table public.cms_commit_reviews in share row exclusive mode;
  if exists (
    select 1 from public.cms_commit_reviews where not working and claimed and commit_sha is null
  ) then raise exception 'legacy_review_unresolved'; end if;
  if exists (
    select 1 from public.cms_change_set_files d
    left join public.cms_working_transfers t on t.legacy_revision = d.revision
    left join public.cms_working_entries e on e.id = t.entry_id
    left join public.cms_working_objects o on o.id = e.origin and o.digest = t.digest and o.state = 'live'
    where d.committed_sha is null and (o.id is null or
      (d.storage_key is not null and (d.file_state <> 'saved' or d.file_digest <> t.digest))
      or (d.storage_key is null and encode(sha256(convert_to(d.proposed_source,'UTF8')), 'hex') <> t.digest))
  ) then raise exception 'legacy_transfer_unverified'; end if;
  update public.cms_working_cutover set detached = true where singleton;
end
$$;

create function public.cms_working_block_legacy_write() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if exists (select 1 from public.cms_working_cutover where singleton and detached) then
    raise exception 'legacy_drafts_retired';
  end if;
  return new;
end
$$;
create trigger cms_working_freeze_legacy_drafts before insert or update of
  proposed_source, original_source, storage_key, committed_sha on public.cms_change_set_files
  for each row execute function public.cms_working_block_legacy_write();
create trigger cms_working_freeze_legacy_reviews before insert or update of claimed
  on public.cms_commit_reviews for each row when (not new.working)
  execute function public.cms_working_block_legacy_write();

create function public.cms_working_reserved_bytes() returns bigint
language sql stable security invoker set search_path = ''
as $$
  select (
    (select coalesce(sum(o.size), 0) from public.cms_working_objects o where o.state = 'writing' and not exists (
      select 1 from storage.objects s where s.bucket_id = 'cms-working-files' and s.name = o.id::text
    )) + (select coalesce(sum(d.file_size), 0) from public.cms_change_set_files d where d.file_state = 'uploading' and not exists (
      select 1 from storage.objects s where s.bucket_id = 'cms-file-drafts' and s.name = d.storage_key
    ))
  )::bigint
$$;

create or replace function public.cms_reserve_file_draft() returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare used_bytes bigint;
declare limit_bytes bigint;
begin
  if new.storage_key is null then return new; end if;
  select file_limit_mb::bigint * 1000000 into strict limit_bytes from public.cms_storage_policy where singleton for update;
  select public.cms_storage_object_bytes() + public.cms_working_reserved_bytes() into used_bytes;
  if used_bytes is null then raise exception 'file_usage_unavailable'; end if;
  if used_bytes + new.file_size > limit_bytes then
    raise exception using message = 'file_limit', detail =
      jsonb_build_object('usedBytes', used_bytes, 'limitBytes', limit_bytes)::text;
  end if;
  return new;
end
$$;

create or replace function public.cms_working_reserve(byte_count integer, sha text, media_type text) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare allocation bigint;
declare used_bytes bigint;
declare database_allocation bigint;
declare generation uuid;
begin
  if byte_count is null or byte_count not between 0 and 8388608 then raise exception 'invalid_file_upload'; end if;
  select file_limit_mb::bigint * 1000000, database_limit_mb::bigint * 1000000
    into strict allocation, database_allocation from public.cms_storage_policy where singleton for update;
  if pg_database_size(current_database()) + 65536 > database_allocation then
    raise exception using message = 'database_limit', detail = jsonb_build_object(
      'usedBytes', pg_database_size(current_database()), 'limitBytes', database_allocation)::text;
  end if;
  select public.cms_storage_object_bytes() + public.cms_working_reserved_bytes() into used_bytes;
  if used_bytes is null then raise exception 'file_usage_unavailable'; end if;
  if used_bytes + byte_count > allocation then
    raise exception using message = 'file_limit', detail = jsonb_build_object('usedBytes', used_bytes, 'limitBytes', allocation)::text;
  end if;
  insert into public.cms_working_objects(size,digest,mime) values (byte_count,sha,media_type) returning id into generation;
  return generation;
end
$$;

create or replace function public.cms_storage_usage() returns jsonb
language sql stable security invoker set search_path = ''
as $$
  select jsonb_build_object(
    'databaseBytes', pg_database_size(current_database()), 'databaseLimitMb', database_limit_mb, 'databaseCeilingMb', 450,
    'fileBytes', public.cms_storage_object_bytes() + public.cms_working_reserved_bytes(),
    'fileLimitMb', file_limit_mb, 'fileCeilingMb', 900,
    'draftTableBytes', pg_total_relation_size('public.cms_change_set_files'::regclass)
      + pg_total_relation_size('public.cms_working_entries'::regclass)
      + pg_total_relation_size('public.cms_working_objects'::regclass)
      + pg_total_relation_size('public.cms_working_stage'::regclass),
    'draftContentBytes', (select coalesce(sum(content_bytes), 0) from public.cms_draft_catalog),
    'workingBytes', (select coalesce(sum(o.size),0) from public.cms_working_objects o where state = 'live'),
    'reservedBytes', public.cms_working_reserved_bytes()
  )
  from public.cms_storage_policy where singleton;
$$;

create function public.cms_working_clear(expected text default null) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
begin
  perform pg_advisory_xact_lock(631297403);
  return public.cms_working_delete(array(select id from public.cms_working_entries where parent_id is null), expected);
end
$$;

revoke all on function public.cms_working_import(uuid, uuid, text, uuid, text, jsonb), public.cms_working_freeze_legacy(),
  public.cms_working_block_legacy_write(), public.cms_working_reserved_bytes(), public.cms_working_clear(text)
  from public, anon, authenticated, service_role;
grant execute on function public.cms_working_import(uuid, uuid, text, uuid, text, jsonb), public.cms_working_freeze_legacy(),
  public.cms_working_reserved_bytes(), public.cms_working_clear(text) to service_role;

commit;
