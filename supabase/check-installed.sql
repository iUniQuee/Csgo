-- ============================================================================
-- CS MANAGER — INSTALLED / MISSING DIAGNOSTIC (READ-ONLY)
--
-- Run this in Supabase -> SQL Editor. It creates and changes nothing.
-- It answers one question: which objects the app calls actually exist in this
-- database, and therefore which `supabase/*.sql` file still has to be run.
--
-- Expected install order:
--   1. schema.sql
--   2. season-one-standings.sql
--   3. league-round-lock.sql
--   4. league-standings-sync.sql   (season-aware 2-arg version)
--   5. league-day-finalize.sql     (server promotion/relegation + AI registry)
--   5b. league-monthly-relegation.sql (monthly human-only relegation)
--   6. card-serials.sql / live-drops.sql / live-social.sql / global-chat.sql /
--      global-leaderboard.sql / p2p-trades.sql   (independent features)
-- ============================================================================

with required_tables(name, note) as (values
  ('profiles',                  'account, club, division, save_data'),
  ('league_teams',              'real manager seat (division, record)'),
  ('league_standings',          'canonical 16-club division tables'),
  ('league_rounds',             'locked :30 fixtures (insert-only history)'),
  ('league_club_divisions',     'AI + human division registry (finalize output)'),
  ('league_finalized_days',     'finalize receipt per closed day'),
  ('league_monthly_relegation', 'monthly human relegation receipt'),
  ('market_listings',           'transfer market'),
  ('p2p_trades',                'manager-to-manager trades'),
  ('card_serial_claims',        'serial / 1-of-1 claims'),
  ('live_drops',                'live drop feed'),
  ('global_chat',               'global chat'),
  ('global_presence',           'online managers heartbeat'),
  ('one_of_one_claims',         'legacy, no client code uses it (optional)')
)
select
  'TABLE' as kind,
  r.name as object,
  (to_regclass('public.' || r.name) is not null) as installed,
  r.note
from required_tables r

union all

select
  'FUNCTION',
  f.signature,
  (to_regprocedure('public.' || f.signature) is not null),
  f.note
from (values
  ('sync_league_standings(jsonb,integer)',
   'season-aware standings write path. If only the 1-arg version exists, re-run league-standings-sync.sql'),
  ('reset_league_day(text,text,integer)',
   'one-time clean recompute of a league day (league-standings-sync.sql)'),
  ('finalize_league_day(integer,text)',
   'server promotion/relegation + AI registry (league-day-finalize.sql)'),
  ('apply_monthly_human_relegation(text)',
   'monthly human-only relegation (league-monthly-relegation.sql)'),
  ('monthly_drop_places(integer)',
   'monthly drop size by division tier (league-monthly-relegation.sql)'),
  ('keep_server_league_division()',
   'trigger function that stops a stale autosave undoing a server move (league-day-finalize.sql)'),
  ('handle_new_user()',
   'creates the profile row on sign-up (schema.sql)')
) as f(signature, note)

union all

select
  'FUNCTION (legacy)',
  'sync_league_standings(jsonb)',
  (to_regprocedure('public.sync_league_standings(jsonb)') is not null),
  'old season-1-only signature; the client sends p_season, so this version cannot serve it'

union all

select
  'FUNCTION (legacy)',
  'reset_league_day(text,text)',
  (to_regprocedure('public.reset_league_day(text,text)') is not null),
  'old signature; the client sends p_season, so this version cannot serve it'

union all

select
  'TRIGGER',
  'keep_server_league_division on public.profiles',
  exists (
    select 1 from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where t.tgname = 'keep_server_league_division'
      and n.nspname = 'public' and c.relname = 'profiles'
  ),
  'blocks a stale autosave from overwriting a server division move'

union all

select
  'TRIGGER',
  'keep_server_league_division on public.league_teams',
  exists (
    select 1 from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where t.tgname = 'keep_server_league_division'
      and n.nspname = 'public' and c.relname = 'league_teams'
  ),
  'same guard for the league_teams seat'

union all

select
  'TRIGGER',
  'on_auth_user_created on auth.users',
  exists (
    select 1
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    where t.tgname = 'on_auth_user_created'
      and n.nspname = 'auth'
  ),
  'creates a profile for every new account (schema.sql)'

union all

select
  'COLUMN',
  'profiles.' || want.column_name,
  exists (
    select 1 from information_schema.columns col
    where col.table_schema = 'public' and col.table_name = 'profiles'
      and col.column_name = want.column_name
  ),
  'leaderboard / record column'
from (values ('team_ovr'), ('wins'), ('losses'), ('round_diff'), ('points')) as want(column_name)

union all

select
  'COLUMN',
  'league_standings.' || want.column_name,
  exists (
    select 1 from information_schema.columns col
    where col.table_schema = 'public' and col.table_name = 'league_standings'
      and col.column_name = want.column_name
  ),
  'canonical table column'
from (values ('season'), ('day_key'), ('division'), ('club_id'), ('user_id'),
             ('manager_name'), ('kind'), ('ovr'), ('played'), ('wins'),
             ('draws'), ('losses'), ('round_diff'), ('points'), ('form')) as want(column_name)

order by kind, object;

-- ============================================================================
-- OPTIONAL DATA CHECKS
-- Run these only after the table/function inventory above shows the objects.
-- ============================================================================

-- A. Today's canonical rows per division. Every division must be exactly 16.
--    `rows <> 16` means the division is incomplete (finalize will skip it) or
--    stale rows were never pruned (only league-standings-sync.sql prunes).
-- select day_key, division, count(*) as rows
-- from public.league_standings
-- where season = 1 and day_key = to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD')
-- group by day_key, division
-- order by division;

-- B. Which days the server actually finalized, and how many clubs moved.
-- select * from public.league_finalized_days order by finalized_at desc limit 10;

-- C. The closed day's table exactly as `finalize_league_day` ranked it.
--    Compare this rank with what the League screen showed at 23:59.
-- select division, club_id, user_id, club_name, played, wins, losses, points,
--        rank() over (partition by division
--                     order by points desc, round_diff desc, wins desc, ovr desc,
--                              club_name asc, club_id asc) as rank
-- from public.league_standings
-- where season = 1 and day_key = '<CLOSED_DAY_YYYY-MM-DD>'
-- order by division, rank;

-- D. One account with more than one club id in the same division: the finalize
--    ranks each row separately, so a stale duplicate can promote/relegate the
--    wrong seat.
-- select day_key, division, user_id, count(*) as rows, array_agg(club_id) as club_ids
-- from public.league_standings
-- where season = 1 and user_id is not null
-- group by day_key, division, user_id
-- having count(*) > 1;

-- E. What the server currently believes about your own seat.
-- select p.id, p.division as profile_division, lt.division as team_division
-- from public.profiles p
-- left join public.league_teams lt on lt.user_id = p.id
-- where p.id = '<YOUR_USER_ID>';
