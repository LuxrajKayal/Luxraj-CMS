
create table public.cms_chat_identity (
 user_id uuid primary key, name text not null, role text not null, picture text, previous_picture text,
 enabled boolean not null default true, peer boolean not null default true, groups boolean not null default true,
 create_groups boolean not null default false, acknowledged_at timestamptz, last_seen timestamptz
);
create table public.cms_chat_rooms (
 id uuid primary key default gen_random_uuid(), kind text not null check(kind in ('direct','group','task','announcement')),
 title text not null default '', creator uuid not null, pair_key text unique, task_id text, task_owner uuid,
 created_at timestamptz not null default now(), archived boolean not null default false,
 unique(task_id,task_owner)
);
create table public.cms_chat_participants (
 room_id uuid not null references public.cms_chat_rooms(id), user_id uuid not null references public.cms_chat_identity(user_id),
 joined_at timestamptz not null default now(), joined_after bigint not null default 0, left_at timestamptz,
 delivered bigint not null default 0, read_through bigint not null default 0, muted boolean not null default false,
 primary key(room_id,user_id)
);
create table public.cms_chat_messages (
 id bigint generated always as identity primary key, nonce uuid not null unique, room_id uuid not null references public.cms_chat_rooms(id),
 sender uuid not null references public.cms_chat_identity(user_id), sender_name text not null,
 body text not null check(char_length(body)<=5000), reply_to bigint references public.cms_chat_messages(id),
 created_at timestamptz not null default now(), deleted_at timestamptz, deleted_by uuid, system boolean not null default false
);
create table public.cms_chat_attachments (
 id uuid primary key, room_id uuid not null references public.cms_chat_rooms(id), owner uuid not null,
 message_id bigint unique references public.cms_chat_messages(id), filename text not null, mime text not null,
 bytes integer not null check(bytes between 1 and 8388608), checksum text not null, created_at timestamptz not null default now(),
 state text not null default 'reserved' check(state in ('reserved','ready','removed','purge'))
);
create table public.cms_chat_deletion_requests (
 id uuid primary key default gen_random_uuid(), message_id bigint not null references public.cms_chat_messages(id),
 requester uuid not null, reason text not null, state text not null default 'pending' check(state in ('pending','approved','rejected')),
 decided_by uuid, decision_reason text, created_at timestamptz not null default now(), decided_at timestamptz
);
create unique index cms_chat_one_pending_delete on public.cms_chat_deletion_requests(message_id) where state='pending';
create table public.cms_chat_audit (
 id bigint generated always as identity primary key, actor uuid not null, event text not null, room_id uuid, message_id bigint,
 detail text not null default '', created_at timestamptz not null default now()
);
create table public.cms_chat_signal (user_id uuid primary key, revision bigint not null default 1);
create table public.cms_chat_settings (singleton boolean primary key default true check(singleton), quota_mb integer not null default 100 check(quota_mb between 1 and 200));
insert into public.cms_chat_settings default values;
create table public.cms_chat_push (endpoint text primary key, user_id uuid not null, subscription jsonb not null, updated_at timestamptz not null default now());
create index cms_chat_push_user on public.cms_chat_push(user_id);
create table public.cms_chat_push_config (singleton boolean primary key default true check(singleton), public_key text not null, private_key text not null);
create index cms_chat_message_room on public.cms_chat_messages(room_id,id desc);
create index cms_chat_participant_user on public.cms_chat_participants(user_id,room_id) where left_at is null;
create index cms_chat_attachment_room on public.cms_chat_attachments(room_id);
create index cms_chat_request_state on public.cms_chat_deletion_requests(state,created_at);
do $$
declare t text;
begin
 foreach t in array array['identity','rooms','participants','messages','attachments','deletion_requests','audit','signal','settings','push','push_config'] loop
 execute format('alter table public.cms_chat_%I enable row level security',t);
 execute format('revoke all on public.cms_chat_%I from public, anon, authenticated',t);
 execute format('grant all on public.cms_chat_%I to service_role',t);
 end loop;
end $$;
grant usage,select on sequence public.cms_chat_messages_id_seq,public.cms_chat_audit_id_seq to service_role;
grant select on public.cms_chat_signal to authenticated;
create policy cms_chat_signal_own on public.cms_chat_signal for select to authenticated using (user_id=(select auth.uid()));
alter publication supabase_realtime add table public.cms_chat_signal;
insert into storage.buckets(id,name,public,file_size_limit) values ('cms-chat-attachments','cms-chat-attachments',false,8388608);
create policy cms_chat_storage_service_only on storage.objects as restrictive for all to anon,authenticated
 using(bucket_id <> 'cms-chat-attachments') with check(bucket_id <> 'cms-chat-attachments');
create function public.cms_chat_active(u uuid) returns boolean language sql stable set search_path='' as $$
 select exists(select 1 from auth.users where id=u) and
 (exists(select 1 from public.cms_user_roles where user_id=u and role='super_admin') or
 exists(select 1 from public.cms_members where user_id=u and not disabled))
 and coalesce((select enabled from public.cms_chat_identity where user_id=u),true)
$$;
create function public.cms_chat_sync(u uuid) returns void language plpgsql set search_path='' as $$
begin
 insert into public.cms_chat_identity(user_id,name,role,picture,previous_picture)
 select user_id,coalesce(nullif(full_name,''),'Member'),role,approved_picture_url,previous_picture_url from public.cms_members where user_id=u and not disabled
 on conflict(user_id) do update set name=excluded.name,role=excluded.role,picture=excluded.picture,previous_picture=excluded.previous_picture
 where (cms_chat_identity.name,cms_chat_identity.role,cms_chat_identity.picture,cms_chat_identity.previous_picture) is distinct from (excluded.name,excluded.role,excluded.picture,excluded.previous_picture);
 insert into public.cms_chat_identity(user_id,name,role,create_groups)
 select user_id,'Super Admin','super_admin',true from public.cms_user_roles where user_id=u and role='super_admin'
 on conflict(user_id) do update set role='super_admin',create_groups=true,enabled=true where cms_chat_identity.role<>'super_admin' or not cms_chat_identity.enabled;
end $$;
create function public.cms_chat_touch(r uuid) returns void language sql set search_path='' as $$
 insert into public.cms_chat_signal(user_id)
 select user_id from public.cms_chat_participants where room_id=r and left_at is null
 union select user_id from public.cms_user_roles where role='super_admin'
 on conflict(user_id) do update set revision=cms_chat_signal.revision+1
$$;
create function public.cms_chat_rpc(actor uuid, op text, args jsonb default '{}'::jsonb) returns jsonb
language plpgsql set search_path='' as $$
declare
 admin boolean; ident public.cms_chat_identity; room public.cms_chat_rooms; part public.cms_chat_participants; msg public.cms_chat_messages;
 att public.cms_chat_attachments; req public.cms_chat_deletion_requests; task public.cms_tasks;
 rid uuid; uid uuid; other uuid; nonce uuid; mid bigint; cursor_id bigint; cutoff bigint; txt text; k text; pair text;
 members uuid[]; answer jsonb; used bigint; quota integer; bytes_count integer; new_id uuid; is_part boolean;
begin
 if not public.cms_chat_active(actor) then raise exception 'chat_forbidden'; end if;
 admin:=exists(select 1 from public.cms_user_roles where user_id=actor and role='super_admin');
 perform public.cms_chat_sync(actor);
 select * into ident from public.cms_chat_identity where user_id=actor;
 if op='acknowledge' then update public.cms_chat_identity set acknowledged_at=coalesce(acknowledged_at,now()) where user_id=actor; return '{"ok":true}'; end if;
 if op='access' then return jsonb_build_object('admin',admin,'acknowledged',admin or ident.acknowledged_at is not null,'createGroups',admin or ident.create_groups); end if;
 if not admin and ident.acknowledged_at is null then raise exception 'chat_policy_required'; end if;
 if op='heartbeat' then
 update public.cms_chat_identity set last_seen=now() where user_id=actor and (last_seen is null or last_seen<now()-interval '25 seconds');
 return '{"ok":true}';
 end if;
 if op in ('permissions','save_permissions','storage','save_storage','requests','audit','purge_list') and not admin then raise exception 'chat_forbidden'; end if;
 if op in ('permissions','save_permissions') then
 uid:=(args->>'userId')::uuid;
 if not exists(select 1 from public.cms_members where user_id=uid and not disabled) or exists(select 1 from public.cms_user_roles where user_id=uid and role='super_admin') then raise exception 'chat_forbidden'; end if;
 perform public.cms_chat_sync(uid);
 if op='save_permissions' then
 update public.cms_chat_identity set enabled=(args->>'enabled')::boolean,peer=(args->>'peer')::boolean,groups=(args->>'groups')::boolean,create_groups=(args->>'createGroups')::boolean where user_id=uid;
 insert into public.cms_chat_signal(user_id) values(uid) on conflict(user_id) do update set revision=cms_chat_signal.revision+1;
 insert into public.cms_chat_audit(actor,event,detail) values(actor,'permissions',uid::text);
 end if;
 select jsonb_build_object('enabled',enabled,'peer',peer,'groups',groups,'createGroups',create_groups) into answer from public.cms_chat_identity where user_id=uid;
 return answer;
 end if;
 if op in ('storage','save_storage') then
 select quota_mb into quota from public.cms_chat_settings where singleton for update;
 if op='save_storage' then
 quota:=(args->>'quotaMb')::integer; if quota not between 1 and 200 then raise exception 'chat_invalid'; end if;
 update public.cms_chat_settings set quota_mb=quota where singleton;
 end if;
 select coalesce(sum(bytes),0) into used from public.cms_chat_attachments where state<>'removed';
 return jsonb_build_object('quotaMb',quota,'usedBytes',used);
 end if;
 if op='directory' then
 select coalesce(jsonb_agg(to_jsonb(d)),'[]') into answer from (
 select m.user_id as id,m.full_name as name,m.role,m.approved_picture_url as picture,m.previous_picture_url as previous_picture,
 coalesce(i.last_seen>now()-interval '75 seconds',false) as online
 from public.cms_members m left join public.cms_chat_identity i on i.user_id=m.user_id
 where not m.disabled and m.user_id<>actor and coalesce(i.enabled,true) and (admin or (ident.peer and coalesce(i.peer,true)))
 union all select a.user_id,'Super Admin','super_admin',null,null,coalesce(i.last_seen>now()-interval '75 seconds',false)
 from public.cms_user_roles a left join public.cms_chat_identity i on a.user_id=i.user_id where a.role='super_admin' and a.user_id<>actor
 order by name limit 200) d;
 return answer;
 end if;
 if op='badge' then
 select count(*) into used from public.cms_chat_messages m join public.cms_chat_participants p on p.room_id=m.room_id
 where p.user_id=actor and p.left_at is null and m.id>greatest(p.read_through,p.joined_after) and m.sender<>actor and m.deleted_at is null;
 return jsonb_build_object('unread',used);
 end if;
 if op='rooms' then
 if coalesce((args->>'all')::boolean,false) and not admin then raise exception 'chat_forbidden'; end if;
 select coalesce(jsonb_agg(to_jsonb(d)),'[]') into answer from (
 select r.id,r.kind,r.title,r.task_id,r.archived, p.user_id is not null as participating,coalesce(p.muted,false) as muted,
 coalesce(last.body,'') as last_body,last.created_at as last_at,
 (select count(*) from public.cms_chat_messages m where p.user_id is not null and m.room_id=r.id and m.id>greatest(p.read_through,p.joined_after) and m.sender<>actor and m.deleted_at is null) as unread,
 (select coalesce(jsonb_agg(jsonb_build_object('id',i.user_id,'name',i.name,'role',i.role,'picture',i.picture,'previous_picture',i.previous_picture,'online',coalesce(i.last_seen>now()-interval '75 seconds',false) and public.cms_chat_active(i.user_id),'active',public.cms_chat_active(i.user_id)) order by i.name),'[]') from public.cms_chat_participants x join public.cms_chat_identity i on i.user_id=x.user_id where x.room_id=r.id and x.left_at is null) as people
 from public.cms_chat_rooms r left join public.cms_chat_participants p on p.room_id=r.id and p.user_id=actor and p.left_at is null
 left join lateral(select m.body,m.created_at from public.cms_chat_messages m where m.room_id=r.id and m.deleted_at is null and (admin or m.id>p.joined_after) order by m.id desc limit 1) last on true
 where (p.user_id is not null or (admin and coalesce((args->>'all')::boolean,false)))
 and (coalesce(args->>'query','')='' or strpos(lower(r.title),lower(args->>'query'))>0 or exists(select 1 from public.cms_chat_participants x join public.cms_chat_identity i on i.user_id=x.user_id where x.room_id=r.id and strpos(lower(i.name),lower(args->>'query'))>0))
 order by coalesce(last.created_at,r.created_at) desc,r.id limit 100 offset least(10000,greatest(0,coalesce((args->>'offset')::integer,0)))
 ) d;
 return answer;
 end if;
 if op='requests' then
 select coalesce(jsonb_agg(to_jsonb(d)),'[]') into answer from (
 select q.id,q.message_id,q.requester,q.reason,q.state,q.created_at,m.room_id,m.body,m.sender_name
 from public.cms_chat_deletion_requests q join public.cms_chat_messages m on m.id=q.message_id
 order by (q.state='pending') desc,q.created_at desc limit 100) d; return answer;
 end if;
 if op='audit' then select coalesce(jsonb_agg(to_jsonb(d)),'[]') into answer from (select * from public.cms_chat_audit order by id desc limit 100) d; return answer; end if;
 if op in ('direct','group','task','announcement') then
 k:=op; txt:=left(btrim(coalesce(args->>'title','')),120);
 if k='direct' then
 other:=(args->>'userId')::uuid;
 if other=actor or not public.cms_chat_active(other) then raise exception 'chat_forbidden'; end if;
 perform public.cms_chat_sync(other);
 if not admin and not exists(select 1 from public.cms_user_roles where user_id=other and role='super_admin') and (not ident.peer or not (select peer from public.cms_chat_identity where user_id=other)) then raise exception 'chat_forbidden'; end if;
 pair:=least(actor,other)::text||':'||greatest(actor,other)::text;
 insert into public.cms_chat_rooms(kind,creator,pair_key) values(k,actor,pair) on conflict(pair_key) do nothing returning id into rid;
 if rid is null then select id into rid from public.cms_chat_rooms where pair_key=pair; end if;
 members:=array[actor,other];
 elsif k='task' then
 select * into task from public.cms_tasks where id=args->>'taskId';
 if not found or (not admin and task.user_id<>actor) then raise exception 'chat_forbidden'; end if;
 if not public.cms_chat_active(task.user_id) and not admin then raise exception 'chat_forbidden'; end if;
 perform public.cms_chat_sync(task.user_id);
 for uid in select user_id from public.cms_user_roles where role='super_admin' loop perform public.cms_chat_sync(uid); end loop;
 insert into public.cms_chat_rooms(kind,title,creator,task_id,task_owner) values(k,left(task.task_type,120),actor,task.id,task.user_id) on conflict(task_id,task_owner) do nothing returning id into rid;
 if rid is null then select id into rid from public.cms_chat_rooms where task_id=task.id and task_owner=task.user_id; end if;
 select array_agg(user_id) into members from (select task.user_id as user_id union select user_id from public.cms_user_roles where role='super_admin') s;
 elsif k in ('group','announcement') then
 if k='group' and not (admin or (ident.groups and ident.create_groups and ident.peer)) or k='announcement' and not admin then raise exception 'chat_forbidden'; end if;
 if txt='' then raise exception 'chat_invalid'; end if;
 if jsonb_typeof(args->'members')<>'array' then raise exception 'chat_invalid'; end if;
 select array_agg(distinct u) into members from (select actor as u union select value::uuid from jsonb_array_elements_text(args->'members')) s;
 if cardinality(members)<2 or cardinality(members)>200 then raise exception 'chat_invalid'; end if;
 foreach uid in array members loop
 if not public.cms_chat_active(uid) then raise exception 'chat_forbidden'; end if;
 perform public.cms_chat_sync(uid);
 if k='group' and not exists(select 1 from public.cms_chat_identity where user_id=uid and (role='super_admin' or (groups and peer))) then raise exception 'chat_forbidden'; end if;
 end loop;
 insert into public.cms_chat_rooms(kind,title,creator) values(k,txt,actor) returning id into rid;
 end if;
 foreach uid in array members loop
 if exists(select 1 from public.cms_chat_identity where user_id=uid) then
 insert into public.cms_chat_participants(room_id,user_id) values(rid,uid) on conflict do nothing;
 end if;
 end loop;
 perform public.cms_chat_touch(rid);
 return jsonb_build_object('roomId',rid);
 end if;
 if op='purge_list' then select coalesce(jsonb_agg(id),'[]') into answer from public.cms_chat_attachments where state='purge'; return answer; end if;
 if op='purged' then
 if not admin then raise exception 'chat_forbidden'; end if;
 update public.cms_chat_attachments set state='removed' where id=(args->>'id')::uuid and state='purge';return '{"ok":true}';
 end if;
 if op='decide' then
 select * into req from public.cms_chat_deletion_requests where id=(args->>'requestId')::uuid for update;
 if not admin or not found or req.state<>'pending' then raise exception 'chat_forbidden'; end if;
 select room_id into rid from public.cms_chat_messages where id=req.message_id;
 else rid:=(args->>'roomId')::uuid;
 end if;
 select * into room from public.cms_chat_rooms where id=rid;
 if not found then raise exception 'chat_missing'; end if;
 select * into part from public.cms_chat_participants where room_id=rid and user_id=actor and left_at is null;
 is_part:=found;
 if not admin and not is_part then raise exception 'chat_forbidden'; end if;
 if op='join' then
 if not admin or is_part or room.archived then raise exception 'chat_forbidden'; end if;
 perform 1 from public.cms_chat_rooms where id=rid for update;
 insert into public.cms_chat_participants(room_id,user_id) values(rid,actor) on conflict(room_id,user_id) do update set left_at=null,joined_at=now();
 insert into public.cms_chat_messages(nonce,room_id,sender,sender_name,body,system) values(gen_random_uuid(),rid,actor,ident.name,'Super Admin joined this conversation.',true);
 insert into public.cms_chat_audit(actor,event,room_id) values(actor,'join',rid);
 perform public.cms_chat_touch(rid);return '{"ok":true}';
 end if;
 if op='messages' then
 cutoff:=coalesce((args->>'before')::bigint,9223372036854775807);
 select coalesce(jsonb_agg(to_jsonb(d) order by d.id),'[]') into answer from (
 select m.id,m.nonce,m.sender,m.sender_name,m.body,m.reply_to,m.created_at,m.deleted_at,m.system,
 case when a.state='ready' and m.deleted_at is null then jsonb_build_object('id',a.id,'filename',a.filename,'mime',a.mime,'bytes',a.bytes) else null end as attachment,
 (select count(*) from public.cms_chat_participants p where p.room_id=rid and p.user_id<>m.sender and p.joined_after<m.id and p.left_at is null) as recipients,
 (select count(*) from public.cms_chat_participants p where p.room_id=rid and p.user_id<>m.sender and p.joined_after<m.id and p.left_at is null and p.delivered>=m.id) as delivered,
 (select count(*) from public.cms_chat_participants p where p.room_id=rid and p.user_id<>m.sender and p.joined_after<m.id and p.left_at is null and p.read_through>=m.id) as read
 from public.cms_chat_messages m left join public.cms_chat_attachments a on a.message_id=m.id
 where m.room_id=rid and m.id<cutoff and (admin or m.id>part.joined_after)
 and (coalesce(args->>'query','')='' or (m.deleted_at is null and strpos(lower(m.body),lower(args->>'query'))>0))
 order by m.id desc limit 50) d;
 return answer;
 end if;
 if op='receipts' then
 mid:=(args->>'messageId')::bigint;
 if not exists(select 1 from public.cms_chat_messages where id=mid and room_id=rid and (admin or (sender=actor and id>part.joined_after))) then raise exception 'chat_forbidden'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('name',i.name,'delivered',p.delivered>=mid,'read',p.read_through>=mid)),'[]') into answer
 from public.cms_chat_participants p join public.cms_chat_identity i on i.user_id=p.user_id where p.room_id=rid and p.joined_after<mid and p.user_id<>(select sender from public.cms_chat_messages where id=mid) and p.left_at is null;
 return answer;
 end if;
 if op='ack' then
 if not is_part then raise exception 'chat_forbidden'; end if;
 mid:=(args->>'messageId')::bigint;
 if not exists(select 1 from public.cms_chat_messages where id=mid and room_id=rid and id>part.joined_after) then raise exception 'chat_invalid'; end if;
 update public.cms_chat_participants set delivered=greatest(delivered,mid),read_through=case when coalesce((args->>'read')::boolean,false) then greatest(read_through,mid) else read_through end where room_id=rid and user_id=actor
 and (delivered<mid or (coalesce((args->>'read')::boolean,false) and read_through<mid));
 if found then perform public.cms_chat_touch(rid); end if;return '{"ok":true}';
 end if;
 if op='mute' then
 if not is_part then raise exception 'chat_forbidden'; end if;
 update public.cms_chat_participants set muted=(args->>'muted')::boolean where room_id=rid and user_id=actor;return '{"ok":true}';
 end if;
 if op='download' then
 select a.* into att from public.cms_chat_attachments a join public.cms_chat_messages m on m.id=a.message_id where a.id=(args->>'id')::uuid and a.room_id=rid and a.state='ready' and m.deleted_at is null and (admin or m.id>part.joined_after);
 if not found then raise exception 'chat_missing'; end if;
 return jsonb_build_object('id',att.id,'filename',att.filename,'mime',att.mime);
 end if;
 if op='request_delete' then
 mid:=(args->>'messageId')::bigint;txt:=btrim(coalesce(args->>'reason',''));
 if char_length(txt) not between 1 and 1000 or not exists(select 1 from public.cms_chat_messages where id=mid and room_id=rid and sender=actor and deleted_at is null and not system) then raise exception 'chat_invalid'; end if;
 insert into public.cms_chat_deletion_requests(message_id,requester,reason) values(mid,actor,txt) on conflict(message_id) where state='pending' do nothing;
 perform public.cms_chat_touch(rid);return '{"ok":true}';
 end if;
 if op in ('decide','delete') then
 if not admin then raise exception 'chat_forbidden'; end if;
 mid:=case when op='decide' then req.message_id else (args->>'messageId')::bigint end;
 txt:=btrim(coalesce(args->>'reason',''));
 if char_length(txt) not between 1 and 1000 then raise exception 'chat_invalid'; end if;
 if op='decide' and not coalesce((args->>'approve')::boolean,false) then
 update public.cms_chat_deletion_requests set state='rejected',decided_by=actor,decision_reason=txt,decided_at=now() where id=req.id;
 insert into public.cms_chat_audit(actor,event,room_id,message_id,detail) values(actor,'reject_deletion',rid,mid,txt);
 perform public.cms_chat_touch(rid);return '{"ok":true}';
 end if;
 update public.cms_chat_messages set body='',deleted_at=now(),deleted_by=actor where id=mid and room_id=rid and deleted_at is null and not system;
 if not found then raise exception 'chat_missing'; end if;
 update public.cms_chat_deletion_requests set state='approved',decided_by=actor,decision_reason=txt,decided_at=now() where message_id=mid and state='pending';
 update public.cms_chat_attachments set state='purge' where message_id=mid and state='ready' returning id into new_id;
 insert into public.cms_chat_audit(actor,event,room_id,message_id,detail) values(actor,'delete_message',rid,mid,txt);
 perform public.cms_chat_touch(rid);return jsonb_build_object('ok',true,'purge',new_id);
 end if;
 if op='archive' then
 if not admin then raise exception 'chat_forbidden'; end if;
 update public.cms_chat_rooms set archived=(args->>'archived')::boolean where id=rid;
 insert into public.cms_chat_audit(actor,event,room_id) values(actor,'archive_change',rid);
 perform public.cms_chat_touch(rid);return '{"ok":true}';
 end if;
 if op not in ('send','reserve','cancel_attachment') then raise exception 'chat_invalid'; end if;
 if not is_part or room.archived or (room.kind='announcement' and not admin) then raise exception 'chat_forbidden'; end if;
 if room.kind='task' and not exists(select 1 from public.cms_tasks where id=room.task_id and user_id=room.task_owner) then raise exception 'chat_task_closed'; end if;
 if not admin and room.kind in ('direct','group') and exists(select 1 from public.cms_chat_participants p join public.cms_chat_identity i on i.user_id=p.user_id where p.room_id=rid and p.left_at is null and i.role<>'super_admin' and (not i.peer or (room.kind='group' and not i.groups) or not public.cms_chat_active(p.user_id))) then
 if room.kind='group' or not exists(select 1 from public.cms_chat_participants p join public.cms_chat_identity i on i.user_id=p.user_id where p.room_id=rid and p.left_at is null and i.role='super_admin') then raise exception 'chat_forbidden'; end if;
 end if;
 perform 1 from public.cms_chat_rooms where id=rid and not archived for update;
 if not found then raise exception 'chat_forbidden'; end if;
 nonce:=(args->>'nonce')::uuid;
 if nonce is null then raise exception 'chat_invalid'; end if;
 select * into msg from public.cms_chat_messages where cms_chat_messages.nonce=nonce;
 if found then
 if msg.sender<>actor or msg.room_id<>rid then raise exception 'chat_invalid'; end if;
 return jsonb_build_object('id',msg.id,'existing',true);
 end if;
 if op='reserve' then
 bytes_count:=(args->>'bytes')::integer;
 if bytes_count not between 1 and 8388608 or char_length(coalesce(args->>'filename','')) not between 1 and 180 or coalesce(args->>'checksum','') !~ '^[0-9a-f]{64}$' then raise exception 'chat_invalid'; end if;
 select quota_mb into quota from public.cms_chat_settings where singleton for update;
 select * into att from public.cms_chat_attachments where id=nonce for update;
 if found then
 if att.owner<>actor or att.room_id<>rid or att.checksum<>args->>'checksum' or att.bytes<>bytes_count or att.filename<>args->>'filename' or att.state<>'reserved' then raise exception 'chat_invalid'; end if;
 return '{"reserved":true}';
 end if;
 select coalesce(sum(bytes),0) into used from public.cms_chat_attachments where state<>'removed';
 if used+bytes_count>quota::bigint*1000000 then raise exception 'chat_quota'; end if;
 insert into public.cms_chat_attachments(id,room_id,owner,filename,mime,bytes,checksum) values(nonce,rid,actor,args->>'filename',left(coalesce(args->>'mime','application/octet-stream'),100),bytes_count,args->>'checksum');
 return '{"reserved":true}';
 end if;
 if op='cancel_attachment' then
 update public.cms_chat_attachments set state='purge' where id=nonce and room_id=rid and owner=actor and state='reserved' and message_id is null returning id into new_id;
 return jsonb_build_object('purge',new_id);
 end if;
 txt:=coalesce(args->>'body','');mid:=(args->>'replyTo')::bigint;
 if char_length(txt)>5000 or (mid is not null and not exists(select 1 from public.cms_chat_messages where id=mid and room_id=rid and id>part.joined_after)) then raise exception 'chat_invalid'; end if;
 if coalesce((args->>'hasAttachment')::boolean,false) then
 select * into att from public.cms_chat_attachments where id=nonce and room_id=rid and owner=actor and state='reserved' for update;
 if not found then raise exception 'chat_invalid'; end if;
 elsif btrim(txt)='' then raise exception 'chat_invalid';
 end if;
 insert into public.cms_chat_messages(nonce,room_id,sender,sender_name,body,reply_to) values(nonce,rid,actor,ident.name,txt,mid) returning id into cursor_id;
 if coalesce((args->>'hasAttachment')::boolean,false) then update public.cms_chat_attachments set message_id=cursor_id,state='ready' where id=nonce; end if;
 perform public.cms_chat_touch(rid);
 return jsonb_build_object('id',cursor_id,'existing',false);
end $$;
revoke all on function public.cms_chat_active(uuid),public.cms_chat_sync(uuid),public.cms_chat_touch(uuid),public.cms_chat_rpc(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.cms_chat_active(uuid),public.cms_chat_sync(uuid),public.cms_chat_touch(uuid),public.cms_chat_rpc(uuid,text,jsonb) to service_role;

