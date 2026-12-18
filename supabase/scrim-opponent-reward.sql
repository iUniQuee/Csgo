-- ── SCRIM OPPONENT REWARD CLAIM ─────────────────────────────────────────────
-- Run by hand in Supabase -> SQL Editor. Idempotent: safe to run again.
--
-- Adds public.claim_scrim_win(p_opponent): the friendly-match win reward now
-- depends on the chosen AI opponent (tier2 500, g2 750, faze 1000,
-- vitality 1600, spirit 2000). It keeps the old claim_reward('scrim_win')
-- rules: profile row lock, daily 5 paid-win cap, reward_claims keyed by
-- kind = 'scrim_win' and ref = '<day>:<number>', Match Prize Booster and Coin
-- Boost perks, and the profile coin ledger trigger. Existing claim_reward is
-- left untouched.

begin;

create or replace function public.claim_scrim_win(p_opponent text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_save jsonb;
  v_opponent text := lower(btrim(coalesce(p_opponent, '')));
  v_today text := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD');
  v_base integer;
  v_pct integer := 0;
  v_level integer;
  v_perks jsonb;
  v_amount integer;
  v_coins integer;
  v_new_coins integer;
  v_free_packs jsonb;
  v_rewarded integer;
  v_ref text;
  v_count integer;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;

  v_base := case v_opponent
    when 'tier2' then 500
    when 'g2' then 750
    when 'faze' then 1000
    when 'vitality' then 1600
    when 'spirit' then 2000
    else null
  end;
  if v_base is null then
    raise exception using errcode = 'P0001', message = 'INVALID_REWARD';
  end if;

  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND';
  end if;

  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  v_coins := greatest(0, coalesce(v_profile.coins, 0));
  v_free_packs := case when jsonb_typeof(v_profile.free_packs) = 'array' then v_profile.free_packs else '[]'::jsonb end;
  v_rewarded := greatest(1, coalesce(v_profile.rewarded_level, 1));
  v_perks := case when jsonb_typeof(v_profile.perks) = 'array' then v_profile.perks else '[]'::jsonb end;

  v_level := public.srv_manager_level(greatest(0, coalesce(
    case when (v_save ->> 'managerXp') ~ '^[0-9]+$'
 then (v_save ->> 'managerXp')::integer end,
    v_profile.xp,
    0
  )));

  if v_perks ? 'Match Prize Booster' then
    v_pct := v_pct + (case when v_level >= 40 then 50 when v_level >= 20 then 35 else 20 end);
  end if;
  if v_perks ? 'Coin Boost' then
    v_pct := v_pct + (case when v_level >= 40 then 40 when v_level >= 20 then 25 else 15 end);
  end if;
  v_amount := round(v_base * (1 + v_pct / 100.0))::integer;

  select count(*) into v_count from public.reward_claims c
    where c.user_id = v_uid and c.kind = 'scrim_win' and c.ref like (v_today || ':%');
  if v_count >= 5 then
    raise exception using errcode = 'P0001', message = 'SCRIM_CAP';
  end if;
  v_ref := v_today || ':' || (v_count + 1);

  insert into public.reward_claims (user_id, kind, ref, amount)
  values (v_uid, 'scrim_win', v_ref, v_amount)
  on conflict do nothing;
  if not found then
    raise exception using errcode = 'P0001', message = 'ALREADY_CLAIMED';
  end if;

  v_new_coins := v_coins + v_amount;
  v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_new_coins), true);
  v_save := jsonb_set(v_save, '{freePacks}', v_free_packs, true);
  v_save := jsonb_set(v_save, '{rewardedLevel}', to_jsonb(v_rewarded), true);

  update public.profiles
     set coins = v_new_coins,
         free_packs = v_free_packs,
         rewarded_level = v_rewarded,
         save_data = v_save,
         coin_reason = 'scrim_win',
         coin_ref = v_ref,
         updated_at = now()
   where id = v_uid;

  return jsonb_build_object(
    'ok', true,
    'coins', v_new_coins,
    'amount', v_amount,
    'reason', 'scrim_win',
    'ref', v_ref,
    'opponent', v_opponent
  );
end;
$$;

revoke all on function public.claim_scrim_win(text) from public;
revoke all on function public.claim_scrim_win(text) from anon;
grant execute on function public.claim_scrim_win(text) to authenticated;

commit;
