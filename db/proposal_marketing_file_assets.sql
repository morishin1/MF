-- Apply only after review. Private bucket, no browser read/write policies.
begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('gw-marketing-files','gw-marketing-files',false,10485760,array['application/octet-stream'])
on conflict (id) do nothing;
do $$begin
 if not exists(select 1 from storage.buckets where id='gw-marketing-files' and public=false and file_size_limit=10485760 and allowed_mime_types=array['application/octet-stream']) then
  raise exception 'Marketing file bucket configuration differs; review before release';
 end if;
end$$;
commit;
