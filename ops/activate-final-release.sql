-- Run only against confirmed ALFA after migrations and Edge Functions; Vault values are never output.
do $$begin
 if (select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url') is distinct from 'https://vlfzjvwgrvyllvshwmzr.supabase.co' then raise exception 'Wrong project';end if;
 if exists(select 1 from cron.job where jobname='alfa-ai-hourly') then perform cron.unschedule('alfa-ai-hourly');end if;
end $$;
-- Evening schedule permits a release smoke run without skipping the following day's quota window.
select cron.schedule('alfa-ai-daily','30 15 * * *',$job$select public.request_source_sync('generate-market-report-daily');$job$);
select cron.schedule('alfa-ai-weekly','0 16 * * 2',$job$select public.request_source_sync('generate-market-report-weekly');$job$);
