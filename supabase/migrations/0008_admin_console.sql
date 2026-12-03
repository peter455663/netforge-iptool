-- NETFORGE — migration 0008: consent-based visitor statistics for the admin console.
--
-- The public site only records a visit after the visitor accepts the cookie
-- notice. What is stored is a pseudonymous visitor hash (SHA-256 of a random
-- first-party id plus a server salt), the page path, a coarse device class and
-- the CDN country code. No IP address, no user agent, no referrer, no query
-- string and no advertising identifier is stored, and nothing is written before
-- consent. Reports and admin credentials use the existing platform_settings /
-- community_* tables, so this migration only adds traffic storage.

create table if not exists site_visits (
  id           bigserial primary key,
  visitor_hash text not null check (char_length(visitor_hash) between 8 and 64),
  path         text not null default '' check (char_length(path) <= 200),
  event        text not null default 'page_view' check (char_length(event) <= 32),
  device       text not null default 'unknown' check (device in ('desktop', 'mobile', 'tablet', 'unknown')),
  country      text not null default '' check (char_length(country) <= 2),
  created_at   timestamptz not null default now()
);

create index if not exists site_visits_created_idx on site_visits (created_at desc);
create index if not exists site_visits_visitor_idx on site_visits (visitor_hash, created_at desc);

alter table site_visits enable row level security;
revoke all on site_visits from anon, authenticated;
grant all on site_visits to service_role;
grant all on sequence site_visits_id_seq to service_role;

-- One row of headline numbers plus the daily series and the top lists, so the
-- admin console needs a single round trip. Unique visitors are counted with
-- count(distinct visitor_hash) — the hash is rotated daily by the API.
create or replace function site_metrics(p_from date, p_to date)
returns jsonb
language sql stable security definer as $$
  with win as (
    select * from site_visits
     where created_at >= p_from and created_at < (p_to + 1)
  ),
  daily as (
    select d::date as day,
           (select count(*) from site_visits v
             where v.created_at >= d and v.created_at < d + interval '1 day') as views,
           (select count(distinct v.visitor_hash) from site_visits v
             where v.created_at >= d and v.created_at < d + interval '1 day') as visitors
      from generate_series(p_from, p_to, interval '1 day') d
  ),
  pages as (
    select path as label, count(*)::int as total
      from win where path <> '' group by 1 order by 2 desc limit 10
  ),
  devices as (
    select device as label, count(*)::int as total
      from win group by 1 order by 2 desc
  ),
  countries as (
    select country as label, count(*)::int as total
      from win where country <> '' group by 1 order by 2 desc limit 10
  )
  select jsonb_build_object(
    'from', p_from,
    'to', p_to,
    'views', (select count(*) from win),
    'visitors', (select count(distinct visitor_hash) from win),
    'daily', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'views', views, 'visitors', visitors) order by day) from daily), '[]'::jsonb),
    'pages', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'total', total) order by total desc) from pages), '[]'::jsonb),
    'devices', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'total', total) order by total desc) from devices), '[]'::jsonb),
    'countries', coalesce((select jsonb_agg(jsonb_build_object('label', label, 'total', total) order by total desc) from countries), '[]'::jsonb)
  );
$$;

revoke all on function site_metrics(date, date) from anon, authenticated;
grant execute on function site_metrics(date, date) to service_role;
