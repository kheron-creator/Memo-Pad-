-- PT memory for MemoPad: short notes PT keeps about you (routines, preferences, people), read every time you talk
create table if not exists public.memopad_pt_memory (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  note text not null check (char_length(note) <= 200),
  created_at timestamptz not null default now()
);
create index if not exists memopad_pt_memory_user on public.memopad_pt_memory (user_id, created_at desc);
alter table public.memopad_pt_memory enable row level security;
drop policy if exists "memopad_pt_memory: own rows" on public.memopad_pt_memory;
create policy "memopad_pt_memory: own rows" on public.memopad_pt_memory
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.memopad_pt_memory to authenticated;
