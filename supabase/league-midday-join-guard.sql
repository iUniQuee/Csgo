-- Mid-day newcomer record guard.
--
-- Today's 16-club division table is locked once it exists. A club that registers
-- later (for example "404" in Division 1 on 2026-12-23) sits out the rest of
-- that day and enters the next league day's round 0. Until then its official
-- league record is 0W-0L-0pts and 0 round difference.
--
-- Older browser tabs still hold the local catch-up table and call
-- `save_profile` / `saveMyTeam` with those fake records. These triggers keep the
-- server authoritative: while the club is not in today's complete `league_standings`
-- roster, its profile / league_teams record is forced to 0-0 and its saved local
-- league snapshot is normalised to the sit-out state. Existing seated managers
-- (who already have a row in today's division table) are never touched.
--
-- Run after `league-standings-sync.sql` and `league-day-finalize.sql`.
-- Idempotent: re-running replaces the same functions and triggers.

create or replace function public.league_midday_unseated(
  p_user uuid,
  p_division integer,
  p_season integer
)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  with today as (
    select to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD') as day_key
  )
  select
    coalesce((
      select count(*) >= 16
        from public.league_standings ls, today
       where ls.season = greatest(1, coalesce(p_season, 1))
         and ls.day_key = today.day_key
         and ls.division = least(14, greatest(0, coalesce(p_division, 0)))
    ), false)
    and not exists (
      select 1
        from public.league_standings ls, today
       where ls.season = greatest(1, coalesce(p_season, 1))
         and ls.day_key = today.day_key
         and ls.user_id = p_user
    );
$$;

revoke all on function public.league_midday_unseated(uuid, integer, integer) from public;
revoke all on function public.league_midday_unseated(uuid, integer, integer) from anon;
revoke all on function public.league_midday_unseated(uuid, integer, integer) from authenticated;

create or replace function public.guard_league_team_record()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_season integer;
begin
  if current_setting('league.record_sync', true) = 'on' then
    return new;
  end if;
  select greatest(1, coalesce(nullif(p.save_data -> 'league' ->> 'season', '')::integer, 1))
    into v_season
    from public.profiles p
   where p.id = new.user_id;
  if v_season is null then
    select greatest(1, coalesce(max(season), 1)) into v_season from public.league_standings;
  end if;
  if public.league_midday_unseated(new.user_id, new.division, v_season) then
    new.wins := 0;
    new.losses := 0;
    new.round_diff := 0;
    new.points := 0;
  end if;
  return new;
end;
$$;

drop trigger if exists guard_league_team_record on public.league_teams;
create trigger guard_league_team_record
  before insert or update on public.league_teams
  for each row execute function public.guard_league_team_record();

create or replace function public.guard_profile_league_record()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_today text := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD');
  v_season integer;
  v_league jsonb;
  v_teams jsonb;
begin
  if current_setting('league.record_sync', true) = 'on' then
    return new;
  end if;
  if new.save_data is null or jsonb_typeof(new.save_data) <> 'object' then
    return new;
  end if;
  v_season := greatest(1, coalesce(nullif(new.save_data -> 'league' ->> 'season', '')::integer, 1));
  if not public.league_midday_unseated(new.id, new.division, v_season) then
    return new;
  end if;

  new.wins := 0;
  new.losses := 0;
  new.round_diff := 0;
  new.points := 0;

  v_league := new.save_data -> 'league';
  if jsonb_typeof(v_league) = 'object' and coalesce(v_league ->> 'dayKey', '') = v_today then
    v_league := jsonb_set(v_league, '{joinRound}', to_jsonb(24), true);
    v_league := jsonb_set(v_league, '{slot}', to_jsonb(0), true);
    v_league := jsonb_set(v_league, '{matchday}', to_jsonb(0), true);
    v_league := jsonb_set(v_league, '{dayResult}', 'null'::jsonb, true);
    v_league := jsonb_set(v_league, '{movementNotice}', 'null'::jsonb, true);
    if jsonb_typeof(v_league -> 'teams') = 'array' then
      select jsonb_agg(
        case
          when item ->> 'id' = 'user' then
            item || '{"played":0,"wins":0,"losses":0,"draws":0,"roundDiff":0,"points":0,"form":[],"joinRound":24}'::jsonb
          else item
        end
      )
        into v_teams
        from jsonb_array_elements(v_league -> 'teams') as item;
      if v_teams is not null then
        v_league := jsonb_set(v_league, '{teams}', v_teams, true);
      end if;
    end if;
    new.save_data := jsonb_set(new.save_data, '{league}', v_league, true);
  end if;
  return new;
end;
$$;

drop trigger if exists guard_profile_league_record on public.profiles;
create trigger guard_profile_league_record
  before update on public.profiles
  for each row execute function public.guard_profile_league_record();
