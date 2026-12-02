-- ALFA-only. This enables the new calculation, without resetting existing source/job limits.
do $$ begin
 if (select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url') is distinct from 'https://vlfzjvwgrvyllvshwmzr.supabase.co' then raise exception 'Wrong project';end if;
 if to_regclass('public.alfa_index_reports') is null then raise exception 'ALFA INDEX migration missing';end if;
 if not exists(select 1 from vault.secrets where name='collector_token') then raise exception 'Collector credential missing';end if;
end $$;
update analytics_internal.automation_state set enabled=true where job='compute-alfa-index';
select cron.schedule('alfa-index-daily','50 18 * * *',$job$
 select net.http_post(url:=(select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url')||'/functions/v1/compute-alfa-index',headers:=jsonb_build_object('Content-Type','application/json','x-collector-token',(select decrypted_secret from vault.decrypted_secrets where name='collector_token')),body:='{}'::jsonb,timeout_milliseconds:=120000);
$job$);
-- Rollback: disable only compute-alfa-index, unschedule alfa-index-daily, restore previous frontend/function.
-- Preserve reports, history, previous Cron, owner credentials, observations and migration history.
