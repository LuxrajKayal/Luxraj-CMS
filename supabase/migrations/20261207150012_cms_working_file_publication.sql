begin;

alter table public.cms_commit_reviews
  add column working boolean not null default false,
  add column working_dispatched boolean not null default false,
  add column working_cleanup uuid[] not null default '{}',
  add column working_removed integer not null default 0;
grant delete on public.cms_commit_reviews to service_role;
grant update (working_dispatched, working_cleanup, working_removed) on public.cms_commit_reviews to service_role;
create index cms_working_reviews_pending on public.cms_commit_reviews(user_id) where working and working_dispatched;

create function public.cms_working_dispatch(review_id uuid, actor_id uuid) returns void
language plpgsql security invoker set search_path = ''
as $$
declare review public.cms_commit_reviews%rowtype;
begin
  perform pg_advisory_xact_lock(631297403);
  select * into review from public.cms_commit_reviews where id = review_id and user_id = actor_id
    and working and claimed and not working_dispatched for update;
  if not found then raise exception 'review_expired'; end if;
  if exists (
    select 1 from jsonb_array_elements(review.files) expected
    left join public.cms_working_stage s on s.revision = (expected->>'revision')::uuid
      and s.entry_id = (expected->'working'->>'entryId')::uuid
      and s.generation = (expected->'working'->>'generation')::uuid
      and s.path = expected->'working'->>'path'
    left join public.cms_working_entries e on e.id = s.entry_id and e.origin = s.generation
    left join public.cms_working_objects o on o.id = e.origin and o.state = 'live'
      and o.digest = expected->'file'->>'sha256' and o.size = (expected->'file'->>'size')::integer
    where o.id is null
  ) then raise exception 'draft_changed'; end if;
  update public.cms_commit_reviews set working_dispatched = true, claimed_at = clock_timestamp() where id = review_id;
end
$$;

create function public.cms_working_record(review_id uuid, actor_id uuid, github_sha text) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare review public.cms_commit_reviews%rowtype;
declare cleanup uuid[];
declare removed integer;
begin
  if github_sha is null or github_sha !~ '^[0-9a-f]{40}$' then raise exception 'commit_unverified'; end if;
  perform pg_advisory_xact_lock(631297403);
  select * into review from public.cms_commit_reviews where id = review_id and user_id = actor_id
    and working and working_dispatched for update;
  if not found then raise exception 'review_expired'; end if;
  if review.commit_sha is not null then
    if review.commit_sha <> github_sha then raise exception 'commit_unverified'; end if;
    return jsonb_build_object('objects', review.working_cleanup, 'removed', review.working_removed);
  end if;
  with deleted as (
    delete from public.cms_working_entries e using jsonb_array_elements(review.files) published
      where e.id = (published->'working'->>'entryId')::uuid and e.origin = (published->'working'->>'generation')::uuid
      returning e.origin, e.legacy
  )
  select coalesce(array_agg(origin) || array_remove(array_agg(legacy), null), '{}'), count(*)
    into cleanup, removed from deleted;
  update public.cms_working_objects set state = 'trash' where id = any(cleanup);
  -- A save may have restaged newer bytes while GitHub was committing.
  delete from public.cms_working_stage
    where revision in (select (published->>'revision')::uuid from jsonb_array_elements(review.files) published);
  update public.cms_commit_reviews set commit_sha = github_sha, working_cleanup = cleanup, working_removed = removed
    where id = review_id;
  return jsonb_build_object('objects', cleanup, 'removed', removed);
end
$$;

create function public.cms_working_finish(review_id uuid, actor_id uuid, github_sha text) returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  delete from public.cms_commit_reviews r where id = review_id and user_id = actor_id
    and working and commit_sha = github_sha
    and not exists (select 1 from public.cms_working_objects o where o.id = any(r.working_cleanup));
  return found;
end
$$;

revoke all on function public.cms_working_dispatch(uuid, uuid), public.cms_working_record(uuid, uuid, text),
  public.cms_working_finish(uuid, uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.cms_working_dispatch(uuid, uuid), public.cms_working_record(uuid, uuid, text),
  public.cms_working_finish(uuid, uuid, text) to service_role;

commit;
