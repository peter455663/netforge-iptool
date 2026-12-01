-- NETFORGE — community help requests + general site reports

create table if not exists help_requests (
  id          uuid primary key default gen_random_uuid(),
  nickname    text not null check (char_length(nickname) between 2 and 40),
  title       text not null check (char_length(title) between 3 and 160),
  body        text not null check (char_length(body) between 2 and 4000),
  status      text not null default 'published' check (status in ('published', 'hidden', 'removed')),
  upvotes     integer not null default 0,
  created_at  timestamptz not null default now()
);

create index if not exists help_requests_created_idx on help_requests (created_at desc);
create index if not exists help_requests_status_idx on help_requests (status, created_at desc);

create table if not exists site_reports (
  id          uuid primary key default gen_random_uuid(),
  nickname    text not null default 'anonymous' check (char_length(nickname) between 1 and 40),
  kind        text not null default 'bug' check (kind in ('bug', 'feature', 'abuse', 'other')),
  details     text not null check (char_length(details) between 2 and 2000),
  status      text not null default 'open' check (status in ('open', 'resolved', 'dismissed')),
  created_at  timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists site_reports_status_idx on site_reports (status, created_at desc);

alter table help_requests enable row level security;
alter table site_reports enable row level security;
revoke all on help_requests from anon, authenticated;
revoke all on site_reports from anon, authenticated;

-- allow service role via grants already in place for the schema
grant all on help_requests to service_role;
grant all on site_reports to service_role;
