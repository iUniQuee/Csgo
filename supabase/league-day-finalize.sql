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
--     rows, so a retry writes the same divisions again.
--   * `league_finalized_days` is the gate: a day already finalized is a no-op,
--     so a replay during the new day can never move a club mid-day.
--
-- Schedule:
--   * `finalize_closed_league_day()` finalizes yesterday for every division
--     from the `league-day-finalize` pg_cron job at 00:05–00:20 UTC+8, before
--     the new day's first 00:30 round.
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

-- A policy alone is not enough: the client also needs the table privilege, or
-- PostgREST answers `permission denied` and every browser silently falls back
-- to its own AI ladder (each device then shows different divisions).
grant select on table public.league_club_divisions to anon, authenticated;
grant select on table public.league_finalized_days to anon, authenticated;
grant all on table public.league_club_divisions to service_role;
grant all on table public.league_finalized_days to service_role;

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
  -- A month's last day also carries the monthly human relegation.
  v_month       text;
  v_month_done  boolean := false;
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

  -- Finalized once before the new day's first round (server cron at 00:05 UB).
  -- Any later replay (a stale tab or a late login) is a no-op, so a club can
  -- never be promoted or relegated again in the middle of the day.
  select d.divisions, d.moved, d.clubs
    into v_divisions, v_moved, v_clubs
    from public.league_finalized_days d
   where d.season = v_season and d.day_key = p_day_key;
  if found then
    return jsonb_build_object(
      'ok', true, 'season', v_season, 'day_key', p_day_key,
      'divisions', v_divisions, 'moved', v_moved, 'clubs', v_clubs,
      'already_finalized', true
    );
  end if;

  -- Roster integrity gate: the closed day may finalize only when every
  -- division 0..14 has exactly 16 unique clubs, no club appears in two
  -- divisions, every human seat matches its profile, and every locked fixture
  -- involves only clubs of its division's roster. A broken day is never ranked
  -- and never gets a receipt, so promotion/relegation cannot run on corrupt
  -- tables.
  if exists (
    select 1
      from generate_series(0, 14) g
      left join (
        select ls.division, count(*) n, count(distinct ls.club_id) nd
          from public.league_standings ls
         where ls.season = v_season and ls.day_key = p_day_key
         group by ls.division
      ) c on c.division = g
     where coalesce(c.n, 0) <> 16 or coalesce(c.nd, 0) <> 16
  )
  or exists (
    select 1
      from public.league_standings ls
     where ls.season = v_season and ls.day_key = p_day_key
     group by ls.club_id
    having count(*) > 1
  )
  or exists (
    select 1
      from public.league_standings ls
      join public.profiles p on p.id = ls.user_id
     where ls.season = v_season and ls.day_key = p_day_key
       and p.division is distinct from ls.division
  )
  or exists (
    select 1
      from public.league_rounds lr
      cross join lateral (values (lr.home_id), (lr.away_id)) m(club_id)
     where lr.season = v_season and lr.day_key = p_day_key
       and not exists (
         select 1 from public.league_standings ls
          where ls.season = v_season and ls.day_key = p_day_key
            and ls.division = lr.division and ls.club_id = m.club_id
       )
  ) then
    return jsonb_build_object(
      'ok', false, 'reason', 'incomplete-rosters', 'season', v_season,
      'day_key', p_day_key, 'divisions', 0, 'moved', 0, 'clubs', 0
    );
  end if;

  -- The last day of a month is also the month's close: every real manager
  -- drops 4 divisions (the monthly rule). The receipt is reserved up front so
  -- a concurrent `apply_monthly_human_relegation` cannot apply the same month
  -- twice; the guard tolerates the monthly SQL not being installed yet, in
  -- which case the standalone RPC still applies the drop later.
  if to_regclass('public.league_monthly_relegation') is not null
     and to_regprocedure('public.monthly_drop_places(integer)') is not null
     and p_day_key::date = (date_trunc('month', p_day_key::date) + interval '1 month' - interval '1 day')::date then
    v_month := left(p_day_key, 7);
    select exists (
      select 1 from public.league_monthly_relegation r where r.month_key = v_month
    ) into v_month_done;
    insert into public.league_monthly_relegation (month_key, moved, applied_at)
    values (v_month, 0, now())
    on conflict (month_key) do nothing;
  end if;

  drop table if exists pg_temp.league_day_dest;

  -- Every division's canonical table, ordered exactly like the client's
  -- `sortLeague`: points → round difference → wins → OVR. Only complete 16-club
  -- divisions are included, and the bounds keep every club inside Div 1–15.
  --
  -- A club may carry a stale row in a division it already left (a seat moved
  -- during the day). Those rows used to rank the club several times, and the
  -- lowest copy decided its destination. The club now ranks once, from the row
  -- that matches its current seat, so one club makes exactly one move.
  create temporary table league_day_dest on commit drop as
  with club_rows as (
    select
      ls.division as from_division,
      ls.club_id,
      ls.user_id,
      ls.club_name,
      ls.kind,
      ls.points,
      ls.round_diff,
      ls.wins,
      ls.ovr,
      ls.updated_at,
      coalesce(p.division, cd.division, ls.division) as seat_division
    from public.league_standings ls
    left join public.profiles p on p.id = ls.user_id
    left join public.league_club_divisions cd
      on cd.season = ls.season and cd.club_id = ls.club_id
    where ls.season = v_season
      and ls.day_key = p_day_key
  ),
  one_per_club as (
    select distinct on (club_id)
      from_division, club_id, user_id, club_name, kind,
      points, round_diff, wins, ovr
    from club_rows
    order by club_id,
      case when from_division = seat_division then 0 else 1 end,
      updated_at desc nulls last,
      from_division asc
  ),
  ranked as (
    select
      from_division,
      club_id,
      user_id,
      club_name,
      kind,
      row_number() over (
        partition by from_division
        order by points desc, round_diff desc, wins desc, ovr desc,
                 club_name asc, club_id asc
      ) as rank,
      count(*) over (partition by from_division) as total
    from one_per_club
  )
  select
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

  -- Monthly human relegation, applied after the day's absolute moves. When the
  -- receipt already existed (another client applied the month first, or this
  -- pass is a replay), only the clubs whose seat the day pass just rewrote are
  -- dropped again — the others already carry the month's drop. When the
  -- receipt is new, every real manager drops one division here.
  if v_month is not null then
    if v_month_done then
      update public.profiles p
      set division = greatest(0, coalesce(p.division, 0) - public.monthly_drop_places(p.division)), zone = 0, updated_at = now()
      from league_day_dest d
      where d.user_id is not null
        and p.id = d.user_id
        and public.monthly_drop_places(p.division) > 0;

      update public.league_teams lt
      set division = greatest(0, coalesce(lt.division, 0) - public.monthly_drop_places(lt.division)), zone = 0, updated_at = now()
      from league_day_dest d
      where d.user_id is not null
        and lt.user_id = d.user_id
        and public.monthly_drop_places(lt.division) > 0;

      update public.league_club_divisions cd
      set division = greatest(0, cd.division - public.monthly_drop_places(cd.division)), updated_at = now()
      from league_day_dest d
      where d.user_id is not null
        and cd.season = v_season
        and cd.user_id = d.user_id
        and cd.kind in ('human', 'player')
        and public.monthly_drop_places(cd.division) > 0;
    else
      update public.profiles p
      set division = greatest(0, coalesce(p.division, 0) - public.monthly_drop_places(p.division)), zone = 0, updated_at = now()
      where greatest(0, coalesce(p.division, 0)) > 0
        and public.monthly_drop_places(p.division) > 0;

      update public.league_teams lt
      set division = greatest(0, coalesce(lt.division, 0) - public.monthly_drop_places(lt.division)), zone = 0, updated_at = now()
      where greatest(0, coalesce(lt.division, 0)) > 0
        and public.monthly_drop_places(lt.division) > 0;

      update public.league_club_divisions cd
      set division = greatest(0, cd.division - public.monthly_drop_places(cd.division)), updated_at = now()
      where cd.kind in ('human', 'player')
        and cd.division > 0
        and public.monthly_drop_places(cd.division) > 0;
    end if;
  end if;

  -- A browser can create tomorrow's table in the 00:00–00:05 window before
  -- this finalize runs, using the old divisions. Realign every existing
  -- next-day row to the server's final division: if the correct row already
  -- exists, drop the stale copy in the old division; otherwise move the row.
  -- This removes the old-division 0/0 copy (for example MonQue in Div 12)
  -- without touching any other club's row.
  delete from public.league_standings ls
  using public.league_club_divisions cd
  where ls.season = v_season
    and ls.day_key = to_char(p_day_key::date + 1, 'YYYY-MM-DD')
    and cd.season = v_season
    and cd.club_id = ls.club_id
    and cd.division is distinct from ls.division
    and exists (
      select 1 from public.league_standings keep
       where keep.season = ls.season
         and keep.day_key = ls.day_key
         and keep.division = cd.division
         and keep.club_id = ls.club_id
    );

  update public.league_standings ls
     set division = cd.division,
         updated_at = now()
    from public.league_club_divisions cd
   where ls.season = v_season
     and ls.day_key = to_char(p_day_key::date + 1, 'YYYY-MM-DD')
     and cd.season = v_season
     and cd.club_id = ls.club_id
     and cd.division is distinct from ls.division;

  -- One row per club per closed day: the copies the club left in another
  -- division are removed, so League Standings can never list the same club in
  -- two tables and rank it twice.
  delete from public.league_standings ls
  using league_day_dest d
  where ls.season = v_season
    and ls.day_key = p_day_key
    and ls.club_id = d.club_id
    and ls.division <> d.from_division;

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
    'divisions', v_divisions, 'moved', v_moved, 'clubs', v_clubs,
    'monthly', v_month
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

-- Server-side day close at 00:05–00:20 UTC+8 (16:05–16:20 UTC), before the
-- new league day's first 00:30 round. No browser has to be open: this pass
-- finalizes yesterday for every division, and the receipt-gated
-- `finalize_league_day` makes every retry / late client call a no-op.
create or replace function public.finalize_closed_league_day()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  -- League clock is fixed to UTC+8, exactly like `leagueDayKey()`.
  v_day    text := to_char((now() at time zone 'UTC') + interval '8 hours' - interval '1 day', 'YYYY-MM-DD');
  v_season integer;
  v_result jsonb;
  v_receipt public.league_finalized_days%rowtype;
begin
  select coalesce(max(season), 1)
    into v_season
    from public.league_standings
   where day_key = v_day;

  select * into v_receipt
    from public.league_finalized_days
   where season = v_season and day_key = v_day;
  if found then
    return jsonb_build_object(
      'ok', true, 'season', v_season, 'day_key', v_day,
      'divisions', v_receipt.divisions, 'moved', v_receipt.moved,
      'clubs', v_receipt.clubs, 'already_finalized', true
    );
  end if;

  if not exists (
    select 1 from public.league_standings
     where season = v_season and day_key = v_day
       and division between 0 and 14
  ) then
    return jsonb_build_object(
      'ok', false, 'reason', 'no-standings',
      'season', v_season, 'day_key', v_day
    );
  end if;

  -- Refresh the closed day's human rows from the canonical locked rounds so
  -- the final table includes the last :30–:40 results.
  if to_regprocedure('public.sync_league_day_from_rounds(integer,text)') is not null then
    begin
      perform public.sync_league_day_from_rounds(v_season, v_day);
    exception when others then
      null; -- a standings refresh must never block promotion/relegation
    end;
  end if;

  -- `finalize_league_day` checks auth.uid(); a cron call has no JWT.
  perform set_config('request.jwt.claims', '{"sub":"00000000-0000-0000-0000-000000000000"}', true);
  v_result := public.finalize_league_day(v_season, v_day);
  perform set_config('request.jwt.claims', '', true);
  return v_result;
end;
$$;

revoke all on function public.finalize_closed_league_day() from public;
revoke all on function public.finalize_closed_league_day() from anon;
revoke all on function public.finalize_closed_league_day() from authenticated;
grant execute on function public.finalize_closed_league_day() to service_role;

create extension if not exists pg_cron;

do $$
begin
  perform cron.unschedule('league-day-finalize');
exception when others then
  null;
end;
$$;

-- 00:05, 00:10, 00:15, 00:20 UTC+8. The first run finalizes; later runs and
-- any client call hit the receipt gate and change nothing.
select cron.schedule(
  'league-day-finalize',
  '5,10,15,20 16 * * *',
  $job$ select public.finalize_closed_league_day(); $job$
);
