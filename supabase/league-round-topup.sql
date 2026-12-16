-- Top-up for partial finished rounds in `league_rounds`.
--
-- Run this once in Supabase -> SQL Editor. It is idempotent.
--
-- What happened:
--   * `lock_played_fixture` (a live match result) writes a single fixture of a
--     round first. The old `lock_league_round_fixtures` then saw one existing
--     row and returned `already-locked` without writing the other 7 fixtures
--     of the round, so the table showed other clubs with only 1 match.
--
-- What this file does:
--   * Replaces `lock_league_round_fixtures` so it still takes the advisory
--     lock for the (season, day, division, round) key and still inserts only
--     (no update, no delete), but now adds fixtures that are missing from a
--     partially recorded round.
--   * Existing rows stay untouched (`on conflict do nothing`), and a club that
--     already played the round is never added a second time.
--   * Rounds before a reset marker are still refused, and only the current
--     league day (UTC+8) is accepted.
--
-- After running this SQL, the next app load generates the missing fixtures of
-- each completed round (for example the 7 missing fixtures of round 1 on
-- 2026-12-17, division 9) and writes them through this function.

begin;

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

  -- Insert-only top-up: keep every existing row, add only missing pairs for
  -- clubs that have not played this round yet.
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
    and not exists (
      select 1
        from public.league_rounds lr
       where lr.season = v_season
         and lr.day_key = p_day_key
         and lr.division = v_division
         and lr.round = v_round
         and (
           lr.home_id in (trim(f.home_id), trim(f.away_id))
           or lr.away_id in (trim(f.home_id), trim(f.away_id))
         )
    )
  on conflict (season, day_key, division, round, home_id, away_id) do nothing;

  get diagnostics v_inserted = row_count;

  return jsonb_build_object(
    'ok', true,
    'reason', case when v_inserted > 0 then 'locked' else 'already-locked' end,
    'season', v_season, 'day_key', p_day_key,
    'division', v_division, 'round', v_round,
    'inserted', v_inserted, 'existing', v_existing
  );
end;
$$;

revoke all on function public.lock_league_round_fixtures(integer, text, integer, integer, jsonb) from public;
grant execute on function public.lock_league_round_fixtures(integer, text, integer, integer, jsonb) to authenticated;
grant all on function public.lock_league_round_fixtures(integer, text, integer, integer, jsonb) to service_role;

commit;
