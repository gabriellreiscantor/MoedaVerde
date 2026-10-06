do $$
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime')
     and not exists (
       select 1 from pg_publication_tables
       where pubname='supabase_realtime'
         and schemaname='public'
         and tablename='mv_agent_releases'
     ) then
    alter publication supabase_realtime add table public.mv_agent_releases;
  end if;
end $$;
