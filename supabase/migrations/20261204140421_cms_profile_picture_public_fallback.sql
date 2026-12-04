alter table public.cms_members add column previous_picture_url text, add column previous_picture_relative_path text;
create or replace function public.cms_capture_picture_path() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare base text;
begin
  if new.approved_picture_url is null then
    new.picture_relative_path := null;
    new.previous_picture_url := null;
    new.previous_picture_relative_path := null;
    return new;
  end if;
  select public_base into base from public.cms_profile_picture_location where singleton;
  new.picture_relative_path := case when base is not null and left(new.approved_picture_url, length(base)) = base
    then substring(new.approved_picture_url from length(base) + 1) else null end;
  if tg_op = 'UPDATE' then
    if old.approved_picture_url is distinct from new.approved_picture_url and old.approved_picture_url is not null
      and (new.picture_relative_path is null or new.picture_relative_path is distinct from old.picture_relative_path) then
      new.previous_picture_url := old.approved_picture_url;
      new.previous_picture_relative_path := old.picture_relative_path;
    end if;
  end if;
  return new;
end;
$$;

create or replace function public.cms_refresh_picture_urls() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.public_base is not null and new.public_base is distinct from old.public_base then
    update public.cms_members set approved_picture_url = new.public_base || picture_relative_path
      where picture_relative_path is not null and approved_picture_url is not null;
    update public.cms_members set previous_picture_url = new.public_base || previous_picture_relative_path
      where previous_picture_relative_path is not null and previous_picture_url is not null;
    update public.cms_members set approved_picture_url = approved_picture_url
      where picture_relative_path is null and left(approved_picture_url, length(new.public_base)) = new.public_base;
  end if;
  return new;
end;
$$;

-- Admin uploads must not replace an author's concurrently submitted picture.
create function public.cms_admin_save_picture(target uuid, file uuid, file_name text, content_type text, payload text, checksum text) returns uuid
language plpgsql security invoker set search_path = '' as $$
declare member public.cms_members;
begin
  select * into member from public.cms_members where user_id = target and not disabled for update;
  if not found then raise exception 'member_forbidden'; end if;
  if member.picture_state = 'pending' or member.picture_review is not null then raise exception 'picture_review_stale'; end if;
  return public.cms_save_member_file(target, null, file, file_name, content_type, payload, checksum);
end;
$$;
revoke all on function public.cms_admin_save_picture(uuid,uuid,text,text,text,text) from public, anon, authenticated;
grant execute on function public.cms_admin_save_picture(uuid,uuid,text,text,text,text) to service_role;
