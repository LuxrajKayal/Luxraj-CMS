-- Keep the absolute URL as a compatibility cache; store the relative asset path separately.
alter table public.cms_profile_picture_location add column public_base text;
alter table public.cms_members add column picture_relative_path text;

-- Existing static sites may publish the repository's site/ directory or its root.
update public.cms_profile_picture_location
set public_base = left(public_prefix, length(public_prefix) - length(regexp_replace(folder, '^site/', '') || '/'))
where right(public_prefix, length(regexp_replace(folder, '^site/', '') || '/')) = regexp_replace(folder, '^site/', '') || '/'
and length(public_prefix) > length(regexp_replace(folder, '^site/', '') || '/');

update public.cms_members m
set picture_relative_path = substring(m.approved_picture_url from length(l.public_base) + 1)
from public.cms_profile_picture_location l
where l.singleton and l.public_base is not null
  and left(m.approved_picture_url, length(l.public_base)) = l.public_base;

create function public.cms_capture_picture_path() returns trigger
language plpgsql security invoker set search_path = '' as $$
declare base text;
begin
  if new.approved_picture_url is null then
    new.picture_relative_path := null;
    return new;
  end if;
  select public_base into base from public.cms_profile_picture_location where singleton;
  new.picture_relative_path := case when base is not null and left(new.approved_picture_url, length(base)) = base
    then substring(new.approved_picture_url from length(base) + 1) else null end;
  return new;
end;
$$;
create trigger cms_capture_picture_path before insert or update of approved_picture_url on public.cms_members
for each row execute function public.cms_capture_picture_path();

create function public.cms_guard_picture_location() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.public_prefix !~ '^https://[^/?#]+/[^?#]*$'
    or new.public_prefix ~* '\.(webp|png|jpe?g|gif|avif|svg|ico|bmp)(/|$)'
    or right(new.public_prefix, 1) <> '/' then
    raise exception 'invalid_public_prefix';
  end if;
  if new.public_base is not null and (new.public_base !~ '^https://[^/?#]+/[^?#]*$'
    or right(new.public_base, 1) <> '/'
    or left(new.public_prefix, length(new.public_base)) <> new.public_base
    or length(new.public_prefix) <= length(new.public_base)) then
    raise exception 'invalid_public_prefix';
  end if;
  if tg_op = 'UPDATE' then
    if (new.repository_id, new.branch, new.folder, new.public_prefix, new.public_base)
      is distinct from (old.repository_id, old.branch, old.folder, old.public_prefix, old.public_base)
      and (exists (select 1 from public.cms_members where picture_review is not null)
        or exists (select 1 from public.cms_change_set_files f join public.cms_members m on m.pending_picture = f.picture_id
          where f.committed_sha is null and m.picture_state = 'pending')) then
      raise exception 'picture_location_in_use';
    end if;
  end if;
  return new;
end;
$$;
create trigger cms_guard_picture_location before insert or update on public.cms_profile_picture_location
for each row execute function public.cms_guard_picture_location();

create function public.cms_refresh_picture_urls() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if new.public_base is not null and new.public_base is distinct from old.public_base then
    update public.cms_members set approved_picture_url = new.public_base || picture_relative_path
      where picture_relative_path is not null and approved_picture_url is not null;
    -- Adopt compatible legacy URLs when a base is configured for the first time.
    update public.cms_members set approved_picture_url = approved_picture_url
      where picture_relative_path is null and left(approved_picture_url, length(new.public_base)) = new.public_base;
  end if;
  return new;
end;
$$;
create trigger cms_refresh_picture_urls after update on public.cms_profile_picture_location
for each row execute function public.cms_refresh_picture_urls();

revoke all on function public.cms_capture_picture_path(), public.cms_guard_picture_location(), public.cms_refresh_picture_urls() from public, anon, authenticated;
grant execute on function public.cms_capture_picture_path(), public.cms_guard_picture_location(), public.cms_refresh_picture_urls() to service_role;
