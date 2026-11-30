-- ── LIVE DROPS SERVER FEED ───────────────────────────────────────────────────
-- Shared rare-pull feed: Epic 80+, Legendary /100, Mythic /50, Major MVP and
-- 1 OF 1 pulls are written here by every signed-in manager, then read by every
-- client. Realtime INSERTs drive the ticker live; polling covers the rest.
--
-- Safe to run more than once. The app keeps working without it: pulls stay in
-- the local ticker and the feed falls back to its cached rows.
-- Paste this whole file into the Supabase SQL editor and run it.

create table if not exists public.live_drops (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  player_name text not null,
  card_name text not null,
  puller text not null default 'A manager',
  club_name text not null default 'Club',
  serial text not null default '',
  tier text not null default '',
  rarity text not null default '',
  ovr integer not null default 0,
  portrait_url text not null default '',
  card_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Older/partial installs: fill in any column the table is missing.
alter table public.live_drops add column if not exists user_id uuid references auth.users(id) on delete set null;
alter table public.live_drops add column if not exists player_name text not null default 'Unknown player';
alter table public.live_drops add column if not exists card_name text not null default 'Unknown card';
alter table public.live_drops add column if not exists puller text not null default 'A manager';
alter table public.live_drops add column if not exists club_name text not null default 'Club';
alter table public.live_drops add column if not exists serial text not null default '';
alter table public.live_drops add column if not exists tier text not null default '';
alter table public.live_drops add column if not exists rarity text not null default '';
alter table public.live_drops add column if not exists ovr integer not null default 0;
alter table public.live_drops add column if not exists portrait_url text not null default '';
alter table public.live_drops add column if not exists card_snapshot jsonb not null default '{}'::jsonb;
alter table public.live_drops add column if not exists created_at timestamptz not null default now();

create index if not exists live_drops_created_at_idx on public.live_drops (created_at desc);

alter table public.live_drops enable row level security;

-- Everyone reads the shared feed; a manager may only publish their own pull.
drop policy if exists "live drops are public" on public.live_drops;
create policy "live drops are public"
  on public.live_drops for select
  using (true);

drop policy if exists "managers publish their own drops" on public.live_drops;
create policy "managers publish their own drops"
  on public.live_drops for insert
  to authenticated
  with check (auth.uid() = user_id);

grant select on public.live_drops to anon, authenticated;
grant insert on public.live_drops to authenticated;

-- Realtime INSERT payloads power the ticker. Without this the client still
-- polls the same rows every 20 seconds, so nothing is lost.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'live_drops'
  ) then
    alter publication supabase_realtime add table public.live_drops;
  end if;
end $$;

-- ── SEASON 1 CLEANUP ─────────────────────────────────────────────────────────
-- Beta test pulls from before Season 1 (2026-12-01 00:00 Asia/Ulaanbaatar) are
-- legacy ticker data. Delete them so LIVE DROPS starts the season empty and
-- only newly pulled rare cards appear. Only these feed rows go: no manager
-- profile, owned card or card design is touched by this statement.
-- The SQL editor runs as the table owner, which is the only role that may
-- delete here; clients are granted SELECT and INSERT only.
delete from public.live_drops
where created_at < timestamptz '2026-12-01 00:00:00+08';
