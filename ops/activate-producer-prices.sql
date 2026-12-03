-- Run only after deploying and verifying collect-producer-prices in this ALFA project.
do $$begin
 if (select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url') is distinct from 'https://vlfzjvwgrvyllvshwmzr.supabase.co' then raise exception 'ALFA target mismatch';end if;
 if not exists(select 1 from vault.secrets where name='collector_token') or not exists(select 1 from public.data_center_sources where id='vedanta-producers' and can_collect and rights_status='approved_private_facts') then raise exception 'ALFA producer preflight failed';end if;
 update analytics_internal.automation_state set enabled=true where job='collect-producer-prices';
 perform cron.schedule('alfa-producer-prices-hourly','45 * * * *',$job$
 select net.http_post(url:=(select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url')||'/functions/v1/collect-producer-prices',headers:=jsonb_build_object('Content-Type','application/json','x-collector-token',(select decrypted_secret from vault.decrypted_secrets where name='collector_token')),body:='{"trigger":"scheduled"}'::jsonb,timeout_milliseconds:=120000);
 $job$);
end $$;
-- Roll back only this job/adapter: disable collect-producer-prices, unschedule
-- alfa-producer-prices-hourly, and set vedanta-producers.can_collect=false. Keep all evidence/history.
