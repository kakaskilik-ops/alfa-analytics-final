-- Enable only the new private daily computation. Existing source schedules are preserved.
do $$ begin
 if (select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url') is distinct from 'https://vlfzjvwgrvyllvshwmzr.supabase.co' then raise exception 'Wrong project; ALFA ANALYTICS only';end if;
 if not exists(select 1 from vault.secrets where name='collector_token') then raise exception 'Collector credential missing';end if;
 if to_regclass('public.market3_reports') is null then raise exception 'Index migration missing';end if;
end $$;
update analytics_internal.automation_state set enabled=true where job='compute-market-index';
select cron.schedule('alfa-market-index-daily','45 18 * * *',$job$
 select net.http_post(url:=(select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url')||'/functions/v1/compute-market-index',headers:=jsonb_build_object('Content-Type','application/json','x-collector-token',(select decrypted_secret from vault.decrypted_secrets where name='collector_token')),body:='{}'::jsonb,timeout_milliseconds:=120000);
$job$);
-- Rollback: disable only compute-market-index and unschedule alfa-market-index-daily.
-- Keep private reports, source observations and all migration history. Restore previous frontend
-- release and collect-data-center bundle if needed; disable only the new Prozorro adapter.
