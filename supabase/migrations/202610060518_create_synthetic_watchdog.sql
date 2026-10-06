create table if not exists public.mv_synthetic_checks (
  id bigint generated always as identity primary key,
  source text not null check (source in ('supabase-cron','github-actions','manual')),
  ok boolean not null,
  site_ok boolean not null,
  site_status integer,
  site_latency_ms integer,
  site_build text,
  db_ok boolean not null,
  db_latency_ms integer,
  details jsonb not null default '{}'::jsonb,
  checked_at timestamptz not null default now()
);

create index if not exists mv_synthetic_checks_source_checked_idx
  on public.mv_synthetic_checks (source, checked_at desc);

alter table public.mv_synthetic_checks enable row level security;

drop policy if exists mv_synthetic_checks_read_authenticated on public.mv_synthetic_checks;
create policy mv_synthetic_checks_read_authenticated
on public.mv_synthetic_checks
for select
to authenticated
using (true);

grant select on public.mv_synthetic_checks to authenticated;
grant all on public.mv_synthetic_checks to service_role;
grant usage, select on sequence public.mv_synthetic_checks_id_seq to service_role;

do $$
declare existing_job bigint;
begin
  select jobid into existing_job from cron.job where jobname='mv-synthetic-watchdog';
  if existing_job is not null then
    perform cron.unschedule(existing_job);
  end if;

  perform cron.schedule(
    'mv-synthetic-watchdog',
    '*/2 * * * *',
    $cron$
      select net.http_get(
        url := 'https://orobapuvftxknyxtouks.supabase.co/functions/v1/mv-synthetic-watchdog?source=supabase-cron',
        headers := '{"User-Agent":"MoedaVerde-Supabase-Watchdog/1.0"}'::jsonb,
        timeout_milliseconds := 12000
      );
    $cron$
  );
end $$;
