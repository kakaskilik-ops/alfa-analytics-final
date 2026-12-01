-- Additive ALFA operations. No Auth user, owner key, historical price or licence is altered.
create table analytics_internal.site_members (
 user_id uuid primary key references auth.users(id),
 role text not null check(role='analyst'),
 created_at timestamptz not null default now()
);
alter table analytics_internal.site_members enable row level security;
revoke all on analytics_internal.site_members from public,anon,authenticated;
grant usage on schema analytics_internal to authenticated;
grant select on analytics_internal.site_members to authenticated;
grant all on analytics_internal.site_members to service_role;
create policy member_read_self on analytics_internal.site_members for select to authenticated using(user_id=(select auth.uid()));
create policy members_service on analytics_internal.site_members for all to service_role using(true) with check(true);
create function public.site_access_role() returns text language sql stable security invoker set search_path='' as $$
 select case when public.has_smm_owner_access() then 'owner' else (select role from analytics_internal.site_members where user_id=(select auth.uid())) end;
$$;
revoke all on function public.site_access_role() from public,anon;
grant execute on function public.site_access_role() to authenticated;
create table analytics_internal.owner_sync_requests(job text primary key,requested_at timestamptz not null);
alter table analytics_internal.owner_sync_requests enable row level security;
revoke all on analytics_internal.owner_sync_requests from public,anon,authenticated;
grant all on analytics_internal.owner_sync_requests to service_role;
create policy sync_service on analytics_internal.owner_sync_requests for all to service_role using(true) with check(true);
create function public.request_source_sync(p_job text) returns bigint language plpgsql security invoker set search_path='' as $$
declare changed integer; base text; body jsonb:='{}'; path text:=p_job;
begin
 if p_job not in ('collect-fx','collect-quotes','collect-reference-prices','collect-news','collect-trade','collect-market-monitor','generate-market-report-daily','generate-market-report-weekly') then raise exception 'Unsupported job'; end if;
 insert into analytics_internal.owner_sync_requests(job,requested_at) values(p_job,now()) on conflict(job) do update set requested_at=now() where owner_sync_requests.requested_at<now()-interval '1 minute';
 get diagnostics changed=row_count;if changed=0 then return null;end if;
 select decrypted_secret into base from vault.decrypted_secrets where name='alfa_analytics_project_url';
 if base is distinct from 'https://vlfzjvwgrvyllvshwmzr.supabase.co' then raise exception 'ALFA target not configured';end if;
 if p_job like 'generate-market-report-%' then path:='generate-market-report';body:=jsonb_build_object('cadence',case when p_job like '%weekly' then 'weekly' else 'daily' end);end if;
 return net.http_post(url:=base||'/functions/v1/'||path,headers:=jsonb_build_object('Content-Type','application/json','x-collector-token',(select decrypted_secret from vault.decrypted_secrets where name='collector_token')),body:=body,timeout_milliseconds:=120000);
end $$;
revoke all on function public.request_source_sync(text) from public,anon,authenticated;
grant execute on function public.request_source_sync(text) to service_role;
alter table public.market_ai_reports add column cadence text not null default 'legacy' check(cadence in ('legacy','daily','weekly'));
alter table analytics_internal.automation_state drop constraint automation_state_job_check;
alter table analytics_internal.automation_state add constraint automation_state_job_check check(job in ('collect-fx','collect-quotes','collect-reference-prices','collect-trade','compute-orientations','generate-market-report','collect-price-evidence','generate-market-report-daily','generate-market-report-weekly'));
insert into analytics_internal.automation_state(job,min_interval_seconds) values('generate-market-report-daily',82800),('generate-market-report-weekly',601200) on conflict(job) do nothing;
grant usage on schema cron to service_role;
grant select on cron.job to service_role;
create function public.source_control_snapshot() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
 'jobs',((select coalesce(jsonb_agg(jsonb_build_object('job',s.job,'enabled',s.enabled,'minIntervalSeconds',s.min_interval_seconds,'lastAttempt',s.last_started_at,'nextEligible',s.last_started_at+make_interval(secs=>s.min_interval_seconds),'lastStatus',r.status,'lastError',r.error_code,'rowsWritten',r.rows_written,'finishedAt',r.finished_at) order by s.job),'[]') from analytics_internal.automation_state s left join lateral(select * from public.automation_runs x where x.job=s.job order by x.started_at desc limit 1) r on true)
 || jsonb_build_array(
 jsonb_build_object('job','collect-news','lastAttempt',(select max(started_at) from public.news_ingestion_runs),'finishedAt',(select max(finished_at) from public.news_ingestion_runs),'lastStatus',(select status from public.news_ingestion_runs order by started_at desc limit 1),'rowsWritten',(select coalesce(sum(accepted),0) from public.news_ingestion_runs where started_at>now()-interval '1 hour'),'lastError',(select error_code from public.news_ingestion_runs where error_code is not null order by started_at desc limit 1)),
 jsonb_build_object('job','collect-market-monitor','lastAttempt',(select max(started_at) from analytics_internal.monitor_runs),'finishedAt',(select max(finished_at) from analytics_internal.monitor_runs),'lastStatus',(select status from analytics_internal.monitor_runs order by started_at desc limit 1),'rowsWritten',(select coalesce(sum(events_changed),0) from analytics_internal.monitor_runs where started_at>now()-interval '1 hour'),'lastError',(select error_code from analytics_internal.monitor_runs where error_code is not null order by started_at desc limit 1)))),
 'news',(select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'enabled',enabled,'status',status,'lastSuccess',last_success_at,'lastAttempt',last_attempt_at,'intervalSeconds',min_interval_seconds,'licenseUrl',license_url) order by id),'[]') from public.news_sources),
 'coverage',(select coalesce(jsonb_agg(jsonb_build_object('metalId',metal_id,'rows',n,'lastObservation',last_month,'lastReceived',last_received)),'[]') from(select metal_id,count(*) n,max(period_start) last_month,max(retrieved_at) last_received from public.reference_price_observations group by metal_id)c),
 'schedules',(select coalesce(jsonb_agg(jsonb_build_object('name',j.jobname,'schedule',to_jsonb(j)->>'schedule','active',to_jsonb(j)->'active')),'[]') from cron.job j where j.jobname like 'alfa-%'),
 'benchmarks',(select count(*) from analytics_internal.reference_benchmarks),
 'reports',(select coalesce(jsonb_agg(jsonb_build_object('generatedAt',generated_at,'model',model,'cadence',cadence) order by generated_at desc),'[]') from(select generated_at,model,cadence from public.market_ai_reports order by generated_at desc limit 4)a)
 );
$$;

revoke all on function public.source_control_snapshot() from public,anon,authenticated;
grant execute on function public.source_control_snapshot() to service_role;
-- Membership is provisioned separately for a verified existing Auth account; no new users or emails.

create function public.import_reference_benchmarks(p_rows jsonb) returns integer language plpgsql security invoker set search_path='' as $$
declare n integer;
begin
 if jsonb_typeof(p_rows)<>'array' or jsonb_array_length(p_rows)>100 or jsonb_array_length(p_rows)<1 then raise exception 'Invalid references';end if;
 insert into analytics_internal.reference_benchmarks(provider,metal_id,commercial_key,region,currency,unit,price,published_at,license_reference,redistribution_allowed)
 select provider,metal_id,commercial_key,region,currency,unit,price,published_at,license_reference,false
 from jsonb_to_recordset(p_rows) as r(provider text,metal_id text,commercial_key text,region text,currency text,unit text,price numeric,published_at timestamptz,license_reference text)
 on conflict(provider,metal_id,commercial_key,region,published_at) do nothing;
 get diagnostics n=row_count;return n;
end $$;
revoke all on function public.import_reference_benchmarks(jsonb) from public,anon,authenticated;
grant execute on function public.import_reference_benchmarks(jsonb) to service_role;

insert into public.news_sources(id,name,feed_url,home_url,format,enabled,approved_at,license_url,license_note,allowed_hosts,min_interval_seconds)
values('govuk-critical-minerals','Правительство Великобритании — критические минералы','https://www.gov.uk/api/search.json?q=critical%20minerals&count=30','https://www.gov.uk/government/organisations/department-for-business-and-trade','json',true,now(),'https://www.gov.uk/help/reuse-govuk-content','Open Government Licence: attribution, original links and short official metadata only; no third-party articles.',array['www.gov.uk'],3500)
on conflict(id) do nothing;

create function public.benchmark_comparison_inputs() returns jsonb language sql stable security invoker set search_path='' as $$select coalesce(jsonb_agg(to_jsonb(b)),'[]') from(select provider,metal_id,commercial_key,region,currency,unit,price,published_at,license_reference,redistribution_allowed from analytics_internal.reference_benchmarks order by published_at desc limit 1000)b$$;
revoke all on function public.benchmark_comparison_inputs() from public,anon,authenticated;
grant execute on function public.benchmark_comparison_inputs() to service_role;
