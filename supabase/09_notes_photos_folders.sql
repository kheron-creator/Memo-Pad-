-- MemoPad Notes, Apple Notes style: photos in notes, folders and tags.
-- MemoPad-only; nothing in Progress Pad changes. Safe to run more than once.

-- 1. Folders and tags on each note
alter table public.memopad_notes add column if not exists folder text;
alter table public.memopad_notes add column if not exists tags text[] not null default '{}';
create index if not exists memopad_notes_tags_idx on public.memopad_notes using gin (tags);

-- 2. A private bucket for photos in notes (each person's photos sit in a folder named after their user id)
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('memopad-notes', 'memopad-notes', false, 15728640,
        array['image/jpeg','image/png','image/webp','image/gif','image/heic','image/heif'])
on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "memopad-notes: owner read" on storage.objects;
drop policy if exists "memopad-notes: owner upload" on storage.objects;
drop policy if exists "memopad-notes: owner update" on storage.objects;
drop policy if exists "memopad-notes: owner delete" on storage.objects;
create policy "memopad-notes: owner read" on storage.objects for select to authenticated
  using (bucket_id = 'memopad-notes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "memopad-notes: owner upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'memopad-notes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "memopad-notes: owner update" on storage.objects for update to authenticated
  using (bucket_id = 'memopad-notes' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "memopad-notes: owner delete" on storage.objects for delete to authenticated
  using (bucket_id = 'memopad-notes' and (storage.foldername(name))[1] = (select auth.uid())::text);
