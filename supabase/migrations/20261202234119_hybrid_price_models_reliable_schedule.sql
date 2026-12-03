-- Additive, owner-private market references and resilient daily calculation dispatch.
-- No historical migration, public price, owner session, AI quota or source cooldown is reset.
alter table public.automation_runs add column details jsonb check(details is null or (jsonb_typeof(details)='object' and octet_length(details::text)<=4096));
insert into public.data_center_sources(id,name,category,home_url,candidate_metals,region,independence_group,rights_status,license_url,allowed_hosts,can_collect,min_interval_seconds,metadata)
values('imf-pcps','IMF Primary Commodity Price System — reviewed monthly references','statistics','https://data.imf.org/en/datasets/IMF.RES%3APCPS',array['cobalt','chromium','molybdenum','aluminum','copper','tin','zinc'],'Series-specific; no unmeasured regional conversion','upstream_identity_in_each_series','approved_open','https://www.imf.org/en/about/copyright-and-terms',array['api.imf.org'],true,86400,
'{"sourceMode":"remote","adapterEnabled":true,"publicRedistribution":false,"defaultPricePublication":false,"purpose":"Monthly statistical references and tested related-market predictors, not current physical quotes","legalReview":{"date":"2026-12-03","scope":"owner_private_noncommercial_statistical_analysis","conditions":"IMF statistical-data section explicitly covers PCPS and permits extraction/derivatives with attribution. Private personal use only; no live underlying LME/SMM/Refinitiv feed licence or commercial/public redistribution permission is claimed. One bounded fixed series request per day, not publication bulk download or LLM training."},"qualityEvidence":"Actual SDMX CSV and official technical definitions verified. Molybdenum oxide remains separate; conflicting cobalt catalogue labels remain explicit."}'::jsonb)
on conflict(id) do nothing;
insert into public.data_center_health(source_id,mode,adapter_enabled) values('imf-pcps','remote',true) on conflict(source_id) do nothing;
insert into analytics_internal.data_center_state(source_id) values('imf-pcps') on conflict(source_id) do nothing;
CREATE OR REPLACE FUNCTION public.alfa_index_inputs()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO ''
AS $function$
 with core as(select jsonb_build_object(
 'market',public.market3_inputs(),
 'daily',coalesce((select jsonb_agg(to_jsonb(d) order by metal_id,observed_on) from (select metal_id,observed_on,usd_per_kg,source_url,source_id,record_key from public.market3_daily_references where observed_on>=current_date-180)d),'[]'::jsonb),
 'surveys',coalesce((select jsonb_agg(jsonb_build_object('record_key',record_key,'metal_ids',metal_ids,'value',value,'period_start',period_start,'period_end',period_end,'source_url',source_url,'record',jsonb_build_object('specification',record->'specification')) order by record_key) from public.data_center_latest where source_id='nbs-circulation' and metric='wholesale_period_average' and kind='statistical_indicator' and quality_status='accepted' and currency='CNY' and unit='CNY/ton' and period_end>=current_date-45),'[]'::jsonb),
 'wholesaleGuidance',coalesce((select jsonb_agg(jsonb_build_object('record_key',record_key,'metal_ids',metal_ids,'value',value,'currency',currency,'unit',unit,'period_start',period_start,'source_url',source_url,'record',jsonb_build_object('minimum',record->'minimum','maximum',record->'maximum','publisher',record->'publisher','profile',record->'profile','specification',record->'specification','normalization',record->'normalization')) order by record_key) from public.data_center_latest where source_id='foundry-guidance' and kind='published_assessment' and metric='supplier_guidance_range' and quality_status='accepted' and currency in('GBP','USD') and period_start>=current_date-62),'[]'::jsonb),
 'relatedMarkets',coalesce((select jsonb_agg(jsonb_build_object('code',record->'specification'->>'code','date',period_start,'value',value,'sourceUrl',source_url,'unit',unit,'role',record->'specification'->>'role','upstream',record->'specification'->>'upstream','specification',record->'specification'->>'description') order by record->'specification'->>'code',period_start) from public.data_center_latest where source_id='imf-pcps' and metric='monthly_related_market_reference' and kind='statistical_indicator' and quality_status='accepted' and currency='USD' and period_start>='2000-01-01'),'[]'::jsonb),
 'contracts',coalesce((select jsonb_agg(jsonb_build_object('record_key',record_key,'metal_ids',metal_ids,'value',value,'unit',unit,'currency',currency,'period_start',period_start,'source_url',source_url,'record',jsonb_build_object('quantityKg',record->'quantityKg','normalization',record->'normalization','specification',record->'specification')) order by record_key) from public.data_center_latest where source_id='prozorro' and metric='contract_unit_price_net' and kind='signed_contract' and quality_status='accepted' and period_start>=current_date-730),'[]'::jsonb),
 'history',coalesce((select jsonb_agg(to_jsonb(h) order by metal_id,calculated_on) from (select distinct on(metal_id,calculated_on) metal_id,calculated_on,generated_at,series_key,kind,usd_kg,low_usd_kg,high_usd_kg,rub_kg,model_version from public.alfa_index_history where calculated_on>=(now() at time zone 'Europe/Moscow')::date-400 and calculated_on<(now() at time zone 'Europe/Moscow')::date order by metal_id,calculated_on,generated_at desc)h),'[]'::jsonb),
 'rubFx',(select jsonb_build_object('date',rate_date::date,'rate',rate,'sourceUrl',source_url,'origin',origin) from public.fx_observations where base_currency='USD' and quote_currency='RUB' and rate_date::date<=(now() at time zone 'Europe/Moscow')::date order by rate_date desc,source_id limit 1),
 'calibration',coalesce((select jsonb_agg(record order by id) from analytics_internal.alfa_index_calibration),'[]'::jsonb)
 ) data)
 select data||jsonb_build_object('inputRevision',encode(sha256(convert_to(data::text,'UTF8')),'hex')) from core;
$function$;
revoke all on function public.alfa_index_inputs() from public,anon,authenticated;
grant execute on function public.alfa_index_inputs() to service_role;

create table analytics_internal.alfa_index_schedule(
 singleton boolean primary key default true check(singleton),
 expected_revision text not null check(expected_revision ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}\.[1-9][0-9]*$'),
 last_dispatched_at timestamptz,last_request_id bigint,last_due_at timestamptz
);
alter table analytics_internal.alfa_index_schedule enable row level security;
revoke all on analytics_internal.alfa_index_schedule from public,anon,authenticated;
grant all on analytics_internal.alfa_index_schedule to service_role;
create policy alfa_schedule_service on analytics_internal.alfa_index_schedule for all to service_role using(true) with check(true);
insert into analytics_internal.alfa_index_schedule(singleton,expected_revision) values(true,'2026-12-03.1');
-- This is a deterministic calculation, not a Groq/API-source quota. Keep its claim/lease/cache, shorten only its job interval.
do $$begin
 if exists(select 1 from analytics_internal.automation_state where job='compute-alfa-index' and min_interval_seconds not in(82800,300)) then raise exception 'index_job_interval_requires_review';end if;
 update analytics_internal.automation_state set min_interval_seconds=300 where job='compute-alfa-index';
end $$;

create function analytics_internal.dispatch_alfa_index() returns jsonb language plpgsql security invoker set search_path='' as $$
declare cfg analytics_internal.alfa_index_schedule; st analytics_internal.automation_state; latest text; due timestamptz; base text; request_id bigint; local_day date; revision_ready boolean:=false;
begin
 select * into cfg from analytics_internal.alfa_index_schedule where singleton for update;
 if cfg.expected_revision is null then return jsonb_build_object('queued',false,'reason','configuration_missing');end if;
 select * into st from analytics_internal.automation_state where job='compute-alfa-index';
 if not found or not st.enabled then return jsonb_build_object('queued',false,'reason','disabled');end if;
 local_day:=(now() at time zone 'Europe/Moscow')::date;
 due:=(local_day+time '21:50') at time zone 'Europe/Moscow';
 if due>now() then due:=due-interval '1 day';end if;
 select report->>'revision' into latest from public.alfa_index_reports order by generated_at desc limit 1;
 if latest ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}\.[1-9][0-9]*$' then
  revision_ready:=(substring(latest from 1 for 10)::date,split_part(latest,'.',2)::integer)>=(substring(cfg.expected_revision from 1 for 10)::date,split_part(cfg.expected_revision,'.',2)::integer);
 end if;
 if revision_ready and exists(select 1 from public.automation_runs where job='compute-alfa-index' and status='success' and finished_at>=due and details->>'revision'=latest) then return jsonb_build_object('queued',false,'reason','current','dueAt',due);end if;
 if st.lease_until>now() then return jsonb_build_object('queued',false,'reason','lease_running');end if;
 if st.last_started_at>now()-make_interval(secs=>st.min_interval_seconds) or cfg.last_dispatched_at>now()-interval '5 minutes' then return jsonb_build_object('queued',false,'reason','retry_interval');end if;
 select decrypted_secret into base from vault.decrypted_secrets where name='alfa_analytics_project_url';
 if base is distinct from 'https://vlfzjvwgrvyllvshwmzr.supabase.co' then raise exception 'ALFA_target_not_configured';end if;
 request_id:=net.http_post(url:=base||'/functions/v1/compute-alfa-index',headers:=jsonb_build_object('Content-Type','application/json','x-collector-token',(select decrypted_secret from vault.decrypted_secrets where name='collector_token')),body:=jsonb_build_object('trigger','scheduled','dueAt',due),timeout_milliseconds:=120000);
 update analytics_internal.alfa_index_schedule set last_dispatched_at=now(),last_request_id=request_id,last_due_at=due where singleton;
 return jsonb_build_object('queued',true,'requestId',request_id,'dueAt',due,'expectedRevision',cfg.expected_revision);
end $$;
revoke all on function analytics_internal.dispatch_alfa_index() from public,anon,authenticated,service_role;

create or replace function public.alfa_index_automation_status() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object('checkedAt',now(),
 'state',(select jsonb_build_object('enabled',enabled,'minIntervalSeconds',min_interval_seconds,'lastStartedAt',last_started_at,'nextAllowedAt',last_started_at+make_interval(secs=>min_interval_seconds),'leaseUntil',lease_until) from analytics_internal.automation_state where job='compute-alfa-index'),
 'schedule',(select jsonb_build_object('expectedRevision',expected_revision,'lastDispatchedAt',last_dispatched_at,'lastRequestId',last_request_id,'lastDueAt',last_due_at) from analytics_internal.alfa_index_schedule where singleton),
 'runs',coalesce((select jsonb_agg(x order by started_at desc) from(select started_at,finished_at,status,rows_written,error_code,details from public.automation_runs where job='compute-alfa-index' order by started_at desc limit 8)x),'[]'::jsonb),
 'latestReport',(select jsonb_build_object('savedAt',generated_at,'calculatedAt',report->>'generatedAt','revision',report->>'revision','calculatedMetals',report->'experimentalMetals') from public.alfa_index_reports order by generated_at desc limit 1));
$$;
revoke all on function public.alfa_index_automation_status() from public,anon,authenticated;
grant execute on function public.alfa_index_automation_status() to service_role;
