-- No public bucket or direct reads, even if a permissive policy is added later.
insert into storage.buckets(id,name,public,allowed_mime_types) values ('images','images',false,array['image/jpeg','image/png','image/webp']);
create policy brain_server_only on storage.objects as restrictive for all to anon,authenticated
 using(bucket_id<>'images') with check(bucket_id<>'images');
