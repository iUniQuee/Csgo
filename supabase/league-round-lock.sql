-- Season 1 round lock: the permanent record of every completed :30 fixture.
--
-- Run this once in Supabase → SQL Editor. It is idempotent.
--
-- Why this exists:
--   * Fixture scores are now OVR-weighted, so they depend on the two clubs'
--     effective Team OVR (cards + chemistry + coach) at the moment the round is
--     played. Recomputing an old round with today's ratings would silently
--     rewrite history every time a manager upgrades a card.
--   * `league_rounds` therefore stores the first recorded score of every
--     fixture, keyed by season + league day + division + round + pair.
--   * The table is INSERT-ONLY for clients: there is no UPDATE or DELETE policy,
--     so a locked round can never be re-rolled or patched afterwards. Card
--     upgrades only affect rounds that have not been played yet.
--
-- `league_standings` still holds the readable table; it is rebuilt from these
-- locked fixtures, so every client and both leaderboards agree.

create table if not exists public.league_rounds (
  season      integer     not null default 1,
  day_key     text        not null,
  division    integer     not null check (division >= 0 and division <= 14),
  round       integer     not null check (round >= 0 and round <= 23),
  home_id     text        not null,
  away_id     text        not null,
  home_score  integer     not null check (home_score >= 0 and home_score <= 13),
  away_score  integer     not null check (away_score >= 0 and away_score <= 13),
  -- Records which engine produced the lock ('ovr-weighted-v2'), so an old
  -- 50/50 fixture can be told apart from a strength-weighted one.
  engine      text        not null default 'ovr-weighted-v2',
  locked_at   timestamptz not null default now(),
  primary key (season, day_key, division, round, home_id, away_id),
  -- A fixture is either a 12:12 draw or a 13:x win for one side.
  constraint league_rounds_score_shape check (
    (home_score = away_score and home_score = 12)
    or (home_score <> away_score and (home_score = 13 or away_score = 13))
  ),
  constraint league_rounds_pair check (home_id <> away_id)
);

-- One read loads a whole league day (all divisions, all elapsed rounds).
create index if not exists league_rounds_day_idx
  on public.league_rounds (season, day_key, division, round);

alter table public.league_rounds enable row level security;

-- Every manager may read the locked fixtures (the shared tables derive from them).
drop policy if exists "league rounds are public" on public.league_rounds;
create policy "league rounds are public"
  on public.league_rounds for select
  using (true);

-- Any signed-in manager may record a not-yet-locked fixture. The engine is
-- deterministic for the strengths in play, so every client writes the same
-- values and the primary key makes the first writer win.
drop policy if exists "insert league rounds" on public.league_rounds;
create policy "insert league rounds"
  on public.league_rounds for insert to authenticated
  with check (true);

-- No UPDATE and no DELETE policy on purpose: a locked round is permanent.

grant select on public.league_rounds to anon, authenticated;
grant insert on public.league_rounds to authenticated;
grant all on public.league_rounds to service_role;
