-- Run only after applying the additive migration and deploying collect-market-engine.
do $$ begin
 if (select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url') is distinct from 'https://vlfzjvwgrvyllvshwmzr.supabase.co'
 then raise exception 'Wrong project; ALFA ANALYTICS only';end if;
 if not exists(select 1 from vault.secrets where name='collector_token') then raise exception 'Collector credential missing';end if;
end $$;
update analytics_internal.automation_state set enabled=true where job='collect-market-engine';
select cron.schedule('alfa-market-engine-hourly','15 * * * *',$job$
 select net.http_post(url:=(select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url')||'/functions/v1/collect-market-engine',
 headers:=jsonb_build_object('Content-Type','application/json','x-collector-token',(select decrypted_secret from vault.decrypted_secrets where name='collector_token')),
 body:='{}'::jsonb,timeout_milliseconds:=120000);
$job$);
-- Rollback: disable only this job and unschedule alfa-market-engine-hourly; retain its history.
