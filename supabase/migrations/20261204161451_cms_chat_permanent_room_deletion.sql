-- Permanent deletion is transactional; object deletion uses a durable private queue.
create table public.cms_chat_room_purge (
 id uuid primary key, room_id uuid not null, bytes integer not null check(bytes between 1 and 8388608),
 not_before timestamptz not null default now()
);
alter table public.cms_chat_room_purge enable row level security;
revoke all on public.cms_chat_room_purge from public,anon,authenticated;
grant all on public.cms_chat_room_purge to service_role;
create index cms_chat_room_purge_due on public.cms_chat_room_purge(not_before);
create index cms_chat_room_purge_room on public.cms_chat_room_purge(room_id);
create function public.cms_chat_delete_room(actor uuid, target uuid, reason text, confirmed boolean)
returns jsonb language plpgsql set search_path='' as $$
declare r public.cms_chat_rooms; message_count bigint; attachment_count bigint; pending_count bigint; ids jsonb;
begin
 if not public.cms_chat_active(actor) or not exists(select 1 from public.cms_user_roles where user_id=actor and role='super_admin') then raise exception 'chat_forbidden';end if;
 if confirmed is distinct from true or char_length(btrim(coalesce(reason,''))) not between 1 and 1000 or target is null then raise exception 'chat_invalid';end if;
 select * into r from public.cms_chat_rooms where id=target for update;
 if not found then
  if not exists(select 1 from public.cms_chat_audit where room_id=target and event='delete_room') then raise exception 'chat_missing';end if;
  select count(*),coalesce(jsonb_agg(id) filter(where not_before<=now()),'[]') into pending_count,ids from public.cms_chat_room_purge where room_id=target;
  return jsonb_build_object('ok',true,'alreadyDeleted',true,'pending',pending_count,'purgeIds',ids);
 end if;
 select count(*) into message_count from public.cms_chat_messages where room_id=target;
 -- Reserved uploads may still be in flight. Delay their final object cleanup until the edge request has expired.
 insert into public.cms_chat_room_purge(id,room_id,bytes,not_before)
 select id,target,bytes,case when state='reserved' then now()+interval '15 minutes' else now() end
 from public.cms_chat_attachments where room_id=target and state<>'removed';
 get diagnostics attachment_count=row_count;
 -- Notify every participant before removing memberships, in the same transaction.
 perform public.cms_chat_touch(target);
 delete from public.cms_chat_deletion_requests where message_id in (select id from public.cms_chat_messages where room_id=target);
 delete from public.cms_chat_recipients where message_id in (select id from public.cms_chat_messages where room_id=target);
 delete from public.cms_chat_attachments where room_id=target;
 delete from public.cms_chat_messages where room_id=target;
 delete from public.cms_chat_typing where room_id=target;
 delete from public.cms_chat_participants where room_id=target;
 delete from public.cms_chat_audit where room_id=target;
 insert into public.cms_chat_audit(actor,event,room_id,detail)
 values(actor,'delete_room',target,r.kind||' · '||message_count||' messages · '||attachment_count||' attachments · Reason: '||btrim(reason));
 delete from public.cms_chat_rooms where id=target;
 select count(*),coalesce(jsonb_agg(id) filter(where not_before<=now()),'[]') into pending_count,ids from public.cms_chat_room_purge where room_id=target;
 return jsonb_build_object('ok',true,'alreadyDeleted',false,'pending',pending_count,'purgeIds',ids);
end $$;
revoke all on function public.cms_chat_delete_room(uuid,uuid,text,boolean) from public,anon,authenticated;
grant execute on function public.cms_chat_delete_room(uuid,uuid,text,boolean) to service_role;
CREATE OR REPLACE FUNCTION public.cms_chat_rpc(actor uuid, op text, args jsonb DEFAULT '{}'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
 admin boolean; ident public.cms_chat_identity; room public.cms_chat_rooms; part public.cms_chat_participants; msg public.cms_chat_messages;
 att public.cms_chat_attachments; req public.cms_chat_deletion_requests; task public.cms_tasks;
 rid uuid; uid uuid; other uuid; v_nonce uuid; mid bigint; cursor_id bigint; cutoff bigint; txt text; k text; pair text;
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
 used:=used+(select coalesce(sum(bytes),0) from public.cms_chat_room_purge);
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
 if op='push_enabled' then
 return jsonb_build_object('subscribed',exists(select 1 from public.cms_chat_push where user_id=actor and endpoint=args->>'endpoint'));
 end if;
 if op='badge' then
 select count(*) into used from public.cms_chat_messages m join public.cms_chat_participants p on p.room_id=m.room_id
 where p.user_id=actor and p.left_at is null and public.cms_chat_room_access(actor,p.room_id) and m.id>greatest(p.read_through,p.joined_after) and m.sender<>actor and m.deleted_at is null;
 return jsonb_build_object('unread',used,'audibleUnread',(select count(*) from public.cms_chat_messages m join public.cms_chat_participants p on p.room_id=m.room_id where p.user_id=actor and p.left_at is null and not p.muted and public.cms_chat_room_access(actor,p.room_id) and m.id>greatest(p.read_through,p.joined_after) and m.sender<>actor and m.deleted_at is null),'deliveries',(select coalesce(jsonb_agg(jsonb_build_object('roomId',d.room_id,'messageId',d.mid)),'[]') from (select p.room_id,max(m.id) as mid from public.cms_chat_participants p join public.cms_chat_messages m on m.room_id=p.room_id and m.id>greatest(p.delivered,p.joined_after) where p.user_id=actor and p.left_at is null and public.cms_chat_room_access(actor,p.room_id) and m.sender<>actor and m.deleted_at is null group by p.room_id limit 100) d));
 end if;
 if op='deliver_batch' then
 if jsonb_typeof(args->'items')<>'array' or jsonb_array_length(args->'items')>100 then raise exception 'chat_invalid'; end if;
 for answer in select value from jsonb_array_elements(args->'items') loop
 rid:=(answer->>'roomId')::uuid;mid:=(answer->>'messageId')::bigint;
 update public.cms_chat_participants p set delivered=greatest(p.delivered,mid) where p.room_id=rid and p.user_id=actor and p.left_at is null and p.delivered<mid
 and public.cms_chat_room_access(actor,rid) and exists(select 1 from public.cms_chat_messages m where m.id=mid and m.room_id=rid and m.id>p.joined_after and m.sender<>actor);
 if found then
 update public.cms_chat_recipients c set delivered_at=coalesce(delivered_at,now()) from public.cms_chat_messages m where c.message_id=m.id and m.room_id=rid and c.user_id=actor and m.id<=mid and c.delivered_at is null;
 perform public.cms_chat_touch(rid);end if;
 end loop;
 return '{"ok":true}';
 end if;
 if op='search' then
 if coalesce((args->>'all')::boolean,false) and not admin then raise exception 'chat_forbidden';end if;
 txt:=btrim(coalesce(args->>'query',''));if char_length(txt) not between 2 and 120 then return '[]';end if;
 select coalesce(jsonb_agg(to_jsonb(d)),'[]') into answer from (
 select m.id,m.room_id,m.body,m.sender_name,m.created_at,r.title,r.kind from public.cms_chat_messages m join public.cms_chat_rooms r on r.id=m.room_id
 left join public.cms_chat_participants p on p.room_id=m.room_id and p.user_id=actor and p.left_at is null
 where public.cms_chat_room_access(actor,r.id) and (p.user_id is not null and m.id>p.joined_after or (admin and coalesce((args->>'all')::boolean,false)))
 and m.deleted_at is null and strpos(lower(m.body),lower(txt))>0 order by m.id desc limit 50) d;
 return answer;
 end if;
 if op='rooms' then
 if coalesce((args->>'all')::boolean,false) and not admin then raise exception 'chat_forbidden'; end if;
 select coalesce(jsonb_agg(to_jsonb(d)),'[]') into answer from (
 select r.id,r.kind,r.title,r.task_id,r.archived,r.creator, public.cms_chat_can_send(actor,r.id) as can_send, p.user_id is not null as participating,coalesce(p.muted,false) as muted,
 coalesce(last.body,'') as last_body,last.created_at as last_at,
 (select count(*) from public.cms_chat_messages m where p.user_id is not null and m.room_id=r.id and m.id>greatest(p.read_through,p.joined_after) and m.sender<>actor and m.deleted_at is null) as unread,
 (select coalesce(jsonb_agg(jsonb_build_object('id',i.user_id,'name',i.name,'role',i.role,'picture',i.picture,'previous_picture',i.previous_picture,'online',coalesce(i.last_seen>now()-interval '75 seconds',false) and public.cms_chat_active(i.user_id),'active',public.cms_chat_active(i.user_id)) order by i.name),'[]') from public.cms_chat_participants x join public.cms_chat_identity i on i.user_id=x.user_id where x.room_id=r.id and x.left_at is null) as people
 from public.cms_chat_rooms r left join public.cms_chat_participants p on p.room_id=r.id and p.user_id=actor and p.left_at is null
 left join lateral(select m.body,m.created_at from public.cms_chat_messages m where m.room_id=r.id and m.deleted_at is null and (admin or m.id>p.joined_after) order by m.id desc limit 1) last on true
 where public.cms_chat_room_access(actor,r.id) and (p.user_id is not null or (admin and coalesce((args->>'all')::boolean,false)))
 and (args->>'roomId' is null or r.id=(args->>'roomId')::uuid)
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
 new_id:=coalesce((args->>'requestId')::uuid,gen_random_uuid());
 insert into public.cms_chat_rooms(id,kind,title,creator) values(new_id,k,txt,actor) on conflict(id) do nothing returning id into rid;
 if rid is null then
 if not exists(select 1 from public.cms_chat_rooms where id=new_id and creator=actor and kind=k and title=txt) then raise exception 'chat_invalid';end if;
 return jsonb_build_object('roomId',new_id);
 end if;
 end if;
 foreach uid in array members loop
 if exists(select 1 from public.cms_chat_identity where user_id=uid) then
 insert into public.cms_chat_participants(room_id,user_id) values(rid,uid) on conflict do nothing;
 end if;
 end loop;
 perform public.cms_chat_touch(rid);
 return jsonb_build_object('roomId',rid);
 end if;
 if op='expire_reservations' then
 if not admin then raise exception 'chat_forbidden'; end if;
 update public.cms_chat_attachments set state='purge' where state='reserved' and created_at<now()-interval '1 day';
 return '{"ok":true}';
 end if;
 if op='purge_list' then select coalesce(jsonb_agg(id),'[]') into answer from public.cms_chat_attachments where state='purge'; return answer; end if;
 if op='delete_room' then return public.cms_chat_delete_room(actor,(args->>'roomId')::uuid,args->>'reason',coalesce((args->>'confirmed')::boolean,false)); end if;
 if op='purged' then
 if not admin then raise exception 'chat_forbidden'; end if;
 update public.cms_chat_attachments set state='removed' where id=(args->>'id')::uuid and state='purge';return '{"ok":true}';
 end if;
 if op='decide' then
 select * into req from public.cms_chat_deletion_requests where id=(args->>'requestId')::uuid;
 if not admin or not found or req.state<>'pending' then raise exception 'chat_forbidden'; end if;
 select room_id into rid from public.cms_chat_messages where id=req.message_id;
 else rid:=(args->>'roomId')::uuid;
 end if;
 if op in ('join','group_members','typing','ack','mute','request_delete','decide','delete','archive','send','reserve','cancel_attachment') then
 select * into room from public.cms_chat_rooms where id=rid for update;
 else select * into room from public.cms_chat_rooms where id=rid; end if;
 if not found then raise exception 'chat_missing'; end if;
 if op='decide' then
 select * into req from public.cms_chat_deletion_requests where id=(args->>'requestId')::uuid for update;
 if not found or req.state<>'pending' then raise exception 'chat_forbidden'; end if;
 end if;
 select * into part from public.cms_chat_participants where room_id=rid and user_id=actor and left_at is null;
 is_part:=found;
 if not public.cms_chat_room_access(actor,rid) then raise exception 'chat_forbidden'; end if;
 if op='join' then
 if not admin or is_part or room.archived then raise exception 'chat_forbidden'; end if;
 perform 1 from public.cms_chat_rooms where id=rid for update;
 insert into public.cms_chat_participants(room_id,user_id) values(rid,actor) on conflict(room_id,user_id) do update set left_at=null,joined_at=now();
 insert into public.cms_chat_messages(nonce,room_id,sender,sender_name,body,system) values(gen_random_uuid(),rid,actor,ident.name,'Super Admin joined this conversation.',true);
 insert into public.cms_chat_audit(actor,event,room_id) values(actor,'join',rid);
 perform public.cms_chat_touch(rid);return '{"ok":true}';
 end if;
 if op='group_members' then
 if room.kind<>'group' or not (admin or (is_part and room.creator=actor and ident.create_groups and ident.groups)) or room.archived then raise exception 'chat_forbidden'; end if;
 perform 1 from public.cms_chat_rooms where id=rid for update;
 uid:=(args->>'userId')::uuid;
 if uid=actor or uid=room.creator then raise exception 'chat_invalid'; end if;
 if coalesce((args->>'remove')::boolean,false) then
 update public.cms_chat_participants set left_at=now() where room_id=rid and user_id=uid and left_at is null;
 if not found then raise exception 'chat_missing'; end if;
 txt:='Removed '||coalesce((select name from public.cms_chat_identity where user_id=uid),'Member');
 else
 if not public.cms_chat_active(uid) then raise exception 'chat_forbidden'; end if;
 perform public.cms_chat_sync(uid);
 if not exists(select 1 from public.cms_chat_identity where user_id=uid and (role='super_admin' or (groups and peer))) then raise exception 'chat_forbidden'; end if;
 if (select count(*) from public.cms_chat_participants where room_id=rid and left_at is null)>=200 then raise exception 'chat_invalid'; end if;
 select coalesce(max(id),0) into cutoff from public.cms_chat_messages where room_id=rid;
 insert into public.cms_chat_participants(room_id,user_id,joined_after) values(rid,uid,cutoff)
 on conflict(room_id,user_id) do update set left_at=null,joined_at=now(),joined_after=cutoff,delivered=cutoff,read_through=cutoff where cms_chat_participants.left_at is not null;
 if not found then raise exception 'chat_invalid'; end if;
 txt:='Added '||coalesce((select name from public.cms_chat_identity where user_id=uid),'Member');
 end if;
 insert into public.cms_chat_messages(nonce,room_id,sender,sender_name,body,system) values(gen_random_uuid(),rid,actor,ident.name,txt,true);
 insert into public.cms_chat_audit(actor,event,room_id,detail) values(actor,'group_members',rid,txt);
 insert into public.cms_chat_signal(user_id) values(uid) on conflict(user_id) do update set revision=cms_chat_signal.revision+1;
 perform public.cms_chat_touch(rid);return '{"ok":true}';
 end if;
 if op='typing' then
 if not public.cms_chat_can_send(actor,rid) then raise exception 'chat_forbidden'; end if;
 insert into public.cms_chat_typing(room_id,user_id,expires_at) values(rid,actor,now()+interval '7 seconds') on conflict(room_id,user_id) do update set expires_at=excluded.expires_at where cms_chat_typing.expires_at<now()+interval '4 seconds';
 if found then perform public.cms_chat_touch(rid); end if;return '{"ok":true}';
 end if;
 if op='typing_list' then
 select coalesce(jsonb_agg(i.name),'[]') into answer from public.cms_chat_typing t join public.cms_chat_identity i on i.user_id=t.user_id join public.cms_chat_participants p on p.room_id=t.room_id and p.user_id=t.user_id where t.room_id=rid and t.user_id<>actor and t.expires_at>now() and p.left_at is null and public.cms_chat_room_access(t.user_id,rid);
 return answer;
 end if;
 if op='messages' then
 cutoff:=coalesce((args->>'before')::bigint,9223372036854775807);
 select coalesce(jsonb_agg(to_jsonb(d) order by d.id),'[]') into answer from (
 select m.id,m.nonce,m.sender,m.sender_name,m.body,m.reply_to,m.created_at,m.deleted_at,m.system,
 case when a.state='ready' and m.deleted_at is null then jsonb_build_object('id',a.id,'filename',a.filename,'mime',a.mime,'bytes',a.bytes) else null end as attachment,
 (select count(*) from public.cms_chat_recipients p where p.message_id=m.id) as recipients,
 (select count(*) from public.cms_chat_recipients p where p.message_id=m.id and p.delivered_at is not null) as delivered,
 (select count(*) from public.cms_chat_recipients p where p.message_id=m.id and p.read_at is not null) as read
 from public.cms_chat_messages m left join public.cms_chat_attachments a on a.message_id=m.id
 where m.room_id=rid and m.id<cutoff and (admin or m.id>part.joined_after)
 and (coalesce(args->>'query','')='' or (m.deleted_at is null and strpos(lower(m.body),lower(args->>'query'))>0))
 order by m.id desc limit least(250,greatest(1,coalesce((args->>'limit')::integer,50)))) d;
 return answer;
 end if;
 if op='receipts' then
 mid:=(args->>'messageId')::bigint;
 if not exists(select 1 from public.cms_chat_messages where id=mid and room_id=rid and (admin or (sender=actor and id>part.joined_after))) then raise exception 'chat_forbidden'; end if;
 select coalesce(jsonb_agg(jsonb_build_object('name',i.name,'delivered',p.delivered_at is not null,'read',p.read_at is not null)),'[]') into answer
 from public.cms_chat_recipients p join public.cms_chat_identity i on i.user_id=p.user_id where p.message_id=mid;
 return answer;
 end if;
 if op='ack' then
 if not is_part then raise exception 'chat_forbidden'; end if;
 mid:=(args->>'messageId')::bigint;
 if not exists(select 1 from public.cms_chat_messages where id=mid and room_id=rid and id>part.joined_after) then raise exception 'chat_invalid'; end if;
 update public.cms_chat_participants set delivered=greatest(delivered,mid),read_through=case when coalesce((args->>'read')::boolean,false) then greatest(read_through,mid) else read_through end where room_id=rid and user_id=actor
 and (delivered<mid or (coalesce((args->>'read')::boolean,false) and read_through<mid));
 if found then
 update public.cms_chat_recipients c set delivered_at=coalesce(delivered_at,now()),read_at=case when coalesce((args->>'read')::boolean,false) then coalesce(read_at,now()) else read_at end
 from public.cms_chat_messages m where c.message_id=m.id and m.room_id=rid and c.user_id=actor and m.id<=mid and (c.delivered_at is null or (coalesce((args->>'read')::boolean,false) and c.read_at is null));
 perform public.cms_chat_touch(rid); end if;return '{"ok":true}';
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
 if op='my_requests' then
 select coalesce(jsonb_agg(to_jsonb(d)),'[]') into answer from (select id,message_id,reason,state,decision_reason,created_at from public.cms_chat_deletion_requests where requester=actor and message_id in (select id from public.cms_chat_messages where room_id=rid) order by created_at desc limit 100) d;
 return answer;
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
 if not public.cms_chat_can_send(actor,rid) then raise exception 'chat_forbidden'; end if;
 perform 1 from public.cms_chat_rooms where id=rid and not archived for update;
 if not found then raise exception 'chat_forbidden'; end if;
 v_nonce:=(args->>'nonce')::uuid;
 if v_nonce is null or exists(select 1 from public.cms_chat_room_purge where id=v_nonce) then raise exception 'chat_invalid'; end if;
 select * into msg from public.cms_chat_messages where cms_chat_messages.nonce=v_nonce;
 if found then
 if msg.sender<>actor or msg.room_id<>rid then raise exception 'chat_invalid'; end if;
 return jsonb_build_object('id',msg.id,'existing',true);
 end if;
 if op='reserve' then
 bytes_count:=(args->>'bytes')::integer;
 if bytes_count not between 1 and 8388608 or char_length(coalesce(args->>'filename','')) not between 1 and 180 or coalesce(args->>'checksum','') !~ '^[0-9a-f]{64}$' then raise exception 'chat_invalid'; end if;
 select quota_mb into quota from public.cms_chat_settings where singleton for update;
 select * into att from public.cms_chat_attachments where id=v_nonce for update;
 if found then
 if att.owner<>actor or att.room_id<>rid or att.checksum<>args->>'checksum' or att.bytes<>bytes_count or att.filename<>args->>'filename' or att.state<>'reserved' then raise exception 'chat_invalid'; end if;
 return '{"reserved":true}';
 end if;
 select coalesce(sum(bytes),0) into used from public.cms_chat_attachments where state<>'removed';
 used:=used+(select coalesce(sum(bytes),0) from public.cms_chat_room_purge);
 if used+bytes_count>quota::bigint*1000000 then raise exception 'chat_quota'; end if;
 insert into public.cms_chat_attachments(id,room_id,owner,filename,mime,bytes,checksum) values(v_nonce,rid,actor,args->>'filename',left(coalesce(args->>'mime','application/octet-stream'),100),bytes_count,args->>'checksum');
 return '{"reserved":true}';
 end if;
 if op='cancel_attachment' then
 update public.cms_chat_attachments set state='purge' where id=v_nonce and room_id=rid and owner=actor and state='reserved' and message_id is null returning id into new_id;
 return jsonb_build_object('purge',new_id);
 end if;
 if pg_database_size(current_database())>(select database_limit_mb::bigint*1000000 from public.cms_storage_policy where singleton) then raise exception 'chat_database_quota';end if;
 txt:=coalesce(args->>'body','');mid:=(args->>'replyTo')::bigint;
 if char_length(txt)>5000 or (mid is not null and not exists(select 1 from public.cms_chat_messages where id=mid and room_id=rid and id>part.joined_after)) then raise exception 'chat_invalid'; end if;
 if coalesce((args->>'hasAttachment')::boolean,false) then
 select * into att from public.cms_chat_attachments where id=v_nonce and room_id=rid and owner=actor and state='reserved' for update;
 if not found then raise exception 'chat_invalid'; end if;
 elsif btrim(txt)='' then raise exception 'chat_invalid';
 end if;
 insert into public.cms_chat_messages(nonce,room_id,sender,sender_name,body,reply_to) values(v_nonce,rid,actor,ident.name,txt,mid) returning id into cursor_id;
 if coalesce((args->>'hasAttachment')::boolean,false) then update public.cms_chat_attachments set message_id=cursor_id,state='ready' where id=v_nonce; end if;
 perform public.cms_chat_touch(rid);
 return jsonb_build_object('id',cursor_id,'existing',false);
end $function$
;
