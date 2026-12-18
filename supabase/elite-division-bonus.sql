-- Division 15 (Global Elite) top-3 daily bonus.
--
-- Run once in Supabase -> SQL Editor after supabase/profile-server.sql,
-- supabase/coin-ledger.sql and supabase/season-prize-claim.sql.
-- The file is idempotent: re-running only replaces the same function/grants.
--
-- Rules:
--   * Division 15 has no higher division, so ranks 1-3 stay in Division 15.
--   * Ranks 1-3 receive a separate 22,500 coin bonus for each closed league day.
--     Ranks 4-16 receive 0.
--   * This is NOT the season prize. It is claimed with its own
--     reward_claims kind ('elite_bonus') and its own ledger row:
--     reason = 'promotion', ref = 'div15:<season>:<day_key>'.
--   * Only the signed-in human manager can claim; one claim per manager,
--     season and closed day.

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

create or replace function public.claim_elite_bonus(
  p_season integer,
  p_day_key text,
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
  v_season integer := greatest(1, floor(coalesce(p_season, 1))::integer);
  v_day text := btrim(coalesce(p_day_key, ''));
  v_division integer := floor(coalesce(p_division, -1))::integer;
  v_place integer := floor(coalesce(p_place, 0))::integer;
  v_today text := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD');
  v_amount integer := 22500;
  v_ref text;
  v_coins integer;
  v_new_coins integer;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;

  if v_division <> 14 or v_place < 1 or v_place > 3 then
    raise exception using errcode = 'P0001', message = 'NOT_ELIGIBLE';
  end if;

  if v_day !~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$'
     or v_day >= v_today then
    raise exception using errcode = 'P0001', message = 'INVALID_REWARD';
  end if;

  v_ref := 'div15:' || v_season::text || ':' || v_day;

  -- Lock the manager's profile so concurrent claims serialize.
  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND';
  end if;

  insert into public.reward_claims (user_id, kind, ref, amount)
  values (v_uid, 'elite_bonus', v_ref, v_amount)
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
         coin_reason = 'promotion',
         coin_ref = v_ref,
         updated_at = now()
   where id = v_uid;

  return jsonb_build_object(
    'ok', true,
    'coins', v_new_coins,
    'amount', v_amount,
    'reason', 'promotion',
    'ref', v_ref,
    'season', v_season,
    'day_key', v_day,
    'division', v_division,
    'place', v_place
  );
end;
$$;

revoke all on function public.claim_elite_bonus(integer, text, integer, integer) from public;
revoke all on function public.claim_elite_bonus(integer, text, integer, integer) from anon;
grant execute on function public.claim_elite_bonus(integer, text, integer, integer) to authenticated;
grant all on function public.claim_elite_bonus(integer, text, integer, integer) to service_role;
