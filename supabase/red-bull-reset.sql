-- ── RED BULL (twenty6) ADMIN RESET ──────────────────────────────────────────
-- Run by hand in Supabase -> SQL Editor. Idempotent: safe to run again.
-- Touches ONE profile only: f851a6cc-c0b5-499a-9097-5a7496fbac4b.
--
-- Changes:
--   * coins = 5000 with coin_reason = 'admin_reset', coin_ref = 'red-bull-reset'
--     (the profiles_coin_ledger trigger writes the ledger row).
--   * removes player-16 (donk) and player-37 (b1t) from owned_cards,
--     save_data->'owned' and save_data->'albumLocks'.
--   * sets MY PRO (my-pro-f851a6cc-...) to 11,400 XP (rank 6, OVR 56),
--     serial 'MY PRO', tier/rarity 'Uncommon', and rank-6 stats for its role.
--   * keeps active_squad, squad, coaches, league and all other fields.
--
-- Needs supabase/coin-ledger.sql (coin_reason / coin_ref columns and trigger).

begin;

do $$
declare
  v_uid uuid := 'f851a6cc-c0b5-499a-9097-5a7496fbac4b';
  v_mypro_id text := 'my-pro-f851a6cc-c0b5-499a-9097-5a7496fbac4b';
  v_profile public.profiles%rowtype;
  v_save jsonb;
  v_owned jsonb;
  v_mypro jsonb;
  v_role text;
  v_base jsonb;
  v_stats jsonb;
  v_locks jsonb;
  v_count integer;
begin
  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception 'RED BULL profile % was not found', v_uid;
  end if;

  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  v_owned := case
    when jsonb_typeof(v_save -> 'owned') = 'array' then v_save -> 'owned'
    when jsonb_typeof(v_profile.owned_cards) = 'array' then v_profile.owned_cards
    else '[]'::jsonb
  end;

  -- Find the MY PRO card before rewriting the list.
  select card into v_mypro
    from jsonb_array_elements(v_owned) card
   where (card ->> 'id') = v_mypro_id or (card ->> 'instanceId') = v_mypro_id
   limit 1;
  if v_mypro is null then
    raise exception 'MY PRO card % was not found on profile %', v_mypro_id, v_uid;
  end if;

  -- Rank 6 = 1,400 + 1,600 + 1,800 + 2,000 + 2,200 + 2,400 = 11,400 XP.
  -- MY PRO base stats + 1 per rank (rank 6 adds +6 to all four stats; no cap).
  v_role := coalesce(v_mypro ->> 'role', 'Rifler');
  v_base := case v_role
    when 'AWPer' then '{"aim":55,"rfl":51,"sns":47,"clt":47}'::jsonb
    when 'Entry' then '{"aim":52,"rfl":55,"sns":47,"clt":46}'::jsonb
    when 'IGL' then '{"aim":46,"rfl":47,"sns":55,"clt":52}'::jsonb
    when 'Lurker' then '{"aim":47,"rfl":47,"sns":55,"clt":51}'::jsonb
    else '{"aim":51,"rfl":51,"sns":49,"clt":49}'::jsonb
  end;
  v_stats := jsonb_build_object(
    'aim', (v_base ->> 'aim')::integer + 6,
    'rfl', (v_base ->> 'rfl')::integer + 6,
    'sns', (v_base ->> 'sns')::integer + 6,
    'clt', (v_base ->> 'clt')::integer + 6
  );

  v_mypro := jsonb_set(v_mypro, '{myProXp}', to_jsonb(11400), true);
  v_mypro := jsonb_set(v_mypro, '{ovr}', to_jsonb(56), true);
  v_mypro := jsonb_set(v_mypro, '{serial}', to_jsonb('MY PRO'::text), true);
  v_mypro := jsonb_set(v_mypro, '{tier}', to_jsonb('Uncommon'::text), true);
  v_mypro := jsonb_set(v_mypro, '{rarity}', to_jsonb('Uncommon'::text), true);
  v_mypro := jsonb_set(v_mypro, '{aim}', v_stats -> 'aim', true);
  v_mypro := jsonb_set(v_mypro, '{rfl}', v_stats -> 'rfl', true);
  v_mypro := jsonb_set(v_mypro, '{sns}', v_stats -> 'sns', true);
  v_mypro := jsonb_set(v_mypro, '{clt}', v_stats -> 'clt', true);

  -- Drop player-16 (donk) and player-37 (b1t); replace MY PRO with the new copy.
  select coalesce(jsonb_agg(
           case
             when (card ->> 'id') = v_mypro_id or (card ->> 'instanceId') = v_mypro_id then v_mypro
             else card
           end
         ), '[]'::jsonb)
    into v_owned
    from jsonb_array_elements(v_owned) card
   where coalesce(card ->> 'id', '') not in ('player-16', 'player-37');
  select jsonb_array_length(v_owned) into v_count;
  if v_count < 6 then
    raise exception 'RED BULL reset expected at least 6 cards (5 players + MY PRO), found %', v_count;
  end if;

  -- Remove the two album lock keys; keep every other lock.
  if v_save ? 'albumLocks' and jsonb_typeof(v_save -> 'albumLocks') = 'object' then
    v_locks := (v_save -> 'albumLocks') - 'player-16' - 'player-37';
    v_save := jsonb_set(v_save, '{albumLocks}', v_locks, true);
  end if;

  v_save := jsonb_set(v_save, '{owned}', v_owned, true);
  v_save := jsonb_set(v_save, '{myProCard}', v_mypro, true);

  update public.profiles
     set coins = 5000,
         coin_reason = 'admin_reset',
         coin_ref = 'red-bull-reset',
         owned_cards = v_owned,
         save_data = v_save,
         updated_at = now()
   where id = v_uid;

  raise notice 'RED BULL reset applied: % coins, % cards kept.', 5000, v_count;
end;
$$;

commit;

-- Verification (read only):
--   select id, coins, coin_reason, coin_ref,
--          jsonb_array_length(owned_cards) as owned_count,
--          jsonb_array_length(save_data -> 'owned') as save_owned_count,
--          save_data -> 'myProCard' as my_pro,
--          save_data -> 'albumLocks' as album_locks
--     from public.profiles
--    where id = 'f851a6cc-c0b5-499a-9097-5a7496fbac4b';
--   select id, amount, balance_after, reason, ref, created_at
--     from public.coin_ledger
--    where user_id = 'f851a6cc-c0b5-499a-9097-5a7496fbac4b'
--    order by created_at desc limit 5;
