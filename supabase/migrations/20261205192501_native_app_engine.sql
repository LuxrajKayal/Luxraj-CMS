create table public.cms_native_apps (
  id uuid primary key,
  repository_id bigint not null check (repository_id > 0),
  folder text not null check (char_length(folder) between 1 and 1024),
  name text not null check (char_length(name) between 1 and 120),
  description text not null default '' check (char_length(description) <= 2000),
  source_commit text check (source_commit ~ '^[a-f0-9]{40}$'),
  assets jsonb not null default '[]',
  pending jsonb
);
create unique index cms_native_app_folder on public.cms_native_apps(repository_id, lower(normalize(folder)));
create table public.cms_native_app_assignments (
  user_id uuid not null references public.cms_members(user_id) on delete cascade,
  app_id uuid not null references public.cms_native_apps(id) on delete cascade,
  primary key(user_id, app_id)
);
create index cms_native_app_assignments_app on public.cms_native_app_assignments(app_id);
create table public.cms_native_repository_grants (
  user_id uuid not null references public.cms_members(user_id) on delete cascade,
  repository_id bigint not null check (repository_id > 0),
  branch text not null check (char_length(branch) between 1 and 1024),
  path text not null check (char_length(path) <= 1024),
  kind text not null check (kind in ('file', 'folder') and (kind = 'folder' or path <> '')),
  primary key(user_id, repository_id, branch, path, kind)
);
alter table public.cms_native_apps enable row level security;
alter table public.cms_native_app_assignments enable row level security;
alter table public.cms_native_repository_grants enable row level security;
revoke all on public.cms_native_apps, public.cms_native_app_assignments, public.cms_native_repository_grants from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.cms_native_apps, public.cms_native_app_assignments, public.cms_native_repository_grants to service_role;

-- Files retain their provenance and the existing submission and storage relationships.
alter table public.cms_member_files add column native_origin boolean not null default false;
create index cms_native_submission_file on public.cms_task_submission_files(user_id, file_id);

create function public.cms_set_native_assignment(actor uuid, target uuid, apps uuid[], grants jsonb)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if not exists(select 1 from public.cms_user_roles where user_id=actor and role='super_admin') then raise exception 'forbidden'; end if;
  perform from public.cms_members where user_id=target and not disabled for update;
  if not found then raise exception 'member_forbidden'; end if;
  if cardinality(apps) <> (select count(*) from public.cms_native_apps where id=any(apps) and source_commit is not null)
    then raise exception 'native_conflict'; end if;
  delete from public.cms_native_app_assignments where user_id=target and not (app_id=any(apps));
  insert into public.cms_native_app_assignments(user_id, app_id)
    select target, unnest(apps) on conflict do nothing;
  delete from public.cms_native_repository_grants where user_id=target;
  insert into public.cms_native_repository_grants(user_id, repository_id, branch, path, kind)
    select target, r.repository_id, r.branch, r.path, r.kind
    from jsonb_to_recordset(grants) as r(repository_id bigint, branch text, path text, kind text)
    on conflict do nothing;
end;
$$;

create function public.cms_save_native_work(actor uuid, app uuid, file uuid, file_name text,
  content_type text, payload text, checksum text)
returns uuid language plpgsql security invoker set search_path='' as $$
begin
  perform from public.cms_members where user_id=actor and not disabled for update;
  if not found then raise exception 'member_forbidden'; end if;
  perform from public.cms_native_app_assignments where user_id=actor and app_id=app for share;
  if not found then raise exception 'assignment_revoked'; end if;
  insert into public.cms_member_files(id,user_id,application_id,kind,name,mime,bytes,digest,native_origin)
    values(file,actor,app,'work',file_name,content_type,decode(payload,'base64'),checksum,true) on conflict(id) do nothing;
  if not found and not exists(select 1 from public.cms_member_files f where f.id=file and f.user_id=actor
    and f.application_id=app and f.native_origin and f.digest=checksum and f.name=file_name and f.mime=content_type
    and not exists(select 1 from public.cms_task_submission_files s where s.user_id=actor and s.file_id=file))
    then raise exception 'member_file_conflict'; end if;
  return file;
end;
$$;

create function public.cms_native_eligible_drafts(actor uuid, app uuid)
returns table(id uuid, name text) language sql stable security invoker set search_path='' as $$
  select f.id, f.name from public.cms_member_files f
  join public.cms_members m on m.user_id=f.user_id and not m.disabled
  join public.cms_native_app_assignments a on a.user_id=m.user_id and a.app_id=app
  where f.user_id=actor and f.kind='work'
  and not exists(select 1 from public.cms_task_submission_files s where s.user_id=actor and s.file_id=f.id)
$$;

-- Member-only reads enforce the submission lock while admin review retains access.
create function public.cms_read_member_work(actor uuid, file uuid, app uuid default null)
returns jsonb language sql stable security invoker set search_path='' as $$
  select public.cms_read_member_file(actor, file, 'work')
  from public.cms_member_files f join public.cms_members m on m.user_id=f.user_id and not m.disabled
  where f.id=file and f.user_id=actor and f.kind='work'
  and (app is null or exists(select 1 from public.cms_native_app_assignments a where a.user_id=actor and a.app_id=app))
  and ((app is null and not f.native_origin)
    or not exists(select 1 from public.cms_task_submission_files s where s.user_id=actor and s.file_id=file))
$$;

revoke all on function public.cms_set_native_assignment(uuid, uuid, uuid[], jsonb),
  public.cms_save_native_work(uuid, uuid, uuid, text, text, text, text), public.cms_native_eligible_drafts(uuid, uuid),
  public.cms_read_member_work(uuid, uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.cms_set_native_assignment(uuid, uuid, uuid[], jsonb),
  public.cms_save_native_work(uuid, uuid, uuid, text, text, text, text), public.cms_native_eligible_drafts(uuid, uuid),
  public.cms_read_member_work(uuid, uuid, uuid) to service_role;
