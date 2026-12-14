-- Monthly human relegation (the season reset rule).
--
-- Run this once in Supabase → SQL Editor after `league-day-finalize.sql`.
-- It is idempotent: re-running only replaces the same objects.
--
-- The rule:
--   * The drop runs on the first day of a month only (UTC+8, the league
--     clock). That is the one pass where the previous day — the last day of
--     the closed month — has just closed. On any other day the function writes
--     a `skipped` receipt and moves nobody: a late or repeated call must never
--     sink a manager in the middle of a month.
--   * When a calendar month closes, every real manager drops 4 divisions, in
--     every division. Division 15 → 11, Division 5 → 1.
--   * Rank does not matter: a manager in the top 3 also takes the drop. Only
--     the daily pass exempted promotion seats; the monthly rule does not.
--   * AI clubs do not drop. They keep their seat and still follow the daily
--     `finalize_league_day` pass.
--   * Division 1 (index 0) is the floor: nobody is pushed below it.
--
-- Why server-side:
--   * The division is shared state. A local-only drop made each browser its own
--     ladder, so two managers never saw the same seat. This RPC moves the same
--     rows every reader loads (`profiles`, `league_teams`,
--     `league_club_divisions`), so everyone sees one result.
--
-- Ordering:
--   * The client calls it after the closed day's `finalize_league_day` pass.
--     A manager who was 14–16 on the last day of the month therefore takes the
--     daily drop first and the monthly drop on top of it.
--
-- Idempotency:
--   * `league_monthly_relegation` is a receipt keyed by the closed month. The
--     receipt is inserted first; a second caller (or a retry) only reads it
--     back and moves nobody. A failed transaction rolls the receipt back.
--
-- Nothing here touches cards, squads, coins or `save_data`.

create table if not exists public.league_monthly_relegation (
  month_key  text        primary key,
  moved      integer     not null default 0,
  -- 'applied' means the rows moved; 'skipped' means the call arrived on a day
  -- that is not the first of a month, so the month stays closed but nobody
  -- moves. Only the security-definer RPC writes here.
  status     text        not null default 'applied',
  applied_at timestamptz not null default now()
);

-- Older deployments already have the table, so add the column in place.
alter table public.league_monthly_relegation
  add column if not exists status text not null default 'applied';

alter table public.league_monthly_relegation enable row level security;

drop policy if exists "monthly relegation is public" on public.league_monthly_relegation;
create policy "monthly relegation is public"
  on public.league_monthly_relegation for select
  using (true);

grant select on table public.league_monthly_relegation to anon, authenticated;
grant all on table public.league_monthly_relegation to service_role;

-- No write policy on purpose: only the security-definer RPC writes here.

-- How far one seat sinks when a month closes: always 4 divisions, whatever
-- the division. Index 0 (Division 1) is the floor, so it has nothing to drop.
create or replace function public.monthly_drop_places(p_division integer)
returns integer
language sql
immutable
as $$
  select case when coalesce(p_division, 0) > 0 then 4 else 0 end;
$$;

grant execute on function public.monthly_drop_places(integer) to authenticated, anon;
grant all on function public.monthly_drop_places(integer) to service_role;

create or replace function public.apply_monthly_human_relegation(p_month_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  -- The league clock is fixed to UTC+8, exactly like `leagueDayKey()`.
  v_today   text := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD');
  v_current text := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM');
  v_oldest  text := to_char(((now() at time zone 'UTC') + interval '8 hours') - interval '12 months', 'YYYY-MM');
  v_moved   integer := 0;
  -- The drop may only run on the first day of a month. `v_today` is the
  -- league day (UTC+8), so the check does not depend on the caller's clock.
  v_month_start boolean := right(v_today, 2) = '01';
begin
  if auth.uid() is null then
    raise exception 'Sign in before applying the monthly relegation.' using errcode = '42501';
  end if;

  -- Only a month that has already closed can be applied, and only within the
  -- last year, so an old month cannot be replayed to sink every club.
  if p_month_key is null
     or p_month_key !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
     or p_month_key >= v_current
     or p_month_key < v_oldest then
    return jsonb_build_object(
      'ok', false, 'reason', 'month-not-closed',
      'month_key', p_month_key, 'moved', 0
    );
  end if;

  -- Not the first of the month: leave a `skipped` receipt and move nobody.
  -- A missed month stays missed on purpose — a catch-up call days later must
  -- not drop every manager 4 divisions.
  if not v_month_start then
    insert into public.league_monthly_relegation (month_key, moved, status, applied_at)
    values (p_month_key, 0, 'skipped', now())
    on conflict (month_key) do nothing;
    return jsonb_build_object(
      'ok', true, 'reason', 'not-month-start', 'month_key', p_month_key,
      'moved', 0, 'skipped', true, 'day', v_today
    );
  end if;

  -- Reserve the month first. Two clients finishing at the same moment cannot
  -- both pass: the second insert conflicts and only reads the receipt back.
  insert into public.league_monthly_relegation (month_key, moved, status, applied_at)
  values (p_month_key, 0, 'applied', now())
  on conflict (month_key) do nothing;

  if not found then
    select r.moved into v_moved
    from public.league_monthly_relegation r
    where r.month_key = p_month_key;
    return jsonb_build_object(
      'ok', true, 'month_key', p_month_key,
      'moved', greatest(0, coalesce(v_moved, 0)), 'replay', true
    );
  end if;

  -- The absolute writes below must survive `keep_server_league_division`.
  perform set_config('league.division_move', 'on', true);

  -- Real managers: both seats, so the standings, the leaderboard and the
  -- client autosave cannot disagree.
  update public.profiles p
  set division = greatest(0, coalesce(p.division, 0) - public.monthly_drop_places(p.division)),
      zone = 0,
      updated_at = now()
  where greatest(0, coalesce(p.division, 0)) > 0
    and public.monthly_drop_places(p.division) > 0;
  get diagnostics v_moved = row_count;

  update public.league_teams lt
  set division = greatest(0, coalesce(lt.division, 0) - public.monthly_drop_places(lt.division)),
      zone = 0,
      updated_at = now()
  where greatest(0, coalesce(lt.division, 0)) > 0
    and public.monthly_drop_places(lt.division) > 0;

  -- The registry seats every club, human rows included. AI rows (`kind = bot`)
  -- are left untouched: the monthly rule moves people only.
  update public.league_club_divisions cd
  set division = greatest(0, cd.division - public.monthly_drop_places(cd.division)),
      updated_at = now()
  where cd.kind in ('human', 'player')
    and cd.division > 0
    and public.monthly_drop_places(cd.division) > 0;

  -- Today's cached rows of real managers still name the division they just
  -- left. They are a cache rebuilt from `league_rounds`, so dropping them is
  -- safe and stops a stale row ranking the club twice in the day's table.
  delete from public.league_standings ls
  where ls.user_id is not null
    and ls.day_key = v_today;

  update public.league_monthly_relegation r
  set moved = v_moved,
      status = 'applied',
      applied_at = now()
  where r.month_key = p_month_key;

  return jsonb_build_object(
    'ok', true, 'month_key', p_month_key, 'moved', v_moved
  );
end;
$$;

revoke all on function public.apply_monthly_human_relegation(text) from public;
grant execute on function public.apply_monthly_human_relegation(text) to authenticated;
grant all on function public.apply_monthly_human_relegation(text) to service_role;
