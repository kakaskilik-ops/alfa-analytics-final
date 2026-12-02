-- Private experiment reports. No quotation, owner credential or existing observation is changed.
-- The invoker coverage view references this existing read-only membership helper.
-- service_role already bypasses RLS; grant execution only to this server role, never anon.
grant execute on function public.has_smm_owner_access() to service_role;
create table public.market3_reports(
 id uuid primary key default gen_random_uuid(), generated_at timestamptz not null default now(),
 observed_on date not null, input_hash text not null unique check(input_hash~'^[a-f0-9]{64}$'),
 report jsonb not null check(octet_length(report::text)<=2097152),
 check((report->>'method'='ALFA-ME-3.0' and report->>'scope'='owner_experimental' and report->>'publicPriceWrites'='false' and report->>'budgetUsd'='0' and jsonb_typeof(report->'metals')='array' and jsonb_array_length(report->'metals')=13) is true)
);
create index market3_reports_latest_idx on public.market3_reports(generated_at desc);
alter table public.market3_reports enable row level security;
revoke all on public.market3_reports from public,anon,authenticated;
grant select on public.market3_reports to authenticated;
grant all on public.market3_reports to service_role;
create policy market3_owner_read on public.market3_reports for select to authenticated using((select public.has_smm_owner_access()));
create policy market3_service on public.market3_reports for all to service_role using(true) with check(true);
create table analytics_internal.market3_benchmarks(id text primary key, record jsonb not null check(jsonb_typeof(record)='object'),evidence_url text not null check(evidence_url like 'https://%'),reviewed_at timestamptz not null default now());
alter table analytics_internal.market3_benchmarks enable row level security;
revoke all on analytics_internal.market3_benchmarks from public,anon,authenticated;
grant all on analytics_internal.market3_benchmarks to service_role;
create policy market3_benchmark_service on analytics_internal.market3_benchmarks for all to service_role using(true) with check(true);
-- Aggregation inside SQL avoids REST's row cap truncating input history to 1,000 observations.
create function public.market3_inputs() returns jsonb language sql stable security invoker set search_path='' as $$
 with core as(select jsonb_build_object(
 'permissions',coalesce((select jsonb_agg(record order by source_id) from analytics_internal.engine_source_rights),'[]'::jsonb),
 'observations',coalesce((select jsonb_agg(record order by id) from analytics_internal.engine_evidence),'[]'::jsonb),
 'fx',coalesce((select jsonb_agg(jsonb_build_object('date',rate_date::date,'from',base_currency,'to',quote_currency,'rate',rate,'sourceUrl',source_url) order by rate_date,base_currency,quote_currency) from public.fx_observations where quote_currency='USD' and rate_date>=current_date-35),'[]'::jsonb),
 'monthly',coalesce((select jsonb_agg(jsonb_build_object('id',id,'metal_id',metal_id,'price',price,'unit',unit,'currency',currency,'period_start',period_start,'source_url',source_url) order by metal_id,period_start) from public.reference_price_observations where period_start>=date_trunc('month',now())-interval '15 years' and period_start<date_trunc('month',now())),'[]'::jsonb),
 'context',coalesce((select jsonb_agg(jsonb_build_object('id',id,'metal_ids',metal_ids,'source_id',source_id,'metric',metric,'value',value,'unit',unit,'date_precision',date_precision,'period_start',period_start,'source_url',source_url,'record',jsonb_build_object('specification',record->'specification')) order by source_id,record_key) from public.data_center_latest where kind='statistical_indicator' and quality_status='accepted' and metric in('import_mass','export_mass','production_quantity','shipment_quantity','closing_inventory')),'[]'::jsonb),
 'coverage',coalesce((select jsonb_agg(to_jsonb(c) order by metal_id) from public.data_center_coverage c),'[]'::jsonb),
 'benchmarks',coalesce((select jsonb_agg(record order by id) from analytics_internal.market3_benchmarks),'[]'::jsonb)||coalesce((select jsonb_agg(jsonb_build_object('metal_id',metal_id,'verification_status',verification_status,'usage_permission_confirmed',usage_permission_confirmed,'type','unverified_legacy_reference') order by metal_id) from public.private_market_references),'[]'::jsonb)
 ) data)
 select data||jsonb_build_object('observedOn',(now() at time zone 'Europe/Moscow')::date,'inputRevision',encode(sha256(convert_to(data::text,'UTF8')),'hex')) from core;
$$;
revoke all on function public.market3_inputs() from public,anon,authenticated;
grant execute on function public.market3_inputs() to service_role;
alter table analytics_internal.automation_state drop constraint automation_state_job_check;
alter table analytics_internal.automation_state add constraint automation_state_job_check check(job in('collect-fx','collect-quotes','collect-reference-prices','collect-trade','compute-orientations','generate-market-report','collect-price-evidence','generate-market-report-daily','generate-market-report-weekly','collect-market-engine','collect-data-center','compute-market-index'));
insert into analytics_internal.automation_state(job,enabled,min_interval_seconds) values('compute-market-index',false,3500);
