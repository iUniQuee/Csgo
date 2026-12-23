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
  v_free_packs jsonb;
  v_daily_claim_at bigint;
  v_icon_pity integer;
  v_rewarded_level integer;
  v_server_saved_at text;
  v_client_saved_at text;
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

  -- A stale tab (older savedAt) must never overwrite a newer cloud save.
  v_server_saved_at := v_profile.save_data ->> 'savedAt';
  v_client_saved_at := v_save ->> 'savedAt';
  if coalesce(v_server_saved_at, '') ~ '^[0-9]+$'
     and coalesce(v_client_saved_at, '') ~ '^[0-9]+$'
     and (v_client_saved_at)::bigint < (v_server_saved_at)::bigint - 2000 then
    insert into public.profile_security_flags (user_id, kind, detail)
    values (
      v_uid,
      'stale_save',
      jsonb_build_object(
        'clientSavedAt', (v_client_saved_at)::bigint,
        'serverSavedAt', (v_server_saved_at)::bigint
      )
    );
    return jsonb_build_object(
      'ok', true,
      'stale', true,
      'coins', greatest(0, coalesce(v_profile.coins, 0)),
      'flagged', false,
      'freePacks', case when jsonb_typeof(v_profile.free_packs) = 'array' then v_profile.free_packs else '[]'::jsonb end,
      'dailyClaimAt', greatest(0, coalesce(v_profile.daily_claim_at, 0)),
      'iconPity', greatest(0, least(30, coalesce(v_profile.icon_pity, 0))),
      'rewardedLevel', greatest(1, coalesce(v_profile.rewarded_level, 1))
    );
  end if;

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
    v_coins := 300;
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

  -- Server-only pack state: the browser cannot set free packs, daily claim or pity.
  v_free_packs := case when jsonb_typeof(v_profile.free_packs) = 'array' then v_profile.free_packs else '[]'::jsonb end;
  v_daily_claim_at := greatest(0, coalesce(v_profile.daily_claim_at, 0));
  v_icon_pity := greatest(0, least(30, coalesce(v_profile.icon_pity, 0)));
  v_rewarded_level := greatest(1, coalesce(v_profile.rewarded_level, 1));

  v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_coins), true);
  v_save := jsonb_set(v_save, '{owned}', v_cards, true);
  v_save := jsonb_set(v_save, '{myProCard}', coalesce(v_mypro, 'null'::jsonb), true);
  v_save := jsonb_set(v_save, '{freePacks}', v_free_packs, true);
  v_save := jsonb_set(v_save, '{dailyClaimAt}', to_jsonb(v_daily_claim_at), true);
  v_save := jsonb_set(v_save, '{iconPity}', to_jsonb(v_icon_pity), true);
  v_save := jsonb_set(v_save, '{rewardedLevel}', to_jsonb(v_rewarded_level), true);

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

  return jsonb_build_object(
    'ok', true,
    'stale', false,
    'coins', v_coins,
    'flagged', v_flagged,
    'freePacks', v_free_packs,
    'dailyClaimAt', v_daily_claim_at,
    'iconPity', v_icon_pity,
    'rewardedLevel', v_rewarded_level
  );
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
      when 'Legendary' then 87
      when 'Epic' then 82
      when 'Mythic' then 91
      when 'Wonderkid' then 93
      when 'OTW' then 95
      when '1 of 1' then 99
      else 50
    end;
  end if;

  v_band := case
    when lower(coalesce(v_card ->> 'oneOfOne', '')) = 'true'
      or coalesce(v_card ->> 'rarity', '') = '1 of 1'
      or upper(coalesce(v_card ->> 'serial', '')) = '1 OF 1'
      or v_ovr >= 99 then 121000
    when v_ovr >= 90 then 12100
    when v_ovr >= 85 then 5280
    when v_ovr >= 80 then 2420
    when v_ovr >= 75 then 990
    when v_ovr >= 70 then 605
    when v_ovr >= 65 then 286
    when v_ovr >= 60 then 209
    when v_ovr >= 55 then 143
    when v_ovr >= 50 then 88
    else 50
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

-- ─────────────────────────────────────────────────────────────────────────────
-- 6. Server-owned pack state, reward catalogues and the remaining coin actions
-- ─────────────────────────────────────────────────────────────────────────────

-- Coin reason columns must exist for every server write (coin-ledger.sql adds
-- the same columns; adding them here keeps the functions self-contained).
alter table public.profiles add column if not exists coin_reason text;
alter table public.profiles add column if not exists coin_ref text;

-- Pack state lives in its own columns. The browser cannot change them.
alter table public.profiles add column if not exists free_packs jsonb not null default '[]'::jsonb;
alter table public.profiles add column if not exists daily_claim_at bigint not null default 0;
alter table public.profiles add column if not exists icon_pity integer not null default 0;
alter table public.profiles add column if not exists rewarded_level integer not null default 1;
alter table public.profiles add column if not exists streak_day integer not null default 0;
alter table public.profiles add column if not exists streak_last_day text not null default '';

-- One-time backfill from the old save_data fields (only while the columns are empty).
update public.profiles
   set free_packs = (save_data -> 'freePacks')
 where free_packs = '[]'::jsonb
   and jsonb_typeof(save_data -> 'freePacks') = 'array'
   and jsonb_array_length(save_data -> 'freePacks') > 0;
update public.profiles
   set daily_claim_at = greatest(0, (save_data ->> 'dailyClaimAt')::bigint)
 where daily_claim_at = 0
   and coalesce(save_data ->> 'dailyClaimAt', '') ~ '^[0-9]+$'

   and (save_data ->> 'dailyClaimAt')::bigint > 0;
update public.profiles
   set icon_pity = greatest(0, least(30, (save_data ->> 'iconPity')::integer))
 where icon_pity = 0
   and coalesce(save_data ->> 'iconPity', '') ~ '^[0-9]+$'

   and (save_data ->> 'iconPity')::integer > 0;
update public.profiles
   set rewarded_level = greatest(1, (save_data ->> 'rewardedLevel')::integer)
 where rewarded_level = 1
   and coalesce(save_data ->> 'rewardedLevel', '') ~ '^[0-9]+$'

   and (save_data ->> 'rewardedLevel')::integer > 1;

-- One row per claimed reward; the primary key makes every claim idempotent.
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

create table if not exists public.achievement_rewards (
  id text primary key,
  reward integer not null
);
insert into public.achievement_rewards (id, reward) values
  ('wins-25', 1000), ('wins-100', 3000), ('matches-100', 1500),
  ('market-sale-15', 800), ('trade-5', 1000), ('pack-100', 1500),
  ('coaches-8', 1000), ('mythic-3', 2500), ('elite-10', 1500),
  ('album-team', 2000), ('album-25', 1500), ('level-10', 1000),
  ('level-25', 3000), ('top-three', 2500), ('streak-seven', 1200)
on conflict (id) do update set reward = excluded.reward;

create table if not exists public.album_milestones (
  target integer primary key,
  coins integer not null,
  pack text
);
insert into public.album_milestones (target, coins, pack) values
  (100, 5000, 'prime'),
  (300, 10000, 'prime'),
  (600, 20000, 'prime'),
  (1222, 50000, 'legend')
on conflict (target) do update set coins = excluded.coins, pack = excluded.pack;

create table if not exists public.coach_catalog (
  id text primary key,
  ovr integer not null
);
insert into public.coach_catalog (id, ovr) values
('coach-kuben', 50),
('coach-peacemaker', 52),
('coach-pita', 54),
('coach-bubble', 58),
('coach-ko5te', 59),
('coach-ynk', 60),
('coach-kassad', 64),
('coach-zews', 83),
('coach-xizt', 74),
('coach-robban', 72),
('coach-ruggah', 74),
('coach-neo', 84),
('coach-trace', 78),
('coach-tc', 80),
('coach-gobb', 81),
('coach-saw', 86),
('coach-xenn', 84),
('coach-independent', 85),
('coach-groove', 86),
('coach-maaraa', 88),
('coach-sycrone', 88),
('coach-xtqzzz', 90),
('coach-b1ad3', 91),
('coach-zonic', 92),
('coach-hally', 91),
('coach-taz', 85),
('coach-ash', 86),
('coach-mithr', 85),
('coach-swani', 85),
('coach-kane', 83),
('coach-threat', 82),
('coach-hooch', 82),
('coach-rejin', 81),
('coach-lmbt', 81),
('coach-starix', 80),
('coach-elmapuddy', 80),
('coach-djl', 80),
('coach-f1n', 79),
('coach-berry', 78),
('coach-enkayj', 78),
('coach-devilwalk', 77),
('coach-twista', 77),
('coach-loord', 77),
('coach-jumpy', 76),
('coach-johnta', 76),
('coach-kakafu', 76),
('coach-vendetta', 75),
('coach-imd', 75),
('coach-overdrive', 75),
('coach-dastan', 86),
('coach-sidde', 88),
('coach-guerri', 85),
('coach-chet', 84),
('coach-adren', 84),
('coach-daps', 83),
('coach-valens', 82),
('coach-rikz', 81),
('coach-qikert', 78),
('coach-tacitus', 80),
('coach-apoka', 79),
('coach-dephh', 79),
('coach-zakk', 78),
('coach-erkast', 78),
('coach-nak', 77),
('coach-advent', 77),
('coach-bit', 76),
('coach-steel', 76),
('coach-gum', 75),
('coach-azr', 76),
('coach-carnage', 75),
('coach-chucky', 75),
('coach-z8z', 74),
('coach-redka', 74),
('coach-jd', 74),
('coach-noks', 72),
('coach-boll', 68),
('coach-tenzki', 68),
('coach-pashanoj', 68),
('coach-fenvicious', 68),
('coach-snatchie', 68),
('coach-guardian', 68),
('coach-maniac', 67),
('coach-natu', 67),
('coach-friberg', 67),
('coach-equip', 66),
('coach-allu', 66),
('coach-hkta', 66),
('coach-nawrot', 66),
('coach-bfull', 64),
('coach-hawk', 64),
('coach-vins', 63),
('coach-whitey', 69),
('coach-rjy', 69),
('coach-zeus', 72),
('coach-wolf', 66),
('coach-sagez', 63),
('coach-xyp9x', 66),
('coach-obyj', 64),
('coach-ben1337', 62),
('coach-carbs', 61),
('coach-fabre', 83),
('coach-malek', 82),
('coach-ave', 81),
('coach-gla1ve', 80),
('coach-b1ggy', 78),
('coach-casle', 77),
('coach-barbarr', 77),
('coach-wasink', 77),
('coach-niak', 77),
('coach-toh1o', 76),
('coach-scrunk', 76),
('coach-nasu', 75),
('coach-rytter', 74),
('coach-chrille', 74),
('coach-ozstrik3r', 74),
('coach-balblna', 81),
('coach-problem', 79),
('coach-aim', 78),
('coach-iksou', 77),
('coach-ami', 77),
('coach-flashie', 76),
('coach-cau', 75),
('coach-bullet', 75),
('coach-little', 75),
('coach-maddened', 75),
('coach-tomkeejs', 75),
('coach-mou', 74),
('coach-fierce', 74),
('coach-certus', 73),
('coach-emi', 73),
('coach-betinho', 78),
('coach-pino', 76),
('coach-tge', 76),
('coach-cogu', 76),
('coach-rugo', 75),
('coach-xp3', 75),
('coach-turner', 74),
('coach-luq', 74),
('coach-kaos', 74),
('coach-semphis', 74),
('coach-warden', 74),
('coach-jnt', 73),
('coach-shakezullah', 72),
('coach-zhoking', 76),
('coach-shinobi', 74),
('coach-splawik', 74),
('coach-marek', 73),
('coach-anselmo', 68),
('coach-rifle', 68),
('coach-bestrong', 70),
('coach-danz', 69),
('coach-bnk3', 69),
('coach-kingfisher', 69),
('coach-coolio', 82),
('coach-box', 81),
('coach-tobiz', 76)
on conflict (id) do update set ovr = excluded.ovr;

create table if not exists public.trade_coin_escrow (
  trade_id uuid primary key,
  sender_id uuid not null references auth.users(id) on delete cascade,
  offer_coins integer not null default 0,
  sender_settled boolean not null default false,
  recipient_settled boolean not null default false,
  created_at timestamptz not null default now()
);
alter table public.trade_coin_escrow enable row level security;
revoke all on public.trade_coin_escrow from anon, authenticated;
grant all on public.trade_coin_escrow to service_role;

-- Shared helpers.
create or replace function public.srv_manager_level(p_xp integer)
returns integer
language plpgsql
immutable
as $$
declare
  v_level integer := 1;
  v_remaining integer := greatest(0, coalesce(p_xp, 0));
  v_req integer;
begin
  while v_level < 50 loop
    v_req := case v_level when 1 then 400 when 2 then 500 when 3 then 600 when 4 then 800 else 1000 end;
    exit when v_remaining < v_req;
    v_remaining := v_remaining - v_req;
    v_level := v_level + 1;
  end loop;
  return v_level;
end;
$$;

create or replace function public.srv_tier_for_ovr(p_ovr integer)
returns text
language sql
immutable
as $$
  select case
    when p_ovr >= 99 then '1 of 1'
    when p_ovr >= 95 then 'OTW'
    when p_ovr >= 93 then 'Wonderkid'
    when p_ovr >= 90 then 'Mythic'
    when p_ovr >= 85 then 'Legendary'
    when p_ovr >= 80 then 'Epic'
    when p_ovr >= 70 then 'Rare'
    when p_ovr >= 55 then 'Uncommon'
    else 'Common'
  end;
$$;

create or replace function public.srv_quick_band(p_ovr integer)
returns integer
language sql
immutable
as $$
  select case
    when p_ovr >= 90 then 12100
    when p_ovr >= 85 then 5280
    when p_ovr >= 80 then 2420
    when p_ovr >= 75 then 990
    when p_ovr >= 70 then 605
    when p_ovr >= 65 then 286
    when p_ovr >= 60 then 209
    when p_ovr >= 55 then 143
    when p_ovr >= 50 then 88
    else 50
  end;
$$;

revoke all on function public.srv_manager_level(integer) from public;
revoke all on function public.srv_tier_for_ovr(integer) from public;
revoke all on function public.srv_quick_band(integer) from public;

-- Generic reward claim with server-side amounts and idempotency.
create or replace function public.claim_reward(p_kind text, p_ref text default null, p_amount integer default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_save jsonb;
  v_kind text := lower(btrim(coalesce(p_kind, '')));
  v_ref text := nullif(btrim(coalesce(p_ref, '')), '');
  v_today text := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD');
  v_yesterday text := to_char((now() at time zone 'UTC') + interval '8 hours' - interval '1 day', 'YYYY-MM-DD');
  v_amount integer := 0;
  v_reason text := v_kind;
  v_coins integer;
  v_new_coins integer;
  v_free_packs jsonb;
  v_rewarded integer;
  v_target_level integer;
  v_level integer;
  v_xp integer;
  v_day integer := 0;
  v_claim boolean := true;
  v_pct integer := 0;
  v_levels integer;
  v_perks jsonb;
  v_row record;
  v_pack text;
  v_count integer;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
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

  if v_kind in ('quest_scrim', 'quest_packs', 'quest_train') then
    v_amount := 100;
    v_ref := v_today;
  elsif v_kind = 'level_reward' then
    v_claim := false;
    v_xp := greatest(0, coalesce(
      case when (v_save ->> 'managerXp') ~ '^[0-9]+$'
 then (v_save ->> 'managerXp')::integer end,
      v_profile.xp,
      0
    ));
    v_level := public.srv_manager_level(v_xp);
    v_levels := 1;
    if v_ref is not null and v_ref ~ '^[0-9]+$'
 then
      v_target_level := greatest(1, least(v_level, v_ref::integer));
    else
      v_target_level := v_level;
    end if;
    if v_target_level <= v_rewarded then
      raise exception using errcode = 'P0001', message = 'NO_LEVEL_REWARD';
    end if;
    v_amount := 0;
    for v_levels in (v_rewarded + 1) .. v_target_level loop
      v_amount := v_amount + 500 + round(v_levels * 150);
    end loop;
    v_rewarded := v_target_level;
    v_ref := v_target_level::text;
  elsif v_kind = 'streak' then
    v_claim := false;
    if v_profile.streak_last_day = v_today then
      raise exception using errcode = 'P0001', message = 'ALREADY_CLAIMED';
    end if;
    if v_profile.streak_last_day = v_yesterday then
      v_day := (greatest(0, coalesce(v_profile.streak_day, 0)) % 7) + 1;
    else
      v_day := 1;
    end if;
    v_amount := (array[100, 150, 200, 250, 350, 500, 0])[v_day];
    v_ref := v_today;
    if v_day = 7 then
      v_pack := 'starter';
      v_free_packs := v_free_packs || jsonb_build_array('starter');
    end if;
  elsif v_kind = 'achievement' then
    select reward into v_amount from public.achievement_rewards where id = coalesce(v_ref, '');
    if v_amount is null then
      raise exception using errcode = 'P0001', message = 'INVALID_REWARD';
    end if;
  elsif v_kind = 'album_milestone' then
    if v_ref is null or v_ref !~ '^[0-9]+$'
 then
      raise exception using errcode = 'P0001', message = 'INVALID_REWARD';
    end if;
    select coins, pack into v_amount, v_pack from public.album_milestones where target = v_ref::integer;
    if v_amount is null then
      raise exception using errcode = 'P0001', message = 'INVALID_REWARD';
    end if;
    if jsonb_typeof(v_save -> 'albumLocks') <> 'object'
       or jsonb_object_length(v_save -> 'albumLocks') < v_ref::integer then
      raise exception using errcode = 'P0001', message = 'NOT_ELIGIBLE';
    end if;
    if v_pack is not null then
      v_free_packs := v_free_packs || jsonb_build_array(v_pack);
    end if;
  elsif v_kind = 'album_team' then
    v_amount := 1500;
    v_ref := coalesce(v_ref, 'team');
  elsif v_kind = 'album_coach' then
    v_amount := 1000;
    v_ref := coalesce(v_ref, 'coach');
    v_free_packs := v_free_packs || jsonb_build_array('prime');
  elsif v_kind = 'daily_quiz' then
    v_ref := v_today;
    v_amount := greatest(500, least(1500, round(coalesce(p_amount, 500) / 100.0)::integer * 100));
  elsif v_kind = 'scrim_win' then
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
    v_amount := round(200 * (1 + v_pct / 100.0))::integer;
    select count(*) into v_count from public.reward_claims c
      where c.user_id = v_uid and c.kind = 'scrim_win' and c.ref like (v_today || ':%');
    if v_count >= 5 then
      raise exception using errcode = 'P0001', message = 'SCRIM_CAP';
    end if;
    v_ref := v_today || ':' || (v_count + 1);
  elsif v_kind in ('league_win', 'league_draw', 'league_loss', 'promotion', 'league', 'other') then
    v_amount := greatest(0, least(5000, coalesce(p_amount, 0)));
    v_ref := coalesce(v_ref, v_today);
    v_reason := case when v_kind = 'league' then 'other' else v_kind end;
  elsif v_kind = 'arena_win' then
    v_amount := greatest(0, least(3000, coalesce(p_amount, 0)));
    v_ref := coalesce(v_ref, 'arena:' || extract(epoch from clock_timestamp())::text || ':' || floor(random() * 1000000)::text);
  elsif v_kind = 'mvp' then
    v_amount := greatest(0, least(100, coalesce(p_amount, 50)));
    v_ref := coalesce(v_ref, 'mvp:' || extract(epoch from clock_timestamp())::text || ':' || floor(random() * 1000000)::text);
  else
    raise exception using errcode = 'P0001', message = 'INVALID_REWARD';
  end if;

  if v_amount < 0 then
    raise exception using errcode = 'P0001', message = 'INVALID_REWARD';
  end if;

  if v_claim then
    insert into public.reward_claims (user_id, kind, ref, amount)
    values (v_uid, v_kind, v_ref, v_amount)
    on conflict do nothing;
    if not found then
      raise exception using errcode = 'P0001', message = 'ALREADY_CLAIMED';
    end if;
  end if;

  v_new_coins := v_coins + v_amount;
  v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_new_coins), true);
  v_save := jsonb_set(v_save, '{freePacks}', v_free_packs, true);
  v_save := jsonb_set(v_save, '{rewardedLevel}', to_jsonb(v_rewarded), true);

  update public.profiles
     set coins = v_new_coins,
         free_packs = v_free_packs,
         rewarded_level = v_rewarded,
         streak_day = case when v_kind = 'streak' then v_day else streak_day end,
         streak_last_day = case when v_kind = 'streak' then v_today else streak_last_day end,
         save_data = v_save,
         coin_reason = v_reason,
         coin_ref = v_ref,
         updated_at = now()
   where id = v_uid;

  return jsonb_build_object(
    'ok', true,
    'coins', v_new_coins,
    'amount', v_amount,
    'reason', v_reason,
    'ref', v_ref,
    'freePacks', v_free_packs,
    'rewardedLevel', v_rewarded,
    'day', v_day
  );
end;
$$;

revoke all on function public.claim_reward(text, text, integer) from public;
revoke all on function public.claim_reward(text, text, integer) from anon;
grant execute on function public.claim_reward(text, text, integer) to authenticated;

-- 7. Coach quick sell (server price comes from the coach catalogue).
create or replace function public.quick_sell_coach_atomic(p_instance_id text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_save jsonb;
  v_coaches jsonb;
  v_coach jsonb;
  v_idx integer := -1;
  v_i integer;
  v_ovr integer;
  v_value integer;
  v_new_coins integer;
  v_stars jsonb;
  v_saved jsonb;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  if p_instance_id is null or btrim(p_instance_id) = '' then
    raise exception using errcode = 'P0001', message = 'COACH_NOT_FOUND';
  end if;
  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND';
  end if;
  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  v_coaches := case when jsonb_typeof(v_save -> 'ownedCoaches') = 'array' then v_save -> 'ownedCoaches' else '[]'::jsonb end;
  if jsonb_array_length(v_coaches) <= 1 then
    raise exception using errcode = 'P0001', message = 'LAST_COACH';
  end if;
  if jsonb_array_length(v_coaches) > 0 then
    for v_i in 0 .. jsonb_array_length(v_coaches) - 1 loop
      if (v_coaches -> v_i ->> 'instanceId') = p_instance_id then
        v_idx := v_i;
        exit;
      end if;
    end loop;
  end if;
  if v_idx < 0 then
    raise exception using errcode = 'P0001', message = 'COACH_NOT_FOUND';
  end if;
  if (v_save ->> 'coachCard') = p_instance_id then
    raise exception using errcode = 'P0001', message = 'COACH_EQUIPPED';
  end if;
  v_saved := case when jsonb_typeof(v_save -> 'savedCoaches') = 'array' then v_save -> 'savedCoaches' else '[]'::jsonb end;
  if v_saved ? p_instance_id then
    raise exception using errcode = 'P0001', message = 'ALBUM_LOCKED';
  end if;
  v_coach := v_coaches -> v_idx;
  select ovr into v_ovr from public.coach_catalog where id = coalesce(v_coach ->> 'id', '');
  if v_ovr is null then
    v_ovr := coalesce(nullif(v_coach ->> 'ovr', '')::integer, 50);
  end if;
  v_value := public.srv_quick_band(v_ovr);
  v_coaches := v_coaches - v_idx;
  v_stars := case when jsonb_typeof(v_save -> 'coachStars') = 'object' then v_save -> 'coachStars' else '{}'::jsonb end;
  v_stars := v_stars - p_instance_id;
  v_new_coins := greatest(0, coalesce(v_profile.coins, 0)) + v_value;
  v_save := jsonb_set(v_save, '{ownedCoaches}', v_coaches, true);
  v_save := jsonb_set(v_save, '{coachStars}', v_stars, true);
  v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_new_coins), true);
  update public.profiles
     set coins = v_new_coins,
         save_data = v_save,
         coin_reason = 'quick_sell',
         coin_ref = p_instance_id,
         updated_at = now()
   where id = v_uid;
  return jsonb_build_object('ok', true, 'coins', v_new_coins, 'value', v_value, 'instanceId', p_instance_id);
end;
$$;
revoke all on function public.quick_sell_coach_atomic(text) from public;
revoke all on function public.quick_sell_coach_atomic(text) from anon, authenticated;
grant execute on function public.quick_sell_coach_atomic(text) to authenticated;

-- 8. Player card evolution (★ → ★+1): server checks cost, fodder and balance.
create or replace function public.evolve_card_atomic(p_instance_id text, p_fodder jsonb)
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
  v_level integer;
  v_star integer;
  v_profile_kind text;
  v_ovr integer;
  v_cost integer;
  v_need integer;
  v_fodder_ids text[];
  v_fid text;
  v_fidx integer;
  v_fcard jsonb;
  v_removed integer := 0;
  v_new_coins integer;
  v_squad jsonb;
  v_album jsonb;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND';
  end if;
  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  v_owned := case when jsonb_typeof(v_save -> 'owned') = 'array' then v_save -> 'owned'
                  when jsonb_typeof(v_profile.owned_cards) = 'array' then v_profile.owned_cards
                  else '[]'::jsonb end;
  if jsonb_array_length(v_owned) > 0 then
    for v_i in 0 .. jsonb_array_length(v_owned) - 1 loop
      if (v_owned -> v_i ->> 'instanceId') = p_instance_id then
        v_idx := v_i;
        exit;
      end if;
    end loop;
  end if;
  if v_idx < 0 then
    raise exception using errcode = 'P0001', message = 'CARD_NOT_FOUND';
  end if;
  v_card := v_owned -> v_idx;
  if lower(coalesce(v_card ->> 'myPro', '')) = 'true' then
    raise exception using errcode = 'P0001', message = 'MY_PRO_PROTECTED';
  end if;
  v_level := greatest(1, least(5, coalesce(nullif(v_card ->> 'level', '')::integer, 1)));
  v_star := v_level + 1;
  if v_star > 5 then
    raise exception using errcode = 'P0001', message = 'MAX_STAR';
  end if;
  v_ovr := coalesce(nullif(v_card ->> 'ovr', '')::integer, 70);
  if lower(coalesce(v_card ->> 'oneOfOne', '')) = 'true'
     or coalesce(v_card ->> 'rarity', '') = '1 of 1'
     or upper(coalesce(v_card ->> 'serial', '')) = '1 OF 1' then
    v_profile_kind := 'oneOfOne';
  elsif v_ovr >= 90 then v_profile_kind := 'mythic';
  elsif v_ovr >= 87 then v_profile_kind := 'legendary';
  elsif v_ovr >= 80 then v_profile_kind := 'epic';
  else v_profile_kind := 'standard';
  end if;

  v_cost := case v_profile_kind
    when 'epic' then (array[0, 9000, 24000, 50000, 90000])[v_star - 1]
    when 'legendary' then (array[0, 15000, 40000, 70000, 120000])[v_star - 1]
    when 'mythic' then (array[0, 50000, 75000, 100000, 125000])[v_star - 1]
    when 'oneOfOne' then (array[0, 75000, 100000, 125000, 150000])[v_star - 1]
    else (array[0, 5000, 15000, 35000, 75000])[v_star - 1]
  end;
  v_need := case v_profile_kind
    when 'epic' then (array[0, 2, 3, 4, 5])[v_star - 1]
    when 'legendary' then (array[0, 3, 3, 4, 5])[v_star - 1]
    when 'mythic' then (array[0, 3, 4, 4, 5])[v_star - 1]
    when 'oneOfOne' then (array[0, 4, 4, 5, 5])[v_star - 1]
    else (array[0, 1, 2, 3, 4])[v_star - 1]
  end;

  if jsonb_typeof(p_fodder) <> 'array' then
    raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
  end if;
  select coalesce(array_agg(distinct value), array[]::text[]) into v_fodder_ids
    from jsonb_array_elements_text(p_fodder) as t(value)
   where value is not null and btrim(value) <> '';
  if coalesce(array_length(v_fodder_ids, 1), 0) <> v_need then
    raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
  end if;
  if p_instance_id = any(v_fodder_ids) then
    raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
  end if;
  v_squad := case when jsonb_typeof(v_save -> 'squad') = 'object' then v_save -> 'squad' else '{}'::jsonb end;
  v_album := case when jsonb_typeof(v_save -> 'albumLocks') = 'object' then v_save -> 'albumLocks' else '{}'::jsonb end;
  foreach v_fid in array v_fodder_ids loop
    if exists (select 1 from jsonb_each_text(v_squad) e where e.value = v_fid) then
      raise exception using errcode = 'P0001', message = 'CARD_IN_SQUAD';
    end if;
    if exists (select 1 from jsonb_each_text(v_album) e where e.value = v_fid) then
      raise exception using errcode = 'P0001', message = 'ALBUM_LOCKED';
    end if;
    v_fidx := -1;
    if jsonb_array_length(v_owned) > 0 then
      for v_i in 0 .. jsonb_array_length(v_owned) - 1 loop
        if (v_owned -> v_i ->> 'instanceId') = v_fid then
          v_fidx := v_i;
          exit;
        end if;
      end loop;
    end if;
    if v_fidx < 0 then
      raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
    end if;
    v_fcard := v_owned -> v_fidx;
    if lower(coalesce(v_fcard ->> 'myPro', '')) = 'true' then
      raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
    end if;
    if coalesce(v_fcard ->> 'tier', '') <> coalesce(v_card ->> 'tier', '') then
      raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
    end if;
  end loop;

  v_new_coins := greatest(0, coalesce(v_profile.coins, 0));
  if v_new_coins < v_cost then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_COINS';
  end if;
  v_new_coins := v_new_coins - v_cost;

  -- Rebuild owned: drop fodder and raise the target star.
  declare
    v_next jsonb := '[]'::jsonb;
    v_cursor jsonb;
  begin
    if jsonb_array_length(v_owned) > 0 then
      for v_i in 0 .. jsonb_array_length(v_owned) - 1 loop
        v_cursor := v_owned -> v_i;
        if (v_cursor ->> 'instanceId') = p_instance_id then
          v_cursor := jsonb_set(v_cursor, '{level}', to_jsonb(v_star), true);
          v_next := v_next || jsonb_build_array(v_cursor);
        elsif not ((v_cursor ->> 'instanceId') = any(v_fodder_ids)) then
          v_next := v_next || jsonb_build_array(v_cursor);
        end if;
      end loop;
    end if;
    v_owned := v_next;
  end;

  v_save := jsonb_set(v_save, '{owned}', v_owned, true);
  v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_new_coins), true);
  update public.profiles
     set coins = v_new_coins,
         owned_cards = v_owned,
         save_data = v_save,
         coin_reason = 'promotion',
         coin_ref = p_instance_id,
         updated_at = now()
   where id = v_uid;
  return jsonb_build_object('ok', true, 'coins', v_new_coins, 'cost', v_cost, 'level', v_star);
end;
$$;
revoke all on function public.evolve_card_atomic(text, jsonb) from public;
revoke all on function public.evolve_card_atomic(text, jsonb) from anon, authenticated;
grant execute on function public.evolve_card_atomic(text, jsonb) to authenticated;

-- 9. Coach star evolution.
create or replace function public.evolve_coach_atomic(p_instance_id text, p_fodder jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_save jsonb;
  v_coaches jsonb;
  v_coach jsonb;
  v_idx integer := -1;
  v_i integer;
  v_stars jsonb;
  v_level integer;
  v_next integer;
  v_cost integer;
  v_wins_need integer;
  v_fodder_need integer;
  v_fodder_ids text[];
  v_fid text;
  v_fidx integer;
  v_fcoach jsonb;
  v_saved jsonb;
  v_wins jsonb;
  v_new_coins integer;
  v_ovr integer;
  v_fovr integer;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND';
  end if;
  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  v_coaches := case when jsonb_typeof(v_save -> 'ownedCoaches') = 'array' then v_save -> 'ownedCoaches' else '[]'::jsonb end;
  if jsonb_array_length(v_coaches) > 0 then
    for v_i in 0 .. jsonb_array_length(v_coaches) - 1 loop
      if (v_coaches -> v_i ->> 'instanceId') = p_instance_id then
        v_idx := v_i;
        exit;
      end if;
    end loop;
  end if;
  if v_idx < 0 then
    raise exception using errcode = 'P0001', message = 'COACH_NOT_FOUND';
  end if;
  v_coach := v_coaches -> v_idx;
  v_stars := case when jsonb_typeof(v_save -> 'coachStars') = 'object' then v_save -> 'coachStars' else '{}'::jsonb end;
  v_level := greatest(1, least(5, coalesce(nullif(v_stars ->> p_instance_id, '')::integer, 1)));
  if v_level >= 5 then
    raise exception using errcode = 'P0001', message = 'MAX_STAR';
  end if;
  v_next := v_level + 1;
  v_cost := (array[5000, 12000, 25000, 45000])[v_level];
  v_wins_need := (array[25, 50, 100, 200])[v_level];
  v_fodder_need := case when v_level >= 4 then 2 else 1 end;
  v_wins := case when jsonb_typeof(v_save -> 'coachWins') = 'object' then v_save -> 'coachWins' else '{}'::jsonb end;
  if coalesce(nullif(v_wins ->> coalesce(v_coach ->> 'id', ''), '')::integer, 0) < v_wins_need then
    raise exception using errcode = 'P0001', message = 'NOT_ENOUGH_WINS';
  end if;
  select ovr into v_ovr from public.coach_catalog where id = coalesce(v_coach ->> 'id', '');
  if v_ovr is null then v_ovr := coalesce(nullif(v_coach ->> 'ovr', '')::integer, 50); end if;

  if jsonb_typeof(p_fodder) <> 'array' then
    raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
  end if;
  select coalesce(array_agg(distinct value), array[]::text[]) into v_fodder_ids
    from jsonb_array_elements_text(p_fodder) as t(value)
   where value is not null and btrim(value) <> '';
  if coalesce(array_length(v_fodder_ids, 1), 0) <> v_fodder_need then
    raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
  end if;
  if p_instance_id = any(v_fodder_ids) then
    raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
  end if;
  v_saved := case when jsonb_typeof(v_save -> 'savedCoaches') = 'array' then v_save -> 'savedCoaches' else '[]'::jsonb end;
  foreach v_fid in array v_fodder_ids loop
    if (v_save ->> 'coachCard') = v_fid or v_saved ? v_fid then
      raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
    end if;
    v_fidx := -1;
    if jsonb_array_length(v_coaches) > 0 then
      for v_i in 0 .. jsonb_array_length(v_coaches) - 1 loop
        if (v_coaches -> v_i ->> 'instanceId') = v_fid then
          v_fidx := v_i;
          exit;
        end if;
      end loop;
    end if;
    if v_fidx < 0 then
      raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
    end if;
    v_fcoach := v_coaches -> v_fidx;
    if coalesce(v_fcoach ->> 'id', '') = 'coach-starter' then
      raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
    end if;
    select ovr into v_fovr from public.coach_catalog where id = coalesce(v_fcoach ->> 'id', '');
    if v_fovr is null then v_fovr := coalesce(nullif(v_fcoach ->> 'ovr', '')::integer, 50); end if;
    if public.srv_tier_for_ovr(v_fovr) <> public.srv_tier_for_ovr(v_ovr) then
      raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
    end if;
  end loop;

  v_new_coins := greatest(0, coalesce(v_profile.coins, 0));
  if v_new_coins < v_cost then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_COINS';
  end if;
  v_new_coins := v_new_coins - v_cost;

  declare
    v_next_coaches jsonb := '[]'::jsonb;
    v_cursor jsonb;
  begin
    if jsonb_array_length(v_coaches) > 0 then
      for v_i in 0 .. jsonb_array_length(v_coaches) - 1 loop
        v_cursor := v_coaches -> v_i;
        if not ((v_cursor ->> 'instanceId') = any(v_fodder_ids)) then
          v_next_coaches := v_next_coaches || jsonb_build_array(v_cursor);
        end if;
      end loop;
    end if;
    v_coaches := v_next_coaches;
  end;

  v_stars := v_stars - v_fodder_ids;
  v_stars := jsonb_set(v_stars, array[p_instance_id], to_jsonb(v_next), true);
  v_save := jsonb_set(v_save, '{ownedCoaches}', v_coaches, true);
  v_save := jsonb_set(v_save, '{coachStars}', v_stars, true);
  v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_new_coins), true);
  update public.profiles
     set coins = v_new_coins,
         save_data = v_save,
         coin_reason = 'promotion',
         coin_ref = p_instance_id,
         updated_at = now()
   where id = v_uid;
  return jsonb_build_object('ok', true, 'coins', v_new_coins, 'cost', v_cost, 'star', v_next);
end;
$$;
revoke all on function public.evolve_coach_atomic(text, jsonb) from public;
revoke all on function public.evolve_coach_atomic(text, jsonb) from anon, authenticated;
grant execute on function public.evolve_coach_atomic(text, jsonb) to authenticated;

-- 10. MY PRO absorb (server keeps MY PRO XP so the browser cannot set it).
create or replace function public.absorb_my_pro_atomic(p_fodder jsonb)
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
  v_fodder_ids text[];
  v_fid text;
  v_fidx integer;
  v_fcard jsonb;
  v_ovr integer;
  v_gained integer := 0;
  v_xp integer;
  v_rank integer := 0;
  v_remaining integer;
  v_cost integer;
  v_squad jsonb;
  v_album jsonb;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND';
  end if;
  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  v_owned := case when jsonb_typeof(v_save -> 'owned') = 'array' then v_save -> 'owned'
                  when jsonb_typeof(v_profile.owned_cards) = 'array' then v_profile.owned_cards
                  else '[]'::jsonb end;
  if jsonb_array_length(v_owned) > 0 then
    for v_i in 0 .. jsonb_array_length(v_owned) - 1 loop
      if lower(coalesce(v_owned -> v_i ->> 'myPro', '')) = 'true' then
        v_idx := v_i;
        exit;
      end if;
    end loop;
  end if;
  if v_idx < 0 then
    raise exception using errcode = 'P0001', message = 'MY_PRO_MISSING';
  end if;
  v_card := v_owned -> v_idx;

  if jsonb_typeof(p_fodder) <> 'array' then
    raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
  end if;
  select coalesce(array_agg(distinct value), array[]::text[]) into v_fodder_ids
    from jsonb_array_elements_text(p_fodder) as t(value)
   where value is not null and btrim(value) <> '';
  if coalesce(array_length(v_fodder_ids, 1), 0) = 0 then
    raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
  end if;
  v_squad := case when jsonb_typeof(v_save -> 'squad') = 'object' then v_save -> 'squad' else '{}'::jsonb end;
  v_album := case when jsonb_typeof(v_save -> 'albumLocks') = 'object' then v_save -> 'albumLocks' else '{}'::jsonb end;
  foreach v_fid in array v_fodder_ids loop
    if exists (select 1 from jsonb_each_text(v_squad) e where e.value = v_fid) then
      raise exception using errcode = 'P0001', message = 'CARD_IN_SQUAD';
    end if;
    if exists (select 1 from jsonb_each_text(v_album) e where e.value = v_fid) then
      raise exception using errcode = 'P0001', message = 'ALBUM_LOCKED';
    end if;
    v_fidx := -1;
    if jsonb_array_length(v_owned) > 0 then
      for v_i in 0 .. jsonb_array_length(v_owned) - 1 loop
        if (v_owned -> v_i ->> 'instanceId') = v_fid then
          v_fidx := v_i;
          exit;
        end if;
      end loop;
    end if;
    if v_fidx < 0 then
      raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
    end if;
    v_fcard := v_owned -> v_fidx;
    if lower(coalesce(v_fcard ->> 'myPro', '')) = 'true'
       or lower(coalesce(v_fcard ->> 'oneOfOne', '')) = 'true' then
      raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
    end if;
    v_ovr := coalesce(nullif(v_fcard ->> 'ovr', '')::integer, 0);
    if v_ovr < 40 or v_ovr > 67 then
      raise exception using errcode = 'P0001', message = 'INVALID_FODDER';
    end if;
    v_gained := v_gained + 60 + (v_ovr - 40) * 9;
  end loop;

  v_xp := greatest(0, coalesce(nullif(v_card ->> 'myProXp', '')::integer, 0)) + v_gained;
  v_remaining := v_xp;
  while v_rank < 49 loop
    v_cost := 1200 + (v_rank + 1) * 200;
    exit when v_remaining < v_cost;
    v_remaining := v_remaining - v_cost;
    v_rank := v_rank + 1;
  end loop;

  v_card := jsonb_set(v_card, '{myProXp}', to_jsonb(v_xp), true);
  v_card := jsonb_set(v_card, '{ovr}', to_jsonb(50 + v_rank), true);
  v_card := jsonb_set(v_card, '{serial}', to_jsonb('MY PRO'::text), true);
  v_owned := jsonb_set(v_owned, array[v_idx::text], v_card, true);
  declare
    v_next jsonb := '[]'::jsonb;
    v_cursor jsonb;
  begin
    if jsonb_array_length(v_owned) > 0 then
      for v_i in 0 .. jsonb_array_length(v_owned) - 1 loop
        v_cursor := v_owned -> v_i;
        -- keep the updated MY PRO card, drop the fodder
        if (v_cursor ->> 'instanceId') = (v_card ->> 'instanceId') then
          v_next := v_next || jsonb_build_array(v_card);
        elsif not ((v_cursor ->> 'instanceId') = any(v_fodder_ids)) then
          v_next := v_next || jsonb_build_array(v_cursor);
        end if;
      end loop;
    end if;
    v_owned := v_next;
  end;
  v_save := jsonb_set(v_save, '{owned}', v_owned, true);
  v_save := jsonb_set(v_save, '{myProCard}', v_card, true);
  update public.profiles
     set owned_cards = v_owned,
         save_data = v_save,
         updated_at = now()
   where id = v_uid;
  return jsonb_build_object('ok', true, 'myProXp', v_xp, 'rank', v_rank, 'gained', v_gained, 'coins', greatest(0, coalesce(v_profile.coins, 0)));
end;
$$;
revoke all on function public.absorb_my_pro_atomic(jsonb) from public;
revoke all on function public.absorb_my_pro_atomic(jsonb) from anon, authenticated;
grant execute on function public.absorb_my_pro_atomic(jsonb) to authenticated;

-- 11. Transfer market: list, cancel, buy, bot buy and claim all run on the server.
create or replace function public.market_list_atomic(p_kind text, p_instance_id text, p_price integer)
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
  v_coaches jsonb;
  v_card jsonb;
  v_idx integer := -1;
  v_i integer;
  v_price integer := floor(coalesce(p_price, 0));
  v_listing_id uuid := gen_random_uuid();
  v_club text;
  v_level integer;
  v_now_ms bigint := (extract(epoch from now()) * 1000)::bigint;
  v_snapshot jsonb;
  v_squad jsonb;
  v_album jsonb;
  v_saved jsonb;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  if v_price < 1 or v_price > 10000000 then
    raise exception using errcode = 'P0001', message = 'INVALID_PRICE';
  end if;
  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND';
  end if;
  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  v_club := coalesce(nullif(v_profile.club_name, ''), 'CLUB');
  v_level := public.srv_manager_level(greatest(0, coalesce(
    case when (v_save ->> 'managerXp') ~ '^[0-9]+$' then (v_save ->> 'managerXp')::integer end,
    v_profile.xp,
    0
  )));
  if v_level < 6 then
    raise exception using errcode = 'P0001', message = 'MARKET_LEVEL_REQUIRED';
  end if;

  if p_kind = 'card' then
    v_owned := case when jsonb_typeof(v_save -> 'owned') = 'array' then v_save -> 'owned'
                    when jsonb_typeof(v_profile.owned_cards) = 'array' then v_profile.owned_cards
                    else '[]'::jsonb end;
    if jsonb_array_length(v_owned) > 0 then
      for v_i in 0 .. jsonb_array_length(v_owned) - 1 loop
        if (v_owned -> v_i ->> 'instanceId') = p_instance_id then
          v_idx := v_i;
          exit;
        end if;
      end loop;
    end if;
    if v_idx < 0 then
      raise exception using errcode = 'P0001', message = 'CARD_NOT_FOUND';
    end if;
    v_card := v_owned -> v_idx;
    if lower(coalesce(v_card ->> 'myPro', '')) = 'true' then
      raise exception using errcode = 'P0001', message = 'MY_PRO_PROTECTED';
    end if;
    v_album := case when jsonb_typeof(v_save -> 'albumLocks') = 'object' then v_save -> 'albumLocks' else '{}'::jsonb end;
    if exists (select 1 from jsonb_each_text(v_album) e where e.value = p_instance_id) then
      raise exception using errcode = 'P0001', message = 'ALBUM_LOCKED';
    end if;
    v_snapshot := v_card;
    insert into public.market_listings (id, seller_id, seller_club, card_id, card_snapshot, price, status)
    values (v_listing_id, v_uid, v_club, coalesce(v_card ->> 'id', ''), v_snapshot, v_price, 'open');
    v_owned := v_owned - v_idx;
    v_squad := case when jsonb_typeof(v_save -> 'squad') = 'object' then v_save -> 'squad' else '{}'::jsonb end;
    v_squad := (select coalesce(jsonb_object_agg(key, case when value = p_instance_id then '' else value end), '{}'::jsonb) from jsonb_each_text(v_squad));
    v_save := jsonb_set(v_save, '{owned}', v_owned, true);
    v_save := jsonb_set(v_save, '{squad}', v_squad, true);
    update public.profiles set owned_cards = v_owned, save_data = v_save, updated_at = now() where id = v_uid;
    return jsonb_build_object('ok', true, 'listing', jsonb_build_object(
      'id', v_listing_id, 'sellerId', v_uid, 'sellerClub', v_club, 'cardId', coalesce(v_card ->> 'id', ''),
      'card', v_snapshot, 'price', v_price, 'status', 'open', 'buyerId', null, 'claimed', false, 'createdAt', v_now_ms
    ));
  elsif p_kind = 'coach' then
    v_coaches := case when jsonb_typeof(v_save -> 'ownedCoaches') = 'array' then v_save -> 'ownedCoaches' else '[]'::jsonb end;
    if jsonb_array_length(v_coaches) <= 1 then
      raise exception using errcode = 'P0001', message = 'LAST_COACH';
    end if;
    if jsonb_array_length(v_coaches) > 0 then
      for v_i in 0 .. jsonb_array_length(v_coaches) - 1 loop
        if (v_coaches -> v_i ->> 'instanceId') = p_instance_id then
          v_idx := v_i;
          exit;
        end if;
      end loop;
    end if;
    if v_idx < 0 then
      raise exception using errcode = 'P0001', message = 'COACH_NOT_FOUND';
    end if;
    if (v_save ->> 'coachCard') = p_instance_id then
      raise exception using errcode = 'P0001', message = 'COACH_EQUIPPED';
    end if;
    v_saved := case when jsonb_typeof(v_save -> 'savedCoaches') = 'array' then v_save -> 'savedCoaches' else '[]'::jsonb end;
    if v_saved ? p_instance_id then
      raise exception using errcode = 'P0001', message = 'ALBUM_LOCKED';
    end if;
    v_card := v_coaches -> v_idx;
    v_snapshot := jsonb_build_object('kind', 'coach') || v_card;
    insert into public.market_listings (id, seller_id, seller_club, card_id, card_snapshot, price, status)
    values (v_listing_id, v_uid, v_club, coalesce(v_card ->> 'id', ''), v_snapshot, v_price, 'open');
    v_coaches := v_coaches - v_idx;
    v_save := jsonb_set(v_save, '{ownedCoaches}', v_coaches, true);
    update public.profiles set save_data = v_save, updated_at = now() where id = v_uid;
    return jsonb_build_object('ok', true, 'listing', jsonb_build_object(
      'id', v_listing_id, 'sellerId', v_uid, 'sellerClub', v_club, 'cardId', coalesce(v_card ->> 'id', ''),
      'card', v_snapshot, 'price', v_price, 'status', 'open', 'buyerId', null, 'claimed', false, 'createdAt', v_now_ms
    ));
  end if;
  raise exception using errcode = 'P0001', message = 'INVALID_KIND';
end;
$$;
revoke all on function public.market_list_atomic(text, text, integer) from public;
revoke all on function public.market_list_atomic(text, text, integer) from anon, authenticated;
grant execute on function public.market_list_atomic(text, text, integer) to authenticated;

create or replace function public.market_cancel_atomic(p_listing_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_listing public.market_listings%rowtype;
  v_save jsonb;
  v_snapshot jsonb;
  v_owned jsonb;
  v_coaches jsonb;
  v_is_coach boolean;
  v_instance text;
  v_xp integer;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  select * into v_listing from public.market_listings where id = p_listing_id and seller_id = v_uid and status = 'open' for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'LISTING_NOT_FOUND';
  end if;
  select * into v_profile from public.profiles where id = v_uid for update;
  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  v_xp := greatest(0, coalesce(
    case when (v_save ->> 'managerXp') ~ '^[0-9]+$' then (v_save ->> 'managerXp')::integer end,
    v_profile.xp,
    0
  ));
  if public.srv_manager_level(v_xp) < 6 then
    raise exception using errcode = 'P0001', message = 'MARKET_LEVEL_REQUIRED';
  end if;
  v_snapshot := v_listing.card_snapshot;
  v_is_coach := coalesce(v_snapshot ->> 'kind', '') = 'coach';
  v_instance := coalesce(v_snapshot ->> 'instanceId', '');
  if v_is_coach then
    v_coaches := case when jsonb_typeof(v_save -> 'ownedCoaches') = 'array' then v_save -> 'ownedCoaches' else '[]'::jsonb end;
    if v_instance = '' or not exists (select 1 from jsonb_array_elements(v_coaches) e where e ->> 'instanceId' = v_instance) then
      v_coaches := v_coaches || jsonb_build_array(v_snapshot - 'kind');
      v_save := jsonb_set(v_save, '{ownedCoaches}', v_coaches, true);
    end if;
  else
    v_owned := case when jsonb_typeof(v_save -> 'owned') = 'array' then v_save -> 'owned' else '[]'::jsonb end;
    if v_instance = '' or not exists (select 1 from jsonb_array_elements(v_owned) e where e ->> 'instanceId' = v_instance) then
      v_owned := v_owned || jsonb_build_array(v_snapshot);
      v_save := jsonb_set(v_save, '{owned}', v_owned, true);
    end if;
  end if;
  delete from public.market_listings where id = p_listing_id;
  update public.profiles
     set owned_cards = coalesce(v_save -> 'owned', owned_cards),
         save_data = v_save,
         updated_at = now()
   where id = v_uid;
  return jsonb_build_object('ok', true, 'snapshot', v_snapshot, 'coins', greatest(0, coalesce(v_profile.coins, 0)));
end;
$$;
revoke all on function public.market_cancel_atomic(uuid) from public;
revoke all on function public.market_cancel_atomic(uuid) from anon, authenticated;
grant execute on function public.market_cancel_atomic(uuid) to authenticated;

create or replace function public.market_buy_atomic(p_listing_id uuid, p_import jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_listing public.market_listings%rowtype;
  v_save jsonb;
  v_snapshot jsonb;
  v_import jsonb := p_import;
  v_is_coach boolean;
  v_price integer;
  v_old_coins integer;
  v_new_coins integer;
  v_owned jsonb;
  v_coaches jsonb;
  v_pulls jsonb;
  v_new_ids jsonb;
  v_instance text;
  v_xp integer;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  select * into v_listing from public.market_listings where id = p_listing_id for update;
  if not found or v_listing.status <> 'open' then
    raise exception using errcode = 'P0001', message = 'LISTING_NOT_FOUND';
  end if;
  if v_listing.seller_id = v_uid then
    raise exception using errcode = 'P0001', message = 'OWN_LISTING';
  end if;
  if jsonb_typeof(v_import) <> 'object' then
    raise exception using errcode = 'P0001', message = 'INVALID_IMPORT';
  end if;
  v_snapshot := v_listing.card_snapshot;
  if coalesce(v_import ->> 'id', '') <> coalesce(v_snapshot ->> 'id', '')
     or coalesce(v_import ->> 'instanceId', '') = '' then
    raise exception using errcode = 'P0001', message = 'INVALID_IMPORT';
  end if;
  v_is_coach := coalesce(v_snapshot ->> 'kind', '') = 'coach';
  if not v_is_coach and coalesce(v_import ->> 'name', '') <> coalesce(v_snapshot ->> 'name', '') then
    raise exception using errcode = 'P0001', message = 'INVALID_IMPORT';
  end if;
  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND';
  end if;
  v_price := greatest(0, coalesce(v_listing.price, 0));
  v_old_coins := greatest(0, coalesce(v_profile.coins, 0));
  if v_old_coins < v_price then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_COINS';
  end if;
  v_new_coins := v_old_coins - v_price;
  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  v_xp := greatest(0, coalesce(
    case when (v_save ->> 'managerXp') ~ '^[0-9]+$' then (v_save ->> 'managerXp')::integer end,
    v_profile.xp,
    0
  ));
  if public.srv_manager_level(v_xp) < 6 then
    raise exception using errcode = 'P0001', message = 'MARKET_LEVEL_REQUIRED';
  end if;
  if v_is_coach then
    v_import := v_import - 'kind';
    v_coaches := case when jsonb_typeof(v_save -> 'ownedCoaches') = 'array' then v_save -> 'ownedCoaches' else '[]'::jsonb end;
    v_coaches := v_coaches || jsonb_build_array(v_import);
    v_pulls := case when jsonb_typeof(v_save -> 'coachPulls') = 'object' then v_save -> 'coachPulls' else '{}'::jsonb end;
    v_pulls := jsonb_set(v_pulls, array[v_import ->> 'instanceId'], jsonb_build_object('by', coalesce(nullif(v_profile.manager_name, ''), 'Manager'), 'at', (extract(epoch from now()) * 1000)::bigint), true);
    v_save := jsonb_set(v_save, '{ownedCoaches}', v_coaches, true);
    v_save := jsonb_set(v_save, '{coachPulls}', v_pulls, true);
  else
    v_owned := case when jsonb_typeof(v_save -> 'owned') = 'array' then v_save -> 'owned' else '[]'::jsonb end;
    v_owned := v_owned || jsonb_build_array(v_import);
    v_new_ids := case when jsonb_typeof(v_save -> 'newCardIds') = 'array' then v_save -> 'newCardIds' else '[]'::jsonb end;
    v_new_ids := v_new_ids || jsonb_build_array(v_import ->> 'instanceId');
    v_save := jsonb_set(v_save, '{owned}', v_owned, true);
    v_save := jsonb_set(v_save, '{newCardIds}', v_new_ids, true);
  end if;
  v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_new_coins), true);
  update public.market_listings
     set status = 'sold', buyer_id = v_uid, sold_at = now(), claimed = false
   where id = p_listing_id;
  update public.profiles
     set coins = v_new_coins,
         owned_cards = coalesce(v_save -> 'owned', owned_cards),
         save_data = v_save,
         coin_reason = 'market_buy',
         coin_ref = p_listing_id::text,
         updated_at = now()
   where id = v_uid;
  return jsonb_build_object('ok', true, 'coins', v_new_coins, 'imported', v_import, 'price', v_price);
end;
$$;
revoke all on function public.market_buy_atomic(uuid, jsonb) from public;
revoke all on function public.market_buy_atomic(uuid, jsonb) from anon, authenticated;
grant execute on function public.market_buy_atomic(uuid, jsonb) to authenticated;

create or replace function public.market_buy_bot_atomic(p_kind text, p_price integer, p_import jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_save jsonb;
  v_import jsonb := p_import;
  v_price integer := floor(coalesce(p_price, 0));
  v_ovr integer;
  v_level integer;
  v_perks jsonb;
  v_pct integer := 0;
  v_min integer;
  v_max integer;
  v_premium integer := 0;
  v_old_coins integer;
  v_new_coins integer;
  v_owned jsonb;
  v_coaches jsonb;
  v_new_ids jsonb;
  v_tier text;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  if jsonb_typeof(v_import) <> 'object' then
    raise exception using errcode = 'P0001', message = 'INVALID_IMPORT';
  end if;
  select * into v_profile from public.profiles where id = v_uid for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND';
  end if;
  v_level := public.srv_manager_level(greatest(0, coalesce(
    case when jsonb_typeof(v_profile.save_data) = 'object' and (v_profile.save_data ->> 'managerXp') ~ '^[0-9]+$' then (v_profile.save_data ->> 'managerXp')::integer end,
    v_profile.xp,
    0
  )));
  if v_level < 6 then
    raise exception using errcode = 'P0001', message = 'MARKET_LEVEL_REQUIRED';
  end if;
  if p_kind = 'coach' then
    select ovr into v_ovr from public.coach_catalog where id = coalesce(v_import ->> 'id', '');
    if v_ovr is null then
      raise exception using errcode = 'P0001', message = 'INVALID_IMPORT';
    end if;
  else
    v_ovr := case when coalesce(v_import ->> 'ovr', '') ~ '^[0-9]+$'
 then (v_import ->> 'ovr')::integer else null end;
    if v_ovr is null then
      v_tier := coalesce(v_import ->> 'tier', 'Common');
      v_ovr := case v_tier when 'Common' then 50 when 'Uncommon' then 62 when 'Rare' then 75 when 'Legendary' then 87 when 'Epic' then 82 when 'Mythic' then 91 when 'Wonderkid' then 93 when 'OTW' then 95 when '1 of 1' then 99 else 50 end;
    end if;
    if coalesce(v_import ->> 'instanceId', '') = '' or coalesce(v_import ->> 'name', '') = '' then
      raise exception using errcode = 'P0001', message = 'INVALID_IMPORT';
    end if;
  end if;

  v_perks := case when jsonb_typeof(v_profile.perks) = 'array' then v_profile.perks else '[]'::jsonb end;
  v_level := public.srv_manager_level(greatest(0, coalesce(v_profile.xp, 0)));
  if v_perks ? 'Scout Master' then
    v_pct := case when v_level >= 30 then 40 when v_level >= 15 then 25 else 15 end;
  end if;
  v_min := case when v_ovr >= 90 then 15000 when v_ovr >= 85 then 6500 when v_ovr >= 80 then 3000 when v_ovr >= 75 then 1200 when v_ovr >= 70 then 750 when v_ovr >= 65 then 350 when v_ovr >= 60 then 260 when v_ovr >= 55 then 180 when v_ovr >= 50 then 110 else 60 end;
  v_max := case when v_ovr >= 90 then 50000 when v_ovr >= 85 then 21000 when v_ovr >= 80 then 9000 when v_ovr >= 75 then 3600 when v_ovr >= 70 then 2000 when v_ovr >= 65 then 900 when v_ovr >= 60 then 650 when v_ovr >= 55 then 450 when v_ovr >= 50 then 280 else 150 end;
  if lower(coalesce(v_import ->> 'oneOfOne', '')) = 'true'
     or coalesce(v_import ->> 'rarity', '') = '1 of 1'
     or upper(coalesce(v_import ->> 'serial', '')) = '1 OF 1'
     or v_ovr >= 99 then
    v_min := 150000;
    v_max := 550000;
    v_premium := 550000;
  elsif v_ovr >= 90 then v_premium := 50000;
  elsif v_ovr >= 87 then v_premium := 21000;
  end if;
  v_min := round(v_min * (1 + v_pct / 100.0))::integer;
  v_max := greatest(round(v_max * (1 + v_pct / 100.0))::integer, v_premium);
  if v_price < v_min or v_price > v_max then
    raise exception using errcode = 'P0001', message = 'INVALID_PRICE';
  end if;

  v_old_coins := greatest(0, coalesce(v_profile.coins, 0));
  if v_old_coins < v_price then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_COINS';
  end if;
  v_new_coins := v_old_coins - v_price;
  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  if p_kind = 'coach' then
    v_import := v_import - 'kind';
    v_coaches := case when jsonb_typeof(v_save -> 'ownedCoaches') = 'array' then v_save -> 'ownedCoaches' else '[]'::jsonb end;
    v_coaches := v_coaches || jsonb_build_array(v_import);
    v_save := jsonb_set(v_save, '{ownedCoaches}', v_coaches, true);
  else
    v_owned := case when jsonb_typeof(v_save -> 'owned') = 'array' then v_save -> 'owned' else '[]'::jsonb end;
    v_owned := v_owned || jsonb_build_array(v_import);
    v_new_ids := case when jsonb_typeof(v_save -> 'newCardIds') = 'array' then v_save -> 'newCardIds' else '[]'::jsonb end;
    v_new_ids := v_new_ids || jsonb_build_array(v_import ->> 'instanceId');
    v_save := jsonb_set(v_save, '{owned}', v_owned, true);
    v_save := jsonb_set(v_save, '{newCardIds}', v_new_ids, true);
  end if;
  v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_new_coins), true);
  update public.profiles
     set coins = v_new_coins,
         owned_cards = coalesce(v_save -> 'owned', owned_cards),
         save_data = v_save,
         coin_reason = 'market_buy',
         coin_ref = 'bot:' || gen_random_uuid()::text,
         updated_at = now()
   where id = v_uid;
  return jsonb_build_object('ok', true, 'coins', v_new_coins, 'imported', v_import, 'price', v_price);
end;
$$;
revoke all on function public.market_buy_bot_atomic(text, integer, jsonb) from public;
revoke all on function public.market_buy_bot_atomic(text, integer, jsonb) from anon, authenticated;
grant execute on function public.market_buy_bot_atomic(text, integer, jsonb) to authenticated;

create or replace function public.market_claim_atomic(p_listing_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_listing public.market_listings%rowtype;
  v_payout integer;
  v_new_coins integer;
  v_save jsonb;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  select * into v_listing from public.market_listings
   where id = p_listing_id and seller_id = v_uid and status = 'sold' and claimed = false
   for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'ALREADY_CLAIMED';
  end if;
  v_payout := floor(greatest(0, coalesce(v_listing.price, 0)) * 0.95)::integer;
  update public.market_listings set claimed = true where id = p_listing_id;
  select * into v_profile from public.profiles where id = v_uid for update;
  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  if public.srv_manager_level(greatest(0, coalesce(
    case when (v_save ->> 'managerXp') ~ '^[0-9]+$' then (v_save ->> 'managerXp')::integer end,
    v_profile.xp,
    0
  ))) < 6 then
    raise exception using errcode = 'P0001', message = 'MARKET_LEVEL_REQUIRED';
  end if;
  v_new_coins := greatest(0, coalesce(v_profile.coins, 0)) + v_payout;
  v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_new_coins), true);
  update public.profiles
     set coins = v_new_coins,
         save_data = v_save,
         coin_reason = 'market_sell',
         coin_ref = p_listing_id::text,
         updated_at = now()
   where id = v_uid;
  return jsonb_build_object('ok', true, 'coins', v_new_coins, 'payout', v_payout, 'price', v_listing.price);
end;
$$;
revoke all on function public.market_claim_atomic(uuid) from public;
revoke all on function public.market_claim_atomic(uuid) from anon, authenticated;
grant execute on function public.market_claim_atomic(uuid) to authenticated;

-- 12. P2P trade coins: sender escrows on send; accepted/done settles through the server.
create or replace function public.trade_escrow_coins(p_trade_id uuid, p_amount integer)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_profile public.profiles%rowtype;
  v_amount integer := greatest(0, floor(coalesce(p_amount, 0)));
  v_escrow public.trade_coin_escrow%rowtype;
  v_new_coins integer;
  v_save jsonb;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  if to_regclass('public.p2p_trades') is null then
    raise exception using errcode = 'P0001', message = 'CONFIG_MISSING';
  end if;
  if not exists (select 1 from public.p2p_trades t where t.id = p_trade_id and t.sender_id = v_uid and t.status = 'pending') then
    raise exception using errcode = 'P0001', message = 'TRADE_NOT_FOUND';
  end if;
  select * into v_escrow from public.trade_coin_escrow where trade_id = p_trade_id for update;
  select * into v_profile from public.profiles where id = v_uid for update;
  if v_escrow.trade_id is not null then
    return jsonb_build_object('ok', true, 'coins', greatest(0, coalesce(v_profile.coins, 0)));
  end if;
  if greatest(0, coalesce(v_profile.coins, 0)) < v_amount then
    raise exception using errcode = 'P0001', message = 'INSUFFICIENT_COINS';
  end if;
  v_new_coins := greatest(0, coalesce(v_profile.coins, 0)) - v_amount;
  v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
  v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_new_coins), true);
  insert into public.trade_coin_escrow (trade_id, sender_id, offer_coins)
  values (p_trade_id, v_uid, v_amount);
  update public.profiles
     set coins = v_new_coins,
         save_data = v_save,
         coin_reason = 'other',
         coin_ref = 'trade:' || p_trade_id::text,
         updated_at = now()
   where id = v_uid;
  return jsonb_build_object('ok', true, 'coins', v_new_coins, 'escrowed', v_amount);
end;
$$;
revoke all on function public.trade_escrow_coins(uuid, integer) from public;
revoke all on function public.trade_escrow_coins(uuid, integer) from anon, authenticated;
grant execute on function public.trade_escrow_coins(uuid, integer) to authenticated;

create or replace function public.trade_settle_coins(p_trade_id uuid, p_role text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_trade record;
  v_escrow public.trade_coin_escrow%rowtype;
  v_profile public.profiles%rowtype;
  v_sender public.profiles%rowtype;
  v_pay integer := 0;
  v_get integer := 0;
  v_new_coins integer;
  v_sender_coins integer;
  v_save jsonb;
  v_sender_save jsonb;
begin
  if v_uid is null then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  if to_regclass('public.p2p_trades') is null then
    raise exception using errcode = 'P0001', message = 'CONFIG_MISSING';
  end if;
  select id, sender_id, recipient_id, status, offer, request into v_trade
    from public.p2p_trades where id = p_trade_id;
  if not found then
    raise exception using errcode = 'P0001', message = 'TRADE_NOT_FOUND';
  end if;
  if p_role = 'sender' and v_uid <> v_trade.sender_id then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  if p_role = 'recipient' and v_uid <> v_trade.recipient_id then
    raise exception using errcode = 'P0001', message = 'UNAUTHORIZED';
  end if;
  select * into v_escrow from public.trade_coin_escrow where trade_id = p_trade_id for update;
  if v_escrow.trade_id is null then
    -- Legacy trade without escrow: no coin movement.
    select * into v_profile from public.profiles where id = v_uid for update;
    return jsonb_build_object('ok', true, 'coins', greatest(0, coalesce(v_profile.coins, 0)), 'credited', 0);
  end if;

  if v_trade.status = 'accepted' then
    if p_role = 'sender' then
      select * into v_profile from public.profiles where id = v_uid for update;
      return jsonb_build_object('ok', true, 'coins', greatest(0, coalesce(v_profile.coins, 0)), 'credited', 0);
    end if;
    if v_escrow.recipient_settled then
      select * into v_profile from public.profiles where id = v_uid for update;
      return jsonb_build_object('ok', true, 'coins', greatest(0, coalesce(v_profile.coins, 0)), 'credited', 0);
    end if;
    v_pay := greatest(0, coalesce((v_trade.request ->> 'coins')::integer, 0));
    v_get := greatest(0, coalesce(v_escrow.offer_coins, 0));
    select * into v_profile from public.profiles where id = v_uid for update;
    if greatest(0, coalesce(v_profile.coins, 0)) < v_pay then
      raise exception using errcode = 'P0001', message = 'INSUFFICIENT_COINS';
    end if;
    v_new_coins := greatest(0, coalesce(v_profile.coins, 0)) - v_pay + v_get;
    v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
    v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_new_coins), true);
    update public.profiles
       set coins = v_new_coins,
           save_data = v_save,
           coin_reason = 'other',
           coin_ref = 'trade:' || p_trade_id::text,
           updated_at = now()
     where id = v_uid;

    -- Credit the sender's requested coins in the same transaction.
    if not v_escrow.sender_settled then
      select * into v_sender from public.profiles where id = v_trade.sender_id for update;
      v_sender_coins := greatest(0, coalesce(v_sender.coins, 0)) + v_pay;
      v_sender_save := case when jsonb_typeof(v_sender.save_data) = 'object' then v_sender.save_data else '{}'::jsonb end;
      v_sender_save := jsonb_set(v_sender_save, '{coins}', to_jsonb(v_sender_coins), true);
      update public.profiles
         set coins = v_sender_coins,
             save_data = v_sender_save,
             coin_reason = 'other',
             coin_ref = 'trade:' || p_trade_id::text,
             updated_at = now()
       where id = v_trade.sender_id;
    end if;
    update public.trade_coin_escrow
       set recipient_settled = true, sender_settled = true
     where trade_id = p_trade_id;
    return jsonb_build_object('ok', true, 'coins', v_new_coins, 'credited', v_get - v_pay);
  elsif v_trade.status in ('declined', 'cancelled') then
    if p_role = 'sender' and not v_escrow.sender_settled then
      select * into v_profile from public.profiles where id = v_uid for update;
      v_new_coins := greatest(0, coalesce(v_profile.coins, 0)) + greatest(0, coalesce(v_escrow.offer_coins, 0));
      v_save := case when jsonb_typeof(v_profile.save_data) = 'object' then v_profile.save_data else '{}'::jsonb end;
      v_save := jsonb_set(v_save, '{coins}', to_jsonb(v_new_coins), true);
      update public.profiles
         set coins = v_new_coins,
             save_data = v_save,
             coin_reason = 'other',
             coin_ref = 'trade:' || p_trade_id::text,
             updated_at = now()
       where id = v_uid;
      update public.trade_coin_escrow set sender_settled = true where trade_id = p_trade_id;
      return jsonb_build_object('ok', true, 'coins', v_new_coins, 'credited', v_escrow.offer_coins);
    end if;
    select * into v_profile from public.profiles where id = v_uid for update;
    return jsonb_build_object('ok', true, 'coins', greatest(0, coalesce(v_profile.coins, 0)), 'credited', 0);
  end if;
  select * into v_profile from public.profiles where id = v_uid for update;
  return jsonb_build_object('ok', true, 'coins', greatest(0, coalesce(v_profile.coins, 0)), 'credited', 0);
end;
$$;
revoke all on function public.trade_settle_coins(uuid, text) from public;
revoke all on function public.trade_settle_coins(uuid, text) from anon, authenticated;
grant execute on function public.trade_settle_coins(uuid, text) to authenticated;

-- 13. Pack opening now reads/writes server-only daily claim, free packs and pity.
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
  v_daily_claim_at bigint;
  v_icon_pity integer;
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
  v_major_replaced boolean := false;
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

  select * into v_existing from public.pack_purchases where request_id = p_request_id;
  if found then
    if v_existing.user_id <> p_user_id then
      raise exception using errcode = 'P0001', message = 'REQUEST_ID_CONFLICT';
    end if;
    return v_existing.result;
  end if;

  select * into v_profile from public.profiles where id = p_user_id for update;
  if not found then
    raise exception using errcode = 'P0001', message = 'PROFILE_NOT_FOUND';
  end if;

  select * into v_existing from public.pack_purchases where request_id = p_request_id;
  if found then
    if v_existing.user_id <> p_user_id then
      raise exception using errcode = 'P0001', message = 'REQUEST_ID_CONFLICT';
    end if;
    return v_existing.result;
  end if;

  v_base_price := case p_pack_id
    when 'daily' then 0
    when 'starter' then 1500
    when 'prime' then 4000
    when 'wonderkid' then 7500
    when 'legend' then 25000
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
  v_free_packs := case when jsonb_typeof(v_profile.free_packs) = 'array' then v_profile.free_packs else '[]'::jsonb end;
  v_daily_claim_at := greatest(0, coalesce(v_profile.daily_claim_at, 0));
  v_icon_pity := greatest(0, least(30, coalesce(v_profile.icon_pity, 0)));

  v_level := public.srv_manager_level(v_old_manager_xp);
  v_discount_pct := case when v_level >= 35 then 25 when v_level >= 10 then 15 else 0 end;
  v_unit_price := round(v_base_price * (100 - v_discount_pct) / 100.0)::integer;
  v_price := v_unit_price * v_qty;

  v_now_ms := (extract(epoch from now()) * 1000)::bigint;
  v_today := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD');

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

  v_pity_before := v_icon_pity;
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

  for v_card in select value from jsonb_array_elements(coalesce(p_roll -> 'cards', '[]'::jsonb)) loop
    v_card_key := coalesce(nullif(v_card ->> 'id', ''), nullif(v_card ->> 'name', ''), 'unknown');
    v_card_name := coalesce(nullif(v_card ->> 'name', ''), 'Unknown player');

    if coalesce((v_card ->> 'oneOfOne')::boolean, false)
       or coalesce(v_card ->> 'serial', '') = '1 OF 1'
       or lower(coalesce(v_card ->> 'rarity', '')) = '1 of 1' then
      v_claim_id := null;
      if v_claims_available then
        insert into public.card_serial_claims (season, card_key, card_name, serial, user_id, puller, club_name, card_snapshot)
        values (v_season, v_card_key, v_card_name, '1 OF 1', p_user_id, v_puller, v_club, v_card - 'fallbackCard')
        on conflict do nothing
        returning id into v_claim_id;
      end if;
      -- A missing registry or a taken claim never grants a 1 OF 1: fall back
      -- to the OTW card when the roll carries one, otherwise drop the stamp.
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

    v_serial := nullif(btrim(coalesce(v_card ->> 'serial', '')), '');
    if v_serial is not null and v_serial <> '1 OF 1' and v_serial ~ '^[0-9]{2,3}/[0-9]{2,3}$'
 then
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
              v_candidate := lpad(v_num::text, 2, '0') || '/' || case when v_total < 10 then '0' || v_total::text else v_total::text end;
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
              -- All copies of this print run are claimed: a Major MVP card
              -- falls back to its OTW 95–96 card, other cards stay Standard.
              if v_card ? 'fallbackCard' and jsonb_typeof(v_card -> 'fallbackCard') = 'object' then
                v_card := (v_card -> 'fallbackCard') - 'serial';
                v_card_key := coalesce(nullif(v_card ->> 'id', ''), nullif(v_card ->> 'name', ''), 'unknown');
                v_card_name := coalesce(nullif(v_card ->> 'name', ''), 'Unknown player');
                v_major_replaced := true;
              else
                v_card := v_card - 'serial';
              end if;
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
      v_coach_pulls := jsonb_set(v_coach_pulls, array[v_coach ->> 'instanceId'], jsonb_build_object('by', v_puller, 'at', v_now_ms), true);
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
  v_new_save := jsonb_set(v_new_save, '{freePacks}', v_free_packs, true);
  v_new_save := jsonb_set(v_new_save, '{dailyClaimAt}', to_jsonb(v_daily_claim_at), true);
  v_new_save := jsonb_set(v_new_save, '{savedAt}', to_jsonb(v_now_ms), true);

  v_reason := case when v_price > 0 then 'pack_buy' else null end;
  v_ref := case when v_price > 0 then p_pack_id else null end;

  update public.profiles
     set coins = v_new_coins,
         xp = v_xp,
         owned_cards = v_owned_cards || v_cards,
         save_data = v_new_save,
         free_packs = v_free_packs,
         daily_claim_at = v_daily_claim_at,
         icon_pity = v_new_pity,
         coin_reason = v_reason,
         coin_ref = v_ref,
         updated_at = now()
   where id = p_user_id;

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
    'majorMvpReplaced', v_major_replaced,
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
--   select proname, prosecdef
--     from pg_proc
--    where pronamespace = 'public'::regnamespace
--      and proname in ('save_profile', 'quick_sell_card_atomic', 'sanitize_profile_cards');
--   select policyname, cmd from pg_policies where schemaname = 'public' and tablename = 'profiles';
--   select has_table_privilege('authenticated', 'public.profiles', 'UPDATE') as client_can_update;
--   select * from public.profile_security_flags order by created_at desc limit 10;
--   select * from public.coin_ledger where reason = 'quick_sell' order by created_at desc limit 10;
