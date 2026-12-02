-- ALFA INDEX: new private reports and their actual calculation history. No existing quote/auth/history writes.
create table public.alfa_index_reports(
 id uuid primary key default gen_random_uuid(),generated_at timestamptz not null default now(),
 calculated_on date not null,input_hash text not null unique check(input_hash~'^[a-f0-9]{64}$'),
 report jsonb not null check(octet_length(report::text)<=2097152),
 check((report->>'method'='ALFA-ME-4.0' and report->>'scope'='owner_experimental' and report->>'publicPriceWrites'='false' and report->>'budgetUsd'='0' and report->>'validatedMetals'='0' and jsonb_typeof(report->'metals')='array' and jsonb_array_length(report->'metals')=13) is true)
);
create index alfa_index_reports_latest_idx on public.alfa_index_reports(generated_at desc);
create table public.alfa_index_history(
 report_id uuid not null references public.alfa_index_reports(id),metal_id text not null references public.metals(id),
 calculated_on date not null,generated_at timestamptz not null,series_key text not null,
 kind text not null check(kind in('commercial_assessment','reference_forecast','insufficient_evidence')),
 usd_kg numeric,low_usd_kg numeric,high_usd_kg numeric,rub_kg numeric,
 model_version text not null,source_as_of date,independent_sources integer not null check(independent_sources>=0),
 tax_status text not null check(tax_status in('unknown','included','excluded','not_applicable')),
 primary key(report_id,metal_id),
 check(((usd_kg is null and low_usd_kg is null and high_usd_kg is null and rub_kg is null and kind='insufficient_evidence') or
 (usd_kg>0 and usd_kg::text not in('NaN','Infinity','-Infinity') and low_usd_kg>0 and low_usd_kg<=usd_kg and high_usd_kg>=usd_kg and high_usd_kg::text not in('NaN','Infinity','-Infinity') and kind<>'insufficient_evidence')) is true),
 check(rub_kg is null or (rub_kg>0 and rub_kg::text not in('NaN','Infinity','-Infinity'))),
 check(kind<>'commercial_assessment' or independent_sources>=3),
 check(kind<>'reference_forecast' or tax_status='unknown')
);
create index alfa_index_history_metal_time_idx on public.alfa_index_history(metal_id,calculated_on desc,generated_at desc);
create table analytics_internal.alfa_index_calibration(id text primary key,record jsonb not null check(jsonb_typeof(record)='object'),reviewed_at timestamptz not null default now());
do $$ declare t text;begin
 foreach t in array array['alfa_index_reports','alfa_index_history'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('grant all on public.%I to service_role',t);
  execute format('create policy alfa_index_owner_read on public.%I for select to authenticated using((select public.has_smm_owner_access()))',t);
  execute format('create policy alfa_index_service on public.%I for all to service_role using(true) with check(true)',t);
 end loop;
end $$;
alter table analytics_internal.alfa_index_calibration enable row level security;
revoke all on analytics_internal.alfa_index_calibration from public,anon,authenticated;
grant all on analytics_internal.alfa_index_calibration to service_role;
create policy alfa_index_calibration_service on analytics_internal.alfa_index_calibration for all to service_role using(true) with check(true);

create function public.alfa_index_inputs() returns jsonb language sql stable security invoker set search_path='' as $$
 with core as(select jsonb_build_object(
 'market',public.market3_inputs(),
 'daily',coalesce((select jsonb_agg(to_jsonb(d) order by metal_id,observed_on) from (select metal_id,observed_on,usd_per_kg,source_url,source_id,record_key from public.market3_daily_references where observed_on>=current_date-180)d),'[]'::jsonb),
 'contracts',coalesce((select jsonb_agg(jsonb_build_object('record_key',record_key,'metal_ids',metal_ids,'value',value,'unit',unit,'currency',currency,'period_start',period_start,'source_url',source_url,'record',jsonb_build_object('quantityKg',record->'quantityKg','normalization',record->'normalization','specification',record->'specification')) order by record_key) from public.data_center_latest where source_id='prozorro' and metric='contract_unit_price_net' and kind='signed_contract' and quality_status='accepted' and period_start>=current_date-730),'[]'::jsonb),
 'history',coalesce((select jsonb_agg(to_jsonb(h) order by metal_id,calculated_on) from (select distinct on(metal_id,calculated_on) metal_id,calculated_on,generated_at,series_key,kind,usd_kg,low_usd_kg,high_usd_kg,rub_kg,model_version from public.alfa_index_history where calculated_on>=(now() at time zone 'Europe/Moscow')::date-400 and calculated_on<(now() at time zone 'Europe/Moscow')::date order by metal_id,calculated_on,generated_at desc)h),'[]'::jsonb),
 'rubFx',(select jsonb_build_object('date',rate_date::date,'rate',rate,'sourceUrl',source_url,'origin',origin) from public.fx_observations where base_currency='USD' and quote_currency='RUB' and rate_date::date<=(now() at time zone 'Europe/Moscow')::date order by rate_date desc,source_id limit 1),
 'calibration',coalesce((select jsonb_agg(record order by id) from analytics_internal.alfa_index_calibration),'[]'::jsonb)
 ) data)
 select data||jsonb_build_object('inputRevision',encode(sha256(convert_to(data::text,'UTF8')),'hex')) from core;
$$;
revoke all on function public.alfa_index_inputs() from public,anon,authenticated;
grant execute on function public.alfa_index_inputs() to service_role;

create function public.alfa_index_save(p_hash text,p_report jsonb) returns integer language plpgsql security invoker set search_path='' as $$
declare saved uuid;m jsonb;begin
 if jsonb_typeof(p_report->'metals') is distinct from 'array' or jsonb_array_length(p_report->'metals')<>13 then raise exception 'index4_invalid_materials';end if;
 if (select count(distinct value->>'metalId') from jsonb_array_elements(p_report->'metals'))<>13 then raise exception 'index4_duplicate_materials';end if;
 for m in select value from jsonb_array_elements(p_report->'metals') loop
  if (m->>'eligiblePublic'='false' and m->>'commercialValidated'='false') is distinct from true then raise exception 'index4_publication_not_approved';end if;
 end loop;
 insert into public.alfa_index_reports(calculated_on,input_hash,report) values((p_report->>'observedOn')::date,p_hash,p_report) on conflict(input_hash) do nothing returning id into saved;
 if saved is null then return 0;end if;
 insert into public.alfa_index_history(report_id,metal_id,calculated_on,generated_at,series_key,kind,usd_kg,low_usd_kg,high_usd_kg,rub_kg,model_version,source_as_of,independent_sources,tax_status)
 select saved,p.value->>'metalId',(p_report->>'observedOn')::date,(p_report->>'generatedAt')::timestamptz,p.value->>'seriesKey',p.value->>'kind',
 (p.value->>'usdKg')::numeric,(p.value->>'minimum')::numeric,(p.value->>'maximum')::numeric,(p.value->>'rubKg')::numeric,p_report->>'revision',(p.value->>'sourceAsOf')::date,(p.value->>'independentSources')::integer,p.value->>'taxStatus'
 from jsonb_array_elements(p_report->'metals') as p(value);
 return 1;
end $$;
revoke all on function public.alfa_index_save(text,jsonb) from public,anon,authenticated;
grant execute on function public.alfa_index_save(text,jsonb) to service_role;

alter table analytics_internal.automation_state drop constraint automation_state_job_check;
alter table analytics_internal.automation_state add constraint automation_state_job_check check(job in('collect-fx','collect-quotes','collect-reference-prices','collect-trade','compute-orientations','generate-market-report','collect-price-evidence','generate-market-report-daily','generate-market-report-weekly','collect-market-engine','collect-data-center','compute-market-index','compute-alfa-index'));
insert into analytics_internal.automation_state(job,enabled,min_interval_seconds) values('compute-alfa-index',false,82800);
