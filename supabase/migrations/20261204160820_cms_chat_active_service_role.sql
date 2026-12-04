-- The Edge Function verifies the bearer token using Auth.getUser().
-- Both authoritative CMS account tables reference auth.users ON DELETE CASCADE.
-- Checking those tables is sufficient and avoids granting access to protected Auth records.
create or replace function public.cms_chat_active(u uuid)
returns boolean language sql stable set search_path='' as $$
 select (exists(select 1 from public.cms_user_roles where user_id=u and role='super_admin')
 or exists(select 1 from public.cms_members where user_id=u and not disabled))
 and coalesce((select enabled from public.cms_chat_identity where user_id=u),true)
$$;
revoke all on function public.cms_chat_active(uuid) from public,anon,authenticated;
grant execute on function public.cms_chat_active(uuid) to service_role;
