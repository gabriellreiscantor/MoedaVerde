-- Automated SHADOW-only scanner: 30 seconds every six hours for a
-- server-limited pilot of at most 28 attempts, expiring after eight days.
-- Reuses the existing Vault-backed Pulse scheduler token (no new secrets).
-- No real orders and no wallet registry promotion.
select cron.schedule(
 'pulse-discovery-seven-day-pilot',
 '15 */6 * * *',
 $discovery$
 select net.http_post(
  url:=(select decrypted_secret from vault.decrypted_secrets
    where name='moedaverde_project_url' limit 1)
    ||'/functions/v1/pulse-scan-auto',
  headers:=jsonb_build_object(
   'Content-Type','application/json',
   'apikey',(select decrypted_secret from vault.decrypted_secrets
     where name='moedaverde_publishable_key' limit 1),
   'x-pulse-auto-token',(select decrypted_secret from vault.decrypted_secrets
     where name='moedaverde_pulse_auto_cron_secret' limit 1)
  ),
  body:='{"mode":"PULSE_AUTO_DISCOVERY"}'::jsonb,
  timeout_milliseconds:=65000
 )
 from public.pulse_auto_discovery_pilot
 where enabled=true and attempts_started<max_attempts
  and expires_at>now()
  and (last_attempt_at is null or last_attempt_at<now()-interval '5 hours')
  and (lease_until is null or lease_until<now())
 limit 1;
 $discovery$
);
