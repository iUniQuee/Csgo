-- ONE-TIME RESET of Division 7 (Season 1, league day 2026-12-15) + the
-- server-side round lock.
--
-- DO NOT RUN AUTOMATICALLY. Review the preview queries below, then run this
-- whole file by hand in Supabase -> SQL Editor. It is idempotent: running it
-- again deletes 0 rows, writes the same 16 zeroed rows, and recreates the same
-- table/function/policies/grants.
--
-- Why this exists:
--   * Division 7 has 16 registered clubs in `league_club_divisions`:
--     15 eco clubs (ez-esports, havu-gaming, arcred, cybershoke, noble,
--     hype-gaming, jano-esports, reason-gaming, rebels-gaming, team-secret,
--     k23, ruby, budapest-five, teamsolid, wolsung) + MonQue
--     (`online-435f631b-d2ab-499a-a278-ba2d77a50b65`).
--   * Old tabs (old JS) locked rounds 0-15 with a shorter local 13-AI list
--     (6 fixtures per round, ARCRED and TeamSolid missing). MonQue also wrote
--     stale rows under division 0, and more duplicate rows were added later.
--   * The client now derives the day's club list from `league_club_divisions`
--     and writes one round at a time through `lock_league_round_fixtures`.
--
-- What this file does (all in one transaction):
--   1. Creates `public.league_day_resets (season, day_key, division, from_round)`.
--      It is readable by every client and writable only from SQL.
--   2. Deletes ALL `league_rounds` rows of Season 1 / 2026-12-15 / division 7,
--      and every MonQue row of that day in division 0.
--   3. Rebuilds `league_standings` division 7 for 2026-12-15 as 16 rows from
--      `league_club_divisions` (15 eco + MonQue), all 0 played / 0 W / 0 D /
--      0 L / 0 RD / 0 points / empty form. TeamSolid enters at 0/0.
--   4. Removes MonQue's stale division 0 standings row and recomputes the
--      rest of division 0's standings from the remaining recorded rounds.
--   5. Writes the marker (season 1, 2026-12-15, division 7, from_round = 16):
--      the client generates nothing before round 16 and starts 16 clubs at
--      0/0 for rounds 16-23 (8 rounds, 8 fixtures per round, every club plays
--      8 matches).
--   6. Creates `public.lock_league_round_fixtures(...)`: advisory lock on
--      (season, day, division, round) + one INSERT of the whole round. Only
--      the first caller writes; later callers write 0 rows. Rounds before the
--      reset marker are rejected. Direct client INSERT on `league_rounds` is
--      revoked, so an old JS tab is refused by the server.
--
-- Only Season 1 / day_key 2026-12-15 / division 7 (and MonQue's rows in
-- division 0 on that day) are touched. Other days, divisions, cards, squads,
-- OVR, market, radar, profiles and save_data are untouched. Promotion and
-- relegation code is untouched.
--
-- Read-only preview BEFORE running:
--   select 'rounds' as source, division, round, count(*) as rows
--     from public.league_rounds
--    where season = 1 and day_key = '2026-12-15' and division in (0, 7)
--    group by division, round order by division, round;
--   select division, count(*) as clubs
--     from public.league_standings
--    where season = 1 and day_key = '2026-12-15' and division in (0, 7)
--    group by division order by division;
--   select division, count(*) as registry_clubs
--     from public.league_club_divisions
--    where season = 1 and division = 7
--    group by division;

begin;

-- 1. Reset markers. A row means: for this season/day/division, rounds before
--    `from_round` do not exist and must never be generated or locked.
create table if not exists public.league_day_resets (
  season     integer     not null,
  day_key    text        not null,
  division   integer     not null check (division >= 0 and division <= 14),
  from_round integer     not null check (from_round >= 0 and from_round <= 24),
  created_at timestamptz not null default now(),
  primary key (season, day_key, division)
);

alter table public.league_day_resets enable row level security;

drop policy if exists "league day resets are public" on public.league_day_resets;
create policy "league day resets are public"
  on public.league_day_resets for select
  using (true);

grant select on table public.league_day_resets to anon, authenticated;
grant all on table public.league_day_resets to service_role;
-- No INSERT/UPDATE/DELETE policy or grant on purpose: only SQL writes markers.

-- 2. Delete today's Division 7 rounds and MonQue's division 0 rounds.
delete from public.league_rounds r
 where r.season = 1
   and r.day_key = '2026-12-15'
   and r.division = 7;

delete from public.league_rounds r
 where r.season = 1
   and r.day_key = '2026-12-15'
   and r.division = 0
   and (r.home_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65'
     or r.away_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65');

-- 3. Division 7 standings: exactly the 16 registered clubs, all 0/0/0.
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

-- 4. Division 0: drop MonQue's stale row, then recompute the remaining table
--    from the remaining recorded rounds (same replay as the app sync).
delete from public.league_standings ls
 where ls.season = 1
   and ls.day_key = '2026-12-15'
   and ls.division = 0
   and ls.club_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65';

with matches as (
  select r.division, r.round, r.home_id as club_id,
         r.home_score as gf, r.away_score as ga
    from public.league_rounds r
   where r.season = 1
     and r.day_key = '2026-12-15'
     and r.division = 0
  union all
  select r.division, r.round, r.away_id as club_id,
         r.away_score as gf, r.home_score as ga
    from public.league_rounds r
   where r.season = 1
     and r.day_key = '2026-12-15'
     and r.division = 0
),
agg as (
  select m.division,
         m.club_id,
         count(*)::integer as played,
         count(*) filter (where m.gf > m.ga)::integer as wins,
         count(*) filter (where m.gf = m.ga)::integer as draws,
         count(*) filter (where m.gf < m.ga)::integer as losses,
         coalesce(sum(m.gf - m.ga), 0)::integer as round_diff,
         (count(*) filter (where m.gf > m.ga) * 3
          + count(*) filter (where m.gf = m.ga))::integer as points,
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
     and ls.division = 0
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
   and ls.division = 0
   and ls.club_id = c.club_id;

-- 5. Marker: Division 7 of 2026-12-15 starts again at round 16.
insert into public.league_day_resets (season, day_key, division, from_round)
values (1, '2026-12-15', 7, 16)
on conflict (season, day_key, division) do update set
  from_round = excluded.from_round,
  created_at = now();

-- 6. Server-side round lock. One call writes one whole round of one division:
--    * an advisory transaction lock serializes callers for the same key;
--    * the first caller inserts every fixture of the round in one INSERT;
--    * later callers see rows already exist and insert 0 rows (first writer
--      wins, no duplicate rows);
--    * rounds before a reset marker are refused;
--    * only the current league day (UTC+8) is accepted.
create or replace function public.lock_league_round_fixtures(
  p_season   integer,
  p_day_key  text,
  p_division integer,
  p_round    integer,
  p_fixtures jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today      text := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD');
  v_season     integer := greatest(1, coalesce(p_season, 1));
  v_division   integer := least(14, greatest(0, coalesce(p_division, 0)));
  v_round      integer := coalesce(p_round, -1);
  v_from_round integer;
  v_existing   integer := 0;
  v_inserted   integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Sign in before locking a league round.' using errcode = '42501';
  end if;

  if p_day_key is null or p_day_key <> v_today then
    return jsonb_build_object(
      'ok', false, 'reason', 'not-current-day',
      'season', v_season, 'day_key', p_day_key,
      'division', v_division, 'round', v_round, 'inserted', 0
    );
  end if;

  if v_round < 0 or v_round > 23 then
    return jsonb_build_object(
      'ok', false, 'reason', 'round-out-of-range',
      'season', v_season, 'day_key', p_day_key,
      'division', v_division, 'round', v_round, 'inserted', 0
    );
  end if;

  if p_fixtures is null or jsonb_typeof(p_fixtures) <> 'array'
     or jsonb_array_length(p_fixtures) = 0
     or jsonb_array_length(p_fixtures) > 16 then
    return jsonb_build_object(
      'ok', false, 'reason', 'bad-fixtures',
      'season', v_season, 'day_key', p_day_key,
      'division', v_division, 'round', v_round, 'inserted', 0
    );
  end if;

  -- A reset division starts at its marker round. Earlier rounds are refused so
  -- an old tab can never bring them back.
  select r.from_round
    into v_from_round
    from public.league_day_resets r
   where r.season = v_season
     and r.day_key = p_day_key
     and r.division = v_division;

  if v_from_round is not null and v_round < v_from_round then
    return jsonb_build_object(
      'ok', false, 'reason', 'before-reset',
      'season', v_season, 'day_key', p_day_key,
      'division', v_division, 'round', v_round,
      'from_round', v_from_round, 'inserted', 0
    );
  end if;

  -- Serialize every writer of this exact round. The lock is released at commit.
  perform pg_advisory_xact_lock(
    hashtextextended(
      'league_round|' || v_season::text || '|' || p_day_key || '|'
      || v_division::text || '|' || v_round::text,
      0
    )
  );

  select count(*)
    into v_existing
    from public.league_rounds lr
   where lr.season = v_season
     and lr.day_key = p_day_key
     and lr.division = v_division
     and lr.round = v_round;

  if v_existing > 0 then
    return jsonb_build_object(
      'ok', true, 'reason', 'already-locked',
      'season', v_season, 'day_key', p_day_key,
      'division', v_division, 'round', v_round,
      'inserted', 0, 'existing', v_existing
    );
  end if;

  insert into public.league_rounds (
    season, day_key, division, round, home_id, away_id,
    home_score, away_score, engine, locked_at
  )
  select
    v_season,
    p_day_key,
    v_division,
    v_round,
    trim(f.home_id),
    trim(f.away_id),
    f.home_score,
    f.away_score,
    coalesce(nullif(trim(f.engine), ''), 'radar-series-v4'),
    now()
  from jsonb_to_recordset(p_fixtures) as f(
    home_id text, away_id text, home_score integer,
    away_score integer, engine text
  )
  where coalesce(trim(f.home_id), '') <> ''
    and coalesce(trim(f.away_id), '') <> ''
    and trim(f.home_id) <> trim(f.away_id)
  on conflict (season, day_key, division, round, home_id, away_id) do nothing;

  get diagnostics v_inserted = row_count;

  return jsonb_build_object(
    'ok', true, 'reason', 'locked',
    'season', v_season, 'day_key', p_day_key,
    'division', v_division, 'round', v_round,
    'inserted', v_inserted, 'existing', v_existing
  );
end;
$$;

revoke all on function public.lock_league_round_fixtures(integer, text, integer, integer, jsonb) from public;
grant execute on function public.lock_league_round_fixtures(integer, text, integer, integer, jsonb) to authenticated;
grant all on function public.lock_league_round_fixtures(integer, text, integer, integer, jsonb) to service_role;

-- Close direct client INSERT on league_rounds. New clients write through the
-- function above; old tabs that still call `from('league_rounds').insert/upsert`
-- get a server permission error and cannot write a duplicate round.
drop policy if exists "insert league rounds" on public.league_rounds;
revoke insert, update, delete, truncate on public.league_rounds from anon, authenticated;
grant select on public.league_rounds to anon, authenticated;
grant all on public.league_rounds to service_role;

commit;

-- Verification AFTER running (read-only):
--   * Division 7 standings: 16 rows, all 0/0/0:
--       select count(*) as clubs,
--              sum(played) as played, sum(wins) as wins,
--              sum(losses) as losses, sum(points) as points
--         from public.league_standings
--        where season = 1 and day_key = '2026-12-15' and division = 7;
--     Expected: clubs = 16, every sum = 0.
--   * Division 7 rounds are empty until round 16:
--       select count(*) from public.league_rounds
--        where season = 1 and day_key = '2026-12-15' and division = 7;
--     Expected: 0.
--   * MonQue has no division 0 rows on 2026-12-15:
--       select count(*) from public.league_rounds
--        where season = 1 and day_key = '2026-12-15' and division = 0
--          and (home_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65'
--            or away_id = 'online-435f631b-d2ab-499a-a278-ba2d77a50b65');
--     Expected: 0.
--   * Reset marker exists:
--       select * from public.league_day_resets
--        where season = 1 and day_key = '2026-12-15' and division = 7;
--     Expected: from_round = 16.
--   * After the client plays rounds 16-23, every division 7 club has 8 played
--     and total wins = total losses:
--       select count(*) as clubs, min(played) as min_played,
--              max(played) as max_played, sum(wins) as wins,
--              sum(losses) as losses, sum(points) as points
--         from public.league_standings
--        where season = 1 and day_key = '2026-12-15' and division = 7;
--     Expected: clubs = 16, min_played = max_played = 8, wins = losses = 64.
--   * Old tab insert is refused (run while signed in as authenticated):
--     insert into public.league_rounds (...) values (...) -> permission denied.
