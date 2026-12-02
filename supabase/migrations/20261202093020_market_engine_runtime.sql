-- Additive ALFA-MA-2 runtime; existing prices, private snapshots and auth remain untouched.
create table analytics_internal.engine_source_rights (
 source_id text primary key, record jsonb not null,
 check ((jsonb_typeof(record)='object' and record->>'sourceId'=source_id and record->>'accessCost'='free') is true)
);
create table analytics_internal.engine_evidence (
 id text primary key, source_id text not null references analytics_internal.engine_source_rights(source_id),
 metal_id text not null references public.active_metals(metal_id), record jsonb not null,
 approved_at timestamptz not null, approved_by text not null check(length(approved_by)>0),
 check ((jsonb_typeof(record)='object' and record->>'id'=id and record->>'sourceId'=source_id and record#>>'{spec,metalId}'=metal_id and record->>'marketBasis'='physical') is true)
);
create index engine_evidence_source_idx on analytics_internal.engine_evidence(source_id);
create index engine_evidence_metal_idx on analytics_internal.engine_evidence(metal_id,approved_at desc);
do $$ declare t text; begin foreach t in array array['engine_source_rights','engine_evidence'] loop
 execute format('alter table analytics_internal.%I enable row level security',t);
 execute format('revoke all on analytics_internal.%I from public,anon,authenticated',t);
 execute format('grant all on analytics_internal.%I to service_role',t);
 execute format('create policy service_only on analytics_internal.%I for all to service_role using(true) with check(true)',t);
end loop; end $$;

create table public.market_engine_signals (
 id text primary key, source_id text not null references public.data_sources(id),
 metal_id text not null references public.active_metals(metal_id), kind text not null check(kind in('provider_reference','futures_positioning')),
 value numeric not null check(value>=0 and value<'Infinity'::numeric),unit text not null,
 observed_at timestamptz,source_updated_at timestamptz,received_at timestamptz not null default now(),
 source_url text not null check(source_url like 'https://%'),details jsonb not null,
 check(jsonb_typeof(details)='object')
);
create index market_engine_signals_source_idx on public.market_engine_signals(source_id,received_at desc);
create index market_engine_signals_metal_idx on public.market_engine_signals(metal_id,received_at desc);
create table public.market_engine_reports (
 id uuid primary key default gen_random_uuid(), input_hash text not null unique check(input_hash~'^[a-f0-9]{64}$'),
 generated_at timestamptz not null default now(),report jsonb not null,
 calculated_metals integer not null check(calculated_metals between 0 and 13),
 check((jsonb_typeof(report)='object' and report->>'method'='ALFA-MA-2' and (report->>'budgetUsd')::numeric=0) is true)
);
create index market_engine_reports_time_idx on public.market_engine_reports(generated_at desc);
do $$ declare t text; begin foreach t in array array['market_engine_signals','market_engine_reports'] loop
 execute format('alter table public.%I enable row level security',t);
 execute format('revoke all on public.%I from public,anon,authenticated',t);
 execute format('grant select on public.%I to authenticated',t);
 execute format('grant all on public.%I to service_role',t);
 execute format('create policy owner_read on public.%I for select to authenticated using((select public.has_smm_owner_access()))',t);
 execute format('create policy service_write on public.%I for all to service_role using(true) with check(true)',t);
end loop;end $$;
create table analytics_internal.engine_fetch_state (
 source_id text primary key references public.data_sources(id),min_interval_seconds integer not null check(min_interval_seconds>=3600),
 last_attempt_at timestamptz,last_success_at timestamptz,next_allowed_at timestamptz,error_code text
);
alter table analytics_internal.engine_fetch_state enable row level security;
revoke all on analytics_internal.engine_fetch_state from public,anon,authenticated;
grant all on analytics_internal.engine_fetch_state to service_role;
create policy service_only on analytics_internal.engine_fetch_state for all to service_role using(true) with check(true);

insert into public.data_sources(id,name,url,api_endpoint,market_type,region,quality_score,status,attribution,license,free_tier_limit,independence_id) values
('gold-api-hg','Gold API — HG, справочный сигнал','https://gold-api.com/assets/copper','https://api.gold-api.com/price/HG','exchange','Глобальный',0.5,'pending','Gold API; HG reference only; unit, contract and trade timestamp unconfirmed','https://gold-api.com/terms — commercial API use permitted, live endpoint free, no key. This signal is not a physical price assessment.','Один запрос в час; обновление провайдера не время сделки','gold-api'),
('cftc-cot','CFTC — позиции по фьючерсам меди','https://www.cftc.gov/MarketReports/CommitmentsofTraders/index.htm','https://publicreporting.cftc.gov/resource/72hh-3qpy.json','exchange','США',0.9,'pending','CFTC, Disaggregated Futures Only. Open interest and trader positions in contracts; not physical purchases or transaction prices.','https://www.cftc.gov/WebPolicy/index.htm — US government public reporting; preserve CFTC attribution.','Недельная публикация; проверка не чаще раза в 6 часов','cftc')
on conflict(id) do nothing;
insert into analytics_internal.engine_fetch_state(source_id,min_interval_seconds) values('gold-api-hg',3600),('cftc-cot',21600);

create function public.claim_engine_source(p_source text) returns boolean language plpgsql security invoker set search_path='' as $$
declare claimed text;begin
 update analytics_internal.engine_fetch_state set last_attempt_at=now(),next_allowed_at=now()+make_interval(secs=>min_interval_seconds)
 where source_id=p_source and (next_allowed_at is null or next_allowed_at<=now()) returning source_id into claimed;
 return claimed is not null;
end $$;
create function public.finish_engine_source(p_source text,p_error text,p_retry_seconds integer default 0) returns void language sql security invoker set search_path='' as $$
 update analytics_internal.engine_fetch_state set error_code=p_error,
 last_success_at=case when p_error is null then now() else last_success_at end,
 next_allowed_at=greatest(next_allowed_at,now()+make_interval(secs=>least(greatest(p_retry_seconds,0),604800)))
 where source_id=p_source;
$$;
create function public.market_engine_runtime_inputs() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
 'permissions',coalesce((select jsonb_agg(r.record order by r.source_id) from analytics_internal.engine_source_rights r),'[]'::jsonb),
 'observations',coalesce((select jsonb_agg(r.record order by r.id) from (select id,record from analytics_internal.engine_evidence order by approved_at desc,id limit 5000)r),'[]'::jsonb),
 'context',jsonb_build_object(
 'monthly',coalesce((select jsonb_agg(to_jsonb(r)-'payload_id') from (select * from public.reference_price_observations where period_start>=date_trunc('year',now())::date-interval '2 years' order by period_start desc,retrieved_at desc,id limit 500)r),'[]'::jsonb),
 'trade',coalesce((select jsonb_agg(to_jsonb(r)-'payload_id') from (select * from public.market_statistics where period_year>=extract(year from now())-2 order by metal_id,source_id,metric,country_code,period_year desc limit 5000)r),'[]'::jsonb),
 'fx',coalesce((select jsonb_agg(to_jsonb(r)-'payload_id') from (select * from public.fx_observations where rate_date>=current_date-35 order by rate_date desc,base_currency,quote_currency limit 1000)r),'[]'::jsonb),
 'signals',coalesce((select jsonb_agg(to_jsonb(r)) from (select distinct on(source_id,metal_id,kind) * from public.market_engine_signals order by source_id,metal_id,kind,received_at desc,id desc)r),'[]'::jsonb)),
 'sourceHealth',coalesce((select jsonb_agg(to_jsonb(r)) from analytics_internal.engine_fetch_state r),'[]'::jsonb));
$$;
revoke all on function public.claim_engine_source(text),public.finish_engine_source(text,text,integer),public.market_engine_runtime_inputs() from public,anon,authenticated;
grant execute on function public.claim_engine_source(text),public.finish_engine_source(text,text,integer),public.market_engine_runtime_inputs() to service_role;

alter table analytics_internal.automation_state drop constraint automation_state_job_check;
alter table analytics_internal.automation_state add constraint automation_state_job_check check(job in('collect-fx','collect-quotes','collect-reference-prices','collect-trade','compute-orientations','generate-market-report','collect-price-evidence','generate-market-report-daily','generate-market-report-weekly','collect-market-engine'));
insert into analytics_internal.automation_state(job,enabled,min_interval_seconds) values('collect-market-engine',false,3500);
