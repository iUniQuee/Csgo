-- Mid-day division switch: remove the moved club's stale rows from its old
-- division for the current league day.
--
-- Run this once in Supabase → SQL Editor. It is idempotent: re-running it
-- replaces the same function and grants.
--
-- Why this exists:
--   * `league_rounds` is insert-only for clients and has no update/delete RLS
--     policy. When a club changes division mid-day, the fixtures already locked
--     under its old division stay there, and the same rounds are locked again
--     under the new division.
--   * `move_club_league_rounds` is now a service-role-only cleanup helper for a
--     server-side division move. Clients cannot execute it and never call it:
--     a division change is owned by `finalize_league_day`, so an open browser
--     can no longer delete a club's rounds or standings copies.
--   * Only the current league day (00:00 UTC+8, same as `leagueDayKey()`) is
--     accepted, so a past or future day can never be changed.
--   * No card, squad, portrait, market or `save_data` row is touched.

drop function if exists public.move_club_league_rounds(integer, text, text, integer);

create or replace function public.move_club_league_rounds(
  p_season   integer,
  p_day_key  text,
  p_club_id  text,
  p_division integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today     text := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD');
  v_season    integer := greatest(1, coalesce(p_season, 1));
  v_division  integer := least(14, greatest(0, coalesce(p_division, 0)));
  v_club_id   text := nullif(trim(coalesce(p_club_id, '')), '');
  v_rounds    integer := 0;
  v_standings integer := 0;
begin
  -- Service-role only: no client JWT may move a club's day. Direct SQL runs as
  -- postgres/service_role, PostgREST service calls carry role service_role.
  if coalesce(auth.role(), '') <> 'service_role'
     and coalesce(current_setting('role', true), '') not in ('postgres', 'service_role') then
    raise exception 'Only the server may move a club league day.' using errcode = '42501';
  end if;

  if v_club_id is null or p_day_key is null or p_day_key <> v_today then
    return jsonb_build_object(
      'ok', false,
      'reason', 'not-current-day-or-club',
      'rounds_deleted', 0,
      'standings_deleted', 0
    );
  end if;

  -- Remove the moved club's fixtures from every division except its current
  -- one. Rows in the current division are kept; the client locks any missing
  -- elapsed fixtures under the new division's schedule.
  delete from public.league_rounds r
  where r.season = v_season
    and r.day_key = p_day_key
    and (r.home_id = v_club_id or r.away_id = v_club_id)
    and r.division <> v_division;
  get diagnostics v_rounds = row_count;

  -- A club has only one division per day, so stale standings copies in other
  -- divisions are removed as well. The client rewrites the current row on the
  -- same sync through `sync_league_standings`.
  delete from public.league_standings ls
  where ls.season = v_season
    and ls.day_key = p_day_key
    and ls.club_id = v_club_id
    and ls.division <> v_division;
  get diagnostics v_standings = row_count;

  return jsonb_build_object(
    'ok', true,
    'season', v_season,
    'day_key', p_day_key,
    'club_id', v_club_id,
    'division', v_division,
    'rounds_deleted', v_rounds,
    'standings_deleted', v_standings
  );
end;
$$;

revoke all on function public.move_club_league_rounds(integer, text, text, integer) from public, anon, authenticated;
grant all on function public.move_club_league_rounds(integer, text, text, integer) to service_role;
