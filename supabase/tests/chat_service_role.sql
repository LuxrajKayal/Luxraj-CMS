-- Manual database regression, run by an authorized migration operator.
-- All writes roll back; no real conversations are retained.
-- IMPORTANT: test under the same database role as the Edge Function.
begin;
select set_config('chat.test_admin',(select user_id::text from public.cms_user_roles where role='super_admin' limit 1),true) is not null as admin_available;
select set_config('chat.test_a',(select user_id::text from public.cms_members where not disabled order by user_id limit 1),true) is not null as member_available;
select set_config('chat.test_b',(select user_id::text from public.cms_members where not disabled order by user_id offset 1 limit 1),true) is not null as second_member_available;
set local role service_role;
do $$
declare s uuid:=current_setting('chat.test_admin')::uuid; a uuid:=current_setting('chat.test_a')::uuid; b uuid:=current_setting('chat.test_b')::uuid; r uuid; m bigint; n uuid:=gen_random_uuid(); j jsonb; denied boolean:=false;
begin
 if current_user<>'service_role' or s is null or a is null or b is null then raise exception 'test requires admin and two active members';end if;
 if has_table_privilege(current_user,'auth.users','select') then raise exception 'unexpected access to auth.users';end if;
 if not (public.cms_chat_rpc(s,'access')->>'admin')::boolean then raise exception 'admin access failed';end if;
 perform public.cms_chat_rpc(s,'badge');
 perform public.cms_chat_rpc(s,'save_permissions',jsonb_build_object('userId',a,'enabled',true,'peer',true,'groups',true,'createGroups',true));
 perform public.cms_chat_rpc(s,'save_permissions',jsonb_build_object('userId',b,'enabled',true,'peer',true,'groups',true,'createGroups',false));
 perform public.cms_chat_rpc(a,'acknowledge');perform public.cms_chat_rpc(b,'acknowledge');
 r:=(public.cms_chat_rpc(a,'direct',jsonb_build_object('userId',b))->>'roomId')::uuid;
 m:=(public.cms_chat_rpc(a,'send',jsonb_build_object('roomId',r,'nonce',n,'body','role regression test'))->>'id')::bigint;
 if not (public.cms_chat_rpc(a,'send',jsonb_build_object('roomId',r,'nonce',n,'body','role regression test'))->>'existing')::boolean then raise exception 'duplicate retry';end if;
 if not exists(select 1 from jsonb_array_elements(public.cms_chat_rpc(b,'messages',jsonb_build_object('roomId',r))) x where (x->>'id')::bigint=m) then raise exception 'message not visible';end if;
 j:=public.cms_chat_rpc(b,'badge');perform public.cms_chat_rpc(b,'deliver_batch',jsonb_build_object('items',j->'deliveries'));
 perform public.cms_chat_rpc(b,'ack',jsonb_build_object('roomId',r,'messageId',m,'read',true));
 if not exists(select 1 from public.cms_chat_recipients where message_id=m and user_id=b and delivered_at is not null and read_at is not null) then raise exception 'receipt not recorded';end if;
 perform public.cms_chat_rpc(s,'save_permissions',jsonb_build_object('userId',a,'enabled',false,'peer',true,'groups',true,'createGroups',false));
 begin perform public.cms_chat_rpc(a,'access');exception when others then if sqlerrm='chat_forbidden' then denied:=true;else raise;end if;end;
 if not denied or public.cms_chat_active(gen_random_uuid()) then raise exception 'access restriction failed';end if;
 if has_function_privilege('authenticated','public.cms_chat_rpc(uuid,text,jsonb)','execute') or has_function_privilege('anon','public.cms_chat_active(uuid)','execute') then raise exception 'public access expanded';end if;
end $$;
select current_user as execution_role,'PASS' as result;
rollback;
