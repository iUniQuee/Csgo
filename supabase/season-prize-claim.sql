-- Season prize claim (monthly league placement reward).
--
-- Run this once in Supabase -> SQL Editor after
-- supabase/profile-server.sql and supabase/coin-ledger.sql.
-- It is idempotent: re-running only replaces the same function and grants.
--
-- Rules:
--   * Only the signed-in human manager can claim; AI/bot clubs have no auth
--     profile and receive no coins.
--   * One claim per manager per closed calendar month (UTC+8 league clock).
--   * Top 3 only: 1st = 100%, 2nd = 65%, 3rd = 40% of the division prize.
--     4th-16th receive 0.
--   * Division prizes match the client table, Division 1 (index 0) to
--     Division 15 (index 14):
--       1500, 2500, 3500, 5000, 7000, 9500, 12000, 15000, 19000, 24000,
--       30000, 38000, 48000, 60000, 100000.
--   * reward_claims primary key (user_id, kind, ref) and the locked profile
--     row prevent duplicate / concurrent claims. The ref also identifies the
--     month, season, division and place. The coin ledger records the change
--     with reason 'season_prize'.

-- Matches supabase/profile-server.sql; recreated here so this file is standalone.
create table if not exists public.reward_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  ref text not null,
  amount integer not null default 0,
  created_at timestamptz not null default now(),
  primary key (user_id, kind, ref)
);
alter table public.reward_claims enable row level security;
revoke all on public.reward_claims from anon, authenticated;
grant all on public.reward_claims to service_role;

create or replace function public.claim_season_prize(
  p_month_key text,
  p_season integer,
  p_division integer,
  p_place integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_save jsonb;
  v_month text := btrim(coalesce(p_month_key, ''));
  v_season integer := greatest(1, coalesce(p_season, 1));
  v_division integer := floor(coalesce(p_division, -1))::integer;
  v_place integer := floor(coalesce(p_place, 0))::integer;
  v_current text := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM');
  v_oldest text := to_char(((now() at time zone 'UTC') + interval '8 hours') - interval '12 months', 'YYYY-MM');
  v_reward integer;
  v_pct integer;
  v_amount integer;
  v_ref text;
  v_coins integer;
  v_new_coins integer;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;

  -- Only a closed month within the last year can be claimed.
  if v_month !~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
     or v_month >= v_current
     or v_month < v_oldest then
    raise exception using errcode = 'P0001', message = 'INVALID_REWARD';
  end if;

  if v_division < 0 or v_division > 14 or v_place < 1 or v_place > 16 then
    raise exception using errcode = 'P0001', message = 'INVALID_REWARD';
  end if;

  v_reward := case v_division
    when 0 then 1500
    when 1 then 2500
    when 2 then 3500
    when 3 then 5000
    when 4 then 7000
    when 5 then 9500
    when 6 then 12000
    when 7 then 15000
    when 8 then 19000
    when 9 then 24000
    when 10 then 30000
    when 11 then 38000
    when 12 then 48000
    when 13 then 60000
    when 14 then 100000
    else null
  end;
  if v_reward is null then
    raise exception using errcode = 'P0001', message = 'INVALID_REWARD';
  end if;

  v_pct := case v_place
    when 1 then 100
    when 2 then 65
    when 3 then 40
    else 0
  end;
  v_amount := round((v_reward * v_pct)::numeric / 100.0)::integer;
  v_ref := v_month || ':' || v_season::text || ':' || v_division::text || ':' || v_place::text;

  -- Lock the manager's profile so concurrent claims serialize.
  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND';
  end if;

  -- Once per month, even if a caller retries with another division/place.
  if exists (
    select 1
      from public.reward_claims c
     where c.user_id = v_uid
       and c.kind = 'season_prize'
       and split_part(c.ref, ':', 1) = v_month
  ) then
    raise exception using errcode = 'P0001', message = 'ALREADY_CLAIMED';
  end if;

  insert into public.reward_claims (user_id, kind, ref, amount)
  values (v_uid, 'season_prize', v_ref, v_amount)
  on conflict (user_id, kind, ref) do nothing;
  if not found then
    raise exception using errcode = 'P0001', message = 'ALREADY_CLAIMED';
  end if;

  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  v_coins := greatest(0, coalesce(v_profile.coins, 0));
  v_new_coins := v_coins + v_amount;
  v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_new_coins), true);

  update public.profiles
     set coins = v_new_coins,
         save_data = v_save,
         coin_reason = 'season_prize',
         coin_ref = v_ref,
         updated_at = now()
   where id = v_uid;

  return jsonb_build_object(
    'ok', true,
    'coins', v_new_coins,
    'amount', v_amount,
    'reason', 'season_prize',
    'ref', v_ref,
    'month_key', v_month,
    'season', v_season,
    'division', v_division,
    'place', v_place
  );
end;
$$;

revoke all on function public.claim_season_prize(text, integer, integer, integer) from public;
revoke all on function public.claim_season_prize(text, integer, integer, integer) from anon;
grant execute on function public.claim_season_prize(text, integer, integer, integer) to authenticated;
grant all on function public.claim_season_prize(text, integer, integer, integer) to service_role;
