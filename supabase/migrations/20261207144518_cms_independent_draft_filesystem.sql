begin;

insert into storage.buckets (id, name, public, file_size_limit)
values ('cms-working-files', 'cms-working-files', false, 8388608);

create policy cms_working_files_service_only on storage.objects as restrictive
  for all to anon, authenticated
  using (bucket_id <> 'cms-working-files') with check (bucket_id <> 'cms-working-files');

-- Object names are immutable generation UUIDs, independent of the filesystem path.
create table public.cms_working_objects (
  id uuid primary key default gen_random_uuid(),
  size integer not null check (size between 0 and 8388608),
  digest text not null check (digest ~ '^[a-f0-9]{64}$'),
  mime text not null check (length(mime) between 1 and 128),
  state text not null default 'writing' check (state in ('writing', 'live', 'trash'))
);

create table public.cms_working_entries (
  id uuid primary key default gen_random_uuid(),
  parent_id uuid references public.cms_working_entries (id),
  name text not null,
  kind text not null check (kind in ('file', 'folder')),
  origin uuid unique references public.cms_working_objects (id),
  legacy uuid unique references public.cms_working_objects (id),
  updated_at timestamptz not null default clock_timestamp(),
  check ((kind = 'file' and origin is not null) or (kind = 'folder' and origin is null and legacy is null)),
  check (origin is distinct from legacy or origin is null),
  check (
    name = normalize(name) and name = btrim(name) and right(name, 1) <> '.'
    and octet_length(name) between 1 and 255
    and lower(name) <> '.git'
    and name !~ '[[:cntrl:]/\\:*?"<>|]'
    and name !~* '^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)'
  )
);
create unique index cms_working_names on public.cms_working_entries (parent_id, lower(name)) nulls not distinct;

alter table public.cms_working_entries enable row level security;
alter table public.cms_working_objects enable row level security;
revoke all on public.cms_working_entries, public.cms_working_objects from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.cms_working_entries, public.cms_working_objects to service_role;

create function public.cms_working_check_path(directory uuid, new_name text) returns void
language plpgsql security invoker set search_path = ''
as $$
declare depth integer;
declare path_length integer;
begin
  if directory is not null and not exists (
    select 1 from public.cms_working_entries where id = directory and kind = 'folder'
  ) then raise exception 'draft_missing'; end if;
  with recursive parents as (
    select parent_id, name from public.cms_working_entries where id = directory
    union all
    select entry.parent_id, entry.name from public.cms_working_entries entry join parents on entry.id = parents.parent_id
  )
  select count(*), coalesce(sum(length(name) + 1), 0) into depth, path_length from parents;
  if depth >= 64 or path_length + length(new_name) > 1024 then raise exception 'invalid_draft_path'; end if;
end
$$;

create function public.cms_working_reserve(byte_count integer, sha text, media_type text) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare reserved bigint;
declare allocation bigint;
declare used_bytes bigint;
declare generation uuid;
begin
  if byte_count is null or byte_count not between 0 and 8388608 then raise exception 'invalid_file_upload'; end if;
  select file_limit_mb::bigint * 1000000 into strict allocation
    from public.cms_storage_policy where singleton for update;
  -- Every writing object consumes its full reservation until Storage accounts for it.
  select coalesce(sum(o.size), 0) into reserved from public.cms_working_objects o
  where o.state = 'writing' and not exists (
    select 1 from storage.objects s where s.bucket_id = 'cms-working-files' and s.name = o.id::text
  );
  used_bytes := public.cms_storage_object_bytes();
  if used_bytes is null then raise exception 'file_usage_unavailable'; end if;
  if used_bytes + reserved + byte_count > allocation then
    raise exception using message = 'file_limit', detail =
      jsonb_build_object('usedBytes', used_bytes + reserved, 'limitBytes', allocation)::text;
  end if;
  insert into public.cms_working_objects(size, digest, mime) values (byte_count, sha, media_type)
  returning id into generation;
  return generation;
end
$$;

create function public.cms_working_create(directory uuid, entry_name text, generation uuid default null) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare entry_id uuid;
declare allocation bigint;
begin
  perform pg_advisory_xact_lock(631297403);
  select database_limit_mb::bigint * 1000000 into strict allocation from public.cms_storage_policy where singleton;
  if pg_database_size(current_database()) + 65536 > allocation then
    raise exception using message = 'database_limit', detail =
      jsonb_build_object('usedBytes', pg_database_size(current_database()), 'limitBytes', allocation)::text;
  end if;
  perform public.cms_working_check_path(directory, entry_name);
  if generation is not null then
    update public.cms_working_objects o set state = 'live' where id = generation and state = 'writing'
    and exists (
      select 1 from storage.objects s
      where s.bucket_id = 'cms-working-files' and s.name = generation::text
        and s.metadata->>'size' = o.size::text
    );
    if not found then raise exception 'file_integrity'; end if;
  end if;
  insert into public.cms_working_entries(parent_id, name, kind, origin)
  values (directory, entry_name, case when generation is null then 'folder' else 'file' end, generation)
  returning id into entry_id;
  return entry_id;
end
$$;

revoke all on function public.cms_working_check_path(uuid, text), public.cms_working_reserve(integer, text, text),
  public.cms_working_create(uuid, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.cms_working_check_path(uuid, text), public.cms_working_reserve(integer, text, text),
  public.cms_working_create(uuid, text, uuid) to service_role;

commit;
