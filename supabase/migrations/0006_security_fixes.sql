-- 0006_security_fixes.sql
-- Atomic help-request upvote + per-account admin lockout columns.

-- ---------------------------------------------------------------- atomic upvote
create or replace function increment_help_upvotes(p_id uuid)
returns integer
language plpgsql security definer as $$
declare
  result integer;
begin
  update help_requests
     set upvotes = coalesce(upvotes, 0) + 1
   where id = p_id and status = 'published'
  returning upvotes into result;
  return result;
end $$;

revoke all on function increment_help_upvotes(uuid) from anon, authenticated;

-- ---------------------------------------------------------------- admin lockout
alter table admin_users
  add column if not exists failed_attempts integer not null default 0,
  add column if not exists locked_until timestamptz;

-- reset counters on success is handled by the application; cron purge keeps table small.
