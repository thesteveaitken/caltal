-- =========================================================
-- CalTal — one-off: start goal_history from everyone's current goals
-- Run once in the SQL Editor, after schema.sql. Safe to re-run (skips anyone who already has history).
--
-- Nobody's earlier goal changes were recorded, so each person gets one row, dated well before any
-- entry, holding their current goals: their charts look as they did before goal history existed.
-- Known past changes can be added afterwards as extra rows (each row holds every goal, as it stood
-- from its start_date until the next row).
-- =========================================================

insert into public.goal_history (user_id, start_date, calories, protein, fluid_ml, creatine_g, weight_kg)
select g.user_id, date '2000-01-01', g.calories, g.protein, g.fluid_ml, g.creatine_g, g.weight_kg
from public.goals g
where not exists (select 1 from public.goal_history h where h.user_id = g.user_id);

-- Check afterwards:
-- select user_id, start_date, calories, protein, fluid_ml, creatine_g, weight_kg from public.goal_history order by user_id, start_date;
