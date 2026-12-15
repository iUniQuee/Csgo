-- ONE-TIME REPAIR for MonQue's 2026-12-15 league rows.
--
-- DO NOT RUN AUTOMATICALLY. Review the preview below, then run this file by
-- hand in Supabase -> SQL Editor. It is not executed by the app.
--
-- What went wrong:
--   * Division 7 has 14 clubs: 13 AI clubs (`eco-*`) and MonQue
--     (club_id online-435f631b-d2ab-499a-a278-ba2d77a50b65, user id
--     435f631b-d2ab-499a-a278-ba2d77a50b65).
--   * At 01:17 UTC the division's recorded rounds 0-8 were locked with 6
--     fixtures per round between the 13 AI clubs (one AI has a bye). Rounds
--     9-12 were locked the same way at 01:40, 02:40, 03:46 and 04:40 UTC.
--     MonQue was not in any of those fixtures.
--   * At 04:45:01 UTC four wrong rows for MonQue were written under division 0
--     (rounds 9-12, all MonQue 13-0 wins).
--   * At 04:54:50-51 UTC (a reload after the 1ee594f build) thirteen wrong rows
--     for MonQue were written under division 7 (rounds 0-12, all MonQue 13-0
--     wins; one was 13-1 vs K23). The old partial-round fill treated the
--     6-fixture rounds as incomplete for a 14-club division and added a seventh
--     fixture for MonQue into already-played rounds.
--   * At 04:56:54-57 UTC `league_standings` was rewritten from those wrong
--     rows (MonQue 13/0, +168, 39 points, rank 1).
--
-- What this file does (all in one transaction):
--   1. Deletes only those 17 `league_rounds` rows: MonQue's 13 rows in division
--      7 (rounds 0-12, locked 04:54:50-51) and MonQue's 4 rows in division 0
--      (rounds 9-12, locked 04:45:01). The time window and division/round
--      filters keep every other row of the day untouched.
--   2. Removes stale `league_standings` copies of MonQue in divisions other
--      than 7 (a club has only one division per day).
--   3. Recomputes the records of `league_standings` rows in the affected
--      divisions (0 and 7) from the remaining `league_rounds` rows: played,
--      wins, draws, losses, round_diff, points and last-five form. This is the
--      exact same replay the app's existing rebuild (`syncSeasonOne` ->
--      `persistDivisionTable` -> `sync_league_standings`) computes from the
--      recorded fixtures, done here so the cached table is right immediately
--      even before the next app load. Opening the app afterwards runs the same
--      rebuild again through `sync_league_standings` and writes the same rows.
--
-- How MonQue is scored after the delete:
--   * The 13 AI clubs' recorded rounds 0-12 keep their 6 fixtures per round
--     (12 of the 13 AI clubs play each round, one AI has a bye). MonQue has no
--     fixture in rounds 0-12, so its record starts at 0 played, 0/0/0, 0 points.
--     That is correct: a club that was not in the recorded round must not get
--     a retroactive 13-0 win added to it.
--   * The fixed client freezes every round that has at least one row in
--     `league_rounds` and only generates fixtures for rounds with no recorded
--     row. MonQue therefore plays only in newly reached unrecorded rounds
--     (round 13 onward), where the current 14-club round-robin schedule pairs
--     it with one AI club per round.
--   * Do NOT insert replacement 13-0 rows for MonQue into rounds 0-12. Leave
--     the remaining recorded fixtures as they are; AI clubs keep their existing
--     results and MonQue stays at 0 played until the next unrecorded round.
--
-- Only 2026-12-15 league rows of MonQue and the cached standings of divisions
-- 0 and 7 are touched. Cards, squads, OVR, market, labels, save_data and slots
-- are untouched. Re-running this file deletes 0 rows and writes the same
-- standings values, so it is idempotent.
--
-- Read-only preview BEFORE running (should list the target rows):
--   select division, round, count(*) as rows,
--          min(locked_at) as first_locked, max(locked_at) as last_locked
--     from public.league_rounds
--    where season = 1 and day_key = '2026-12-15'
--      and (home_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65'
--        or away_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65')
--    group by division, round
--    order by division, round;

begin;

-- 1. Delete only the 17 wrong MonQue fixtures written at 04:45 and 04:54 UTC.
do $$
declare
  v_deleted integer := 0;
begin
  delete from public.league_rounds r
   where r.season = 1
     and r.day_key = '2026-12-15'
     and (r.home_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65'
       or r.away_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65')
     and (
       (r.division = 7 and r.round between 0 and 12)
       or (r.division = 0 and r.round between 9 and 12)
     )
     and r.locked_at >= timestamptz '2026-12-15 04:45:00+00'
     and r.locked_at <  timestamptz '2026-12-15 04:56:00+00';
  get diagnostics v_deleted = row_count;
  raise notice 'MonQue repair: deleted % league_rounds rows', v_deleted;
end
$$;

-- 2. Remove MonQue's stale standings copies in old divisions.
delete from public.league_standings ls
 where ls.season = 1
   and ls.day_key = '2026-12-15'
   and ls.club_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65'
   and ls.division <> 7;

-- 3. Recompute division 0 and division 7 standings from the remaining
--    recorded fixtures (same replay as the app's sync rebuild).
with matches as (
  select r.division, r.round, r.home_id as club_id,
         r.home_score as gf, r.away_score as ga
    from public.league_rounds r
   where r.season = 1
     and r.day_key = '2026-12-15'
     and r.division in (0, 7)
  union all
  select r.division, r.round, r.away_id as club_id,
         r.away_score as gf, r.home_score as ga
    from public.league_rounds r
   where r.season = 1
     and r.day_key = '2026-12-15'
     and r.division in (0, 7)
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
           case when m.gf > m.ga then 'W'
                when m.gf = m.ga then 'D'
                else 'L' end
           order by m.round, m.club_id
         ) as form_all
    from matches m
   group by m.division, m.club_id
),
base as (
  select ls.division, ls.club_id
    from public.league_standings ls
   where ls.season = 1
     and ls.day_key = '2026-12-15'
     and ls.division in (0, 7)
),
computed as (
  select b.division,
         b.club_id,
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
    from base b
    left join agg a
      on a.division = b.division
     and a.club_id = b.club_id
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
 where ls.season = 1
   and ls.day_key = '2026-12-15'
   and ls.division = c.division
   and ls.club_id = c.club_id;

commit;

-- After running, verify (read-only):
--   * MonQue has no league_rounds rows in division 0 or 7 from 04:45/04:54:
--       select division, count(*) from public.league_rounds
--        where season = 1 and day_key = '2026-12-15'
--          and (home_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65'
--            or away_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65')
--        group by division;
--   * Division 7's MonQue row is 0 played / 0 points until round 13 is
--     recorded, and AI clubs keep the results of recorded rounds 0-12.
--   * Total wins = total losses in each rebuilt division:
--       select division, sum(wins) as wins, sum(losses) as losses,
--              sum(draws) as draws, sum(round_diff) as rd
--         from public.league_standings
--        where season = 1 and day_key = '2026-12-15' and division in (0, 7)
--        group by division;
