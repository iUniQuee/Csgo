-- Radar step 3: server-authoritative stored replay for human league fixtures.
--
-- Run this ONE file in Supabase -> SQL Editor. It is idempotent.
--
-- It does four things:
--   1. Creates `public.league_round_replay`: one permanent row per fixture
--      (season, day_key, division, round, home_id, away_id) with seed, final
--      score, winner, replay_data, kda, engine and lock metadata.
--   2. RLS: a signed-in manager can read only a replay of their own league
--      fixture. Clients cannot insert/update/delete; only service_role writes
--      through `save_league_round_replay_atomic`.
--   3. `save_league_round_replay_atomic` is the single writer: advisory lock,
--      first insert wins, second caller reads the stored row, never overwrites
--      on conflict. In the same transaction it writes the fixture score to
--      `league_rounds` (engine `radar-server-replay-v1`, regulation 13:x shape).
--   4. Replaces `lock_league_round_fixtures` so the old client auto-sim skips
--      every fixture with a real human club (a `league_standings` row with
--      user_id not null or kind human/player). AI vs AI fixtures keep the old
--      light auto-sim exactly as before. The old `override_league_round_fixture`
--      is retired and refuses client writes; human results now come only from
--      the server replay Edge Function.

begin;

create table if not exists public.league_round_replay (
  season      integer     not null default 1,
  day_key     text        not null,
  division    integer     not null check (division >= 0 and division <= 14),
  round       integer     not null check (round >= 0 and round <= 23),
  home_id     text        not null,
  away_id     text        not null,
  match_id    text        not null,
  seed        bigint      not null,
  home_score  integer     not null check (home_score >= 0 and home_score <= 99),
  away_score  integer     not null check (away_score >= 0 and away_score <= 99),
  winner_id   text        not null,
  replay_data jsonb       not null default '{}'::jsonb,
  kda         jsonb       not null default '{}'::jsonb,
  engine      text        not null default 'radar-replay-v1',
  locked_at   timestamptz not null default now(),
  locked_by   uuid,
  primary key (season, day_key, division, round, home_id, away_id),
  constraint league_round_replay_pair check (home_id <> away_id),
  constraint league_round_replay_winner check (winner_id in (home_id, away_id)),
  constraint league_round_replay_score check (home_score <> away_score)
);

create index if not exists league_round_replay_day_idx
  on public.league_round_replay (season, day_key, division, round);

alter table public.league_round_replay enable row level security;

-- Read only own league fixture (caller manages one of the two clubs).
drop policy if exists "league round replay own fixture" on public.league_round_replay;
create policy "league round replay own fixture"
  on public.league_round_replay for select to authenticated
  using (
    exists (
      select 1
        from public.league_standings ls
       where ls.season = league_round_replay.season
         and ls.day_key = league_round_replay.day_key
         and ls.division = league_round_replay.division
         and ls.club_id in (league_round_replay.home_id, league_round_replay.away_id)
         and (
           ls.user_id = auth.uid()
           or ls.club_id = 'online-' || auth.uid()::text
         )
    )
  );

revoke all on public.league_round_replay from public;
revoke all on public.league_round_replay from anon;
revoke all on public.league_round_replay from authenticated;
grant select on public.league_round_replay to authenticated;
grant all on public.league_round_replay to service_role;

-- Single writer: save replay + write league_rounds in one transaction.
create or replace function public.save_league_round_replay_atomic(
  p_season      integer,
  p_day_key     text,
  p_division    integer,
  p_round       integer,
  p_home_id     text,
  p_away_id     text,
  p_match_id    text,
  p_seed        bigint,
  p_home_score  integer,
  p_away_score  integer,
  p_winner_id   text,
  p_replay_data jsonb,
  p_kda         jsonb,
  p_engine      text,
  p_locked_by   uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_season    integer := coalesce(p_season, 0);
  v_division  integer := coalesce(p_division, -1);
  v_round     integer := coalesce(p_round, -1);
  v_home_id   text := trim(coalesce(p_home_id, ''));
  v_away_id   text := trim(coalesce(p_away_id, ''));
  v_winner_id text := trim(coalesce(p_winner_id, ''));
  v_home      integer := coalesce(p_home_score, -1);
  v_away      integer := coalesce(p_away_score, -1);
  v_match_id  text := trim(coalesce(p_match_id, ''));
  v_engine    text := coalesce(nullif(trim(p_engine), ''), 'radar-replay-v1');
  v_replay    public.league_round_replay%rowtype;
  v_created   boolean := false;
  v_margin    integer;
  v_reg_home  integer;
  v_reg_away  integer;
begin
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
    return jsonb_build_object('ok', false, 'reason', 'bad-fixture');
  end if;
  if v_match_id = '' then
    return jsonb_build_object('ok', false, 'reason', 'bad-match-id');
  end if;
  if v_home < 0 or v_away < 0 or v_home > 99 or v_away > 99 or v_home = v_away then
    return jsonb_build_object('ok', false, 'reason', 'bad-score');
  end if;
  if not (
    (v_home > v_away and v_winner_id = v_home_id)
    or (v_away > v_home and v_winner_id = v_away_id)
  ) then
    return jsonb_build_object('ok', false, 'reason', 'bad-winner');
  end if;
  if p_replay_data is null or jsonb_typeof(p_replay_data) <> 'object' then
    return jsonb_build_object('ok', false, 'reason', 'bad-replay');
  end if;

  -- Serialize with every league_rounds writer of this round first, then this pair.
  perform pg_advisory_xact_lock(
    hashtextextended(
      'league_round|' || v_season::text || '|' || p_day_key || '|'
      || v_division::text || '|' || v_round::text,
      0
    )
  );
  perform pg_advisory_xact_lock(
    hashtextextended(
      'league_replay|' || v_season::text || '|' || p_day_key || '|'
      || v_division::text || '|' || v_round::text || '|'
      || least(v_home_id, v_away_id) || '|' || greatest(v_home_id, v_away_id),
      0
    )
  );

  -- First writer wins: if a replay already exists (either orientation), read it.
  select *
    into v_replay
    from public.league_round_replay lrr
   where lrr.season = v_season
     and lrr.day_key = p_day_key
     and lrr.division = v_division
     and lrr.round = v_round
     and (
       (lrr.home_id = v_home_id and lrr.away_id = v_away_id)
       or (lrr.home_id = v_away_id and lrr.away_id = v_home_id)
     )
   limit 1;

  if v_replay.home_id is not null then
    return jsonb_build_object('ok', true, 'created', false, 'replay', to_jsonb(v_replay));
  end if;

  insert into public.league_round_replay (
    season, day_key, division, round, home_id, away_id,
    match_id, seed, home_score, away_score, winner_id,
    replay_data, kda, engine, locked_at, locked_by
  ) values (
    v_season, p_day_key, v_division, v_round, v_home_id, v_away_id,
    v_match_id, coalesce(p_seed, 0), v_home, v_away, v_winner_id,
    p_replay_data, coalesce(p_kda, '{}'::jsonb), v_engine, now(), p_locked_by
  )
  on conflict (season, day_key, division, round, home_id, away_id) do nothing
  returning * into v_replay;

  if v_replay.home_id is null then
    -- A concurrent caller inserted between our select and insert: return its row.
    select *
      into v_replay
      from public.league_round_replay lrr
     where lrr.season = v_season
       and lrr.day_key = p_day_key
       and lrr.division = v_division
       and lrr.round = v_round
       and (
         (lrr.home_id = v_home_id and lrr.away_id = v_away_id)
         or (lrr.home_id = v_away_id and lrr.away_id = v_home_id)
       )
     limit 1;
    return jsonb_build_object('ok', true, 'created', false, 'replay', to_jsonb(v_replay));
  end if;
  v_created := true;

  -- `league_rounds` keeps its regulation 13:x (or 12:12) shape; overtime keeps
  -- the same round difference, exactly like the old live lock did.
  v_margin := abs(v_home - v_away);
  if greatest(v_home, v_away) > 13 then
    if v_home > v_away then
      v_reg_home := 13;
      v_reg_away := greatest(0, 13 - v_margin);
    else
      v_reg_home := greatest(0, 13 - v_margin);
      v_reg_away := 13;
    end if;
  else
    v_reg_home := v_home;
    v_reg_away := v_away;
  end if;

  -- Remove an old OVR auto-sim pairing for either club in this round (if any).
  delete from public.league_rounds lr
   where lr.season = v_season
     and lr.day_key = p_day_key
     and lr.division = v_division
     and lr.round = v_round
     and (lr.home_id in (v_home_id, v_away_id) or lr.away_id in (v_home_id, v_away_id))
     and not (lr.home_id = v_home_id and lr.away_id = v_away_id)
     and lr.engine <> 'radar-server-replay-v1';

  insert into public.league_rounds (
    season, day_key, division, round, home_id, away_id,
    home_score, away_score, engine, locked_at
  ) values (
    v_season, p_day_key, v_division, v_round, v_home_id, v_away_id,
    v_reg_home, v_reg_away, 'radar-server-replay-v1', now()
  )
  on conflict (season, day_key, division, round, home_id, away_id) do nothing;

  -- If an old engine (radar-series-v4 / live-played) had already written this
  -- exact pair, the server replay replaces it once; later replay calls never
  -- touch a `radar-server-replay-v1` row.
  update public.league_rounds
     set home_score = v_reg_home,
         away_score = v_reg_away,
         engine = 'radar-server-replay-v1',
         locked_at = now()
   where season = v_season
     and day_key = p_day_key
     and division = v_division
     and round = v_round
     and home_id = v_home_id
     and away_id = v_away_id
     and engine <> 'radar-server-replay-v1';

  return jsonb_build_object('ok', true, 'created', v_created, 'replay', to_jsonb(v_replay));
end;
$$;

revoke all on function public.save_league_round_replay_atomic(
  integer, text, integer, integer, text, text, text, bigint,
  integer, integer, text, jsonb, jsonb, text, uuid
) from public;
revoke all on function public.save_league_round_replay_atomic(
  integer, text, integer, integer, text, text, text, bigint,
  integer, integer, text, jsonb, jsonb, text, uuid
) from anon;
revoke all on function public.save_league_round_replay_atomic(
  integer, text, integer, integer, text, text, text, bigint,
  integer, integer, text, jsonb, jsonb, text, uuid
) from authenticated;
grant execute on function public.save_league_round_replay_atomic(
  integer, text, integer, integer, text, text, text, bigint,
  integer, integer, text, jsonb, jsonb, text, uuid
) to service_role;

-- Auto-sim lock: keep AI vs AI exactly as before, but never write a fixture
-- that involves a real human club (human/player standings row).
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
    and trim(f.home_id) not like 'online-%'
    and trim(f.away_id) not like 'online-%'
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
    -- Human fixtures are never locked by the old auto-sim: the server replay
    -- Edge Function is their only writer.
    and not exists (
      select 1
        from public.league_standings ls
       where ls.season = v_season
         and ls.day_key = p_day_key
         and ls.division = v_division
         and ls.club_id in (trim(f.home_id), trim(f.away_id))
         and (
           ls.user_id is not null
           or ls.kind in ('human', 'player')
           or ls.club_id like 'online-%'
         )
    )
  on conflict (season, day_key, division, round, home_id, away_id) do nothing;

  get diagnostics v_inserted = row_count;

  -- Refresh league_standings on the server as soon as this round's bot
  -- fixtures are written, so the table never waits for the next :40 cron or a
  -- client refresh. A refresh failure must not reject a valid lock.
  begin
    perform public.sync_league_day_from_rounds(v_season, p_day_key);
  exception when others then
    null;
  end;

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

-- Retire the old live-result override: human results now come only from the
-- stored server replay. Old tabs calling it get an explicit refusal.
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
begin
  return jsonb_build_object('ok', false, 'reason', 'server-replay-required');
end;
$$;

revoke all on function public.override_league_round_fixture(integer, text, integer, integer, text, text, integer, integer) from public;
revoke all on function public.override_league_round_fixture(integer, text, integer, integer, text, text, integer, integer) from anon;
grant execute on function public.override_league_round_fixture(integer, text, integer, integer, text, text, integer, integer) to authenticated;
grant all on function public.override_league_round_fixture(integer, text, integer, integer, text, text, integer, integer) to service_role;

commit;
