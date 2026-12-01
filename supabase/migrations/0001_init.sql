-- NETFORGE — community HUB, private admin panel and first-party analytics.
-- Migration 0001: full schema, constraints, indexes, RLS, helper functions.
--
-- Security model
--   * The browser never talks to Postgres. Every read and write goes through
--     /api/* on Vercel, which uses the service-role key server-side only.
--   * RLS is enabled on every table with NO policies for anon/authenticated,
--     so the public anon key can read and write nothing at all.
--   * The service role bypasses RLS by design; authorization decisions are made
--     in the API layer (see lib/auth.js and api/hub.js).

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------- utilities

create or replace function set_updated_at() returns trigger
language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end $$;

create or replace function slugify(p_text text) returns text
language sql immutable as $$
  select trim(both '-' from regexp_replace(lower(coalesce(p_text, '')), '[^a-z0-9]+', '-', 'g'));
$$;

-- ---------------------------------------------------------------- taxonomy

create table if not exists community_categories (
  id          serial primary key,
  slug        text not null unique,
  name        text not null,
  description text not null default '',
  sort_order  integer not null default 100,
  created_at  timestamptz not null default now()
);

create table if not exists community_tags (
  id         serial primary key,
  slug       text not null unique,
  label      text not null,
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------- projects

create table if not exists community_projects (
  id              uuid primary key default gen_random_uuid(),
  slug            text not null unique,
  title           text not null check (char_length(title) between 3 and 120),
  summary         text not null default '' check (char_length(summary) <= 320),
  description     text not null default '' check (char_length(description) <= 40000),
  author_nickname text not null check (char_length(author_nickname) between 2 and 40),
  category_id     integer not null references community_categories(id),
  language        text not null default 'other',
  license         text not null default 'unspecified',
  version         text not null default '1.0.0' check (char_length(version) <= 32),
  repo_url        text,
  thumbnail_path  text,
  status          text not null default 'pending'
                  check (status in ('pending', 'published', 'rejected', 'removed')),
  featured        boolean not null default false,
  views           integer not null default 0,
  downloads       integer not null default 0,
  upvotes         integer not null default 0,
  comments        integer not null default 0,
  content_hash    text,
  edit_token_hash text,
  moderation_note text,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  published_at    timestamptz,
  removed_at      timestamptz
);

create unique index if not exists community_projects_content_hash_idx
  on community_projects (content_hash) where content_hash is not null;
create index if not exists community_projects_status_created_idx
  on community_projects (status, created_at desc);
create index if not exists community_projects_status_upvotes_idx
  on community_projects (status, upvotes desc);
create index if not exists community_projects_status_downloads_idx
  on community_projects (status, downloads desc);
create index if not exists community_projects_status_comments_idx
  on community_projects (status, comments desc);
create index if not exists community_projects_category_idx
  on community_projects (status, category_id, created_at desc);
create index if not exists community_projects_language_idx
  on community_projects (status, language, created_at desc);
create index if not exists community_projects_featured_idx
  on community_projects (status, featured, published_at desc);

drop trigger if exists community_projects_touch on community_projects;
create trigger community_projects_touch before update on community_projects
  for each row execute function set_updated_at();

create table if not exists project_tags (
  project_id uuid not null references community_projects(id) on delete cascade,
  tag_id     integer not null references community_tags(id) on delete cascade,
  primary key (project_id, tag_id)
);

create table if not exists project_files (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references community_projects(id) on delete cascade,
  kind       text not null default 'file' check (kind in ('file', 'screenshot', 'documentation', 'topology')),
  file_name  text not null,
  storage_path text not null,
  mime       text not null default 'application/octet-stream',
  size_bytes integer not null check (size_bytes > 0),
  sha256     text not null,
  created_at timestamptz not null default now()
);

create index if not exists project_files_project_idx on project_files (project_id, kind);
create unique index if not exists project_files_storage_path_idx on project_files (storage_path);

create table if not exists project_versions (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references community_projects(id) on delete cascade,
  version    text not null check (char_length(version) <= 32),
  changelog  text not null default '' check (char_length(changelog) <= 20000),
  created_at timestamptz not null default now()
);

create index if not exists project_versions_project_idx on project_versions (project_id, created_at desc);

create table if not exists project_comments (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references community_projects(id) on delete cascade,
  parent_id  uuid references project_comments(id) on delete cascade,
  nickname   text not null check (char_length(nickname) between 2 and 40),
  body       text not null check (char_length(body) between 2 and 4000),
  status     text not null default 'published' check (status in ('published', 'hidden', 'removed')),
  created_at timestamptz not null default now()
);

create index if not exists project_comments_project_idx
  on project_comments (project_id, status, created_at desc);
create index if not exists project_comments_recent_idx
  on project_comments (status, created_at desc);

create table if not exists project_votes (
  id          uuid primary key default gen_random_uuid(),
  project_id  uuid not null references community_projects(id) on delete cascade,
  voter_hash  text not null,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null default (now() + interval '30 days')
);

create unique index if not exists project_votes_once_idx on project_votes (project_id, voter_hash);
create index if not exists project_votes_expiry_idx on project_votes (expires_at);

create table if not exists project_reports (
  id         uuid primary key default gen_random_uuid(),
  project_id uuid not null references community_projects(id) on delete cascade,
  reason     text not null check (reason in ('malware', 'stolen', 'spam', 'broken', 'inappropriate', 'other')),
  details    text not null default '' check (char_length(details) <= 2000),
  status     text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists project_reports_status_idx on project_reports (status, created_at desc);

create table if not exists comment_reports (
  id         uuid primary key default gen_random_uuid(),
  comment_id uuid not null references project_comments(id) on delete cascade,
  reason     text not null check (reason in ('spam', 'abuse', 'inappropriate', 'other')),
  details    text not null default '' check (char_length(details) <= 2000),
  status     text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists comment_reports_status_idx on comment_reports (status, created_at desc);

-- ---------------------------------------------------------------- admin

create table if not exists admin_users (
  id            uuid primary key default gen_random_uuid(),
  username      text not null unique,
  created_at    timestamptz not null default now(),
  last_login_at timestamptz,
  disabled      boolean not null default false
);

create table if not exists admin_sessions (
  id           uuid primary key default gen_random_uuid(),
  token_hash   text not null unique,
  csrf_hash    text not null,
  created_at   timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at   timestamptz not null,
  ip_hash      text,
  agent_hash   text
);

create index if not exists admin_sessions_expiry_idx on admin_sessions (expires_at);

create table if not exists admin_audit_logs (
  id          bigserial primary key,
  action      text not null,
  target_type text,
  target_id   text,
  detail      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create index if not exists admin_audit_logs_created_idx on admin_audit_logs (created_at desc);

create table if not exists admin_login_attempts (
  id          bigserial primary key,
  ip_hash     text not null,
  ok          boolean not null default false,
  reason      text,
  created_at  timestamptz not null default now()
);

create index if not exists admin_login_attempts_idx on admin_login_attempts (ip_hash, created_at desc);

-- ---------------------------------------------------------------- analytics

-- Deliberately narrow: no IP address, no user agent, no cookie id, no query
-- strings the visitor typed, no referrer URL. Country comes from the CDN's
-- country header, which is aggregate and needs no address storage.
create table if not exists analytics_events (
  id          bigserial primary key,
  event       text not null check (event in
              ('page_view', 'tool_run', 'script_download', 'project_view',
               'project_download', 'search', 'doc_view')),
  path        text not null default '' check (char_length(path) <= 200),
  tool        text not null default '' check (char_length(tool) <= 60),
  project_id  uuid references community_projects(id) on delete set null,
  device      text not null default 'unknown' check (device in ('desktop', 'mobile', 'tablet', 'unknown')),
  country     text not null default '' check (char_length(country) <= 2),
  created_at  timestamptz not null default now()
);

create index if not exists analytics_events_created_idx on analytics_events (created_at desc);
create index if not exists analytics_events_event_idx on analytics_events (event, created_at desc);

create table if not exists analytics_daily_aggregates (
  day         date not null,
  metric      text not null,
  dimension   text not null default 'all',
  total       bigint not null default 0,
  updated_at  timestamptz not null default now(),
  primary key (day, metric, dimension)
);

create index if not exists analytics_daily_metric_idx on analytics_daily_aggregates (metric, day desc);

-- ---------------------------------------------------------------- settings & limits

create table if not exists platform_settings (
  key        text primary key,
  value      jsonb not null,
  updated_at timestamptz not null default now()
);

create table if not exists rate_limits (
  bucket       text not null,
  key_hash     text not null,
  window_start timestamptz not null,
  hits         integer not null default 0,
  primary key (bucket, key_hash, window_start)
);

-- Atomic counter: returns true while the caller stays inside the window budget.
create or replace function consume_rate_limit(
  p_bucket text, p_key text, p_window_seconds integer, p_max integer
) returns boolean
language plpgsql security definer as $$
declare
  w timestamptz;
  n integer;
begin
  if p_window_seconds < 1 or p_max < 1 then
    return false;
  end if;
  w := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  insert into rate_limits (bucket, key_hash, window_start, hits)
  values (p_bucket, p_key, w, 1)
  on conflict (bucket, key_hash, window_start)
  do update set hits = rate_limits.hits + 1
  returning hits into n;
  return n <= p_max;
end $$;

create or replace function increment_project_counter(p_project uuid, p_column text, p_by integer default 1)
returns bigint
language plpgsql security definer as $$
declare
  result bigint;
begin
  if p_column = 'views' then
    update community_projects set views = views + p_by where id = p_project returning views into result;
  elsif p_column = 'downloads' then
    update community_projects set downloads = downloads + p_by where id = p_project returning downloads into result;
  elsif p_column = 'comments' then
    update community_projects set comments = comments + p_by where id = p_project returning comments into result;
  elsif p_column = 'upvotes' then
    update community_projects set upvotes = upvotes + p_by where id = p_project returning upvotes into result;
  else
    raise exception 'unknown counter %', p_column;
  end if;
  return result;
end $$;

-- Retention: analytics keep 400 days of raw events, aggregates stay, rate-limit
-- windows and expired vote dedupe hashes are dropped. Safe to run on a cron.
create or replace function purge_expired_data(p_analytics_days integer default 400)
returns jsonb
language plpgsql security definer as $$
declare
  a integer;
  r integer;
  v integer;
  s integer;
begin
  delete from analytics_events
   where created_at < now() - make_interval(days => greatest(p_analytics_days, 30));
  get diagnostics a = row_count;

  delete from rate_limits where window_start < now() - interval '2 days';
  get diagnostics r = row_count;

  delete from project_votes where expires_at < now();
  get diagnostics v = row_count;

  delete from admin_sessions where expires_at < now();
  get diagnostics s = row_count;

  delete from admin_login_attempts where created_at < now() - interval '90 days';

  return jsonb_build_object('analytics', a, 'rate_limits', r, 'votes', v, 'sessions', s);
end $$;

-- ---------------------------------------------------------------- RLS

do $$
declare t text;
begin
  foreach t in array array[
    'community_categories', 'community_tags', 'community_projects', 'project_tags',
    'project_files', 'project_versions', 'project_comments', 'project_votes',
    'project_reports', 'comment_reports', 'admin_users', 'admin_sessions',
    'admin_audit_logs', 'admin_login_attempts', 'analytics_events',
    'analytics_daily_aggregates', 'platform_settings', 'rate_limits'
  ] loop
    execute format('alter table %I enable row level security', t);
    execute format('revoke all on %I from anon, authenticated', t);
  end loop;
end $$;

revoke all on function consume_rate_limit(text, text, integer, integer) from anon, authenticated;
revoke all on function increment_project_counter(uuid, text, integer) from anon, authenticated;
revoke all on function purge_expired_data(integer) from anon, authenticated;

-- ---------------------------------------------------------------- seed

insert into community_categories (slug, name, description, sort_order) values
  ('python-network-tools', 'Python Network Tools', 'Scripts and libraries for scanning, parsing and automation.', 10),
  ('powershell-scripts', 'PowerShell Scripts', 'Windows and Microsoft 365 automation for network tasks.', 20),
  ('ip-geolocation', 'IP & Geolocation Tools', 'Address parsing, geolocation and ASN helpers.', 30),
  ('dns-domain-tools', 'DNS & Domain Tools', 'Resolvers, validators and zone helpers.', 40),
  ('network-monitoring', 'Network Monitoring', 'Uptime checks, dashboards and alerting.', 50),
  ('cybersecurity-education', 'Cybersecurity Education', 'Labs, notes and defensive material.', 60),
  ('network-configurations', 'Network Configurations', 'Router, switch and firewall configuration examples.', 70),
  ('api-collections', 'API Collections', 'Postman, Bruno and REST collections for network APIs.', 80),
  ('dashboard-templates', 'Dashboard Templates', 'UI kits and panels for network data.', 90),
  ('tutorials-guides', 'Tutorials & Guides', 'Step-by-step write-ups and reference guides.', 100),
  ('open-source-projects', 'Open Source Projects', 'Larger repositories that deserve a look.', 110),
  ('other', 'Other Networking Projects', 'Anything networking that fits nowhere else.', 120)
on conflict (slug) do nothing;

insert into platform_settings (key, value) values
  ('moderation_mode', '"review"'::jsonb),
  ('max_upload_bytes', '10485760'::jsonb),
  ('max_project_files', '8'::jsonb),
  ('comment_moderation', '"open"'::jsonb),
  ('upload_rate_limit', '{"window_seconds": 3600, "max": 5}'::jsonb),
  ('vote_rate_limit', '{"window_seconds": 3600, "max": 60}'::jsonb),
  ('comment_rate_limit', '{"window_seconds": 3600, "max": 12}'::jsonb),
  ('analytics_retention_days', '400'::jsonb),
  ('community_rules', '["No malware, credential stealers, unauthorised access tools or trackers.","No copyrighted work you do not own.","Describe what a project does and how to run it.","One project per submission; use versions for updates."]'::jsonb)
on conflict (key) do nothing;
