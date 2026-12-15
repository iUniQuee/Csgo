-- ONE-TIME CLEANUP for the duplicate MonQue rows on 2026-12-15.
--
-- DO NOT RUN AUTOMATICALLY. Review the target division first, then run this
-- file by hand in Supabase → SQL Editor. It is not executed by the app.
--
-- MonQue (club_id online-435f631b-d2ab-499a-a278-ba2d77a50b65) has rows in
-- league_rounds under divisions 0, 3 and 7 for 2026-12-15. The club's current
-- division is read from `league_teams.division` / `profiles.division` (the
-- server seats; both reject client division writes). Rows for that club in
-- every other division are deleted. The current division's rows are kept.
--
-- Only 2026-12-15 rows of this one club are touched. Cards, squads, OVR,
-- market, labels, save_data and slots are untouched.
--
-- Optional preview (read-only):
--   select 'rounds' as source, division, count(*) as rows
--     from public.league_rounds
--    where season = 1 and day_key = '2026-12-15'
--      and (home_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65'
--        or away_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65')
--    group by division
--   union all
--   select 'standings', division, count(*)
--     from public.league_standings
--    where season = 1 and day_key = '2026-12-15'
--      and club_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65'
--    group by division
--    order by 1, 2;

begin;

with target as (
  select
    'online-435f631b-d2ab-499a-a278-ba2d77a50b65'::text as club_id,
    least(14, greatest(0, coalesce(lt.division, p.division, 0))) as keep_division
  from public.profiles p
  left join public.league_teams lt on lt.user_id = p.id
  where p.id = '435f631b-d2ab-499a-a278-ba2d77a50b65'::uuid
)
delete from public.league_rounds r
using target t
where r.season = 1
  and r.day_key = '2026-12-15'
  and (r.home_id = t.club_id or r.away_id = t.club_id)
  and r.division <> t.keep_division;

with target as (
  select
    'online-435f631b-d2ab-499a-a278-ba2d77a50b65'::text as club_id,
    least(14, greatest(0, coalesce(lt.division, p.division, 0))) as keep_division
  from public.profiles p
  left join public.league_teams lt on lt.user_id = p.id
  where p.id = '435f631b-d2ab-499a-a278-ba2d77a50b65'::uuid
)
delete from public.league_standings ls
using target t
where ls.season = 1
  and ls.day_key = '2026-12-15'
  and ls.club_id = t.club_id
  and ls.division <> t.keep_division;

commit;
