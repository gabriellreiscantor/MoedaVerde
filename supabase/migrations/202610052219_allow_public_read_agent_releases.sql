drop policy if exists mv_agent_releases_public_read on public.mv_agent_releases;
create policy mv_agent_releases_public_read
on public.mv_agent_releases
for select
to anon, authenticated
using (active = true and channel = 'stable' and platform = 'windows-x64');
