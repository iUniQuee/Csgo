-- Direct manager-to-manager trades.
--
-- Both halves of a trade are stored as snapshots. The recipient accepts or
-- declines, then each manager applies their own half under their own RLS
-- policy, and the *_applied flags make every swap settle exactly once.
-- Run this in the Supabase SQL editor. It is safe to run twice.

create table if not exists public.p2p_trades (
  id                uuid        primary key default gen_random_uuid(),
  sender_id         uuid        not null references public.profiles (id) on delete cascade,
  sender_name       text        not null default 'Manager',
  sender_club       text        not null default 'CLUB',
  recipient_id      uuid        not null references public.profiles (id) on delete cascade,
  recipient_name    text        not null default 'Manager',
  recipient_club    text        not null default 'CLUB',
  offer             jsonb       not null default '{}'::jsonb,
  request           jsonb       not null default '{}'::jsonb,
  status            text        not null default 'pending'
                                check (status in ('pending', 'accepted', 'declined', 'cancelled')),
  sender_applied    boolean     not null default false,
  recipient_applied boolean     not null default false,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);

-- Older installs that created the table before the name columns existed.
alter table public.p2p_trades add column if not exists sender_name text not null default 'Manager';
alter table public.p2p_trades add column if not exists recipient_name text not null default 'Manager';
alter table public.p2p_trades add column if not exists sender_club text not null default 'CLUB';
alter table public.p2p_trades add column if not exists recipient_club text not null default 'CLUB';
alter table public.p2p_trades add column if not exists sender_applied boolean not null default false;
alter table public.p2p_trades add column if not exists recipient_applied boolean not null default false;
alter table public.p2p_trades add column if not exists updated_at timestamptz not null default now();

create index if not exists p2p_trades_inbox_idx
  on public.p2p_trades (recipient_id, status, created_at desc);
create index if not exists p2p_trades_outbox_idx
  on public.p2p_trades (sender_id, status, created_at desc);

alter table public.p2p_trades enable row level security;

drop policy if exists "trade participants can read" on public.p2p_trades;
create policy "trade participants can read"
  on public.p2p_trades for select
  using (sender_id = auth.uid() or recipient_id = auth.uid());

drop policy if exists "send own trade offer" on public.p2p_trades;
create policy "send own trade offer"
  on public.p2p_trades for insert
  with check (sender_id = auth.uid() and status = 'pending');

drop policy if exists "trade participants can respond" on public.p2p_trades;
create policy "trade participants can respond"
  on public.p2p_trades for update
  using (sender_id = auth.uid() or recipient_id = auth.uid())
  with check (sender_id = auth.uid() or recipient_id = auth.uid());

grant select, insert, update on public.p2p_trades to authenticated;
grant all on public.p2p_trades to service_role;
