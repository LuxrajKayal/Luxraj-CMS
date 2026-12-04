-- Private manual work files have no application assignment. Picture validation stays intact.
alter table public.cms_member_files drop constraint cms_member_files_check;
alter table public.cms_member_files add constraint cms_member_files_check check (
  kind = 'work' or (kind = 'picture' and application_id is null and mime='image/webp' and octet_length(bytes) between 15000 and 150000)
);
alter table public.cms_member_files add column size_bytes integer generated always as (octet_length(bytes)) stored;

create function public.cms_save_manual_work(actor uuid, file uuid, file_name text, content_type text, payload text, checksum text, task_key text default null)
returns uuid language plpgsql security invoker set search_path='' as $$
declare task public.cms_tasks;
begin
  perform from public.cms_members where user_id=actor and not disabled for update;
  if not found then raise exception 'member_forbidden'; end if;
  if task_key is not null then
    select * into task from public.cms_tasks where id=task_key and user_id=actor for update;
    if not found or task.active_review is not null or task.status not in ('pending','working','returned') then raise exception 'task_unavailable'; end if;
  end if;
  insert into public.cms_member_files(id,user_id,application_id,kind,name,mime,bytes,digest)
    values(file,actor,null,'work',file_name,content_type,decode(payload,'base64'),checksum) on conflict(id) do nothing;
  if not found and not exists(select 1 from public.cms_member_files f where f.id=file and f.user_id=actor and f.kind='work' and f.application_id is null and f.digest=checksum and f.name=file_name and f.mime=content_type) then
    raise exception 'member_file_conflict';
  end if;
  if task_key is not null then
    insert into public.cms_task_drafts(user_id,task_id,file_id) values(actor,task_key,file) on conflict do nothing;
    update public.cms_tasks set status='working' where id=task_key;
  end if;
  return file;
end;
$$;
revoke all on function public.cms_save_manual_work(uuid,uuid,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.cms_save_manual_work(uuid,uuid,text,text,text,text,text) to service_role;

CREATE OR REPLACE FUNCTION public.cms_member_task_progress(actor uuid, task_key text, next_status text, file_ids uuid[], append_links boolean DEFAULT false)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare task public.cms_tasks;
begin
  perform from public.cms_members where user_id=actor and not disabled for update;
  if not found then raise exception 'member_forbidden'; end if;
  select * into task from public.cms_tasks where id=task_key and user_id=actor for update;
  if not found or task.active_review is not null or task.status not in ('pending','working','finished','returned')
    or next_status not in ('working','finished') or (append_links and (next_status <> 'working' or task.status='finished')) then raise exception 'task_unavailable'; end if;
  if next_status='finished' and coalesce(cardinality(file_ids),0)=0 then raise exception 'task_files_invalid'; end if;
  if file_ids is null or cardinality(file_ids) <> (select count(*) from public.cms_member_files where user_id=actor and kind='work' and id=any(file_ids))
    then raise exception 'task_files_invalid'; end if;
  if not append_links then delete from public.cms_task_drafts where task_id=task_key; end if;
  insert into public.cms_task_drafts(user_id,task_id,file_id) select actor,task_key,unnest(file_ids) on conflict do nothing;
  update public.cms_tasks set status=next_status where id=task_key;
end $function$;

CREATE OR REPLACE FUNCTION public.cms_submit_task(actor uuid, task_key text, file_ids uuid[])
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare member public.cms_members; task public.cms_tasks; submission uuid;
begin
  select * into member from public.cms_members where user_id = actor and not disabled for share;
  if not found then raise exception 'member_forbidden'; end if;
  select * into task from public.cms_tasks where id = task_key and user_id = actor for update;
  if not found or task.status <> 'finished' then raise exception 'task_unavailable'; end if;
  if cardinality(file_ids) is null or cardinality(file_ids) = 0 or
    cardinality(file_ids) <> (select count(*) from public.cms_member_files f where f.id = any(file_ids)
      and f.user_id = actor and f.kind = 'work') then raise exception 'task_files_invalid'; end if;
  if (
    exists (select 1 from unnest(file_ids) f(id) where not exists
      (select 1 from public.cms_task_drafts d where d.task_id=task_key and d.file_id=f.id)) or
    cardinality(file_ids) <> (select count(*) from public.cms_task_drafts where task_id=task_key)
  ) then raise exception 'task_files_invalid'; end if;
  insert into public.cms_task_submissions (user_id,task_id,role,full_name)
    values (actor,task_key,member.role,member.full_name) returning id into submission;
  insert into public.cms_task_submission_files (user_id,submission_id,file_id)
    select actor,submission,unnest(file_ids);
  update public.cms_tasks set status = 'submitted', submission_id = submission, comment = '' where id = task_key;
  return submission;
end;
$function$;

