-- Season 1 shared Division Standings (the canonical league table).
--
-- Run this once in Supabase → SQL Editor. It is idempotent: re-running it only
-- re-creates the same table, policies and grants.
--
-- Why this exists:
--   * Before it, every browser re-simulated the 15 AI clubs of its own division,
--     so two managers in the same division could read different tables.
--   * `league_standings` now holds one row per club of every division for the
--     current league day (00:00 UTC+8). The client recomputes all 15 divisions
--     deterministically for the completed :30 rounds and writes the rows, and
--     every manager reads this one shared table.
--   * `Дэлхийн шилдэг клубүүд` (Global Top Clubs) reads the same rows, so the
--     leaderboard and the League Standings always match 100%. The legacy
--     `profiles.wins/losses/round_diff/points` columns are no longer displayed,
--     which is what removes the stale pre-Season 1 `11W 6L` / `0/0` records.
--
-- Nothing here touches cards, squads, portraits or the existing profile saves.

create table if not exists public.league_standings (
  season        integer     not null default 1,
  day_key       text        not null,
  division      integer     not null check (division >= 0 and division <= 14),
  club_id       text        not null,
  user_id       uuid        references public.profiles (id) on delete cascade,
  club_name     text        not null default 'CLUB',
  manager_name  text        not null default 'MANAGER',
  kind          text        not null default 'bot' check (kind in ('bot', 'human', 'player')),
  ovr           integer     not null default 50,
  played        integer     not null default 0,
  wins          integer     not null default 0,
  draws         integer     not null default 0,
  losses        integer     not null default 0,
  round_diff    integer     not null default 0,
  points        integer     not null default 0,
  form          jsonb       not null default '[]'::jsonb,
  updated_at    timestamptz not null default now(),
  primary key (season, day_key, division, club_id)
);

-- The division table and the global leaderboard both read this ordering.
create index if not exists league_standings_table_idx
  on public.league_standings (season, day_key, division, points desc, round_diff desc);

create index if not exists league_standings_global_idx
  on public.league_standings (season, day_key, division desc, points desc, ovr desc);

alter table public.league_standings enable row level security;

-- Every manager may read every division (needed for the shared tables and the
-- global leaderboard).
drop policy if exists "league standings are public" on public.league_standings;
create policy "league standings are public"
  on public.league_standings for select
  using (true);

-- AI clubs have no owner. Any signed-in manager may (re)write them: the values
-- are derived deterministically, so every client writes the exact same rows.
drop policy if exists "insert bot standings" on public.league_standings;
create policy "insert bot standings"
  on public.league_standings for insert to authenticated
  with check (user_id is null);

drop policy if exists "update bot standings" on public.league_standings;
create policy "update bot standings"
  on public.league_standings for update to authenticated
  using (user_id is null)
  with check (user_id is null);

-- A real manager's row is written by that manager only.
drop policy if exists "insert own standing" on public.league_standings;
create policy "insert own standing"
  on public.league_standings for insert to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "update own standing" on public.league_standings;
create policy "update own standing"
  on public.league_standings for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select on public.league_standings to anon, authenticated;
grant insert, update on public.league_standings to authenticated;
grant all on public.league_standings to service_role;

-- Keep the live seat and the club registry on the same division, so a manager
-- can never appear in two division tables at once.
update public.profiles as p
set division = lt.division,
    updated_at = now()
from public.league_teams as lt
where lt.user_id = p.id
  and p.division is distinct from lt.division;

-- Only the current league day is authoritative: drop any pre-Season 1 rows a
-- previous run may have left behind so nothing stale can be read.
delete from public.league_standings where season < 1;
