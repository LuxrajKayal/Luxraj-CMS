-- Additive: legacy work files, task links, repository grants and saved changes remain intact.
alter table public.cms_member_files add column draft_relative_path text, add column draft_folder_id uuid;
alter table public.cms_member_files add constraint cms_member_draft_path_check check (
  draft_relative_path is null or (kind='work' and char_length(draft_relative_path) between 1 and 1024
  and ((position('/' in draft_relative_path)>0) = (draft_folder_id is not null))));
create unique index cms_member_draft_folder_path on public.cms_member_files(user_id,draft_folder_id,draft_relative_path)
  where draft_folder_id is not null;
create table public.cms_admin_work_drafts (
  id uuid primary key, user_id uuid not null references auth.users(id) on delete cascade,
  application_id uuid, name text not null check(char_length(name) between 1 and 255),
  draft_relative_path text not null check(char_length(draft_relative_path) between 1 and 1024),
  draft_folder_id uuid, mime text not null check(char_length(mime)<=128),
  bytes bytea not null check(octet_length(bytes)<=8388608),
  digest text not null check(digest ~ '^[0-9a-f]{64}$'),
  size_bytes integer generated always as (octet_length(bytes)) stored,
  created_at timestamptz not null default now(),
  check((position('/' in draft_relative_path)>0) = (draft_folder_id is not null))
);
create unique index cms_admin_draft_folder_path on public.cms_admin_work_drafts(user_id,draft_folder_id,draft_relative_path)
  where draft_folder_id is not null;
create trigger cms_admin_draft_budget before insert on public.cms_admin_work_drafts
  for each row execute function public.cms_member_file_budget();
create table public.cms_native_draft_grants (
  user_id uuid not null, app_id uuid not null, owner_id uuid not null references auth.users(id) on delete cascade,
  origin text not null check(origin in ('member','admin')), kind text not null check(kind in ('file','folder')),
  file_id uuid, folder_id uuid, path text not null check(char_length(path) between 1 and 1024),
  check((kind='file' and file_id is not null) or (kind='folder' and file_id is null and folder_id is not null)),
  foreign key(user_id,app_id) references public.cms_native_app_assignments(user_id,app_id) on delete cascade
);
create index cms_native_draft_grants_target on public.cms_native_draft_grants(user_id,app_id);
create table public.cms_native_mock_r2_grants (
  user_id uuid not null, app_id uuid not null, bucket text not null check(bucket='luxraj-assets'),
  path text not null check(char_length(path) between 1 and 1024), kind text not null check(kind in ('file','folder')),
  primary key(user_id,app_id,bucket,path,kind),
  foreign key(user_id,app_id) references public.cms_native_app_assignments(user_id,app_id) on delete cascade
);
alter table public.cms_admin_work_drafts enable row level security;
alter table public.cms_native_draft_grants enable row level security;
alter table public.cms_native_mock_r2_grants enable row level security;
revoke all on public.cms_admin_work_drafts, public.cms_native_draft_grants, public.cms_native_mock_r2_grants from public,anon,authenticated,service_role;
grant select,insert,update,delete on public.cms_admin_work_drafts, public.cms_native_draft_grants, public.cms_native_mock_r2_grants to service_role;

create view public.cms_universal_draft_catalog with (security_invoker=true) as
  select f.id,f.user_id owner_id,m.full_name owner_name,'member'::text origin,f.name,
    coalesce(f.draft_relative_path,f.name) path,f.draft_folder_id folder_id,f.size_bytes,f.mime,f.digest,
    exists(select 1 from public.cms_task_submission_files s where s.user_id=f.user_id and s.file_id=f.id) locked
  from public.cms_member_files f join public.cms_members m on m.user_id=f.user_id where f.kind='work'
  union all
  select f.id,f.user_id,'Super Admin'::text,'admin'::text,f.name,f.draft_relative_path,f.draft_folder_id,
    f.size_bytes,f.mime,f.digest,false from public.cms_admin_work_drafts f;
revoke all on public.cms_universal_draft_catalog from public,anon,authenticated,service_role;
grant select on public.cms_universal_draft_catalog to service_role;

create function public.cms_universal_draft_list(actor uuid, app uuid, member_mode boolean)
returns setof public.cms_universal_draft_catalog language sql stable security invoker set search_path='' as $$
  select d.* from public.cms_universal_draft_catalog d
  where (not member_mode and exists(select 1 from public.cms_user_roles where user_id=actor and role='super_admin'))
     or (member_mode and exists(select 1 from public.cms_members m join public.cms_native_app_assignments a on a.user_id=m.user_id
           where m.user_id=actor and not m.disabled and a.app_id=app)
         and ((d.origin='member' and d.owner_id=actor and not d.locked)
           or (d.owner_id<>actor and exists(select 1 from public.cms_native_draft_grants g
             where g.user_id=actor and g.app_id=app and g.owner_id=d.owner_id and g.origin=d.origin
               and ((g.kind='file' and g.file_id=d.id) or
                 (g.kind='folder' and g.folder_id=d.folder_id and left(d.path,length(g.path)+1)=g.path||'/'))))))
$$;
create function public.cms_universal_draft_read(actor uuid, app uuid, member_mode boolean, file_id uuid, file_origin text)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare d public.cms_universal_draft_catalog;
begin
  select * into d from public.cms_universal_draft_list(actor,app,member_mode) x where x.id=file_id and x.origin=file_origin;
  if not found then return null; end if;
  if d.origin='member' then return public.cms_read_member_file(d.owner_id,d.id,'work'); end if;
  return (select jsonb_build_object('id',f.id,'name',f.name,'mime',f.mime,'sha256',f.digest,'size',f.size_bytes,
    'contents',replace(encode(f.bytes,'base64'),chr(10),'')) from public.cms_admin_work_drafts f where f.id=d.id and f.user_id=d.owner_id);
end $$;

create function public.cms_universal_draft_save(actor uuid, app uuid, member_mode boolean, file_id uuid,
  file_name text, relative_path text, folder_key uuid, content_type text, payload text, checksum text)
returns uuid language plpgsql security invoker set search_path='' as $$
begin
  if member_mode then
    perform from public.cms_members where user_id=actor and not disabled for update;
    if not found then raise exception 'member_forbidden'; end if;
    perform from public.cms_native_app_assignments where user_id=actor and app_id=app for share;
    if not found then raise exception 'assignment_revoked'; end if;
    insert into public.cms_member_files(id,user_id,application_id,kind,name,mime,bytes,digest,native_origin,draft_relative_path,draft_folder_id)
      values(file_id,actor,app,'work',file_name,content_type,decode(payload,'base64'),checksum,true,relative_path,folder_key)
      on conflict(id) do nothing;
    if not found and not exists(select 1 from public.cms_member_files f where f.id=file_id and f.user_id=actor
        and f.application_id=app and f.native_origin and f.kind='work' and f.name=file_name and f.mime=content_type
        and f.digest=checksum and f.draft_relative_path=relative_path and f.draft_folder_id is not distinct from folder_key
        and not exists(select 1 from public.cms_task_submission_files s where s.user_id=actor and s.file_id=f.id))
      then raise exception 'member_file_conflict'; end if;
  else
    if not exists(select 1 from public.cms_user_roles where user_id=actor and role='super_admin') then raise exception 'forbidden'; end if;
    insert into public.cms_admin_work_drafts(id,user_id,application_id,name,draft_relative_path,draft_folder_id,mime,bytes,digest)
      values(file_id,actor,app,file_name,relative_path,folder_key,content_type,decode(payload,'base64'),checksum) on conflict(id) do nothing;
    if not found and not exists(select 1 from public.cms_admin_work_drafts f where f.id=file_id and f.user_id=actor
        and f.application_id is not distinct from app and f.name=file_name and f.mime=content_type and f.digest=checksum
        and f.draft_relative_path=relative_path and f.draft_folder_id is not distinct from folder_key)
      then raise exception 'member_file_conflict'; end if;
  end if;
  return file_id;
end $$;

create function public.cms_set_native_assignment_v2(actor uuid,target uuid,apps uuid[],grants jsonb,draft_grants jsonb,r2_grants jsonb)
returns void language plpgsql security invoker set search_path='' as $$
declare g record;
begin
  perform public.cms_set_native_assignment(actor,target,apps,grants);
  if draft_grants is not null then
    delete from public.cms_native_draft_grants where user_id=target;
    for g in select * from jsonb_to_recordset(draft_grants) as r(app_id uuid,owner_id uuid,origin text,kind text,file_id uuid,folder_id uuid,path text)
    loop
      if not (g.app_id=any(apps)) or not exists(select 1 from public.cms_universal_draft_catalog d where d.owner_id=g.owner_id and d.origin=g.origin
          and ((g.kind='file' and d.id=g.file_id and d.path=g.path) or (g.kind='folder' and d.folder_id=g.folder_id and left(d.path,length(g.path)+1)=g.path||'/')))
        then raise exception 'native_conflict'; end if;
      insert into public.cms_native_draft_grants(user_id,app_id,owner_id,origin,kind,file_id,folder_id,path)
        values(target,g.app_id,g.owner_id,g.origin,g.kind,g.file_id,g.folder_id,g.path);
    end loop;
  end if;
  if r2_grants is not null then
    delete from public.cms_native_mock_r2_grants where user_id=target;
    insert into public.cms_native_mock_r2_grants(user_id,app_id,bucket,path,kind)
      select target,r.app_id,r.bucket,r.path,r.kind from jsonb_to_recordset(r2_grants) as r(app_id uuid,bucket text,path text,kind text);
  end if;
end $$;
-- Only the service-role gateway may call these routines.
revoke all on function public.cms_universal_draft_list(uuid,uuid,boolean), public.cms_universal_draft_read(uuid,uuid,boolean,uuid,text),
 public.cms_universal_draft_save(uuid,uuid,boolean,uuid,text,text,uuid,text,text,text),
 public.cms_set_native_assignment_v2(uuid,uuid,uuid[],jsonb,jsonb,jsonb) from public,anon,authenticated,service_role;
grant execute on function public.cms_universal_draft_list(uuid,uuid,boolean), public.cms_universal_draft_read(uuid,uuid,boolean,uuid,text),
 public.cms_universal_draft_save(uuid,uuid,boolean,uuid,text,text,uuid,text,text,text),
 public.cms_set_native_assignment_v2(uuid,uuid,uuid[],jsonb,jsonb,jsonb) to service_role;
