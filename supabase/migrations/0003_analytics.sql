-- NETFORGE — migration 0003: analytics aggregation functions.
--
-- Unique visitors cannot be counted without storing an identifier, and the
-- product deliberately stores none. Every function below therefore reports
-- page views / events only, never "unique visitors".

-- Daily series for the traffic chart.
create or replace function analytics_daily(p_from date, p_to date)
returns table (
  day date,
  page_views bigint,
  tool_runs bigint,
  project_views bigint,
  downloads bigint,
  searches bigint
)
language sql stable as $$
  select
    d::date as day,
    count(e.id) filter (where e.event = 'page_view') as page_views,
    count(e.id) filter (where e.event = 'tool_run') as tool_runs,
    count(e.id) filter (where e.event = 'project_view') as project_views,
    count(e.id) filter (where e.event in ('script_download', 'project_download')) as downloads,
    count(e.id) filter (where e.event = 'search') as searches
  from generate_series(p_from, p_to, interval '1 day') d
  left join analytics_events e
    on e.created_at >= d and e.created_at < d + interval '1 day'
  group by d
  order by d;
$$;

-- Top lists: pages, tools, projects, devices, countries or raw events.
create or replace function analytics_top(
  p_metric text, p_from date, p_to date, p_limit integer default 10
)
returns table (dimension text, total bigint)
language sql stable as $$
  with window_rows as (
    select * from analytics_events
    where created_at >= p_from and created_at < (p_to + interval '1 day')
  )
  select
    case p_metric
      when 'tool' then nullif(tool, '')
      when 'project' then nullif(project_id::text, '')
      when 'device' then nullif(device, '')
      when 'country' then nullif(country, '')
      when 'event' then event
      else nullif(path, '')
    end as dimension,
    count(*) as total
  from window_rows
  where case p_metric
          when 'tool' then tool <> ''
          when 'project' then project_id is not null
          when 'device' then device <> 'unknown'
          when 'country' then country <> ''
          when 'event' then true
          else path <> ''
        end
  group by 1
  order by 2 desc
  limit greatest(1, least(coalesce(p_limit, 10), 50));
$$;

-- One row of headline numbers for the selected range.
create or replace function analytics_totals(p_from date, p_to date)
returns jsonb
language sql stable as $$
  with window_rows as (
    select * from analytics_events
    where created_at >= p_from and created_at < (p_to + interval '1 day')
  )
  select jsonb_build_object(
    'page_views', count(*) filter (where event = 'page_view'),
    'tool_runs', count(*) filter (where event = 'tool_run'),
    'project_views', count(*) filter (where event = 'project_view'),
    'downloads', count(*) filter (where event in ('script_download', 'project_download')),
    'searches', count(*) filter (where event = 'search'),
    'doc_views', count(*) filter (where event = 'doc_view'),
    'events', count(*)
  )
  from window_rows;
$$;

-- Roll raw events into the daily aggregate table, then optionally trim raw
-- events. Called by a Vercel cron (see api/cron.js) or manually from the panel.
create or replace function rollup_analytics(p_days integer default 3)
returns jsonb
language plpgsql security definer as $$
declare
  rolled integer := 0;
begin
  insert into analytics_daily_aggregates (day, metric, dimension, total)
  select created_at::date, event, 'all', count(*)
  from analytics_events
  where created_at >= current_date - make_interval(days => greatest(p_days, 1))
  group by 1, 2
  on conflict (day, metric, dimension)
  do update set total = excluded.total, updated_at = now();

  get diagnostics rolled = row_count;
  return jsonb_build_object('rows', rolled);
end $$;

revoke all on function analytics_daily(date, date) from anon, authenticated;
revoke all on function analytics_top(text, date, date, integer) from anon, authenticated;
revoke all on function analytics_totals(date, date) from anon, authenticated;
revoke all on function rollup_analytics(integer) from anon, authenticated;
