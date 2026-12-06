alter table public.cms_native_apps add column branch text not null default 'main' check (char_length(branch) between 1 and 1024);
create unique index cms_native_app_branch_folder on public.cms_native_apps(repository_id, branch, lower(normalize(folder)));
drop index public.cms_native_app_folder;
