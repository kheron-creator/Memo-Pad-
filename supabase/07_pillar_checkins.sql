-- Six Pillars check-ins: every "Save how I feel now" keeps its own timed snapshot of the six ratings.
-- The day's pillar_entries (Progress Pad) still hold the latest ratings.
create table if not exists public.memopad_pillar_checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade default auth.uid(),
  on_date date not null,
  at timestamptz not null default now(),
  ratings jsonb not null,
  note text
);
create index if not exists memopad_pillar_checkins_user_day on public.memopad_pillar_checkins (user_id, on_date, at);
alter table public.memopad_pillar_checkins enable row level security;
drop policy if exists "pillar checkins: own rows" on public.memopad_pillar_checkins;
create policy "pillar checkins: own rows" on public.memopad_pillar_checkins
  for all to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.memopad_pillar_checkins to authenticated;
