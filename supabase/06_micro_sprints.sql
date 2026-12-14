-- MemoPad Sprints tab: micro sprints (lines on the T). Same table the Progress Pad website will use.
-- Safe to run twice.
create table if not exists public.micro_sprints (
  user_id uuid not null references auth.users (id) on delete cascade,
  id text not null check (char_length(id) between 1 and 100),
  data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, id)
);
drop trigger if exists micro_sprints_set_updated_at on public.micro_sprints;
create trigger micro_sprints_set_updated_at before update on public.micro_sprints
  for each row execute procedure public.set_updated_at();
alter table public.micro_sprints enable row level security;
drop policy if exists "micro_sprints: own rows" on public.micro_sprints;
create policy "micro_sprints: own rows" on public.micro_sprints for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select, insert, update, delete on public.micro_sprints to authenticated;

