-- Coin ledger: every coin that enters or leaves a club's balance is recorded.
--
-- Run by hand in Supabase -> SQL Editor. Idempotent: safe to run again.
--
-- What it does:
--   * creates public.coin_ledger, one row per balance change
--   * adds public.profiles.coin_reason and public.profiles.coin_ref so the
--     client can pass the reason with the same statement that writes coins
--   * AFTER INSERT OR UPDATE OF coins on public.profiles: writes the delta
--     (new.coins - old.coins), the balance after, the day (UTC+8) and the
--     reason/reference from new.coin_reason / new.coin_ref, then clears those
--     two columns
--   * works for every writer (client, market, SQL) - nothing can change coins
--     without leaving a row
--   * a club can read only its own rows; clients cannot insert/update/delete

begin;

create table if not exists public.coin_ledger (
  id bigserial primary key,
  user_id uuid not null,
  season integer not null default 1,
  day_key text not null default to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD'),
  amount integer not null,
  balance_after integer not null,
  reason text not null default 'other',
  ref text,
  created_at timestamptz not null default now()
);

create index if not exists coin_ledger_user_time_idx
  on public.coin_ledger (user_id, created_at desc);

create index if not exists coin_ledger_day_idx
  on public.coin_ledger (day_key, user_id);

alter table public.coin_ledger enable row level security;

-- Read only own rows.
drop policy if exists "read own coin ledger" on public.coin_ledger;
create policy "read own coin ledger" on public.coin_ledger
  for select to authenticated
  using (user_id = auth.uid());

-- No client write policies: rows are written only by the trigger below.
revoke all on public.coin_ledger from anon, authenticated;
grant select on public.coin_ledger to authenticated;
grant all on public.coin_ledger to service_role;
grant usage, select on sequence public.coin_ledger_id_seq to service_role;

-- The client cannot call set_config('app.coin_reason', ...): the reason and
-- reference travel on the same profile write as the new coin balance.
alter table public.profiles add column if not exists coin_reason text;
alter table public.profiles add column if not exists coin_ref text;

create or replace function public.record_coin_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  delta integer;
  reason_text text;
  ref_text text;
  day_text text;
  season_num integer;
begin
  if tg_op = 'INSERT' then
    delta := coalesce(new.coins, 0);
  else
    delta := coalesce(new.coins, 0) - coalesce(old.coins, 0);
  end if;

  if delta = 0 then
    -- A save that did not change the balance may still carry stale helper
    -- columns; clear them so they cannot label a later SQL coin change.
    if new.coin_reason is not null or new.coin_ref is not null then
      update public.profiles
         set coin_reason = null, coin_ref = null
       where id = new.id;
    end if;
    return new;
  end if;

  reason_text := nullif(btrim(new.coin_reason), '');
  if reason_text is null then
    reason_text := case when tg_op = 'INSERT' then 'opening' else 'other' end;
  end if;
  ref_text := nullif(btrim(new.coin_ref), '');

  day_text := to_char((now() at time zone 'UTC') + interval '8 hours', 'YYYY-MM-DD');

  begin
    season_num := coalesce(
      nullif((new.save_data -> 'league' ->> 'season'), '')::integer,
      1
    );
    if season_num < 1 then
      season_num := 1;
    end if;
  exception when others then
    season_num := 1;
  end;

  insert into public.coin_ledger (user_id, season, day_key, amount, balance_after, reason, ref)
  values (
    new.id,
    season_num,
    day_text,
    delta,
    coalesce(new.coins, 0),
    left(reason_text, 60),
    ref_text
  );

  -- Clear the helper columns after the ledger row is written. This update
  -- touches only coin_reason / coin_ref, so it does not fire the coins trigger.
  update public.profiles
     set coin_reason = null, coin_ref = null
   where id = new.id;

  return new;
end;
$$;

drop trigger if exists profiles_coin_ledger on public.profiles;
create trigger profiles_coin_ledger
  after insert or update of coins on public.profiles
  for each row
  execute function public.record_coin_change();

commit;

-- Verification (read only):
--   select * from public.coin_ledger order by created_at desc limit 10;
--   select day_key, sum(amount) filter (where amount > 0) as earned,
--          -sum(amount) filter (where amount < 0) as spent
--     from public.coin_ledger
--    where user_id = '435f631b-d2ab-499a-a278-ba2d77a50b65'
--    group by day_key order by day_key desc limit 7;
--   select reason, count(*) as rows, sum(amount) as net
--     from public.coin_ledger
--    group by reason order by rows desc;
--   select column_name, data_type
--     from information_schema.columns
--    where table_schema = 'public' and table_name = 'profiles'
--      and column_name in ('coin_reason', 'coin_ref');
--   select count(*) as stale_reason_columns
--     from public.profiles
--    where coin_reason is not null or coin_ref is not null;
