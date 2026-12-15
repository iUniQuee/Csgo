-- ONE-TIME FIX for Division 7 (Season 1, league day 2026-12-15): partial
-- round 16 (7 fixtures instead of 8) and standings that included the missing
-- MonQue vs TeamSolid match.
--
-- DO NOT RUN AUTOMATICALLY. Review the preview queries, then run this whole
-- file by hand in Supabase -> SQL Editor. It is idempotent: running it again
-- deletes 0 extra rows, writes the same 16 zeroed rows and keeps the same
-- marker.
--
-- What happened (cause):
--   * The reset marker is correct: from_round = 16.
--   * A client locked round 16 through `lock_league_round_fixtures` with all
--     8 pairs of the 16-club schedule. One pair was MonQue vs TeamSolid.
--   * `lockCompletedRounds` then treated one of those two clubs as a mid-day
--     move because its inferred division (local AI ladder / manager seat)
--     disagreed with division 7. It called `move_club_league_rounds`, which
--     deleted that club's row in division 7 — exactly the MonQue vs TeamSolid
--     fixture. The other 7 rows stayed.
--   * The standings table was computed from the full 8-fixture client plan
--     before that delete, so it still holds MonQue 1-0 and TeamSolid 0-1 while
--     `league_rounds` no longer has their fixture.
--   * The code fix makes today's persisted 16-club roster win over local /
--     manager divisions and stops treating an old `league_club_divisions`
--     day_key as stale.
--
-- What this file does (all in one transaction):
--   1. Deletes ALL recorded `league_rounds` rows for Season 1 / 2026-12-15 /
--      division 7 (the 7 partial round-16 rows).
--   2. Rebuilds `league_standings` division 7 for 2026-12-15 from the 16 clubs
--      in `league_club_divisions` as 16 rows at 0 played / 0 W / 0 D / 0 L /
--      0 RD / 0 points / empty form. Extra division 7 rows are removed.
--   3. Keeps the reset marker (Season 1, 2026-12-15, division 7,
--      from_round = 16). If missing, it is inserted.
--
-- After this SQL, the next client with the fixed build locks rounds 16..current
-- again through `lock_league_round_fixtures`: each elapsed round is written
-- whole (8 fixtures for 16 clubs), starting at round 16. The client cannot
-- write a partial round or a duplicate round.
--
-- Only Season 1 / day_key 2026-12-15 / division 7 is touched. Other days,
-- divisions, MonQue's division 0 rows, cards, squads, market, radar, OVR,
-- profiles and save_data are untouched. Promotion/relegation code is untouched.
--
-- Read-only preview BEFORE running:
--   select round, count(*) as fixtures
--     from public.league_rounds
--    where season = 1 and day_key = '2026-12-15' and division = 7
--    group by round order by round;
--   select count(*) as clubs, sum(played) as played, sum(wins) as wins,
--          sum(losses) as losses, sum(points) as points
--     from public.league_standings
--    where season = 1 and day_key = '2026-12-15' and division = 7;
--   select * from public.league_day_resets
--    where season = 1 and day_key = '2026-12-15' and division = 7;

begin;

-- 1. Remove the partial Division 7 day (all current round-16 rows).
delete from public.league_rounds r
 where r.season = 1
   and r.day_key = '2026-12-15'
   and r.division = 7;

-- 2. Division 7 standings: exactly the 16 registered clubs, all 0/0/0.
insert into public.league_standings (
  season, day_key, division, club_id, user_id, club_name, manager_name, kind,
  ovr, played, wins, draws, losses, round_diff, points, form, updated_at
)
select
  1,
  '2026-12-15',
  7,
  cd.club_id,
  cd.user_id,
  coalesce(nullif(cd.club_name, ''), 'CLUB'),
  coalesce(
    nullif(ls.manager_name, ''),
    case when cd.kind in ('human', 'player') then 'MANAGER' else 'AI MANAGER' end
  ),
  case when cd.kind in ('human', 'player') then cd.kind else 'bot' end,
  least(99, greatest(1, coalesce(ls.ovr, 50))),
  0, 0, 0, 0, 0, 0,
  '[]'::jsonb,
  now()
from public.league_club_divisions cd
left join public.league_standings ls
  on ls.season = 1
 and ls.day_key = '2026-12-15'
 and ls.division = 7
 and ls.club_id = cd.club_id
where cd.season = 1
  and cd.division = 7
on conflict (season, day_key, division, club_id) do update set
  user_id      = excluded.user_id,
  club_name    = excluded.club_name,
  manager_name = excluded.manager_name,
  kind         = excluded.kind,
  ovr          = excluded.ovr,
  played       = 0,
  wins         = 0,
  draws        = 0,
  losses       = 0,
  round_diff   = 0,
  points       = 0,
  form         = '[]'::jsonb,
  updated_at   = now();

-- Remove any extra division 7 row that is not one of the 16 registered clubs.
delete from public.league_standings ls
 where ls.season = 1
   and ls.day_key = '2026-12-15'
   and ls.division = 7
   and not exists (
     select 1
       from public.league_club_divisions cd
      where cd.season = 1
        and cd.division = 7
        and cd.club_id = ls.club_id
   );

-- 3. Keep the reset marker: Division 7 of 2026-12-15 starts again at round 16.
insert into public.league_day_resets (season, day_key, division, from_round)
values (1, '2026-12-15', 7, 16)
on conflict (season, day_key, division) do update set
  from_round = excluded.from_round,
  created_at = now();

commit;

-- Verification AFTER running (read-only):
--   * Division 7 rounds are empty, ready to be locked again from round 16:
--       select count(*) from public.league_rounds
--        where season = 1 and day_key = '2026-12-15' and division = 7;
--     Expected: 0.
--   * Division 7 standings: 16 rows, all 0/0/0:
--       select count(*) as clubs,
--              sum(played) as played, sum(wins) as wins,
--              sum(draws) as draws, sum(losses) as losses,
--              sum(round_diff) as round_diff, sum(points) as points
--         from public.league_standings
--        where season = 1 and day_key = '2026-12-15' and division = 7;
--     Expected: clubs = 16, every sum = 0.
--   * Reset marker is unchanged:
--       select * from public.league_day_resets
--        where season = 1 and day_key = '2026-12-15' and division = 7;
--     Expected: from_round = 16.
--   * After a fixed client opens the app, each elapsed round 16..current has
--     exactly 8 fixtures and all 16 clubs play each round:
--       select round, count(*) as fixtures,
--              count(distinct club_id) as clubs
--         from (
--           select round, home_id as club_id from public.league_rounds
--            where season = 1 and day_key = '2026-12-15' and division = 7
--           union all
--           select round, away_id as club_id from public.league_rounds
--            where season = 1 and day_key = '2026-12-15' and division = 7
--         ) r
--        group by round order by round;
--     Expected: every round has fixtures = 8 and clubs = 16.
--   * Standings then follow the recorded rounds with equal played counts:
--       select club_id, played, wins, draws, losses, round_diff, points
--         from public.league_standings
--        where season = 1 and day_key = '2026-12-15' and division = 7
--        order by points desc, round_diff desc, wins desc;
