-- Global 1 OF 1 claim registry.
-- Run once in the Supabase SQL editor. The app stays usable without it.
-- A base card can be claimed as a 1 OF 1 only once across all managers.

create table if not exists public.one_of_one_claims (
  card_key text primary key,
  card_name text not null,
  serial text not null default '1 OF 1',
  user_id uuid references auth.users(id) on delete set null,
  puller text not null default 'A manager',
  club_name text not null default 'Club',
  card_snapshot jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists one_of_one_claims_created_at_idx on public.one_of_one_claims (created_at desc);

alter table public.one_of_one_claims enable row level security;

drop policy if exists "1 of 1 claims are public" on public.one_of_one_claims;
create policy "1 of 1 claims are public"
  on public.one_of_one_claims for select
  using (true);

drop policy if exists "managers claim their own 1 of 1 pulls" on public.one_of_one_claims;
create policy "managers claim their own 1 of 1 pulls"
  on public.one_of_one_claims for insert
  to authenticated
  with check (auth.uid() = user_id);
