-- Invokes the prospective auto SHADOW pilot every two hours, ONLY while
-- the one owner-scoped five-attempt pilot is enabled. No request or cost to
-- Edge once it is disabled/exhausted. Separate Vault secret, never in git.
-- Max two minutes HTTP timeout covers the ~70-second research window.
select cron.schedule(
 'pulse-prospective-five-window-pilot',
 '0 */2 * * *',
 $pulse$
 select net.http_post(
  url:=(select decrypted_secret from vault.decrypted_secrets
    where name='moedaverde_project_url' limit 1)
    ||'/functions/v1/pulse-prospective-auto',
  headers:=jsonb_build_object(
    'Content-Type','application/json',
    'apikey',(select decrypted_secret from vault.decrypted_secrets
      where name='moedaverde_publishable_key' limit 1),
    'x-pulse-auto-token',(select decrypted_secret from vault.decrypted_secrets
      where name='moedaverde_pulse_auto_cron_secret' limit 1)
  ),
  body:='{"mode":"PULSE_AUTO_RESEARCH"}'::jsonb,
  timeout_milliseconds:=115000
 )
 from public.pulse_auto_research_pilot
 where enabled=true and attempts_started<max_attempts
  and (lease_until is null or lease_until<now())
 limit 1;
 $pulse$
);
