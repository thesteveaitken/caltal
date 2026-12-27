-- =====================================================================
-- CalTal: the coach's database login
-- A Postgres login ("coach") that Spotter's coach connector uses to read
-- a user's nutrition and weight alongside their training, and to log food
-- for them. It sees only the users listed for it in coach_links.
-- Run in CalTal's Supabase SQL editor after schema.sql. Safe to re-run.
--
-- A Postgres login has no app user (auth.uid() is null), so the app's
-- policies don't apply to it; it gets its own policies below:
--   * log_entries (and so the daily_totals view, which is
--     security_invoker), goals, goal_history, daily_metrics: read the linked users' rows.
--     log_entries also: add, change, remove; an entry's food must be a
--     standard one or that user's own.
--     Grants are whole-table, so new columns (such as daily_metrics.waist_cm) need nothing here.
--   * foods: read standard + linked users'; add or change the linked
--     users' own (never the standard foods); no delete.
--   * favourites: read and add the linked users' own.
--   * Nothing else: no quick adds, profiles, admins or sync keys, no
--     other writes, no auth schema.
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
alter role coach set default_transaction_read_only = on;  -- a write must ask for it (begin read write), as the food-logging tools do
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
-- Policies for the coach: linked users' rows only.
-- ---------------------------------------------------------------------
drop policy if exists "coach: read log_entries" on public.log_entries;
create policy "coach: read log_entries" on public.log_entries
  for select to coach
  using (user_id in (select l.user_id from public.coach_links l where l.role = current_user));

drop policy if exists "coach: add log_entries" on public.log_entries;
create policy "coach: add log_entries" on public.log_entries
  for insert to coach
  with check (
    user_id in (select l.user_id from public.coach_links l where l.role = current_user)
    and (food_id is null
         or exists (select 1 from public.foods f
                    where f.id = log_entries.food_id
                      and (f.owner_id is null or f.owner_id = log_entries.user_id)))
  );
drop policy if exists "coach: change log_entries" on public.log_entries;
create policy "coach: change log_entries" on public.log_entries
  for update to coach
  using (user_id in (select l.user_id from public.coach_links l where l.role = current_user))
  with check (
    user_id in (select l.user_id from public.coach_links l where l.role = current_user)
    and (food_id is null
         or exists (select 1 from public.foods f
                    where f.id = log_entries.food_id
                      and (f.owner_id is null or f.owner_id = log_entries.user_id)))
  );
drop policy if exists "coach: remove log_entries" on public.log_entries;
create policy "coach: remove log_entries" on public.log_entries
  for delete to coach
  using (user_id in (select l.user_id from public.coach_links l where l.role = current_user));

-- foods: standard ones are read only.
drop policy if exists "coach: read foods" on public.foods;
create policy "coach: read foods" on public.foods
  for select to coach
  using (owner_id is null
         or owner_id in (select l.user_id from public.coach_links l where l.role = current_user));
drop policy if exists "coach: add foods" on public.foods;
create policy "coach: add foods" on public.foods
  for insert to coach
  with check (owner_id in (select l.user_id from public.coach_links l where l.role = current_user));
drop policy if exists "coach: change foods" on public.foods;
create policy "coach: change foods" on public.foods
  for update to coach
  using (owner_id in (select l.user_id from public.coach_links l where l.role = current_user))
  with check (owner_id in (select l.user_id from public.coach_links l where l.role = current_user));

-- favourites: on a standard food or that user's own.
drop policy if exists "coach: read favourites" on public.favourites;
create policy "coach: read favourites" on public.favourites
  for select to coach
  using (user_id in (select l.user_id from public.coach_links l where l.role = current_user));
drop policy if exists "coach: add favourites" on public.favourites;
create policy "coach: add favourites" on public.favourites
  for insert to coach
  with check (
    user_id in (select l.user_id from public.coach_links l where l.role = current_user)
    and exists (select 1 from public.foods f
                where f.id = favourites.food_id
                  and (f.owner_id is null or f.owner_id = favourites.user_id))
  );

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
-- Food logging. The policies above narrow these to rows.
grant select, insert, update, delete on public.log_entries to coach;
grant select, insert, update on public.foods to coach;
grant select, insert on public.favourites to coach;
