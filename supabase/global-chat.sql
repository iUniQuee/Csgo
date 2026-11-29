-- Server-wide manager chat + live presence.
-- Run once in the Supabase SQL editor. The app stays usable without it:
-- signed-out / local sessions keep a device-only chat and the "active managers"
-- counter simply stays hidden.

-- 1) Global chat -----------------------------------------------------------------
create table if not exists public.global_chat (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  -- `username` is the current shared-chat column; manager_name is kept for
  -- older clients that still write it.
  username text not null default 'Manager',
  manager_name text not null default 'Manager',
  club_name text not null default 'Club',
  -- Equipped profile title shown beside the manager name (optional).
  title text not null default '',
  message text not null check (char_length(message) between 1 and 280),
  created_at timestamptz not null default now()
);

-- Repair an older / partial table without losing messages.
alter table public.global_chat add column if not exists user_id uuid references auth.users(id) on delete set null;
alter table public.global_chat add column if not exists username text not null default 'Manager';
alter table public.global_chat add column if not exists manager_name text not null default 'Manager';
alter table public.global_chat add column if not exists club_name text not null default 'Club';
alter table public.global_chat add column if not exists title text not null default '';
alter table public.global_chat add column if not exists created_at timestamptz not null default now();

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

grant select on public.global_chat to anon, authenticated;
grant insert on public.global_chat to authenticated;
grant usage, select on all sequences in schema public to authenticated;

-- 2) Presence heartbeat ----------------------------------------------------------
-- One row per manager; the app upserts every 45 s and counts rows seen in the
-- last two minutes, so the header shows a real active-manager count.
create table if not exists public.global_presence (
  user_id uuid primary key references auth.users(id) on delete cascade,
  manager_name text not null default 'Manager',
  club_name text not null default 'Club',
  last_seen timestamptz not null default now()
);

alter table public.global_presence enable row level security;

drop policy if exists "presence is public" on public.global_presence;
create policy "presence is public"
  on public.global_presence for select
  using (true);

drop policy if exists "managers heartbeat their own presence" on public.global_presence;
create policy "managers heartbeat their own presence"
  on public.global_presence for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "managers update their own presence" on public.global_presence;
create policy "managers update their own presence"
  on public.global_presence for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant select on public.global_presence to anon, authenticated;
grant insert, update on public.global_presence to authenticated;

-- 3) Realtime --------------------------------------------------------------------
-- Chat INSERT payloads stream to every open client; polling in the app is the
-- fallback when this publication entry is missing.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'global_chat'
  ) then
    alter publication supabase_realtime add table public.global_chat;
  end if;
end $$;
