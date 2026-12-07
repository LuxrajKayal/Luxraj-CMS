begin;

-- Fence a late Storage upload after a reservation has been cancelled. The
-- Storage HTTP API remains responsible for all object writes and removals.
create schema if not exists cms_private;
revoke all on schema cms_private from public, anon, authenticated;
create function cms_private.cms_working_storage_reservation() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  perform 1 from public.cms_working_objects
    where id::text = new.name and state = 'writing' for update;
  if not found then raise exception 'working_upload_cancelled'; end if;
  return new;
end
$$;
revoke all on function cms_private.cms_working_storage_reservation() from public, anon, authenticated, service_role;
create trigger cms_working_storage_reservation before insert on storage.objects
  for each row when (new.bucket_id = 'cms-working-files')
  execute function cms_private.cms_working_storage_reservation();

create index cms_working_unfinished_objects on public.cms_working_objects (state, id) where state <> 'live';

create function public.cms_working_save(file_id uuid, expected uuid, generation uuid) returns boolean
language plpgsql security invoker set search_path = ''
as $$
declare record public.cms_working_entries%rowtype;
begin
  perform pg_advisory_xact_lock(631297403);
  select * into record from public.cms_working_entries where id = file_id and kind = 'file';
  if not found then raise exception 'draft_missing'; end if;
  if record.origin is distinct from expected then return false; end if;
  if generation is null then return true; end if;
  update public.cms_working_objects o set state = 'live' where id = generation and state = 'writing'
    and exists (
      select 1 from storage.objects s where s.bucket_id = 'cms-working-files'
        and s.name = generation::text and s.metadata->>'size' = o.size::text
    );
  if not found then raise exception 'file_integrity'; end if;
  update public.cms_working_entries set origin = generation, legacy = record.origin, updated_at = clock_timestamp()
    where id = file_id;
  update public.cms_working_objects set state = 'trash' where id = record.legacy;
  return true;
end
$$;

create function public.cms_working_restore(file_id uuid, expected uuid) returns void
language plpgsql security invoker set search_path = ''
as $$
declare record public.cms_working_entries%rowtype;
begin
  perform pg_advisory_xact_lock(631297403);
  select * into record from public.cms_working_entries where id = file_id and kind = 'file';
  if not found then raise exception 'draft_missing'; end if;
  if expected is null or record.legacy is distinct from expected then raise exception 'draft_changed'; end if;
  update public.cms_working_entries set origin = record.legacy, legacy = null, updated_at = clock_timestamp()
    where id = file_id;
  update public.cms_working_objects set state = 'trash' where id = record.origin;
end
$$;

create function public.cms_working_subtree(root_ids uuid[])
returns table (id uuid, parent_id uuid, name text, kind text, origin uuid, legacy uuid, depth integer, path text)
language sql stable security invoker set search_path = ''
as $$
  with recursive tree as (
    select e.id, e.parent_id, e.name, e.kind, e.origin, e.legacy, 1 as depth, e.name as path
      from public.cms_working_entries e where e.id = any(root_ids)
    union all
    select e.id, e.parent_id, e.name, e.kind, e.origin, e.legacy, t.depth + 1, t.path || '/' || e.name
      from public.cms_working_entries e join tree t on e.parent_id = t.id
  )
  select * from tree;
$$;

create function public.cms_working_move(entry_id uuid, directory uuid, entry_name text) returns void
language plpgsql security invoker set search_path = ''
as $$
declare record public.cms_working_entries%rowtype;
declare parent_depth integer;
declare parent_length integer;
begin
  perform pg_advisory_xact_lock(631297403);
  select * into record from public.cms_working_entries where id = entry_id;
  if not found then raise exception 'draft_missing'; end if;
  if record.parent_id is not distinct from directory and record.name = entry_name then return; end if;
  perform public.cms_working_check_path(directory, entry_name);
  with recursive parents as (
    select id, parent_id, name from public.cms_working_entries where id = directory
    union all
    select e.id, e.parent_id, e.name from public.cms_working_entries e join parents p on e.id = p.parent_id
  )
  select count(*), coalesce(sum(length(name) + 1), 0)
    into parent_depth, parent_length from parents;
  if exists (
    select 1 from public.cms_working_subtree(array[entry_id]) t
    where t.id = directory or t.depth + parent_depth > 64
      or parent_length + length(t.path) - length(record.name) + length(entry_name) > 1024
  ) then raise exception 'invalid_draft_path'; end if;
  update public.cms_working_entries set parent_id = directory, name = entry_name, updated_at = clock_timestamp()
    where id = entry_id;
end
$$;

create function public.cms_working_delete(root_ids uuid[], expected text default null) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare snapshot text;
declare file_count integer;
declare folder_count integer;
declare entry_ids uuid[];
declare object_ids uuid[];
begin
  perform pg_advisory_xact_lock(631297403);
  if exists (select 1 from unnest(root_ids) chosen(id) where not exists (
    select 1 from public.cms_working_entries e where e.id = chosen.id
  )) then raise exception 'draft_missing'; end if;
  with selected as (
    select distinct on (id) id, parent_id, name, kind, origin, legacy
      from public.cms_working_subtree(root_ids) order by id
  )
  select md5(coalesce(jsonb_agg(to_jsonb(selected) order by id)::text, '[]')),
      count(*) filter (where kind = 'file'), count(*) filter (where kind = 'folder'),
      array_agg(id), array_agg(origin) || array_agg(legacy)
    into snapshot, file_count, folder_count, entry_ids, object_ids from selected;
  if expected is not null then
    if expected <> snapshot then raise exception 'draft_changed'; end if;
    delete from public.cms_working_entries where id = any(entry_ids);
    update public.cms_working_objects set state = 'trash' where id = any(object_ids);
  end if;
  return jsonb_build_object('token', snapshot, 'files', file_count, 'folders', folder_count);
end
$$;

revoke all on function public.cms_working_save(uuid, uuid, uuid), public.cms_working_restore(uuid, uuid),
  public.cms_working_subtree(uuid[]), public.cms_working_move(uuid, uuid, text), public.cms_working_delete(uuid[], text)
  from public, anon, authenticated, service_role;
grant execute on function public.cms_working_save(uuid, uuid, uuid), public.cms_working_restore(uuid, uuid),
  public.cms_working_subtree(uuid[]), public.cms_working_move(uuid, uuid, text), public.cms_working_delete(uuid[], text)
  to service_role;

commit;
