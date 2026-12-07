-- NETFORGE — read-only database security audit.
-- Run in the Supabase SQL editor. Every statement below only reads catalogs;
-- nothing is created, changed or deleted. This is not a backup tool.
--
-- Expected result: every table used by the app has row level security enabled
-- and no policy that grants anon/authenticated access. The application itself
-- uses only the service role, which bypasses RLS.

-- 1. Tables with RLS disabled (should be empty).
select n.nspname as schema, c.relname as table, c.relrowsecurity as rls_enabled
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r'
  and n.nspname = 'public'
  and c.relrowsecurity = false
order by c.relname;

-- 2. Every policy on the app's tables (should be empty, or explicitly reviewed).
select schemaname, tablename, policyname, permissive, roles, cmd, qual, with_check
from pg_policies
where schemaname in ('public', 'storage')
order by schemaname, tablename, policyname;

-- 3. Table privileges granted to the public roles. The app needs none of these;
--    a row here is a finding worth explaining.
select table_schema, table_name, grantee, privilege_type
from information_schema.role_table_grants
where table_schema = 'public'
  and grantee in ('anon', 'authenticated', 'public')
order by table_name, grantee, privilege_type;

-- 4. Column-level grants (a column grant can expose data even when the table
--    grant looks harmless).
select table_schema, table_name, column_name, grantee, privilege_type
from information_schema.column_privileges
where table_schema = 'public'
  and grantee in ('anon', 'authenticated', 'public')
order by table_name, column_name, grantee;

-- 5. Storage buckets: the image bucket must not be public.
select id, name, public, file_size_limit, allowed_mime_types, created_at
from storage.buckets
order by created_at;

-- 6. Storage policies (the app reads objects through the service role only).
select policyname, bucket_id, roles, cmd, qual, with_check
from pg_policies
where schemaname = 'storage' and tablename = 'objects'
order by bucket_id, policyname;

-- 7. Sequences the public role could advance (informational).
select sequence_schema, sequence_name, grantee, privilege_type
from information_schema.role_usage_grants
where sequence_schema = 'public'
  and grantee in ('anon', 'authenticated', 'public');

-- 8. Functions in the public schema that anon could execute. The app's own RPCs
--    (consume_rate_limit, increment_project_counter, rollup_analytics,
--    purge_expired_data) are called with the service role; anything else that is
--    security definer deserves a manual review.
select n.nspname as schema, p.proname as function, p.prosecdef as security_definer,
       pg_get_userbyid(p.proowner) as owner,
       has_function_privilege('anon', p.oid, 'execute') as anon_can_execute
from pg_proc p
join pg_namespace n on n.oid = p.pronamespace
where n.nspname = 'public'
order by anon_can_execute desc, p.proname;
