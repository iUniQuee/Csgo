-- Shared standings refresh (the write path behind Division Standings and
-- `Дэлхийн шилдэг клубүүд`) plus the one-time clean recompute of a league day.
--
-- Run this once in Supabase → SQL Editor. It is idempotent: re-running it drops
-- and recreates the same two functions and grants.
--
-- Why this exists:
--   * `league_standings` is a cache of today's 16-club tables. It is rebuilt
--     from the insert-only `league_rounds` record, which is the authority for
--     every played :30 fixture.
--   * RLS only lets a client write its own row (and the AI rows), so a club
--     whose owner had not opened the Arena since an earlier round kept an old
--     record — e.g. `12/0/1` while the live table already showed `9/1/4`. No
--     client could correct another manager's stale row.
--   * `sync_league_standings` is that correction: any signed-in manager may
--     overwrite today's rows with the live computed 16-club table, so opening
--     the app rewrites stale W/D/L, RD and points instead of displaying them.
--
-- Seasons:
--   * The season is a parameter, never a constant. The client passes the
--     manager's live `league.season` (1 today, 2/3/... after a monthly rollover)
--     so every read and write targets the season actually being played.
--     Without this, a Season 2 write matched no row and the canonical table
--     silently emptied.
--   * Rows of another season are rejected, so one season can never overwrite
--     another's history.
--
-- Safety:
--   * Only rows of the *current* league day (00:00 UTC+8) are accepted, so no
--     past or future table can be rewritten.
--   * Only rows of the season the caller names are accepted, they must carry a
--     non-empty club id, and a payload is capped at 512 rows
--     (16 clubs × 15 divisions + room to spare).
--   * The authoritative history is `league_rounds`, which stays insert-only:
--     this function cannot change a locked fixture, only the readable cache
--     derived from it. A forged cache row is corrected by the next client that
--     recomputes the same division from those locked rounds.
--
-- One-time clean recompute:
--   * Rounds locked by the older 50/50 engine were recorded before every club's
--     true Team OVR (five cards + coach TACTICAL + chemistry) could be read, so
--     the cached table could show an OVR 42 club at `13/0/1` ahead of an OVR 57
--     club. `reset_league_day` deletes only rows whose `engine` differs from the
--     current one, for the current league day and the live season, and the next
--     client then re-locks every elapsed :30 with the true-strength engine and
--     rewrites the whole table (`sync_league_standings`).
--   * It is idempotent: once the rows carry the current engine stamp it deletes
--     nothing. It can never rewrite a round already played under that engine.
--
-- Nothing here touches cards, squads, portraits or `save_data`.

-- The old single-argument signatures pinned the cache to season 1. Drop them so
-- only the season-aware versions exist (and PostgREST cannot pick the wrong
-- overload when a caller omits `p_season`).
drop function if exists public.sync_league_standings(jsonb);
drop function if exists public.reset_league_day(text, text);

create or replace function public.sync_league_standings(p_rows jsonb, p_season integer default null)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  -- The league clock is fixed to UTC+8, exactly like `leagueDayKey()`.
  v_today  text := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD');
  -- The live season named by the caller, else the season carried by the first
  -- row, else the opening season (legacy callers).
  v_season integer := greatest(1, coalesce(
    p_season,
    nullif((p_rows -> 0) ->> 'season', '')::integer,
    1
  ));
  v_rows   integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Sign in before syncing the shared standings.' using errcode = '42501';
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    return 0;
  end if;

  if jsonb_array_length(p_rows) > 512 then
    raise exception 'A standings sync may carry at most 512 rows.';
  end if;

  insert into public.league_standings (
    season, day_key, division, club_id, user_id, club_name, manager_name, kind,
    ovr, played, wins, draws, losses, round_diff, points, form, updated_at
  )
  select
    v_season,
    row_data ->> 'day_key',
    least(14, greatest(0, coalesce(nullif(row_data ->> 'division', '')::integer, 0))),
    row_data ->> 'club_id',
    nullif(row_data ->> 'user_id', '')::uuid,
    coalesce(nullif(row_data ->> 'club_name', ''), 'CLUB'),
    coalesce(nullif(row_data ->> 'manager_name', ''), 'MANAGER'),
    case
      when row_data ->> 'kind' in ('human', 'player') then row_data ->> 'kind'
      else 'bot'
    end,
    least(99, greatest(1, coalesce(nullif(row_data ->> 'ovr', '')::integer, 50))),
    greatest(0, coalesce(nullif(row_data ->> 'played', '')::integer, 0)),
    greatest(0, coalesce(nullif(row_data ->> 'wins', '')::integer, 0)),
    greatest(0, coalesce(nullif(row_data ->> 'draws', '')::integer, 0)),
    greatest(0, coalesce(nullif(row_data ->> 'losses', '')::integer, 0)),
    coalesce(nullif(row_data ->> 'round_diff', '')::integer, 0),
    greatest(0, coalesce(nullif(row_data ->> 'points', '')::integer, 0)),
    case
      when jsonb_typeof(row_data -> 'form') = 'array' then row_data -> 'form'
      else '[]'::jsonb
    end,
    coalesce(nullif(row_data ->> 'updated_at', '')::timestamptz, now())
  from jsonb_array_elements(p_rows) as row_data
  where row_data ->> 'day_key' = v_today
    and coalesce(nullif(row_data ->> 'season', '')::integer, v_season) = v_season
    and coalesce(row_data ->> 'club_id', '') <> ''
    -- A club whose account is gone must not fail the whole refresh on the FK.
    and (
      nullif(row_data ->> 'user_id', '') is null
      or exists (
        select 1 from public.profiles p where p.id = nullif(row_data ->> 'user_id', '')::uuid
      )
    )
  on conflict (season, day_key, division, club_id) do update set
    user_id      = excluded.user_id,
    club_name    = excluded.club_name,
    manager_name = excluded.manager_name,
    kind         = excluded.kind,
    ovr          = excluded.ovr,
    played       = excluded.played,
    wins         = excluded.wins,
    draws        = excluded.draws,
    losses       = excluded.losses,
    round_diff   = excluded.round_diff,
    points       = excluded.points,
    form         = excluded.form,
    updated_at   = excluded.updated_at;

  get diagnostics v_rows = row_count;

  -- A division the caller rebuilt arrives as its complete 16-club table, so it
  -- replaces that division's cached table wholesale. Without this, a club left
  -- behind by promotion/relegation, or a seat that no longer exists, stayed in
  -- the cache and inflated the division past 16 rows — which is what made both
  -- leaderboards fall back to a local compute instead of the shared table.
  -- Sub-16 payloads are never pruned: a partial list cannot prove a club left.
  delete from public.league_standings ls
  where ls.season = v_season
    and ls.day_key = v_today
    and (
      select count(*)
      from jsonb_array_elements(p_rows) as r
      where r ->> 'day_key' = v_today
        and coalesce(nullif(r ->> 'season', '')::integer, v_season) = v_season
        and least(14, greatest(0, coalesce(nullif(r ->> 'division', '')::integer, 0))) = ls.division
    ) >= 16
    and not exists (
      select 1
      from jsonb_array_elements(p_rows) as r
      where r ->> 'day_key' = v_today
        and coalesce(nullif(r ->> 'season', '')::integer, v_season) = v_season
        and least(14, greatest(0, coalesce(nullif(r ->> 'division', '')::integer, 0))) = ls.division
        and r ->> 'club_id' = ls.club_id
    );

  return v_rows;
end;
$$;

-- One-time reset of a day's stale locks. Restricted to the current league day
-- (00:00 UTC+8) and to rounds stamped with an older engine, so it can never
-- rewrite this engine's history. The season is explicit (or inferred from the
-- day's own rounds) instead of being pinned to 1.
create or replace function public.reset_league_day(
  p_day_key text,
  p_engine text default 'ovr-weighted-v3',
  p_season integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today  text := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD');
  v_engine text := coalesce(nullif(p_engine, ''), 'ovr-weighted-v3');
  v_season integer;
  v_rounds integer := 0;
  v_rows   integer := 0;
begin
  if auth.uid() is null then
    raise exception 'Sign in before resetting the shared standings.' using errcode = '42501';
  end if;

  -- Only the live league day can be rebuilt: the readable cache it clears is
  -- written back by `sync_league_standings`, which accepts today's rows only.
  if p_day_key is distinct from v_today then
    return jsonb_build_object('season', null, 'cleared', false, 'rounds', 0, 'rows', 0);
  end if;

  v_season := greatest(1, coalesce(
    p_season,
    (select max(season) from public.league_rounds where day_key = p_day_key),
    1
  ));

  delete from public.league_rounds
  where season = v_season
    and day_key = p_day_key
    and engine is distinct from v_engine;
  get diagnostics v_rounds = row_count;

  -- Only a real migration clears the readable cache; a normal visit leaves it in
  -- place until `sync_league_standings` rewrites it in the same load.
  if v_rounds > 0 then
    delete from public.league_standings
    where season = v_season
      and day_key = p_day_key;
    get diagnostics v_rows = row_count;
  end if;

  return jsonb_build_object('season', v_season, 'cleared', v_rounds > 0, 'rounds', v_rounds, 'rows', v_rows);
end;
$$;

revoke all on function public.sync_league_standings(jsonb, integer) from public;
grant execute on function public.sync_league_standings(jsonb, integer) to authenticated;
grant all on function public.sync_league_standings(jsonb, integer) to service_role;

revoke all on function public.reset_league_day(text, text, integer) from public;
grant execute on function public.reset_league_day(text, text, integer) to authenticated;
grant all on function public.reset_league_day(text, text, integer) to service_role;
