-- Task history records actual transitions from this migration onward; prior states are not invented.
create table public.cms_task_activity (
 id bigint generated always as identity primary key,
 task_id text not null references public.cms_tasks(id) on delete cascade,
 event text not null,
 status text not null,
 detail text not null default '',
 created_at timestamptz not null default now()
);
create index cms_task_activity_task_idx on public.cms_task_activity(task_id,created_at,id);
alter table public.cms_task_activity enable row level security;
revoke all on public.cms_task_activity from public,anon,authenticated;
grant select,insert on public.cms_task_activity to service_role;
grant usage,select on sequence public.cms_task_activity_id_seq to service_role;
insert into public.cms_task_activity(task_id,event,status,created_at)
select id,'Assigned','pending',created_at from public.cms_tasks;
insert into public.cms_task_activity(task_id,event,status,detail)
select id,'Existing state at upgrade',status,comment from public.cms_tasks where status<>'pending';
create function public.cms_record_task_activity() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if tg_op='INSERT' then
  insert into public.cms_task_activity(task_id,event,status,created_at) values(new.id,'Assigned',new.status,new.created_at);
 else
  if new.status is distinct from old.status then
   insert into public.cms_task_activity(task_id,event,status,detail) values(new.id,'Status changed',new.status,case when new.force_completed_at is not null and old.force_completed_at is null then coalesce(new.force_completion_reason,'') else new.comment end);
  end if;
  if new.user_id is distinct from old.user_id then
   insert into public.cms_task_activity(task_id,event,status) values(new.id,'Reassigned',new.status);
  end if;
  if (new.task_type,new.description) is distinct from (old.task_type,old.description) then
   insert into public.cms_task_activity(task_id,event,status) values(new.id,'Task instructions updated',new.status);
  end if;
 end if;
 return new;
end;
$$;
create trigger cms_task_activity_record after insert or update on public.cms_tasks for each row execute function public.cms_record_task_activity();
revoke all on function public.cms_record_task_activity() from public,anon,authenticated;
grant execute on function public.cms_record_task_activity() to service_role;

create function public.cms_edit_task(actor uuid,task_key text,target_user uuid,task_name text,instructions text,expected_status text)
returns void language plpgsql security invoker set search_path='' as $$
declare item public.cms_tasks;
begin
 if not exists(select 1 from public.cms_user_roles where user_id=actor and role='super_admin') then raise exception 'member_forbidden'; end if;
 select * into item from public.cms_tasks where id=task_key for update;
 if not found or item.status<>expected_status or item.status not in ('pending','working','finished','returned') or item.active_review is not null then raise exception 'task_unavailable'; end if;
 if not exists(select 1 from public.cms_members where user_id=target_user and not disabled) then raise exception 'member_forbidden'; end if;
 if target_user<>item.user_id and (item.status<>'pending' or exists(select 1 from public.cms_task_drafts where task_id=task_key) or exists(select 1 from public.cms_task_submissions where task_id=task_key)) then raise exception 'task_unavailable'; end if;
 update public.cms_tasks set user_id=target_user,task_type=task_name,description=instructions where id=task_key;
end;
$$;
revoke all on function public.cms_edit_task(uuid,text,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.cms_edit_task(uuid,text,uuid,text,text,text) to service_role;

create function public.cms_task_directory(search_text text,status_filter text,page_offset integer,page_limit integer,owner_filter uuid,role_filter text,type_filter text,date_from date,date_to date,sort_order text)
returns jsonb language sql stable security invoker set search_path='' as $$
with matches as (
 select t.* from public.cms_tasks t join public.cms_members m on m.user_id=t.user_id
 where (owner_filter is null or t.user_id=owner_filter)
 and (role_filter='' or m.role=role_filter)
 and (type_filter='' or strpos(lower(t.task_type),lower(type_filter))>0)
 and (date_from is null or t.created_at>=date_from::timestamptz)
 and (date_to is null or t.created_at<(date_to+1)::timestamptz)
 and strpos(lower(t.id||' '||t.task_type||' '||m.full_name),lower(search_text))>0
), filtered as (
 select * from matches where status_filter='' or status=status_filter
 or (status_filter='active' and status in ('pending','working','finished','returned'))
 or (status_filter='closed' and status in ('rejected','terminated'))
), task_page as (
 select * from filtered order by case when sort_order='asc' then created_at end asc,case when sort_order<>'asc' then created_at end desc,id offset page_offset limit page_limit
)
select jsonb_build_object('tasks',coalesce((select jsonb_agg(to_jsonb(t) order by case when sort_order='asc' then t.created_at end asc,case when sort_order<>'asc' then t.created_at end desc,t.id) from task_page t),'[]'::jsonb),
'submissions','[]'::jsonb,'total',(select count(*) from filtered),
'counts',(select jsonb_build_object('all',count(*),'active',count(*) filter(where status in ('pending','working','finished','returned')),'submitted',count(*) filter(where status='submitted'),'completed',count(*) filter(where status='completed'),'terminated',count(*) filter(where status='terminated')) from matches))
$$;
revoke all on function public.cms_task_directory(text,text,integer,integer,uuid,text,text,date,date,text) from public,anon,authenticated;
grant execute on function public.cms_task_directory(text,text,integer,integer,uuid,text,text,date,date,text) to service_role;
