-- Append-only, owner-only descriptive range summaries; no historical source database copied.
-- No changes to centers, tax normalization, authentication or existing source/job cooldowns.
create table public.alfa_index_range_summaries(
 id uuid primary key default gen_random_uuid(),
 source_id text not null check(source_id in('specmetal-references','westmetall-tin-history')),
 metal_id text not null,
 profile text not null,
 as_of date not null,
 content_hash text not null check(content_hash ~ '^[a-f0-9]{64}$'),
 record jsonb not null,
 received_at timestamptz not null default now(),
 unique(source_id,metal_id,as_of,content_hash)
);
create index alfa_range_latest on public.alfa_index_range_summaries(metal_id,as_of desc,received_at desc);
alter table public.alfa_index_range_summaries enable row level security;
revoke all on public.alfa_index_range_summaries from public,anon,authenticated;
grant select on public.alfa_index_range_summaries to authenticated;
grant select,insert on public.alfa_index_range_summaries to service_role;
create policy alfa_range_owner_read on public.alfa_index_range_summaries for select to authenticated using((select public.has_smm_owner_access()));
create policy alfa_range_service_read on public.alfa_index_range_summaries for select to service_role using(true);
create policy alfa_range_service_insert on public.alfa_index_range_summaries for insert to service_role with check(true);
create function public.alfa_index_range_save(p_rows jsonb) returns integer language plpgsql set search_path='' as $function$
declare r jsonb;n integer;written integer:=0;h text;expected_profile text;expected_url text;begin
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>6 or octet_length(p_rows::text)>32768 then raise exception 'index_range_invalid_batch';end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  if not (jsonb_typeof(r)='object' and r ?& array['metalId','sourceId','profile','asOf','start','end','count','minimum','maximum','minimumDate','maximumDate','anchorDate','anchorUsdKg','sourceUrl','documentSha256','termsSha256','unit','massBasis','taxStatus','scope']) then raise exception 'index_range_schema';end if;
  if not ((r->>'scope'='owner_private_range_statistics' and r->>'unit'='USD/kg' and r->>'massBasis'='product' and r->>'taxStatus'='unknown' and r->>'documentSha256' ~ '^[a-f0-9]{64}$' and r->>'termsSha256' ~ '^[a-f0-9]{64}$' and r->>'count' ~ '^[0-9]{1,2}$' and (r->>'count')::integer between 2 and 90 and r->>'minimum' ~ '^[0-9]+(\.[0-9]+)?$' and r->>'maximum' ~ '^[0-9]+(\.[0-9]+)?$' and r->>'anchorUsdKg' ~ '^[0-9]+(\.[0-9]+)?$') is true) then raise exception 'index_range_values';end if;
  if not ((jsonb_typeof(r->'count')='number' and jsonb_typeof(r->'minimum')='number' and jsonb_typeof(r->'maximum')='number' and jsonb_typeof(r->'anchorUsdKg')='number' and r->>'asOf' ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' and r->>'start' ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' and r->>'end' ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' and r->>'anchorDate' ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' and r->>'minimumDate' ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' and r->>'maximumDate' ~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$') is true) then raise exception 'index_range_dates_or_types';end if;
  if (r->>'minimum')::numeric<=0 or (r->>'minimum')::numeric>(r->>'anchorUsdKg')::numeric or (r->>'maximum')::numeric<(r->>'anchorUsdKg')::numeric then raise exception 'index_range_bounds';end if;
  if (r->>'asOf')::date>current_date or (r->>'asOf')::date<current_date-7 or (r->>'start')::date<(r->>'asOf')::date-89 or (r->>'end')::date>(r->>'asOf')::date or (r->>'start')::date>(r->>'anchorDate')::date or (r->>'end')::date<(r->>'anchorDate')::date or (r->>'minimumDate')::date not between (r->>'start')::date and (r->>'end')::date or (r->>'maximumDate')::date not between (r->>'start')::date and (r->>'end')::date then raise exception 'index_range_period';end if;
  select p,u into expected_profile,expected_url from (values
   ('tungsten','TUNG:BR','https://specmetal.ru/mirovye-ceny/ceny-na-volframovyj-shtabik'),
   ('molybdenum','MO:RD','https://specmetal.ru/mirovye-ceny/molibden'),
   ('zirconium','ZIRC','https://specmetal.ru/mirovye-ceny/ceny-na-cirkonij-(%E2%89%A599)-(%E2%89%A599)'),
   ('niobium','NB','https://specmetal.ru/mirovye-ceny/ceny-na-niobij'),
   ('tantalum','TA:ING','https://specmetal.ru/mirovye-ceny/ceny-na-tantalovyj-slitok-(%E2%89%A599.95)')
  ) q(m,p,u) where m=r->>'metalId';
  if r->>'sourceId'='specmetal-references' then
   if expected_profile is null or r->>'profile' is distinct from 'specmetal-references:'||expected_profile||':USD_kg:product:tax_unknown:region_undisclosed' or r->>'sourceUrl' is distinct from expected_url then raise exception 'index_range_profile';end if;
  elsif r->>'sourceId'='westmetall-tin-history' then
   if r->>'metalId' is distinct from 'tin' or r->>'profile' is distinct from 'ftj:sn-cash:UK supplier; delivery destination not stated:unknown' or r->>'sourceUrl' is distinct from 'https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Sn_cash' then raise exception 'index_range_profile';end if;
  else raise exception 'index_range_source';end if;
  h:=encode(sha256(convert_to((r-'documentSha256')::text,'UTF8')),'hex');
  insert into public.alfa_index_range_summaries(source_id,metal_id,profile,as_of,content_hash,record) values(r->>'sourceId',r->>'metalId',r->>'profile',(r->>'asOf')::date,h,r) on conflict(source_id,metal_id,as_of,content_hash) do nothing;
  get diagnostics n=row_count;written:=written+n;
 end loop;
 return written;
end $function$;
revoke all on function public.alfa_index_range_save(jsonb) from public,anon,authenticated;
grant execute on function public.alfa_index_range_save(jsonb) to service_role;

CREATE OR REPLACE FUNCTION public.alfa_index_inputs()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET statement_timeout TO '30s'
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
 'producerEvidence',coalesce((select jsonb_agg(jsonb_build_object('record_key',record_key,'metal_ids',metal_ids,'value',value,'period_start',period_start,'source_url',source_url,'record',record) order by record_key) from public.data_center_latest where source_id='vedanta-producers' and kind='commercial_offer' and metric='producer_list_price' and quality_status='accepted' and currency='INR' and unit='INR/ton' and period_start>=current_date-365),'[]'::jsonb),
 'rareReferences',coalesce((select jsonb_agg(d.record order by d.record_key) from public.data_center_latest d join public.data_center_sources s on s.id=d.source_id where s.id='specmetal-references' and s.can_collect and s.rights_status='approved_private_facts' and d.kind='published_assessment' and d.metric='dated_industrial_reference' and d.quality_status='accepted' and d.currency='USD' and d.unit='USD/kg' and d.period_start>=current_date-7),'[]'::jsonb),
 'rangeSummaries',coalesce((select jsonb_agg(x.record order by x.metal_id) from (select distinct on(r.metal_id,r.profile) r.* from public.alfa_index_range_summaries r where r.as_of>=current_date-7 and ((r.source_id='specmetal-references' and exists(select 1 from public.data_center_sources s where s.id=r.source_id and s.can_collect and s.rights_status='approved_private_facts')) or (r.source_id='westmetall-tin-history' and exists(select 1 from analytics_internal.automation_state a where a.job='collect-index-ranges' and a.enabled))) order by r.metal_id,r.profile,r.as_of desc,r.received_at desc)x),'[]'::jsonb),
 'calibration',coalesce((select jsonb_agg(record order by id) from analytics_internal.alfa_index_calibration),'[]'::jsonb)
 ) data)
 select data||jsonb_build_object('inputRevision',encode(sha256(convert_to(data::text,'UTF8')),'hex')) from core;
$function$;
revoke all on function public.alfa_index_inputs() from public,anon,authenticated;
grant execute on function public.alfa_index_inputs() to service_role;


alter table analytics_internal.automation_state drop constraint automation_state_job_check;
alter table analytics_internal.automation_state add constraint automation_state_job_check check(job in('collect-fx','collect-quotes','collect-reference-prices','collect-trade','compute-orientations','generate-market-report','collect-price-evidence','generate-market-report-daily','generate-market-report-weekly','collect-market-engine','collect-data-center','compute-market-index','compute-alfa-index','collect-producer-prices','collect-index-ranges'));
insert into analytics_internal.automation_state(job,enabled,min_interval_seconds) values('collect-index-ranges',false,86400);
-- The release sets expected_revision only after the checked worker and summaries are ready.
notify pgrst,'reload schema';
