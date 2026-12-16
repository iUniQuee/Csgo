-- ── SERVER-AUTHORITATIVE PROFILE SAVE + QUICK SELL ──────────────────────────
-- Run by hand in Supabase -> SQL Editor. Idempotent: safe to run again.
--
-- Run after supabase/schema.sql and supabase/coin-ledger.sql (and
-- supabase/card-serials.sql for the serial check).
--
-- What it does:
--   * blocks the browser from writing public.profiles directly (RLS policies
--     for insert/update/delete are dropped and table write grants are revoked)
--   * creates public.save_profile(jsonb): one security-definer RPC that saves
--     every non-coin field, keeps public.profiles.coins from the database
--     (client coins are ignored and logged in profile_security_flags), forces
--     MY PRO serials to 'MY PRO', checks numbered serials against
--     card_serial_claims for the signed-in user, and keeps the server MY PRO XP
--   * creates public.quick_sell_card_atomic(text): one transaction that locks
--     the profile row, checks the card is real, not MY PRO, not album-locked and
--     not in the squad, pays the exact economy-band price (+ Scout Master), and
--     writes the coin ledger reason 'quick_sell'
--
-- The Edge Function open-pack keeps writing through its own service-role RPC.

begin;

-- 1. Suspicious save log (service role / SQL only).
create table if not exists public.profile_security_flags (
  id bigserial primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null,
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists profile_security_flags_user_time_idx
  on public.profile_security_flags (user_id, created_at desc);

alter table public.profile_security_flags enable row level security;
revoke all on public.profile_security_flags from anon, authenticated;
grant all on public.profile_security_flags to service_role;
grant usage, select on sequence public.profile_security_flags_id_seq to service_role;

-- 2. Strip client-invented serials and force MY PRO to the plain stamp.
create or replace function public.sanitize_profile_cards(p_cards jsonb, p_user_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb := '[]'::jsonb;
  v_card jsonb;
  v_key text;
  v_serial text;
  v_seen text[] := array[]::text[];
  v_claims boolean;
  v_is_claimed boolean;
  v_mypro boolean;
begin
  v_claims := to_regclass('public.card_serial_claims') is not null;
  if jsonb_typeof(p_cards) <> 'array' then
    return '[]'::jsonb;
  end if;

  for v_card in select value from jsonb_array_elements(p_cards) loop
    if jsonb_typeof(v_card) <> 'object' then
      continue;
    end if;

    v_mypro := lower(coalesce(v_card ->> 'myPro', '')) = 'true';
    if v_mypro then
      v_card := jsonb_set(v_card, '{serial}', to_jsonb('MY PRO'::text), true);
      v_card := jsonb_set(v_card, '{oneOfOne}', 'false'::jsonb, true);
    else
      v_serial := nullif(btrim(coalesce(v_card ->> 'serial', '')), '');
      if v_serial is not null then
        v_key := coalesce(nullif(v_card ->> 'id', ''), nullif(v_card ->> 'name', ''), '');
        if v_serial = '1 OF 1' then
          v_is_claimed := v_claims and exists (
            select 1 from public.card_serial_claims c
            where c.user_id = p_user_id and c.card_key = v_key and c.serial = '1 OF 1'
          );
          if not v_is_claimed then
            v_card := v_card - 'serial' - 'oneOfOne';
            v_card := jsonb_set(v_card, '{oneOfOne}', 'false'::jsonb, true);
          end if;
        elsif v_serial ~ '^[0-9]{2,3}/[0-9]{2,3}$' then
          v_is_claimed := v_claims and exists (
            select 1 from public.card_serial_claims c
            where c.user_id = p_user_id and c.card_key = v_key and c.serial = v_serial
          );
          if (not v_is_claimed) or (v_key || '|' || v_serial) = any(v_seen) then
            v_card := v_card - 'serial';
          else
            v_seen := array_append(v_seen, v_key || '|' || v_serial);
          end if;
        end if;
      end if;
    end if;

    v_result := v_result || jsonb_build_array(v_card);
  end loop;

  return v_result;
end;
$$;

revoke all on function public.sanitize_profile_cards(jsonb, uuid) from public;
revoke all on function public.sanitize_profile_cards(jsonb, uuid) from anon, authenticated;

-- 3. The only browser save path.
create or replace function public.save_profile(p_snapshot jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_client jsonb := coalesce(p_snapshot, '{}'::jsonb);
  v_save jsonb;
  v_cards jsonb;
  v_card jsonb;
  v_old_mypro jsonb;
  v_mypro jsonb;
  v_client_coins integer;
  v_client_save_coins integer;
  v_coins integer;
  v_flagged boolean := false;
  v_profile_was_empty boolean;
  v_i integer;
  v_count integer;
  v_int integer;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  if jsonb_typeof(v_client) <> 'object' then
    raise exception using errcode = 'P0001', message = 'INVALID_REQUEST';
  end if;

  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    insert into public.profiles (id, manager_name, club_name)
    values (
      v_uid,
      coalesce(nullif(v_client ->> 'managerName', ''), 'NEW MANAGER'),
      coalesce(nullif(v_client ->> 'clubName', ''), 'YOUR CLUB')
    )
    on conflict (id) do nothing;
    select * into v_profile from public.profiles where id = v_uid for update;
    if not found then
      raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND';
    end if;
  end if;

  v_save := case when jsonb_typeof(v_client -> 'saveData') = 'object' then v_client -> 'saveData' else '{}'::jsonb end;
  v_cards := case
    when jsonb_typeof(v_client -> 'ownedCards') = 'array' then v_client -> 'ownedCards'
    when jsonb_typeof(v_save -> 'owned') = 'array' then v_save -> 'owned'
    else '[]'::jsonb
  end;
  v_cards := public.sanitize_profile_cards(v_cards, v_uid);

  -- Find the MY PRO card and keep the server XP when the same card already exists.
  v_mypro := null;
  v_count := coalesce(jsonb_array_length(v_cards), 0);
  if v_count > 0 then
    for v_i in 0 .. v_count - 1 loop
      v_card := v_cards -> v_i;
      if lower(coalesce(v_card ->> 'myPro', '')) = 'true' then
        v_old_mypro := null;
        if jsonb_typeof(v_profile.save_data -> 'owned') = 'array' then
          select item.value into v_old_mypro
          from jsonb_array_elements(v_profile.save_data -> 'owned') as item(value)
          where item.value ->> 'instanceId' = v_card ->> 'instanceId'
            and lower(coalesce(item.value ->> 'myPro', '')) = 'true'
          limit 1;
        end if;
        if v_old_mypro is not null then
          v_card := jsonb_set(v_card, '{myProXp}', coalesce(v_old_mypro -> 'myProXp', to_jsonb(0)), true);
          v_cards := jsonb_set(v_cards, array[v_i::text], v_card, true);
        end if;
        v_mypro := v_card;
        exit;
      end if;
    end loop;
  end if;

  -- Coins come from the database, never from the browser.
  v_coins := greatest(0, coalesce(v_profile.coins, 0));
  v_client_coins := case when (v_client ->> 'coins') ~ '^-?[0-9]+$' then (v_client ->> 'coins')::integer else null end;
  v_client_save_coins := case when (v_save ->> 'coins') ~ '^-?[0-9]+$' then (v_save ->> 'coins')::integer else null end;

  v_profile_was_empty := coalesce(v_profile.save_data = '{}'::jsonb, false)
    and coalesce(jsonb_array_length(case when jsonb_typeof(v_profile.owned_cards) = 'array' then v_profile.owned_cards else '[]'::jsonb end), 0) = 0;
  if v_profile_was_empty and v_client_coins is not null then
    -- A brand-new club starts with the game's opening balance, never more.
    v_coins := greatest(0, least(v_client_coins, 2500));
  elsif (v_client_coins is not null and v_client_coins <> v_coins)
     or (v_client_save_coins is not null and v_client_save_coins <> v_coins) then
    v_flagged := true;
    insert into public.profile_security_flags (user_id, kind, detail)
    values (
      v_uid,
      'coin_mismatch',
      jsonb_build_object('clientCoins', v_client_coins, 'clientSaveCoins', v_client_save_coins, 'serverCoins', v_coins)
    );
  end if;

  v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_coins), true);
  v_save := jsonb_set(v_save, '{owned}', v_cards, true);
  v_save := jsonb_set(v_save, '{myProCard}', coalesce(v_mypro, 'null'::jsonb), true);

  v_int := case when (v_client ->> 'level') ~ '^[0-9]+$' then (v_client ->> 'level')::integer else v_profile.level end;

  update public.profiles
     set club_name = coalesce(nullif(v_client ->> 'clubName', ''), club_name),
         manager_name = coalesce(nullif(v_client ->> 'managerName', ''), manager_name),
         avatar = coalesce(nullif(v_client ->> 'avatar', ''), avatar),
         level = greatest(1, least(50, coalesce(v_int, 1))),
         xp = case when (v_client ->> 'xp') ~ '^[0-9]+$' then (v_client ->> 'xp')::integer else xp end,
         perks = case when jsonb_typeof(v_client -> 'perks') = 'array' then v_client -> 'perks' else perks end,
         coins = v_coins,
         division = case when (v_client ->> 'division') ~ '^[0-9]+$' then (v_client ->> 'division')::integer else division end,
         zone = 0,
         owned_cards = v_cards,
         active_squad = case when jsonb_typeof(v_client -> 'activeSquad') = 'object' then v_client -> 'activeSquad' else active_squad end,
         daily_quests = case when jsonb_typeof(v_client -> 'dailyQuests') = 'object' then v_client -> 'dailyQuests' else daily_quests end,
         save_data = v_save,
         club_badge = coalesce(v_client ->> 'clubBadge', club_badge),
         claimed_clubs = case when jsonb_typeof(v_client -> 'claimedClubs') = 'array' then v_client -> 'claimedClubs' else claimed_clubs end,
         emblem = coalesce(nullif(v_client ->> 'emblem', ''), emblem),
         accent = coalesce(nullif(v_client ->> 'accent', ''), accent),
         team_ovr = greatest(0, least(99, case when (v_client ->> 'teamOvr') ~ '^[0-9]+$' then (v_client ->> 'teamOvr')::integer else team_ovr end)),
         wins = greatest(0, case when (v_client ->> 'wins') ~ '^[0-9]+$' then (v_client ->> 'wins')::integer else wins end),
         losses = greatest(0, case when (v_client ->> 'losses') ~ '^[0-9]+$' then (v_client ->> 'losses')::integer else losses end),
         round_diff = case when (v_client ->> 'roundDiff') ~ '^-?[0-9]+$' then (v_client ->> 'roundDiff')::integer else round_diff end,
         points = greatest(0, case when (v_client ->> 'points') ~ '^[0-9]+$' then (v_client ->> 'points')::integer else points end),
         updated_at = now()
   where id = v_uid;

  return jsonb_build_object('ok', true, 'coins', v_coins, 'flagged', v_flagged);
end;
$$;

revoke all on function public.save_profile(jsonb) from public;
revoke all on function public.save_profile(jsonb) from anon;
grant execute on function public.save_profile(jsonb) to authenticated;

-- 4. Quick Sell a player card on the server.
create or replace function public.quick_sell_card_atomic(p_instance_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_save jsonb;
  v_owned jsonb;
  v_card jsonb;
  v_idx integer := -1;
  v_i integer;
  v_ovr integer;
  v_tier text;
  v_band integer;
  v_level integer;
  v_remaining integer;
  v_req integer;
  v_pct integer := 0;
  v_perks jsonb;
  v_value integer;
  v_old_coins integer;
  v_new_coins integer;
  v_album jsonb;
  v_squad jsonb;
  v_has_reason boolean;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  if p_instance_id is null or btrim(p_instance_id) = '' then
    raise exception using errcode = 'P0001', message = 'CARD_NOT_FOUND';
  end if;

  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND';
  end if;

  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  v_owned := case
    when jsonb_typeof(v_save -> 'owned') = 'array' then v_save -> 'owned'
    when jsonb_typeof(v_profile.owned_cards) = 'array' then v_profile.owned_cards
    else '[]'::jsonb
  end;

  if jsonb_array_length(v_owned) = 0 then
    raise exception using errcode = 'P0001', message = 'CARD_NOT_FOUND';
  end if;
  for v_i in 0 .. jsonb_array_length(v_owned) - 1 loop
    if (v_owned -> v_i ->> 'instanceId') = p_instance_id then
      v_idx := v_i;
      exit;
    end if;
  end loop;
  if v_idx < 0 then
    raise exception using errcode = 'P0001', message = 'CARD_NOT_FOUND';
  end if;

  v_card := v_owned -> v_idx;
  if lower(coalesce(v_card ->> 'myPro', '')) = 'true' then
    raise exception using errcode = 'P0001', message = 'MY_PRO_PROTECTED';
  end if;

  v_album := case when jsonb_typeof(v_save -> 'albumLocks') = 'object' then v_save -> 'albumLocks' else '{}'::jsonb end;
  if exists (select 1 from jsonb_each_text(v_album) entry where entry.value = p_instance_id) then
    raise exception using errcode = 'P0001', message = 'ALBUM_LOCKED';
  end if;

  v_squad := case when jsonb_typeof(v_save -> 'squad') = 'object' then v_save -> 'squad' else '{}'::jsonb end;
  if exists (select 1 from jsonb_each_text(v_squad) entry where entry.value = p_instance_id) then
    raise exception using errcode = 'P0001', message = 'CARD_IN_SQUAD';
  end if;

  -- Same economy band as the client quickSellValue().
  v_ovr := case when (v_card ->> 'ovr') ~ '^[0-9]+$' then (v_card ->> 'ovr')::integer else null end;
  if v_ovr is null then
    v_tier := coalesce(v_card ->> 'tier', 'Common');
    v_ovr := case v_tier
      when 'Common' then 50
      when 'Uncommon' then 62
      when 'Rare' then 75
      when 'Legendary' then 82
      when 'Epic' then 87
      when 'Mythic' then 91
      when 'Wonderkid' then 93
      when 'OTW' then 95
      when '1 of 1' then 99
      else 50
    end;
  end if;

  v_band := case
    when v_ovr >= 90 then 70000
    when v_ovr >= 85 then 33500
    when v_ovr >= 80 then 16500
    when v_ovr >= 75 then 8500
    when v_ovr >= 70 then 4500
    when v_ovr >= 65 then 2250
    when v_ovr >= 60 then 1150
    when v_ovr >= 55 then 600
    when v_ovr >= 50 then 230
    else 80
  end;

  -- Manager level (same ladder as open_pack_atomic) decides Scout Master.
  v_remaining := greatest(0, coalesce(
    case when (v_save ->> 'managerXp') ~ '^[0-9]+$' then (v_save ->> 'managerXp')::integer end,
    v_profile.xp,
    0
  ));
  v_level := 1;
  while v_level < 50 loop
    v_req := case v_level when 1 then 400 when 2 then 500 when 3 then 600 when 4 then 800 else 1000 end;
    exit when v_remaining < v_req;
    v_remaining := v_remaining - v_req;
    v_level := v_level + 1;
  end loop;

  v_perks := case when jsonb_typeof(v_profile.perks) = 'array' then v_profile.perks else '[]'::jsonb end;
  if v_perks ? 'Scout Master' then
    v_pct := case when v_level >= 30 then 40 when v_level >= 15 then 25 else 15 end;
  end if;

  v_value := round(v_band * (1 + v_pct / 100.0))::integer;
  v_old_coins := greatest(0, coalesce(v_profile.coins, 0));
  v_new_coins := v_old_coins + v_value;

  v_owned := v_owned - v_idx;
  v_save := jsonb_set(v_save, '{owned}', v_owned, true);
  v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_new_coins), true);

  select exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'coin_reason'
  ) and exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'profiles' and column_name = 'coin_ref'
  ) into v_has_reason;

  if v_has_reason then
    execute 'update public.profiles set coins = $1, owned_cards = $2, save_data = $3, updated_at = now(), coin_reason = $4, coin_ref = $5 where id = $6'
      using v_new_coins, v_owned, v_save, 'quick_sell', p_instance_id, v_uid;
  else
    update public.profiles
       set coins = v_new_coins,
           owned_cards = v_owned,
           save_data = v_save,
           updated_at = now()
     where id = v_uid;
  end if;

  return jsonb_build_object('ok', true, 'coins', v_new_coins, 'value', v_value, 'instanceId', p_instance_id);
end;
$$;

revoke all on function public.quick_sell_card_atomic(text) from public;
revoke all on function public.quick_sell_card_atomic(text) from anon, authenticated;
grant execute on function public.quick_sell_card_atomic(text) to authenticated;

-- 5. Close the direct browser write path on public.profiles.
drop policy if exists "insert own profile" on public.profiles;
drop policy if exists "update own profile" on public.profiles;
drop policy if exists "delete own profile" on public.profiles;
revoke insert, update, delete on public.profiles from anon, authenticated;
grant select on public.profiles to anon, authenticated;

commit;

-- Verification (read only):
--   select proname, prosecdef
--     from pg_proc
--    where pronamespace = 'public'::regnamespace
--      and proname in ('save_profile', 'quick_sell_card_atomic', 'sanitize_profile_cards');
--   select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'profiles';
--   select has_table_privilege('authenticated', 'public.profiles', 'UPDATE') as client_can_update;
--   select * from public.profile_security_flags order by created_at desc limit 10;
--   select * from public.coin_ledger where reason = 'quick_sell' order by created_at desc limit 10;
