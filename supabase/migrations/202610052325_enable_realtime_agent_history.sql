do $$
declare
  t text;
begin
  if not exists (select 1 from pg_publication where pubname='supabase_realtime') then
    return;
  end if;

  foreach t in array array[
    'mv_extension_status',
    'mv_commands',
    'mv_installations',
    'lab_demo_actions',
    'lab_predictions',
    'lab_prediction_outcomes'
  ]
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname='supabase_realtime'
        and schemaname='public'
        and tablename=t
    ) then
      execute format('alter publication supabase_realtime add table public.%I', t);
    end if;
  end loop;
end $$;
