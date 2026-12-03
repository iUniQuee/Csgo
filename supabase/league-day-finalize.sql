-- Canonical end-of-day promotion / relegation (Mission 2).
--
-- Run this once in Supabase → SQL Editor after `league-standings-sync.sql`.
-- It is idempotent: re-running only replaces the same objects.
--
-- What it does:
--   * `finalize_league_day(p_season, p_day_key)` reads the closed day's
--     canonical `league_standings` rows — the same 16-club tables Division
--     Standings and Global Top Clubs display — and ranks every division by
--     points → round difference → wins → OVR.
--   * Ranks 1–3 climb one division and ranks 14–16 drop one, bounded to
--     Division 1–15. A division without a complete 16-club row set is never
--     moved, so an unsynced day cannot reshuffle a table.
--   * Real managers are moved in BOTH `league_teams` and `profiles`, so every
--     reader (League Standings, Global Top Clubs, the client autosave) sees the
--     same division.
--   * AI clubs have no `profiles` / `league_teams` row, so their canonical
--     destination is recorded in `league_club_divisions`. The client reads that
--     registry and seats the AI clubs there, which keeps every browser's AI
--     pool identical instead of letting each local AI walk diverge.
--
-- Idempotency:
--   * Every write is an absolute target computed from the same fixed day's
--     rows, so replaying a day writes the same divisions again — a club can
--     never be moved twice by a retry or by two clients finishing at once.
--   * `league_finalized_days` is only a receipt (counts + timestamp); it does
--     not gate the pass, so a division that filled in later can still be moved.
--
-- Safety:
--   * Only a day that has already closed (strictly before today in UTC+8) can be
--     finalized; today's table is never shuffled mid-day.
--   * Both tables are read-only for clients: they have a public SELECT policy
--     and no INSERT/UPDATE/DELETE policy, so only this security-definer RPC can
--     move a club. Nothing here touches cards, squads or `save_data`.

create table if not exists public.league_club_divisions (
  season     integer     not null,
  club_id    text        not null,
  user_id    uuid        null references public.profiles (id) on delete set null,
  club_name  text        not null default 'CLUB',
  kind       text        not null default 'bot',
  division   integer     not null default 0,
  -- The closed day whose table produced this destination, so a stale registry
  -- can never override the current AI ladder.
  day_key    text        not null default '',
  updated_at timestamptz not null default now(),
  primary key (season, club_id)
);

alter table public.league_club_divisions add column if not exists day_key text not null default '';

create index if not exists league_club_divisions_rank_idx
  on public.league_club_divisions (season, division, kind);

create table if not exists public.league_finalized_days (
  season       integer     not null,
  day_key      text        not null,
  divisions    integer     not null default 0,
  moved        integer     not null default 0,
  clubs        integer     not null default 0,
  finalized_at timestamptz not null default now(),
  primary key (season, day_key)
);

alter table public.league_club_divisions enable row level security;
alter table public.league_finalized_days enable row level security;

drop policy if exists "club divisions are public" on public.league_club_divisions;
create policy "club divisions are public"
  on public.league_club_divisions for select
  using (true);

-- No write policy on either table on purpose: only `finalize_league_day` writes.

create or replace function public.finalize_league_day(p_season integer, p_day_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  -- The league clock is fixed to UTC+8, exactly like `leagueDayKey()`.
  v_today     text := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD');
  v_season    integer := greatest(1, coalesce(p_season, 1));
  v_divisions integer := 0;
  v_moved     integer := 0;
  v_clubs     integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Sign in before finalizing a league day.' using errcode = '42501';
  end if;

  -- A read can never rewrite today's table; only a closed day is finalizable.
  if p_day_key is null or length(p_day_key) = 0 or p_day_key >= v_today then
    return jsonb_build_object(
      'ok', false, 'reason', 'day-not-closed', 'season', v_season,
      'divisions', 0, 'moved', 0, 'clubs', 0
    );
  end if;

  drop table if exists pg_temp.league_day_dest;

  -- Every division's canonical table, ordered exactly like the client's
  -- `sortLeague`: points → round difference → wins → OVR. Only complete 16-club
  -- divisions are included, and the bounds keep every club inside Div 1–15.
  create temporary table league_day_dest on commit drop as
  with ranked as (
    select
      ls.division as from_division,
      ls.club_id,
      ls.user_id,
      ls.club_name,
      ls.kind,
      row_number() over (
        partition by ls.division
        order by ls.points desc, ls.round_diff desc, ls.wins desc, ls.ovr desc,
                 ls.club_name asc, ls.club_id asc
      ) as rank,
      count(*) over (partition by ls.division) as total
    from public.league_standings ls
    where ls.season = v_season
      and ls.day_key = p_day_key
  )
  select distinct on (club_id)
    from_division,
    club_id,
    user_id,
    club_name,
    kind,
    rank,
    total,
    least(14, greatest(0, case
      when rank <= 3 then from_division + 1
      when rank >= 14 then from_division - 1
      else from_division
    end)) as to_division
  from ranked
  where total >= 16
    and rank <= 16
  -- A stale duplicate row for one club would otherwise hit the same upsert key
  -- twice; keep one deterministic destination.
  order by club_id, from_division;

  select
    count(distinct from_division),
    count(*) filter (where to_division <> from_division),
    count(*)
  into v_divisions, v_moved, v_clubs
  from league_day_dest;

  -- The absolute moves below must survive the seat triggers defined at the end
  -- of this file. `set_config(..., true)` is transaction-local, so it only
  -- covers this RPC's own writes.
  perform set_config('league.division_move', 'on', true);

  -- Real managers: one absolute destination written to both seats, so the
  -- standings cache, the leaderboard and the autosave cannot disagree.
  update public.league_teams lt
  set division = d.to_division,
      zone = 0,
      updated_at = now()
  from league_day_dest d
  where d.user_id is not null
    and lt.user_id = d.user_id;

  update public.profiles p
  set division = d.to_division,
      zone = 0,
      updated_at = now()
  from league_day_dest d
  where d.user_id is not null
    and p.id = d.user_id;

  -- Every club, AI included: the client seats bots from this registry.
  insert into public.league_club_divisions (
    season, club_id, user_id, club_name, kind, division, day_key, updated_at
  )
  select
    v_season,
    d.club_id,
    d.user_id,
    coalesce(nullif(d.club_name, ''), 'CLUB'),
    case when d.kind in ('human', 'player') then d.kind else 'bot' end,
    d.to_division,
    p_day_key,
    now()
  from league_day_dest d
  on conflict (season, club_id) do update set
    user_id    = excluded.user_id,
    club_name  = excluded.club_name,
    kind       = excluded.kind,
    division   = excluded.division,
    day_key    = excluded.day_key,
    updated_at = excluded.updated_at;

  -- Receipt only: a later run recomputes the same absolute targets.
  insert into public.league_finalized_days (season, day_key, divisions, moved, clubs, finalized_at)
  values (v_season, p_day_key, v_divisions, v_moved, v_clubs, now())
  on conflict (season, day_key) do update set
    divisions    = excluded.divisions,
    moved        = excluded.moved,
    clubs        = excluded.clubs,
    finalized_at = excluded.finalized_at;

  return jsonb_build_object(
    'ok', true, 'season', v_season, 'day_key', p_day_key,
    'divisions', v_divisions, 'moved', v_moved, 'clubs', v_clubs
  );
end;
$$;

revoke all on function public.finalize_league_day(integer, text) from public;
grant execute on function public.finalize_league_day(integer, text) to authenticated;
grant all on function public.finalize_league_day(integer, text) to service_role;

-- Division ownership: only `finalize_league_day` may move a club.
--
-- Both seats (`profiles.division` and `league_teams.division`) are part of the
-- client autosave. A manager who was offline while the day closed saved their
-- stale division back on the next open and silently undid the promotion /
-- relegation the RPC had just applied for them — which is why only the player
-- who happened to close the day (and moved locally) advanced while the other
-- two clubs stayed behind. These triggers keep the server's destination: an
-- INSERT still seats a new club, but an UPDATE can never change division or
-- zone. The RPC raises `league.division_move` for its own transaction, so its
-- absolute targets still apply.
create or replace function public.keep_server_league_division()
returns trigger
language plpgsql
as $$
begin
  if current_setting('league.division_move', true) = 'on' then
    return new;
  end if;
  if tg_op = 'UPDATE' then
    new.division := old.division;
    new.zone := old.zone;
  end if;
  return new;
end;
$$;

drop trigger if exists keep_server_league_division on public.profiles;
create trigger keep_server_league_division
  before insert or update on public.profiles
  for each row execute function public.keep_server_league_division();

drop trigger if exists keep_server_league_division on public.league_teams;
create trigger keep_server_league_division
  before insert or update on public.league_teams
  for each row execute function public.keep_server_league_division();
