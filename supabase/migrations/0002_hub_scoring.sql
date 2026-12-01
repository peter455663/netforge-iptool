-- NETFORGE HUB — migration 0002: trending score, comment kinds, helpful indexes.

alter table community_projects
  add column if not exists score integer
  generated always as (
    upvotes * 5 + comments * 3 + downloads * 2 + least(views, 500)
  ) stored;

create index if not exists community_projects_score_idx
  on community_projects (status, score desc);

-- Contribution posts live in the same thread table so they share moderation,
-- reporting and counters, but keep an explicit kind.
alter table project_comments
  add column if not exists kind text not null default 'comment';

alter table project_comments
  drop constraint if exists project_comments_kind_check;

alter table project_comments
  add constraint project_comments_kind_check
  check (kind in ('comment', 'feedback', 'bug', 'feature', 'update'));

-- Feed helper: published projects with their category in one round trip is
-- handled by PostgREST embedding, so no extra function is required here.
