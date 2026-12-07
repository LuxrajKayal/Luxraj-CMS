begin;

create table public.cms_working_stage (
  entry_id uuid primary key references public.cms_working_entries on delete cascade,
  revision uuid not null unique default gen_random_uuid(),
  generation uuid not null,
  path text not null
);
alter table public.cms_working_stage enable row level security;
revoke all on public.cms_working_stage from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.cms_working_stage to service_role;

create function public.cms_working_stage_edit(root_ids uuid[], stage boolean) returns integer
language plpgsql security invoker set search_path = ''
as $$
declare changed integer;
begin
  perform pg_advisory_xact_lock(631297403);
  if exists (select 1 from unnest(root_ids) chosen(id) where not exists (
    select 1 from public.cms_working_entries e where e.id = chosen.id
  )) then raise exception 'draft_missing'; end if;
  if not stage then
    delete from public.cms_working_stage saved
      where saved.entry_id in (select id from public.cms_working_subtree(root_ids));
  else
    insert into public.cms_working_stage(entry_id, generation, path)
    with recursive paths as (
      select e.id, e.parent_id, e.name as prefix from public.cms_working_entries e where e.id = any(root_ids)
      union all
      select paths.id, e.parent_id, e.name || '/' || paths.prefix
        from paths join public.cms_working_entries e on e.id = paths.parent_id
    )
    select distinct t.id, t.origin, paths.prefix || substring(t.path from length(root.name) + 1)
      from paths
      join public.cms_working_entries root on root.id = paths.id
      cross join lateral public.cms_working_subtree(array[paths.id]) t
      where paths.parent_id is null and t.kind = 'file'
    on conflict (entry_id) do nothing;
  end if;
  get diagnostics changed = row_count;
  return changed;
end
$$;

create function public.cms_working_unstage_changed() returns trigger
language plpgsql security invoker set search_path = ''
as $$
begin
  if new.parent_id is distinct from old.parent_id or new.name is distinct from old.name then
    delete from public.cms_working_stage where entry_id in (select id from public.cms_working_subtree(array[new.id]));
  elsif new.origin is distinct from old.origin then
    delete from public.cms_working_stage where entry_id = new.id;
  end if;
  return new;
end
$$;
create trigger cms_working_unstage_changed after update of origin, parent_id, name on public.cms_working_entries
  for each row execute function public.cms_working_unstage_changed();

revoke all on function public.cms_working_stage_edit(uuid[], boolean), public.cms_working_unstage_changed()
  from public, anon, authenticated, service_role;
grant execute on function public.cms_working_stage_edit(uuid[], boolean) to service_role;

commit;
