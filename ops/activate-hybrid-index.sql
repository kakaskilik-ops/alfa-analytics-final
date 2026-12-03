-- Run only after deploying and verifying compute-alfa-index with the expected revision.
-- No token is selected into client output, no Groq quota or other project is touched.
do $$begin
 if (select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url') is distinct from 'https://vlfzjvwgrvyllvshwmzr.supabase.co' then raise exception 'ALFA target mismatch';end if;
 if not exists(select 1 from analytics_internal.alfa_index_schedule where singleton and expected_revision='2026-12-03.4') or not exists(select 1 from analytics_internal.automation_state where job='compute-alfa-index' and enabled and min_interval_seconds=300) then raise exception 'ALFA schedule preflight failed';end if;
 perform cron.schedule('alfa-index-daily','50 18 * * *','select analytics_internal.dispatch_alfa_index();');
 perform cron.schedule('alfa-index-retry','*/5 * * * *','select analytics_internal.dispatch_alfa_index();');
end $$;
