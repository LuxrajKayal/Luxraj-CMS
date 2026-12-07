begin;

alter table public.cms_members add column approved_picture_commit text, add column approved_picture_digest text,
  add column approved_picture_repo_id bigint, add column approved_picture_branch text, add column approved_picture_path text;
grant update (approved_picture_commit, approved_picture_digest, approved_picture_repo_id, approved_picture_branch, approved_picture_path)
  on public.cms_members to service_role;

create table public.cms_working_links (
  entry_id uuid primary key references public.cms_working_entries on delete cascade,
  submission_id uuid references public.cms_task_submissions on delete restrict,
  picture_id uuid,
  picture_url text,
  repository_id bigint,
  branch text,
  path text,
  digest text,
  original_blob text,
  original_blob_pinned boolean not null default false,
  check (
    (submission_id is not null and picture_id is null and picture_url is null and repository_id is null
      and branch is null and path is null and digest is null)
    or (submission_id is null and picture_id is not null and picture_url is not null and repository_id is not null
      and branch is not null and path is not null and digest is not null)
  )
);
create unique index cms_one_working_picture on public.cms_working_links(picture_id) where picture_id is not null;
create index cms_working_submission_links on public.cms_working_links(submission_id) where submission_id is not null;
alter table public.cms_working_links enable row level security;
revoke all on public.cms_working_links from public, anon, authenticated, service_role;
grant select, insert, delete on public.cms_working_links to service_role;

create function public.cms_working_create_link(directory uuid, entry_name text, generation uuid, link jsonb) returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare new_id uuid;
begin
  new_id := public.cms_working_create(directory, entry_name, generation);
  insert into public.cms_working_links(entry_id, submission_id, picture_id, picture_url, repository_id, branch, path, digest,
    original_blob, original_blob_pinned)
  values (new_id, (link->>'submissionId')::uuid, (link->>'pictureId')::uuid, link->>'pictureUrl',
    (link->>'repositoryId')::bigint, link->>'branch', link->>'path', link->>'digest', link->>'originalBlob', link ? 'originalBlob');
  return new_id;
end
$$;

create function public.cms_working_dispatch_linked(review_id uuid, actor_id uuid) returns void
language plpgsql security invoker set search_path = ''
as $$
declare review public.cms_commit_reviews%rowtype;
declare link record;
begin
  perform pg_advisory_xact_lock(631297403);
  perform public.cms_working_dispatch(review_id, actor_id);
  select * into strict review from public.cms_commit_reviews where id = review_id;
  if exists (
    select 1 from public.cms_commit_reviews r,
      jsonb_array_elements(r.files) previous, jsonb_array_elements(review.files) current
    where r.id <> review_id and r.working and r.working_dispatched and r.commit_sha is null
      and previous->>'revision' = current->>'revision'
  ) then raise exception 'review_in_progress'; end if;
  for link in select * from jsonb_to_recordset(review.task_links) as item(task text, submission uuid) order by task loop
    perform from public.cms_members where user_id = (select user_id from public.cms_tasks where id = link.task)
      and not disabled for share;
    if not found then raise exception 'task_review_stale'; end if;
    update public.cms_tasks set active_review = review_id where id = link.task
      and submission_id = link.submission and status in ('submitted','completed') and active_review is null;
    if not found then raise exception 'task_review_stale'; end if;
  end loop;
  for link in select * from jsonb_to_recordset(review.picture_links) as item(picture uuid, url text) order by picture loop
    if not exists (
      select 1 from public.cms_working_links association, public.cms_profile_picture_location loc,
        jsonb_array_elements(review.files) file
      where association.picture_id = link.picture and association.picture_url = link.url
        and association.entry_id = (file->'working'->>'entryId')::uuid and association.digest = file->'file'->>'sha256'
        and loc.singleton and loc.repository_id = review.repository_id and loc.branch = review.branch
        and association.path = file->>'path' and strpos(association.path,loc.folder || '/') = 1
        and strpos(link.url,loc.public_prefix) = 1
    ) then raise exception 'picture_review_stale'; end if;
    update public.cms_members set picture_review = review_id
      where pending_picture = link.picture and picture_state = 'pending' and picture_review is null and not disabled;
    if not found then raise exception 'picture_review_stale'; end if;
  end loop;
end
$$;

create function public.cms_working_record_verified(review_id uuid, actor_id uuid, github_sha text) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare review public.cms_commit_reviews%rowtype;
declare link record;
declare result jsonb;
declare picture_path text;
declare picture_digest text;
begin
  perform pg_advisory_xact_lock(631297403);
  select * into review from public.cms_commit_reviews where id = review_id and user_id = actor_id and working for update;
  if not found then raise exception 'review_expired'; end if;
  result := public.cms_working_record(review_id, actor_id, github_sha);
  if review.commit_sha is not null then return result; end if;
  for link in select * from jsonb_to_recordset(review.task_links) as item(task text, submission uuid) loop
    update public.cms_tasks set status = 'completed', active_review = null, commit_sha = coalesce(commit_sha,github_sha),
      commit_repository = coalesce(commit_repository,review.repository), commit_branch = coalesce(commit_branch,review.branch)
      where id = link.task and submission_id = link.submission and active_review = review_id and status in ('submitted','completed');
    if not found then raise exception 'task_review_stale'; end if;
  end loop;
  for link in select * from jsonb_to_recordset(review.picture_links) as item(picture uuid, url text) loop
    select file->>'path', file->'file'->>'sha256' into strict picture_path, picture_digest
      from jsonb_array_elements(review.files) file where (file->'working'->>'pictureId')::uuid = link.picture;
    update public.cms_members set picture_state = 'published', approved_picture_url = link.url,
      approved_picture_commit = github_sha, approved_picture_digest = picture_digest,
      approved_picture_repo_id = review.repository_id, approved_picture_branch = review.branch, approved_picture_path = picture_path,
      pending_picture = null, picture_review = null, picture_comment = ''
      where pending_picture = link.picture and picture_review = review_id and not disabled;
    if not found then raise exception 'picture_review_stale'; end if;
  end loop;
  return result;
end
$$;

create function public.cms_working_cancel(review_id uuid, actor_id uuid, definitive boolean) returns boolean
language plpgsql security invoker set search_path = ''
as $$
begin
  perform 1 from public.cms_commit_reviews r where id = review_id and user_id = actor_id
    and working and commit_sha is null and (definitive or not working_dispatched) for update;
  if not found then return false; end if;
  if definitive then perform public.cms_release_linked_review(review_id, actor_id); end if;
  delete from public.cms_commit_reviews where id = review_id;
  return true;
end
$$;

revoke all on function public.cms_working_create_link(uuid, text, uuid, jsonb),
  public.cms_working_dispatch_linked(uuid, uuid), public.cms_working_record_verified(uuid, uuid, text),
  public.cms_working_cancel(uuid, uuid, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.cms_working_create_link(uuid, text, uuid, jsonb),
  public.cms_working_dispatch_linked(uuid, uuid), public.cms_working_record_verified(uuid, uuid, text),
  public.cms_working_cancel(uuid, uuid, boolean) to service_role;

commit;
