-- ONE-TIME DEDUPE of 2026-12-15 league_rounds fixtures for ALL clubs.
--
-- DO NOT RUN AUTOMATICALLY. Review the preview first, then run this file by hand
-- in Supabase -> SQL Editor. It is not executed by the app.
--
-- Why this exists:
--   * `league_rounds` is insert-only for clients. Before the fixture list was
--     frozen, a mid-day seat change regenerated every elapsed round from the
--     new 16-club list and inserted additional `home_id|away_id` rows. One club
--     could then have two or more fixtures in the same round.
--   * This file keeps one fixture per club per round for 2026-12-15. For each
--     season + round it walks the rows from the earliest `locked_at` and keeps
--     a fixture only when neither club has already been kept in that round.
--     All other rows of the day are deleted.
--   * Only `league_rounds` rows with day_key = '2026-12-15' are touched. Cards,
--     squads, OVR, market, labels, save_data and slots are untouched.
--
-- Read-only preview BEFORE running (clubs with more than one fixture in a
-- round):
--   select season, round, club_id, count(*) as fixtures
--   from (
--     select season, round, home_id as club_id
--       from public.league_rounds
--      where day_key = '2026-12-15'
--     union all
--     select season, round, away_id as club_id
--       from public.league_rounds
--      where day_key = '2026-12-15'
--   ) x
--   group by season, round, club_id
--   having count(*) > 1
--   order by season, round, fixtures desc, club_id;
--
-- After running, verify the same preview returns zero rows. If any table still
-- shows the old records, recompute `league_standings` from the remaining
-- locked fixtures by reopening/refreshing the app while signed in on the league
-- day: `syncSeasonOne` replays `league_rounds` and rewrites the tables through
-- `sync_league_standings`. To force a fresh cache rebuild first, review and run
-- this optional statement, then reopen the app:
--
--   delete from public.league_standings
--    where season = 1
--      and day_key = '2026-12-15';

begin;

do $$
declare
  fixture_row record;
  current_round text;
  used_clubs text[];
  kept_rows integer := 0;
  deleted_rows integer := 0;
begin
  create temp table _league_round_dedupe_keep (
    season    integer not null,
    day_key   text    not null,
    division  integer not null,
    round     integer not null,
    home_id   text    not null,
    away_id   text    not null,
    primary key (season, day_key, division, round, home_id, away_id)
  ) on commit drop;

  -- Earliest locked fixture wins. When one club still has rows in two
  -- divisions for the same round, only the earliest of them is kept.
  for fixture_row in
    select lr.season, lr.day_key, lr.division, lr.round, lr.home_id, lr.away_id
      from public.league_rounds lr
     where lr.day_key = '2026-12-15'
     order by lr.season, lr.day_key, lr.round, lr.locked_at,
              lr.division, lr.home_id, lr.away_id
  loop
    if current_round is distinct from
       concat(fixture_row.season, '|', fixture_row.day_key, '|', fixture_row.round) then
      current_round := concat(fixture_row.season, '|', fixture_row.day_key, '|', fixture_row.round);
      used_clubs := array[]::text[];
    end if;

    -- Both clubs must still be unused in this round. This keeps one fixture
    -- per club and never keeps a half of a conflicting pair.
    if fixture_row.home_id = any(used_clubs)
       or fixture_row.away_id = any(used_clubs) then
      continue;
    end if;

    insert into _league_round_dedupe_keep (
      season, day_key, division, round, home_id, away_id
    ) values (
      fixture_row.season, fixture_row.day_key, fixture_row.division,
      fixture_row.round, fixture_row.home_id, fixture_row.away_id
    )
    on conflict do nothing;

    used_clubs := used_clubs || fixture_row.home_id || fixture_row.away_id;
    kept_rows := kept_rows + 1;
  end loop;

  delete from public.league_rounds lr
   where lr.day_key = '2026-12-15'
     and not exists (
       select 1
         from _league_round_dedupe_keep k
        where k.season = lr.season
          and k.day_key = lr.day_key
          and k.division = lr.division
          and k.round = lr.round
          and k.home_id = lr.home_id
          and k.away_id = lr.away_id
     );
  get diagnostics deleted_rows = row_count;

  raise notice '2026-12-15 league_rounds dedupe: kept %, deleted %', kept_rows, deleted_rows;
end
$$;

commit;
