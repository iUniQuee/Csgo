-- ONE-TIME REPAIR for the 2026-12-17 human `league_standings` rows.
--
-- Run this once in Supabase -> SQL Editor. It is idempotent: re-running it
-- writes the same values from the same `league_rounds` rows.
--
-- What went wrong:
--   * `league_standings` is a cache. The authority for played fixtures is the
--     insert-only `league_rounds` table.
--   * When `sync_league_standings` was not installed (or failed), the client
--     fell back to a direct upsert. RLS lets a manager write only their own
--     row and the AI rows, so another manager's human row stayed at the last
--     time that manager opened the app (for example 8 or 9 played matches).
--     AI rows were refreshed by every client, so they showed 14-16 played.
--   * This file recomputes every human row of Season 1 / 2026-12-17 from the
--     real `league_rounds` fixtures: played, wins, draws, losses, round_diff,
--     points and last-five form. It fixes OGL, BigBros, RedBull CS, MonQue and
--     any other human row of the day.
--
-- It does NOT delete or change `league_rounds`, `league_round_replay`, cards,
-- coins, profiles, save_data, OVR, or AI rows. It only updates the cached
-- human standings rows for the named day.
--
-- Read-only preview BEFORE running:
--   select division, club_id, club_name, played, wins, draws, losses,
--          round_diff, points
--     from public.league_standings
--    where season = 1 and day_key = '2026-12-17'
--      and (user_id is not null or kind in ('human', 'player')
--           or club_id like 'online-%')
--    order by division, points desc, round_diff desc;

begin;

with human_rows as (
  select ls.season, ls.day_key, ls.division, ls.club_id
    from public.league_standings ls
   where ls.season = 1
     and ls.day_key = '2026-12-17'
     and (
       ls.user_id is not null
       or ls.kind in ('human', 'player')
       or ls.club_id like 'online-%'
     )
),
matches as (
  -- One row per club per round. A club cannot play two fixtures in one round;
  -- this also keeps a duplicated bad row from counting twice.
  select distinct on (lr.division, lr.round, m.club_id)
         lr.division,
         lr.round,
         m.club_id,
         m.gf,
         m.ga
    from public.league_rounds lr
    cross join lateral (
      values
        (lr.home_id, lr.home_score, lr.away_score),
        (lr.away_id, lr.away_score, lr.home_score)
    ) as m(club_id, gf, ga)
   where lr.season = 1
     and lr.day_key = '2026-12-17'
   order by lr.division, lr.round, m.club_id, lr.locked_at, lr.home_id, lr.away_id
),
agg as (
  select m.division,
         m.club_id,
         count(*)::integer as played,
         count(*) filter (where m.gf > m.ga)::integer as wins,
         count(*) filter (where m.gf = m.ga)::integer as draws,
         count(*) filter (where m.gf < m.ga)::integer as losses,
         coalesce(sum(m.gf - m.ga), 0)::integer as round_diff,
         (
           count(*) filter (where m.gf > m.ga) * 3
           + count(*) filter (where m.gf = m.ga)
         )::integer as points,
         array_agg(
           case
             when m.gf > m.ga then 'W'
             when m.gf = m.ga then 'D'
             else 'L'
           end
           order by m.round, m.club_id
         ) as form_all
    from matches m
   group by m.division, m.club_id
),
computed as (
  select h.season,
         h.day_key,
         h.division,
         h.club_id,
         coalesce(a.played, 0)::integer as played,
         coalesce(a.wins, 0)::integer as wins,
         coalesce(a.draws, 0)::integer as draws,
         coalesce(a.losses, 0)::integer as losses,
         coalesce(a.round_diff, 0)::integer as round_diff,
         coalesce(a.points, 0)::integer as points,
         case
           when a.form_all is null then '[]'::jsonb
           else to_jsonb(
             a.form_all[
               greatest(1, array_length(a.form_all, 1) - 4)
               : array_length(a.form_all, 1)
             ]
           )
         end as form
    from human_rows h
    left join agg a
      on a.division = h.division
     and a.club_id = h.club_id
)
update public.league_standings ls
   set played = c.played,
       wins = c.wins,
       draws = c.draws,
       losses = c.losses,
       round_diff = c.round_diff,
       points = c.points,
       form = c.form,
       updated_at = now()
  from computed c
 where ls.season = c.season
   and ls.day_key = c.day_key
   and ls.division = c.division
   and ls.club_id = c.club_id;

commit;

-- Verification AFTER running (read-only):
--   * The four reported human rows should now match all 16 recorded rounds:
--       select division, club_id, club_name, played, wins, draws, losses,
--              round_diff, points
--         from public.league_standings
--        where season = 1 and day_key = '2026-12-17'
--          and club_name in ('OGL', 'BigBros', 'RedBull CS', 'MonQue')
--        order by division;
--     Expected: OGL 16 played, BigBros 16 played, RedBull CS 16 played,
--               MonQue 16 played / 16W / 48 points / RD +163.
--   * Every human row's played count equals its recorded fixture count:
--       with human_rows as (
--         select division, club_id
--           from public.league_standings
--          where season = 1 and day_key = '2026-12-17'
--            and (user_id is not null or kind in ('human', 'player')
--                 or club_id like 'online-%')
--       ),
--       counts as (
--         select lr.division, m.club_id, count(distinct lr.round) as played
--           from public.league_rounds lr
--           cross join lateral (
--             values (lr.home_id), (lr.away_id)
--           ) as m(club_id)
--          where lr.season = 1 and lr.day_key = '2026-12-17'
--          group by lr.division, m.club_id
--       )
--       select h.division, h.club_id, ls.played, coalesce(c.played, 0) as recorded
--         from human_rows h
--         join public.league_standings ls
--           on ls.season = 1 and ls.day_key = '2026-12-17'
--          and ls.division = h.division and ls.club_id = h.club_id
--         left join counts c
--           on c.division = h.division and c.club_id = h.club_id
--        where ls.played <> coalesce(c.played, 0);
--     Expected: 0 rows.
