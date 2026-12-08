-- Run once in the GlassTodo Supabase SQL Editor before uploading DDL images.
-- The existing bucket remains private and its user-folder policies stay unchanged.
update storage.buckets
set allowed_mime_types = array_append(allowed_mime_types, 'image/jpeg')
where id = 'ddl-attachments'
  and not ('image/jpeg' = any(allowed_mime_types));
