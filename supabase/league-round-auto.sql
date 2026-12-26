-- Automatic :40 human league replays + standings refresh.
--
-- Run this ONE file in Supabase -> SQL Editor AFTER deploying the updated
-- `league-round-replay` Edge Function. It is idempotent.
--
-- What it does:
--   1. Replaces `sync_league_day_from_rounds(season, day_key)`: first removes
--      any stale row whose club now belongs to another division (profile or
--      registry), then recomputes all cached `league_standings` rows (human
--      and AI) from the insert-only `league_rounds` record, but only for a
--      division whose 16-club roster is complete and conflict-free. It never
--      changes `league_rounds`, `league_round_replay`, cards, coins or
--      profiles.
--   2. Schedules `league-round-replay` (auto mode) at minute 40 of every hour
--      (UTC). The league clock is UTC+8, whose minute offset is the same, so
--      this fires the moment a :30–:40 window closes. The function fills every
--      missed human fixture of completed rounds, using the canonical
--      deterministic replay, and then calls the sync function above.
--   3. Runs one repair call for 2026-12-17 so RedBull CS (and any other human
--      club with the same missing-round bug) is backfilled and re-synced.
--
-- BEFORE running this file, set your project URL and service role key here:
--   (replace the two YOUR-... placeholders below; keep the key secret)
-- The same values are reused by the cron job and the repair call.
--
-- After running, check the repair response/result with the read-only queries at
-- the end of this file.

begin;

-- 1. Recompute cached standings of one league day from league_rounds.
create or replace function public.sync_league_day_from_rounds(
  p_season  integer,
  p_day_key text
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_season    integer := greatest(1, coalesce(p_season, 1));
  v_day       text := nullif(trim(coalesce(p_day_key, '')), '');
  v_rows      integer := 0;
  v_finalized boolean := false;
begin
  if v_day is null then
    return 0;
  end if;

  -- A finalized closed day is history: promotion/relegation already moved the
  -- clubs, so their current profile/registry division must not delete or
  -- invalidate the row they played in on that day.
  if to_regclass('public.league_finalized_days') is not null then
    execute 'select exists (select 1 from public.league_finalized_days f where f.season = $1 and f.day_key = $2)'
      into v_finalized
      using v_season, v_day;
  end if;

  -- Clean the day's table before validating it: a row whose club now belongs
  -- to another division (profile for a human, league_club_divisions for a bot)
  -- is a stale copy left before a finalize or a division move. Only that
  -- mismatched club's row is deleted; every other club is untouched. A
  -- finalized day is skipped: its table is the archived record of that day.
  if not v_finalized then
    delete from public.league_standings ls
     where ls.season = v_season
       and ls.day_key = v_day
       and (
         (ls.user_id is not null and exists (
           select 1 from public.profiles p
            where p.id = ls.user_id and p.division is distinct from ls.division
         ))
         or (
           ls.user_id is null
           and ls.kind = 'bot'
           and ls.club_id not like 'online-%'
           and exists (
             select 1 from public.league_club_divisions cd
              where cd.season = v_season and cd.club_id = ls.club_id
                and cd.division is distinct from ls.division
           )
         )
       );
  end if;

  -- Roster integrity gate. A division is refreshed only when it has exactly
  -- 16 rows / 16 distinct clubs, no club is listed in two divisions, every
  -- human row still matches its profile division, and every locked fixture of
  -- the division involves a club from its own roster. Anything else is skipped
  -- untouched and counted by `finalize_league_day` as incomplete-rosters.
  with division_rows as (
    select ls.division, ls.club_id, ls.user_id
      from public.league_standings ls
     where ls.season = v_season and ls.day_key = v_day
  ),
  dup_club_divisions as (
    select distinct ls.division
      from public.league_standings ls
     where ls.season = v_season and ls.day_key = v_day
       and ls.club_id in (
         select club_id
           from public.league_standings
          where season = v_season and day_key = v_day
          group by club_id
         having count(*) > 1
       )
  ),
  bad_round_divisions as (
    select distinct lr.division
      from public.league_rounds lr
      cross join lateral (values (lr.home_id), (lr.away_id)) as m(club_id)
     where lr.season = v_season and lr.day_key = v_day
       and not exists (
         select 1 from public.league_standings ls
          where ls.season = v_season and ls.day_key = v_day
            and ls.division = lr.division and ls.club_id = m.club_id
       )
  ),
  valid_divisions as (
    select ls.division
      from public.league_standings ls
     where ls.season = v_season and ls.day_key = v_day
     group by ls.division
    having count(*) = 16
       and count(distinct ls.club_id) = 16
       and not exists (select 1 from dup_club_divisions d where d.division = ls.division)
       and not exists (select 1 from bad_round_divisions b where b.division = ls.division)
       and (v_finalized or not exists (
         select 1 from division_rows r
           join public.profiles p on p.id = r.user_id
          where r.division = ls.division
            and p.division is distinct from ls.division
       ))
  ),
  matches as (
    -- One row per club per round. A club cannot play two fixtures in a round;
    -- this also keeps any legacy duplicated row from counting twice.
    select distinct on (lr.division, lr.round, m.club_id)
           lr.division,
           lr.round,
           m.club_id,
           m.gf,
           m.ga
      from public.league_rounds lr
      cross join lateral (
        values
          (lr.home_id, lr.home_score, lr.away_score),
          (lr.away_id, lr.away_score, lr.home_score)
      ) as m(club_id, gf, ga)
     where lr.season = v_season
       and lr.day_key = v_day
       and exists (select 1 from valid_divisions v where v.division = lr.division)
     order by lr.division, lr.round, m.club_id, lr.locked_at, lr.home_id, lr.away_id
  ),
  agg as (
    select m.division,
           m.club_id,
           count(*)::integer as played,
           count(*) filter (where m.gf > m.ga)::integer as wins,
           count(*) filter (where m.gf = m.ga)::integer as draws,
           count(*) filter (where m.gf < m.ga)::integer as losses,
           coalesce(sum(m.gf - m.ga), 0)::integer as round_diff,
           (
             count(*) filter (where m.gf > m.ga) * 3
             + count(*) filter (where m.gf = m.ga)
           )::integer as points,
           array_agg(
             case
               when m.gf > m.ga then 'W'
               when m.gf = m.ga then 'D'
               else 'L'
             end
             order by m.round, m.club_id
           ) as form_all
      from matches m
     group by m.division, m.club_id
  ),
  computed as (
    select ls.season,
           ls.day_key,
           ls.division,
           ls.club_id,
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
      from public.league_standings ls
      join valid_divisions v on v.division = ls.division
      left join agg a
        on a.division = ls.division
       and a.club_id = ls.club_id
     where ls.season = v_season
       and ls.day_key = v_day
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
   where ls.season = c.season
     and ls.day_key = c.day_key
     and ls.division = c.division
     and ls.club_id = c.club_id;

  get diagnostics v_rows = row_count;
  return v_rows;
end;
$$;

revoke all on function public.sync_league_day_from_rounds(integer, text) from public;
revoke all on function public.sync_league_day_from_rounds(integer, text) from anon;
revoke all on function public.sync_league_day_from_rounds(integer, text) from authenticated;
grant execute on function public.sync_league_day_from_rounds(integer, text) to service_role;

-- 2. Private config for the cron/repair HTTP call (not readable by clients).
create table if not exists public.league_auto_config (
  id           boolean primary key default true check (id),
  function_url text not null,
  service_key  text not null,
  updated_at   timestamptz not null default now()
);

alter table public.league_auto_config enable row level security;
revoke all on public.league_auto_config from public;
revoke all on public.league_auto_config from anon;
revoke all on public.league_auto_config from authenticated;
grant all on public.league_auto_config to service_role;

insert into public.league_auto_config (id, function_url, service_key)
values (
  true,
  'https://YOUR-PROJECT-REF.supabase.co/functions/v1/league-round-replay',
  'YOUR-SERVICE-ROLE-KEY'
)
on conflict (id) do nothing;

-- 3. One helper used by both the cron job and the one-time repair call.
create or replace function public.invoke_league_round_auto(
  p_body jsonb default '{"auto":true}'::jsonb
)
returns bigint
language plpgsql
security definer
set search_path = public, extensions
as $$
declare
  v_url     text;
  v_key     text;
  v_request bigint;
begin
  select function_url, service_key
    into v_url, v_key
    from public.league_auto_config
   where id = true;

  if v_url is null or v_key is null
     or v_url like '%YOUR-%' or v_key like '%YOUR-%' then
    raise exception 'Set public.league_auto_config.function_url and service_key first.';
  end if;

  select net.http_post(
    url := v_url,
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer ' || v_key,
      'apikey', v_key
    ),
    body := coalesce(p_body, '{"auto":true}'::jsonb),
    timeout_milliseconds := 55000
  ) into v_request;

  return v_request;
end;
$$;

revoke all on function public.invoke_league_round_auto(jsonb) from public;
revoke all on function public.invoke_league_round_auto(jsonb) from anon;
revoke all on function public.invoke_league_round_auto(jsonb) from authenticated;
grant execute on function public.invoke_league_round_auto(jsonb) to service_role;

-- 3b. Service-role writer for AI-vs-AI fixtures of the auto job.
--     The automatic :40 pass writes bot fixtures in one insert-only batch with
--     the light deterministic auto-sim score. It holds the same advisory lock
--     as every other league_rounds writer, never touches an existing row, and
--     refuses any pair that involves a real human club (human fixtures come
--     only from save_league_round_replay_atomic) or a club that already played
--     this round.
create or replace function public.save_league_round_auto_bots(
  p_season   integer,
  p_day_key  text,
  p_fixtures jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_season   integer := greatest(1, coalesce(p_season, 1));
  v_day      text := nullif(trim(coalesce(p_day_key, '')), '');
  v_inserted integer := 0;
  v_total    integer := 0;
  v_key      record;
begin
  if v_day is null or v_day !~ '^\d{4}-\d{2}-\d{2}$' or v_season > 99 then
    return jsonb_build_object('ok', false, 'reason', 'bad-day');
  end if;
  if p_fixtures is null or jsonb_typeof(p_fixtures) <> 'array'
     or jsonb_array_length(p_fixtures) = 0 or jsonb_array_length(p_fixtures) > 512 then
    return jsonb_build_object('ok', false, 'reason', 'bad-fixtures');
  end if;
  v_total := jsonb_array_length(p_fixtures);

  -- Serialize with every writer of each (division, round) in this batch.
  for v_key in
    select distinct
      least(14, greatest(0, coalesce(f.division, 0))) as division,
      least(23, greatest(0, coalesce(f.round, 0))) as round
    from jsonb_to_recordset(p_fixtures) as f(division integer, round integer)
    order by 1, 2
  loop
    perform pg_advisory_xact_lock(
      hashtextextended(
        'league_round|' || v_season::text || '|' || v_day || '|'
        || v_key.division::text || '|' || v_key.round::text,
        0
      )
    );
  end loop;

  insert into public.league_rounds (
    season, day_key, division, round, home_id, away_id,
    home_score, away_score, engine, locked_at
  )
  select
    v_season,
    v_day,
    f.division,
    f.round,
    trim(f.home_id),
    trim(f.away_id),
    f.home_score,
    f.away_score,
    coalesce(nullif(trim(f.engine), ''), 'radar-series-v4'),
    now()
  from jsonb_to_recordset(p_fixtures) as f(
    division integer, round integer, home_id text, away_id text,
    home_score integer, away_score integer, engine text
  )
  where f.division between 0 and 14
    and f.round between 0 and 23
    and coalesce(trim(f.home_id), '') <> ''
    and coalesce(trim(f.away_id), '') <> ''
    and trim(f.home_id) <> trim(f.away_id)
    and trim(f.home_id) not like 'online-%'
    and trim(f.away_id) not like 'online-%'
    and f.home_score between 0 and 13
    and f.away_score between 0 and 13
    and (
      (f.home_score = 13 and f.away_score < 13)
      or (f.away_score = 13 and f.home_score < 13)
      or (f.home_score = 12 and f.away_score = 12)
    )
    and exists (
      select 1 from public.league_standings ls
       where ls.season = v_season and ls.day_key = v_day
         and ls.division = f.division and ls.club_id = trim(f.home_id)
    )
    and exists (
      select 1 from public.league_standings ls
       where ls.season = v_season and ls.day_key = v_day
         and ls.division = f.division and ls.club_id = trim(f.away_id)
    )
    and not exists (
      select 1 from public.league_standings ls
       where ls.season = v_season and ls.day_key = v_day
         and ls.division = f.division
         and ls.club_id in (trim(f.home_id), trim(f.away_id))
         and (
           ls.user_id is not null
           or ls.kind in ('human', 'player')
           or ls.club_id like 'online-%'
         )
    )
    and not exists (
      select 1 from public.league_rounds lr
       where lr.season = v_season and lr.day_key = v_day
         and lr.division = f.division and lr.round = f.round
         and (
           lr.home_id in (trim(f.home_id), trim(f.away_id))
           or lr.away_id in (trim(f.home_id), trim(f.away_id))
         )
    )
  on conflict (season, day_key, division, round, home_id, away_id) do nothing;

  get diagnostics v_inserted = row_count;

  return jsonb_build_object(
    'ok', true,
    'inserted', v_inserted,
    'skipped', greatest(0, v_total - v_inserted)
  );
end;
$$;

revoke all on function public.save_league_round_auto_bots(integer, text, jsonb) from public;
revoke all on function public.save_league_round_auto_bots(integer, text, jsonb) from anon;
revoke all on function public.save_league_round_auto_bots(integer, text, jsonb) from authenticated;
grant execute on function public.save_league_round_auto_bots(integer, text, jsonb) to service_role;

-- 4. Schedule the :40 automatic replay every hour.
create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  perform cron.unschedule('league-round-auto');
exception when others then
  null;
end;
$$;

select cron.schedule(
  'league-round-auto',
  '40 * * * *',
  $job$
  select public.invoke_league_round_auto('{"auto":true}'::jsonb);
  $job$
);

commit;

-- 5. One-time repair call for 2026-12-17 (already applied; kept as notes).
--    The same auto job can be invoked for any day with:
--      select public.invoke_league_round_auto(
--        '{"auto":true,"dayKey":"YYYY-MM-DD","season":1}'::jsonb
--      );
--    pg_net is asynchronous: the query returns a request id immediately.
--    Do not call it for a day that is already complete unless you only want a
--    standings refresh; the handler is insert-only and skips recorded pairs.

-- Read-only verification AFTER a few seconds:
--
--   * Cron job exists:
--       select jobname, schedule, active from cron.job
--        where jobname = 'league-round-auto';
--     Expected: schedule = '40 * * * *', active = true.
--
--   * RedBull CS (Division 1, 2026-12-17) recorded rounds after the repair:
--       select round, home_id, away_id, home_score, away_score, engine
--         from public.league_rounds
--        where season = 1 and day_key = '2026-12-17' and division = 0
--          and (home_id = 'online-<redbull-user-id>' or away_id = 'online-<redbull-user-id>')
--        order by round;
--     Expected: rounds 0..19 (or 0..current completed) present, no gaps, no duplicates.
--
--   * Every human row of 2026-12-17 matches its recorded league_rounds count:
--       with human_rows as (
--         select division, club_id
--           from public.league_standings
--          where season = 1 and day_key = '2026-12-17'
--            and (user_id is not null or kind in ('human', 'player')
--                 or club_id like 'online-%')
--       ),
--       counts as (
--         select lr.division, m.club_id, count(distinct lr.round) as played
--           from public.league_rounds lr
--           cross join lateral (values (lr.home_id), (lr.away_id)) as m(club_id)
--          where lr.season = 1 and lr.day_key = '2026-12-17'
--          group by lr.division, m.club_id
--       )
--       select h.division, h.club_id, ls.played, coalesce(c.played, 0) as recorded
--         from human_rows h
--         join public.league_standings ls
--           on ls.season = 1 and ls.day_key = '2026-12-17'
--          and ls.division = h.division and ls.club_id = h.club_id
--         left join counts c
--           on c.division = h.division and c.club_id = h.club_id
--        where ls.played <> coalesce(c.played, 0);
--     Expected: 0 rows.
