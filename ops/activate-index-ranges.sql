-- Activate after deploying collect-index-ranges. No secrets emitted; no prior lease reset.
do $$begin
 if (select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url') is distinct from 'https://vlfzjvwgrvyllvshwmzr.supabase.co' then raise exception 'ALFA target mismatch';end if;
 if not exists(select 1 from vault.secrets where name='collector_token') then raise exception 'ALFA collector secret missing';end if;
 update analytics_internal.automation_state set enabled=true where job='collect-index-ranges' and min_interval_seconds>=86400;
 perform cron.schedule('alfa-index-ranges-hourly','40 * * * *',$job$
 select net.http_post(url:=(select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url')||'/functions/v1/collect-index-ranges',headers:=jsonb_build_object('Content-Type','application/json','x-collector-token',(select decrypted_secret from vault.decrypted_secrets where name='collector_token')),body:='{"trigger":"scheduled"}'::jsonb,timeout_milliseconds:=120000);
 $job$);
end $$;
-- Hourly dispatch, actual source collection at most once per 86400s, including manual requests.
-- Rollback: disable only collect-index-ranges and unschedule alfa-index-ranges-hourly. Keep all summaries/history.
