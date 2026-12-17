-- Live league result override for `league_rounds`.
--
-- Run this file ONCE in Supabase -> SQL Editor. It is idempotent.
--
-- Why:
--   * A live league match is played in the :30-:40 window. The hourly pass
--     `lock_league_round_fixtures` locks the round from the deterministic
--     engine, but the score a manager actually watched must be the canonical
--     one for both clubs.
--   * `league_rounds` is insert-only for clients (no INSERT/UPDATE grant), so
--     the client writes the played score through this security definer
--     function, `override_league_round_fixture`.
--
-- Rules:
--   * Only a signed-in manager may call it.
--   * Only a club the caller manages (a `league_standings` row with
--     `user_id = auth.uid()` and `club_id` equal to the home or away id) may
--     have its fixture overridden.
--   * The pairing must be legal: `home_id <> away_id`, and the score must be
--     a 12:12 draw or a 13:x win (same shape as `league_rounds_score_shape`).
--   * The same advisory lock key as `lock_league_round_fixtures` serializes
--     both writers of one (season, day, division, round).
--   * Same pairing already present: a row from another engine is updated to
--     the played score with engine `live-played`. A row already written by a
--     live match keeps its score; a conflicting score returns
--     `already-live-played`.
--   * A different pairing already recorded for either club returns
--     `pair-conflict` (a club plays only once per round).
--   * No row for either club: the fixture is inserted with engine
--     `live-played`.

begin;

create or replace function public.override_league_round_fixture(
  p_season     integer,
  p_day_key    text,
  p_division   integer,
  p_round      integer,
  p_home_id    text,
  p_away_id    text,
  p_home_score integer,
  p_away_score integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_season   integer := coalesce(p_season, 0);
  v_division integer := coalesce(p_division, -1);
  v_round    integer := coalesce(p_round, -1);
  v_home_id  text := trim(coalesce(p_home_id, ''));
  v_away_id  text := trim(coalesce(p_away_id, ''));
  v_home     integer := coalesce(p_home_score, -1);
  v_away     integer := coalesce(p_away_score, -1);
  v_owns     boolean := false;
  v_row      public.league_rounds%rowtype;
  v_has_row  boolean := false;
begin
  if auth.uid() is null then
    raise exception 'Sign in before recording a live league result.' using errcode = '42501';
  end if;

  if p_day_key is null or trim(p_day_key) = '' then
    return jsonb_build_object('ok', false, 'reason', 'bad-day');
  end if;

  if v_season < 1 then
    return jsonb_build_object('ok', false, 'reason', 'bad-season');
  end if;

  if v_division < 0 or v_division > 14 then
    return jsonb_build_object('ok', false, 'reason', 'bad-division');
  end if;

  if v_round < 0 or v_round > 23 then
    return jsonb_build_object('ok', false, 'reason', 'bad-round');
  end if;

  if v_home_id = '' or v_away_id = '' or v_home_id = v_away_id then
    return jsonb_build_object('ok', false, 'reason', 'bad-pair');
  end if;

  if not (
    v_home between 0 and 13 and v_away between 0 and 13
    and (
      (v_home = 12 and v_away = 12)
      or (v_home <> v_away and (v_home = 13 or v_away = 13))
    )
  ) then
    return jsonb_build_object('ok', false, 'reason', 'bad-score');
  end if;

  -- The caller must manage one of the two clubs.
  select exists (
    select 1
      from public.league_standings ls
     where ls.user_id = auth.uid()
       and ls.club_id in (v_home_id, v_away_id)
  ) into v_owns;

  if not v_owns then
    return jsonb_build_object('ok', false, 'reason', 'not-own-club');
  end if;

  -- Same key and lock as `lock_league_round_fixtures`: serialize every writer
  -- of this exact round. The lock is released at commit.
  perform pg_advisory_xact_lock(
    hashtextextended(
      'league_round|' || v_season::text || '|' || p_day_key || '|'
      || v_division::text || '|' || v_round::text,
      0
    )
  );

  -- Same home/away pair already recorded for this round.
  select lr.*
    into v_row
    from public.league_rounds lr
   where lr.season = v_season
     and lr.day_key = p_day_key
     and lr.division = v_division
     and lr.round = v_round
     and lr.home_id = v_home_id
     and lr.away_id = v_away_id
   limit 1;
  v_has_row := found;

  if v_has_row then
    if v_row.engine <> 'live-played' then
      update public.league_rounds
         set home_score = v_home,
             away_score = v_away,
             engine = 'live-played',
             locked_at = now()
       where season = v_season
         and day_key = p_day_key
         and division = v_division
         and round = v_round
         and home_id = v_home_id
         and away_id = v_away_id;
      return jsonb_build_object(
        'ok', true, 'reason', 'updated',
        'season', v_season, 'day_key', p_day_key,
        'division', v_division, 'round', v_round,
        'home_id', v_home_id, 'away_id', v_away_id,
        'home_score', v_home, 'away_score', v_away
      );
    end if;

    if v_row.home_score = v_home and v_row.away_score = v_away then
      return jsonb_build_object(
        'ok', true, 'reason', 'already-live-played',
        'season', v_season, 'day_key', p_day_key,
        'division', v_division, 'round', v_round,
        'home_id', v_home_id, 'away_id', v_away_id,
        'home_score', v_home, 'away_score', v_away
      );
    end if;

    return jsonb_build_object(
      'ok', false, 'reason', 'already-live-played',
      'season', v_season, 'day_key', p_day_key,
      'division', v_division, 'round', v_round,
      'home_id', v_home_id, 'away_id', v_away_id,
      'home_score', v_row.home_score, 'away_score', v_row.away_score
    );
  end if;

  -- Either club already played this round against someone else.
  if exists (
    select 1
      from public.league_rounds lr
     where lr.season = v_season
       and lr.day_key = p_day_key
       and lr.division = v_division
       and lr.round = v_round
       and (
         lr.home_id in (v_home_id, v_away_id)
         or lr.away_id in (v_home_id, v_away_id)
       )
  ) then
    return jsonb_build_object(
      'ok', false, 'reason', 'pair-conflict',
      'season', v_season, 'day_key', p_day_key,
      'division', v_division, 'round', v_round,
      'home_id', v_home_id, 'away_id', v_away_id
    );
  end if;

  insert into public.league_rounds (
    season, day_key, division, round, home_id, away_id,
    home_score, away_score, engine, locked_at
  ) values (
    v_season, p_day_key, v_division, v_round, v_home_id, v_away_id,
    v_home, v_away, 'live-played', now()
  );

  return jsonb_build_object(
    'ok', true, 'reason', 'inserted',
    'season', v_season, 'day_key', p_day_key,
    'division', v_division, 'round', v_round,
    'home_id', v_home_id, 'away_id', v_away_id,
    'home_score', v_home, 'away_score', v_away
  );
end;
$$;

revoke all on function public.override_league_round_fixture(integer, text, integer, integer, text, text, integer, integer) from public;
revoke all on function public.override_league_round_fixture(integer, text, integer, integer, text, text, integer, integer) from anon;
grant execute on function public.override_league_round_fixture(integer, text, integer, integer, text, text, integer, integer) to authenticated;
grant all on function public.override_league_round_fixture(integer, text, integer, integer, text, text, integer, integer) to service_role;

commit;
