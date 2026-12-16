-- ── SERVER PACK OPENING ─────────────────────────────────────────────────────
-- Run by hand in Supabase -> SQL Editor. Idempotent: safe to run again.
--
-- Creates:
--   * public.pack_purchases: one row per request_id (idempotency key) with the
--     exact result that the first request returned
--   * public.open_pack_atomic(...): defined in supabase/profile-server.sql.
--     Run this file first (table + grants), then run supabase/profile-server.sql.
--     The function keeps server-owned pack state in profiles columns.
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

-- open_pack_atomic(...) now lives in supabase/profile-server.sql.
-- Run this file first (table + grants), then run supabase/profile-server.sql.
-- Do not keep an older copy of open_pack_atomic here: it would read pack state
-- from save_data again.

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
