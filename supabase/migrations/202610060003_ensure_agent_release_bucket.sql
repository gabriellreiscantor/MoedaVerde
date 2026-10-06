insert into storage.buckets (id,name,public,file_size_limit,allowed_mime_types)
values (
  'mv-agent-releases',
  'mv-agent-releases',
  true,
  115343360,
  array['application/octet-stream','application/vnd.microsoft.portable-executable','application/x-msdownload']
)
on conflict (id) do update
set public=excluded.public,
    file_size_limit=excluded.file_size_limit,
    allowed_mime_types=excluded.allowed_mime_types,
    updated_at=now();
