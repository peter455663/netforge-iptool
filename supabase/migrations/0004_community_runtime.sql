-- NETFORGE HUB — community apps: run a published HTML entry point inside the
-- site's sandbox, only for visitors who explicitly enable it.
--
-- runtime_enabled is the moderation switch: a project can only run when a
-- moderator (or the upload pipeline for an approved HTML file) turns it on.
-- runtime_file_id pins exactly one entry point, so a later file upload can never
-- silently replace the code people already enabled.

alter table community_projects
  add column if not exists runtime_enabled boolean not null default false,
  add column if not exists runtime_file_id uuid references project_files(id) on delete set null;

create index if not exists community_projects_runtime_idx
  on community_projects (status, runtime_enabled)
  where runtime_enabled;

-- The entry point must belong to the same project and be an HTML file no larger
-- than the runtime limit enforced by the API (512 KB).
create or replace function community_projects_runtime_guard()
returns trigger
language plpgsql
as $$
declare
  file_project uuid;
  file_mime text;
  file_size integer;
begin
  if new.runtime_file_id is null then
    return new;
  end if;

  select project_id, mime, size_bytes
    into file_project, file_mime, file_size
    from project_files
   where id = new.runtime_file_id;

  if file_project is null or file_project <> new.id then
    raise exception 'runtime entry point must belong to the same project';
  end if;
  if file_mime not like 'text/html%' then
    raise exception 'runtime entry point must be an HTML file';
  end if;
  if file_size > 524288 then
    raise exception 'runtime entry point must be 512 KB or smaller';
  end if;

  return new;
end;
$$;

drop trigger if exists community_projects_runtime_guard on community_projects;
create trigger community_projects_runtime_guard
  before insert or update of runtime_file_id on community_projects
  for each row execute function community_projects_runtime_guard();

-- Every existing project with an HTML file becomes eligible, but stays off until
-- a moderator enables it explicitly.
update community_projects p
   set runtime_file_id = f.id
  from project_files f
 where f.project_id = p.id
   and p.runtime_file_id is null
   and f.mime like 'text/html%'
   and f.size_bytes <= 524288
   and f.created_at = (
     select min(f2.created_at) from project_files f2
      where f2.project_id = p.id and f2.mime like 'text/html%' and f2.size_bytes <= 524288
   );
