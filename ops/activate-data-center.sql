-- Apply the additive data-center migration, seed the reviewed registry, and deploy
-- collect-data-center first. This activates only the new private evidence job.
do $$ begin
 if (select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url') is distinct from 'https://vlfzjvwgrvyllvshwmzr.supabase.co'
 then raise exception 'Wrong project; ALFA ANALYTICS only';end if;
 if not exists(select 1 from vault.secrets where name='collector_token') then raise exception 'Collector credential missing';end if;
 if (select count(*) from public.data_center_sources) < 100 then raise exception 'Reviewed registry missing';end if;
 if not exists(select 1 from public.data_center_sources where id='eurostat' and can_collect and rights_status='approved_open') then raise exception 'Approved channels missing';end if;
end $$;
update analytics_internal.automation_state set enabled=true where job='collect-data-center';
select cron.schedule('alfa-data-center-hourly','35 * * * *',$job$
 select net.http_post(url:=(select decrypted_secret from vault.decrypted_secrets where name='alfa_analytics_project_url')||'/functions/v1/collect-data-center',
 headers:=jsonb_build_object('Content-Type','application/json','x-collector-token',(select decrypted_secret from vault.decrypted_secrets where name='collector_token')),
 body:='{}'::jsonb,timeout_milliseconds:=120000);
$job$);
-- Safe rollback: disable only collect-data-center and unschedule only
-- alfa-data-center-hourly. Retain all observations, raw evidence and migrations.
-- Revert the frontend through the recorded previous production commit/build.
