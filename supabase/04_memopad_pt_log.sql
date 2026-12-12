-- PT chat history for MemoPad: one row per time you talk to PT, grouped by day in the app
create table if not exists public.memopad_pt_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  day date not null,
  said text not null,
  reply text,
  items jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists memopad_pt_log_user_day on public.memopad_pt_log (user_id, day desc, created_at);
alter table public.memopad_pt_log enable row level security;
drop policy if exists "memopad_pt_log: own rows" on public.memopad_pt_log;
create policy "memopad_pt_log: own rows" on public.memopad_pt_log
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);
grant select, insert, update, delete on public.memopad_pt_log to authenticated;
