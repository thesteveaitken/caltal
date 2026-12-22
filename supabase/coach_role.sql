-- =====================================================================
-- CalTal: the coach's database login (read only)
-- A Postgres login ("coach") that Spotter's coach connector uses to read
-- a user's nutrition and weight alongside their training. It can only
-- read, and only the users listed for it in coach_links.
-- Run in CalTal's Supabase SQL editor after schema.sql. Safe to re-run.
--
-- A Postgres login has no app user (auth.uid() is null), so the app's
-- policies don't apply to it; it gets its own read policies below:
--   * log_entries (and so the daily_totals view, which is
--     security_invoker), goals, goal_history, daily_metrics: read the linked users' rows.
--     Grants are whole-table, so new columns (such as daily_metrics.waist_cm) need nothing here.
--   * Nothing else: no writes, no foods, favourites, quick adds, profiles,
--     admins or sync keys, no auth schema.
--
-- Not in this file (no secrets or ids in the repo), run separately:
--   1. Password, in a query of its own, then delete it from the editor:
--        alter role coach password '...';
--   2. Link the coach to a user (look the user up by email):
--        insert into public.coach_links (role, user_id)
--        select 'coach', id from auth.users where email = 'someone@example.com'
--        on conflict do nothing;
--
-- The coach connects through CalTal's Session pooler as
-- coach.<CalTal project ref>, port 5432.
-- =====================================================================

-- The login. The password is set separately (see above).
do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'coach') then
    create role coach with login nobypassrls;
  end if;
end $$;
alter role coach connection limit 3;
alter role coach set statement_timeout = '30s';
alter role coach set default_transaction_read_only = on;  -- belt and braces: it only reads
grant usage on schema public to coach;


-- ---------------------------------------------------------------------
-- coach_links: which users each coach login may see. Rows are added
-- only in the SQL editor; a coach can read its own rows, nothing more.
-- ---------------------------------------------------------------------
create table if not exists public.coach_links (
  role        name not null,
  user_id     uuid not null references auth.users(id) on delete cascade,
  created_at  timestamptz not null default now(),
  primary key (role, user_id)
);
alter table public.coach_links enable row level security;
-- CalTal grants new tables to the app's roles automatically; this one is
-- not for the app.
revoke all on public.coach_links from anon, authenticated;

drop policy if exists "coach_links: own rows" on public.coach_links;
create policy "coach_links: own rows" on public.coach_links
  for select to coach
  using (role = current_user);
grant select on public.coach_links to coach;


-- ---------------------------------------------------------------------
-- Read policies for the coach: linked users' rows only.
-- ---------------------------------------------------------------------
drop policy if exists "coach: read log_entries" on public.log_entries;
create policy "coach: read log_entries" on public.log_entries
  for select to coach
  using (user_id in (select l.user_id from public.coach_links l where l.role = current_user));

drop policy if exists "coach: read goals" on public.goals;
create policy "coach: read goals" on public.goals
  for select to coach
  using (user_id in (select l.user_id from public.coach_links l where l.role = current_user));

drop policy if exists "coach: read goal_history" on public.goal_history;
create policy "coach: read goal_history" on public.goal_history
  for select to coach
  using (user_id in (select l.user_id from public.coach_links l where l.role = current_user));

drop policy if exists "coach: read daily_metrics" on public.daily_metrics;
create policy "coach: read daily_metrics" on public.daily_metrics
  for select to coach
  using (user_id in (select l.user_id from public.coach_links l where l.role = current_user));

-- daily_totals is a security_invoker view over log_entries, so the
-- log_entries policy above decides what it shows.
grant select on public.log_entries, public.daily_totals, public.goals, public.goal_history, public.daily_metrics to coach;
