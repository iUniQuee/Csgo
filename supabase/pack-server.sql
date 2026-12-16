-- ── SERVER PACK OPENING ─────────────────────────────────────────────────────
-- Run by hand in Supabase -> SQL Editor. Idempotent: safe to run again.
--
-- Creates:
--   * public.pack_purchases: one row per request_id (idempotency key) with the
--     exact result that the first request returned
--   * public.open_pack_atomic(...): one transaction that locks the profile row
--     (SELECT ... FOR UPDATE), prices the pack from profiles/save_data, checks
--     the balance, deducts coins, resolves numbered serial claims, appends the
--     cards/coaches to save_data and owned_cards, inserts rare live_drops, stores
--     the result in pack_purchases, and returns it. Any failure rolls back all.
--   * coin_reason / coin_ref are written with the new balance as 'pack_buy' only
--     when those columns exist (i.e. after supabase/coin-ledger.sql was run).
--
-- The Edge Function supabase/functions/open-pack is the only caller. Clients
-- cannot call this function directly and cannot write pack_purchases.

begin;

create table if not exists public.pack_purchases (
  request_id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  pack_id text not null,
  quantity integer not null check (quantity between 1 and 5),
  source text not null,
  price integer not null default 0,
  result jsonb not null,
  created_at timestamptz not null default now()
);

create index if not exists pack_purchases_user_time_idx
  on public.pack_purchases (user_id, created_at desc);

alter table public.pack_purchases enable row level security;

drop policy if exists "read own pack purchases" on public.pack_purchases;
create policy "read own pack purchases"
  on public.pack_purchases for select to authenticated
  using (user_id = auth.uid());

revoke all on public.pack_purchases from anon, authenticated;
grant select on public.pack_purchases to authenticated;
grant all on public.pack_purchases to service_role;

create or replace function public.open_pack_atomic(
  p_user_id uuid,
  p_request_id uuid,
  p_pack_id text,
  p_quantity integer,
  p_source text,
  p_client_pity integer,
  p_roll jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_profile public.profiles%rowtype;
  v_existing public.pack_purchases%rowtype;
  v_save jsonb;
  v_new_save jsonb;
  v_owned_cards jsonb;
  v_owned jsonb;
  v_cards jsonb := '[]'::jsonb;
  v_card jsonb;
  v_coaches jsonb;
  v_owned_coaches jsonb;
  v_new_card_ids jsonb;
  v_coach_pulls jsonb;
  v_coach jsonb;
  v_free_packs jsonb;
  v_base_price integer;
  v_discount_pct integer;
  v_unit_price integer;
  v_price integer := 0;
  v_coins integer;
  v_new_coins integer;
  v_qty integer;
  v_source text;
  v_xp integer;
  v_old_manager_xp integer;
  v_pack_xp integer := 0;
  v_level integer;
  v_remaining integer;
  v_req integer;
  v_pity_before integer;
  v_new_pity integer;
  v_pity_hit boolean;
  v_season integer := 1;
  v_now_ms bigint;
  v_daily_claim_at bigint := 0;
  v_today text;
  v_claim_day text;
  v_found_idx integer;
  v_claims_available boolean;
  v_claim_id uuid;
  v_card_key text;
  v_card_name text;
  v_serial text;
  v_total integer;
  v_candidate text;
  v_num integer;
  v_attempt integer;
  v_found boolean;
  v_replaced boolean := false;
  v_has_coin_columns boolean;
  v_reason text;
  v_ref text;
  v_result jsonb;
  v_rarity text;
  v_puller text;
  v_club text;
  v_i integer;
begin
  if p_user_id is null or p_request_id is null then
    raise exception using errcode = 'P0001', message = 'INVALID_REQUEST';
  end if;

  -- Idempotency check before the lock: a replay returns the first result.
  select * into v_existing from public.pack_purchases where request_id = p_request_id;
  if found then
    if v_existing.user_id <> p_user_id then
      raise exception using errcode = 'P0001', message = 'REQUEST_ID_CONFLICT';
    end if;
    return v_existing.result;
  end if;

  -- Lock the manager's row: concurrent pack opens for one club run one at a time.
  select * into v_profile from public.profiles where id = p_user_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND';
  end if;

  -- Re-check after the lock: another request with the same request_id may have
  -- committed while this one waited.
  select * into v_existing from public.pack_purchases where request_id = p_request_id;
  if found then
    if v_existing.user_id <> p_user_id then
      raise exception using errcode = 'P0001', message = 'REQUEST_ID_CONFLICT';
    end if;
    return v_existing.result;
  end if;

  -- Pack price is decided here, never by the client.
  v_base_price := case p_pack_id
    when 'daily' then 0
    when 'starter' then 550
    when 'prime' then 1200
    when 'wonderkid' then 3000
    when 'legend' then 22000
    else null
  end;
  if v_base_price is null then
    raise exception using errcode = 'P0001', message = 'INVALID_PACK';
  end if;

  if p_pack_id = 'daily' then
    v_qty := 1;
  else
    v_qty := coalesce(p_quantity, 1);
    if v_qty < 1 or v_qty > 5 then
      raise exception using errcode = 'P0001', message = 'INVALID_QUANTITY';
    end if;
  end if;

  v_source := coalesce(p_source, 'paid');
  if v_source not in ('paid', 'daily', 'reward') then
    raise exception using errcode = 'P0001', message = 'INVALID_SOURCE';
  end if;

  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  v_coins := greatest(0, coalesce(v_profile.coins, 0));
  v_old_manager_xp := case
    when jsonb_typeof(v_save -> 'managerXp') = 'number' then (v_save ->> 'managerXp')::integer
    else greatest(0, coalesce(v_profile.xp, 0))
  end;

  -- Manager level from XP (400/500/600/800 early levels, then 1,000 per level).
  v_level := 1;
  v_remaining := greatest(0, v_old_manager_xp);
  while v_level < 50 loop
    v_req := case v_level when 1 then 400 when 2 then 500 when 3 then 600 when 4 then 800 else 1000 end;
    exit when v_remaining < v_req;
    v_remaining := v_remaining - v_req;
    v_level := v_level + 1;
  end loop;
  if v_level < 1 then
    v_level := greatest(1, least(50, coalesce(v_profile.level, 1)));
  end if;

  v_discount_pct := case when v_level >= 35 then 25 when v_level >= 10 then 15 else 0 end;
  v_unit_price := round(v_base_price * (100 - v_discount_pct) / 100.0)::integer;
  v_price := v_unit_price * v_qty;

  v_now_ms := (extract(epoch from now()) * 1000)::bigint;
  v_today := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD');
  v_daily_claim_at := case when jsonb_typeof(v_save -> 'dailyClaimAt') = 'number' then (v_save ->> 'dailyClaimAt')::bigint else 0 end;
  v_free_packs := case when jsonb_typeof(v_save -> 'freePacks') = 'array' then v_save -> 'freePacks' else '[]'::jsonb end;

  if v_source = 'daily' then
    if p_pack_id <> 'daily' then
      raise exception using errcode = 'P0001', message = 'INVALID_SOURCE';
    end if;
    if v_daily_claim_at > 0 then
      v_claim_day := to_char((to_timestamp(v_daily_claim_at / 1000.0) at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD');
      if v_claim_day = v_today then
        raise exception using errcode = 'P0001', message = 'DAILY_ALREADY_CLAIMED';
      end if;
    end if;
    v_price := 0;
    v_daily_claim_at := v_now_ms;
  elsif v_source = 'reward' then
    v_found_idx := -1;
    for v_i in 0 .. greatest(0, jsonb_array_length(v_free_packs) - 1) loop
      if v_free_packs ->> v_i = p_pack_id then
        v_found_idx := v_i;
        exit;
      end if;
    end loop;
    if v_found_idx < 0 then
      raise exception using errcode = 'P0001', message = 'FREE_PACK_NOT_AVAILABLE';
    end if;
    v_free_packs := v_free_packs - v_found_idx;
    v_price := 0;
  else
    if p_pack_id = 'daily' then
      raise exception using errcode = 'P0001', message = 'INVALID_SOURCE';
    end if;
    if v_coins < v_price then
      raise exception using errcode = 'P0001', message = 'INSUFFICIENT_COINS';
    end if;
  end if;

  v_new_coins := v_coins - v_price;
  if v_new_coins < 0 then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_COINS';
  end if;

  -- Pity is kept in save_data after the first server purchase. The client's
  -- current counter seeds it once so existing progress is not lost.
  if jsonb_typeof(v_save -> 'iconPity') = 'number' then
    v_pity_before := greatest(0, least(30, (v_save ->> 'iconPity')::integer));
  else
    v_pity_before := greatest(0, least(30, coalesce(p_client_pity, 0)));
  end if;
  v_new_pity := greatest(0, least(30, coalesce((p_roll ->> 'pity')::integer, v_pity_before)));
  v_pity_hit := coalesce((p_roll ->> 'pityHit')::boolean, false);

  v_pack_xp := (case p_pack_id
    when 'daily' then 40
    when 'starter' then 75
    when 'prime' then 75
    when 'wonderkid' then 150
    when 'legend' then 150
    else 0
  end) * v_qty;
  v_xp := greatest(0, coalesce(v_profile.xp, 0)) + v_pack_xp;

  begin
    v_season := greatest(1, coalesce(nullif(v_save -> 'league' ->> 'season', '')::integer, 1));
  exception when others then
    v_season := 1;
  end;

  v_puller := coalesce(nullif(v_profile.manager_name, ''), 'A manager');
  v_club := coalesce(nullif(v_profile.club_name, ''), 'Club');
  v_claims_available := to_regclass('public.card_serial_claims') is not null;

  -- Resolve every rolled card: 1 OF 1 claims are single-copy per champion per
  -- season; numbered serials take the rolled copy or a random unused number,
  -- or fall back to Standard when the print run is exhausted.
  for v_card in select value from jsonb_array_elements(coalesce(p_roll -> 'cards', '[]'::jsonb)) loop
    v_card_key := coalesce(nullif(v_card ->> 'id', ''), nullif(v_card ->> 'name', ''), 'unknown');
    v_card_name := coalesce(nullif(v_card ->> 'name', ''), 'Unknown player');

    if coalesce((v_card ->> 'oneOfOne')::boolean, false) or coalesce(v_card ->> 'serial', '') = '1 OF 1' then
      if v_claims_available then
        v_claim_id := null;
        insert into public.card_serial_claims (season, card_key, card_name, serial, user_id, puller, club_name, card_snapshot)
        values (v_season, v_card_key, v_card_name, '1 OF 1', p_user_id, v_puller, v_club, v_card - 'fallbackCard')
        on conflict do nothing
        returning id into v_claim_id;
        if v_claim_id is null then
          if v_card ? 'fallbackCard' and jsonb_typeof(v_card -> 'fallbackCard') = 'object' then
            v_card := v_card -> 'fallbackCard';
            v_card_key := coalesce(nullif(v_card ->> 'id', ''), nullif(v_card ->> 'name', ''), 'unknown');
            v_card_name := coalesce(nullif(v_card ->> 'name', ''), 'Unknown player');
            v_replaced := true;
          else
            v_card := v_card - 'oneOfOne' - 'serial';
          end if;
        end if;
      end if;
    end if;

    v_serial := nullif(btrim(coalesce(v_card ->> 'serial', '')), '');
    if v_serial is not null and v_serial <> '1 OF 1' and v_serial ~ '^[0-9]{2,3}/[0-9]{2,3}$' then
      if v_claims_available then
        v_total := split_part(v_serial, '/', 2)::integer;
        if v_total > 0 then
          v_claim_id := null;
          insert into public.card_serial_claims (season, card_key, card_name, serial, user_id, puller, club_name, card_snapshot)
          values (v_season, v_card_key, v_card_name, v_serial, p_user_id, v_puller, v_club, v_card - 'fallbackCard')
          on conflict do nothing
          returning id into v_claim_id;
          if v_claim_id is null then
            v_found := false;
            for v_attempt in 1 .. v_total loop
              v_num := 1 + floor(random() * v_total)::integer;
              v_candidate := lpad(v_num::text, 2, '0') || '/' || v_total;
              v_claim_id := null;
              insert into public.card_serial_claims (season, card_key, card_name, serial, user_id, puller, club_name, card_snapshot)
              values (v_season, v_card_key, v_card_name, v_candidate, p_user_id, v_puller, v_club, v_card - 'fallbackCard')
              on conflict do nothing
              returning id into v_claim_id;
              if v_claim_id is not null then
                v_card := jsonb_set(v_card, '{serial}', to_jsonb(v_candidate), true);
                v_found := true;
                exit;
              end if;
            end loop;
            if not v_found then
              v_card := v_card - 'serial';
            end if;
          end if;
        end if;
      end if;
    end if;

    v_card := v_card - 'fallbackCard';
    v_cards := v_cards || jsonb_build_array(v_card);
  end loop;

  v_coaches := case when jsonb_typeof(p_roll -> 'coaches') = 'array' then p_roll -> 'coaches' else '[]'::jsonb end;
  v_owned_cards := case when jsonb_typeof(v_profile.owned_cards) = 'array' then v_profile.owned_cards else '[]'::jsonb end;
  v_owned := case when jsonb_typeof(v_save -> 'owned') = 'array' then v_save -> 'owned' else '[]'::jsonb end;
  v_owned_coaches := case when jsonb_typeof(v_save -> 'ownedCoaches') = 'array' then v_save -> 'ownedCoaches' else '[]'::jsonb end;
  v_new_card_ids := case when jsonb_typeof(v_save -> 'newCardIds') = 'array' then v_save -> 'newCardIds' else '[]'::jsonb end;
  v_coach_pulls := case when jsonb_typeof(v_save -> 'coachPulls') = 'object' then v_save -> 'coachPulls' else '{}'::jsonb end;

  for v_card in select value from jsonb_array_elements(v_cards) loop
    if coalesce(v_card ->> 'instanceId', '') <> '' then
      v_new_card_ids := v_new_card_ids || jsonb_build_array(v_card ->> 'instanceId');
    end if;
  end loop;
  for v_coach in select value from jsonb_array_elements(v_coaches) loop
    if coalesce(v_coach ->> 'instanceId', '') <> '' then
      v_coach_pulls := jsonb_set(
        v_coach_pulls,
        array[v_coach ->> 'instanceId'],
        jsonb_build_object('by', v_puller, 'at', v_now_ms),
        true
      );
    end if;
  end loop;

  v_new_save := v_save;
  v_new_save := jsonb_set(v_new_save, '{coins}', to_jsonb(v_new_coins), true);
  v_new_save := jsonb_set(v_new_save, '{owned}', v_owned || v_cards, true);
  v_new_save := jsonb_set(v_new_save, '{ownedCoaches}', v_owned_coaches || v_coaches, true);
  v_new_save := jsonb_set(v_new_save, '{coachPulls}', v_coach_pulls, true);
  v_new_save := jsonb_set(v_new_save, '{newCardIds}', v_new_card_ids, true);
  v_new_save := jsonb_set(v_new_save, '{managerXp}', to_jsonb(v_xp), true);
  v_new_save := jsonb_set(v_new_save, '{iconPity}', to_jsonb(v_new_pity), true);
  v_new_save := jsonb_set(v_new_save, '{savedAt}', to_jsonb(v_now_ms), true);
  if v_source = 'daily' then
    v_new_save := jsonb_set(v_new_save, '{dailyClaimAt}', to_jsonb(v_daily_claim_at), true);
  end if;
  if v_source = 'reward' then
    v_new_save := jsonb_set(v_new_save, '{freePacks}', v_free_packs, true);
  end if;

  -- Coin ledger reason travels with the balance. Missing helper columns (the
  -- manager has not run coin-ledger.sql yet) simply skip the reason columns.
  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'coin_reason'
  ) and exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'coin_ref'
  ) into v_has_coin_columns;
  v_reason := case when v_price > 0 then 'pack_buy' else null end;
  v_ref := case when v_price > 0 then p_pack_id else null end;

  if v_has_coin_columns then
    execute 'update public.profiles set coins = $1, xp = $2, owned_cards = $3, save_data = $4, updated_at = now(), coin_reason = $5, coin_ref = $6 where id = $7'
      using v_new_coins, v_xp, v_owned_cards || v_cards, v_new_save, v_reason, v_ref, p_user_id;
  else
    update public.profiles
       set coins = v_new_coins,
           xp = v_xp,
           owned_cards = v_owned_cards || v_cards,
           save_data = v_new_save,
           updated_at = now()
     where id = p_user_id;
  end if;

  -- Shared rare-drop feed: every 85+ card and every 1 OF 1 is written in this
  -- same transaction. A write failure rolls the whole purchase back.
  if to_regclass('public.live_drops') is not null then
    for v_card in select value from jsonb_array_elements(v_cards) loop
      if coalesce((v_card ->> 'oneOfOne')::boolean, false)
         or coalesce((v_card ->> 'ovr')::integer, 0) >= 85 then
        v_rarity := coalesce(nullif(v_card ->> 'rarity', ''), nullif(v_card ->> 'tier', ''), '');
        insert into public.live_drops (
          user_id, player_name, card_name, puller, club_name, serial, tier, rarity,
          ovr, portrait_url, card_snapshot
        ) values (
          p_user_id,
          coalesce(nullif(v_card ->> 'name', ''), 'Unknown player'),
          coalesce(nullif(v_card ->> 'name', ''), 'Unknown card'),
          v_puller,
          v_club,
          coalesce(v_card ->> 'serial', ''),
          coalesce(v_card ->> 'tier', ''),
          v_rarity,
          coalesce((v_card ->> 'ovr')::integer, 0),
          coalesce(v_card ->> 'portrait', ''),
          v_card
        );
      end if;
    end loop;
  end if;

  v_result := jsonb_build_object(
    'requestId', p_request_id,
    'packId', p_pack_id,
    'quantity', v_qty,
    'source', v_source,
    'price', v_price,
    'coins', v_new_coins,
    'xpGain', v_pack_xp,
    'pity', v_new_pity,
    'pityHit', v_pity_hit,
    'oneOfOneReplaced', v_replaced,
    'dailyClaimAt', v_daily_claim_at,
    'cards', v_cards,
    'coaches', v_coaches,
    'freePacks', v_free_packs
  );

  insert into public.pack_purchases (request_id, user_id, pack_id, quantity, source, price, result)
  values (p_request_id, p_user_id, p_pack_id, v_qty, v_source, v_price, v_result);

  return v_result;
end;
$$;

revoke all on function public.open_pack_atomic(uuid, uuid, text, integer, text, integer, jsonb) from public;
revoke all on function public.open_pack_atomic(uuid, uuid, text, integer, text, integer, jsonb) from anon, authenticated;
grant execute on function public.open_pack_atomic(uuid, uuid, text, integer, text, integer, jsonb) to service_role;

commit;

-- Verification (read only):
--   select column_name, data_type
--     from information_schema.columns
--    where table_schema = 'public' and table_name = 'pack_purchases'
--    order by ordinal_position;
--   select proname, prosecdef
--     from pg_proc
--    where pronamespace = 'public'::regnamespace and proname = 'open_pack_atomic';
--   select request_id, user_id, pack_id, quantity, source, price, created_at,
--          jsonb_array_length(result -> 'cards') as card_count,
--          result ->> 'coins' as coins_after
--     from public.pack_purchases
--    order by created_at desc limit 10;
--   select request_id, count(*) from public.pack_purchases
--    group by request_id having count(*) > 1;  -- must return 0 rows
