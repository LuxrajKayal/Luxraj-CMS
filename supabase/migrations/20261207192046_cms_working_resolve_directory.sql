create function public.cms_working_resolve_directory(segments text[], create_missing boolean default false)
returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare directory_id uuid := null;
declare segment text;
declare found_entry public.cms_working_entries%rowtype;
begin
  if segments is null or cardinality(segments) > 64 or
    exists (select 1 from unnest(segments) as part where part is null or part in ('','.','..')) or
    length(array_to_string(segments,'/')) > 1024 or create_missing is null then
    raise exception 'invalid_draft_path';
  end if;
  if create_missing then
    if segments[1] is distinct from '.temp' then raise exception 'invalid_draft_path'; end if;
    perform pg_advisory_xact_lock(631297403);
  end if;
  foreach segment in array segments loop
    select * into found_entry from public.cms_working_entries e
      where e.parent_id is not distinct from directory_id and lower(e.name) = lower(segment);
    if not found then
      if not create_missing then raise exception 'draft_missing'; end if;
      directory_id := public.cms_working_create(directory_id, segment);
    else
      if found_entry.name <> segment or found_entry.kind <> 'folder' then
        if create_missing then raise unique_violation using message = 'file_path_collision';
        else raise exception 'draft_missing'; end if;
      end if;
      directory_id := found_entry.id;
    end if;
  end loop;
  return directory_id;
end
$$;
revoke all on function public.cms_working_resolve_directory(text[], boolean) from public, anon, authenticated, service_role;
grant execute on function public.cms_working_resolve_directory(text[], boolean) to service_role;
