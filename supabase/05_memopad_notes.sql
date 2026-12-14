-- MemoPad Notes: plain notes you can scroll back through (not journal entries).
-- MemoPad-only table; nothing in Progress Pad changes.
create table if not exists public.memopad_notes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  title text not null default '',
  body text,
  pinned boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists memopad_notes_user_idx on public.memopad_notes (user_id, updated_at desc);
alter table public.memopad_notes enable row level security;
drop policy if exists "memopad_notes: own rows" on public.memopad_notes;
create policy "memopad_notes: own rows" on public.memopad_notes for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.memopad_notes to authenticated;
