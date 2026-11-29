-- Live rare drops + global manager chat.
-- Run once in the Supabase SQL editor. The app stays usable without it.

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

create index if not exists live_drops_created_at_idx on public.live_drops (created_at desc);

alter table public.live_drops enable row level security;

drop policy if exists "live drops are public" on public.live_drops;
create policy "live drops are public"
  on public.live_drops for select
  using (true);

drop policy if exists "managers publish their own drops" on public.live_drops;
create policy "managers publish their own drops"
  on public.live_drops for insert
  to authenticated
  with check (auth.uid() = user_id);

create table if not exists public.global_chat (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  username text not null default 'Manager',
  manager_name text not null default 'Manager',
  club_name text not null default 'Club',
  message text not null check (char_length(message) between 1 and 280),
  created_at timestamptz not null default now()
);

create index if not exists global_chat_created_at_idx on public.global_chat (created_at desc);

alter table public.global_chat enable row level security;

drop policy if exists "global chat is public" on public.global_chat;
create policy "global chat is public"
  on public.global_chat for select
  using (true);

drop policy if exists "managers send their own chat" on public.global_chat;
create policy "managers send their own chat"
  on public.global_chat for insert
  to authenticated
  with check (auth.uid() = user_id);

-- Realtime INSERT payloads power the ticker and chat drawer.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'live_drops'
  ) then
    alter publication supabase_realtime add table public.live_drops;
  end if;
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'global_chat'
  ) then
    alter publication supabase_realtime add table public.global_chat;
  end if;
end $$;
