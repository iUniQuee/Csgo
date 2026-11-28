-- Global Top Clubs leaderboard columns.
-- Safe to run more than once. Existing rows are backfilled from league_teams.
-- The app also has a runtime fallback, so it keeps working before this is run.

alter table public.profiles add column if not exists team_ovr integer not null default 50;
alter table public.profiles add column if not exists wins integer not null default 0;
alter table public.profiles add column if not exists losses integer not null default 0;
alter table public.profiles add column if not exists round_diff integer not null default 0;
alter table public.profiles add column if not exists points integer not null default 0;

create index if not exists profiles_global_rank_idx
  on public.profiles (division desc, points desc, team_ovr desc);

-- Pull the live seat record onto the club registry row. Profiles without a
-- league_teams row keep their defaults and still appear in the leaderboard.
update public.profiles as p
set division = coalesce(lt.division, p.division, 0),
    team_ovr = coalesce(lt.squad_ovr, p.team_ovr, 50),
    wins = coalesce(lt.wins, p.wins, 0),
    losses = coalesce(lt.losses, p.losses, 0),
    round_diff = coalesce(lt.round_diff, p.round_diff, 0),
    points = coalesce(lt.points, p.points, 0),
    updated_at = now()
from public.league_teams as lt
where lt.user_id = p.id;

-- Ensure every registered club is readable by the public leaderboard.
grant select on public.profiles to anon, authenticated;
