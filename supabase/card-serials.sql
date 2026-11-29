-- ── GLOBAL NUMBERED EDITION REGISTRY ─────────────────────────────────────────
-- Server-wide supply caps for collectible serials:
--   · Mythic players (90–96 OVR): #01/50 … #50/50 — fifty copies per player.
--   · 1 OF 1: a single copy per player.
-- Claims are scoped by season, so Season 1 starts a clean registry while later
-- seasons keep every earlier claim permanently locked.
--
-- Safe to run more than once. Without this table the app still runs, but the
-- caps are only enforced inside a single client.
-- Paste this whole file into the Supabase SQL editor and run it.

create table if not exists public.card_serial_claims (
  id uuid primary key default gen_random_uuid(),
  season integer not null default 0,
  card_key text not null,
  card_name text not null,
  serial text not null,
  user_id uuid references auth.users(id) on delete set null,
  puller text not null default 'A manager',
  club_name text not null default 'Club',
  card_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Older/partial installs: fill in any column the table is missing.
alter table public.card_serial_claims add column if not exists season integer not null default 0;
alter table public.card_serial_claims add column if not exists card_key text not null default '';
alter table public.card_serial_claims add column if not exists card_name text not null default 'Unknown player';
alter table public.card_serial_claims add column if not exists serial text not null default '';
alter table public.card_serial_claims add column if not exists user_id uuid references auth.users(id) on delete set null;
alter table public.card_serial_claims add column if not exists puller text not null default 'A manager';
alter table public.card_serial_claims add column if not exists club_name text not null default 'Club';
alter table public.card_serial_claims add column if not exists card_snapshot jsonb not null default '{}'::jsonb;
alter table public.card_serial_claims add column if not exists created_at timestamptz not null default now();

-- One copy of each numbered edition per season...
create unique index if not exists card_serial_claims_copy_idx
  on public.card_serial_claims (season, card_key, serial);
-- ...and exactly one 1 OF 1 edition per player per season.
create unique index if not exists card_serial_claims_one_of_one_idx
  on public.card_serial_claims (season, card_key)
  where serial = '1 OF 1';

create index if not exists card_serial_claims_created_at_idx
  on public.card_serial_claims (created_at desc);

alter table public.card_serial_claims enable row level security;

drop policy if exists "serial claims are public" on public.card_serial_claims;
create policy "serial claims are public"
  on public.card_serial_claims for select
  using (true);

drop policy if exists "managers claim their own serials" on public.card_serial_claims;
create policy "managers claim their own serials"
  on public.card_serial_claims for insert
  to authenticated
  with check (auth.uid() = user_id);

grant select on public.card_serial_claims to anon, authenticated;
grant insert on public.card_serial_claims to authenticated;

-- Realtime lets every client see when a numbered edition is locked.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'card_serial_claims'
  ) then
    alter publication supabase_realtime add table public.card_serial_claims;
  end if;
end $$;
