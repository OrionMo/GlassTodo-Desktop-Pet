-- Run in the Supabase SQL Editor for the same project as todo_items.
-- Files are private. The first path segment must match the signed-in user ID.

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'ddl-attachments', 'ddl-attachments', false, 5242880,
  array['application/pdf', 'application/msword', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/jpeg']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "DDL attachments: upload own" on storage.objects;
create policy "DDL attachments: upload own"
on storage.objects for insert to authenticated
with check (
  bucket_id = 'ddl-attachments'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "DDL attachments: read own" on storage.objects;
create policy "DDL attachments: read own"
on storage.objects for select to authenticated
using (
  bucket_id = 'ddl-attachments'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "DDL attachments: clean failed upload" on storage.objects;
create policy "DDL attachments: clean failed upload"
on storage.objects for delete to authenticated
using (
  bucket_id = 'ddl-attachments'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);
