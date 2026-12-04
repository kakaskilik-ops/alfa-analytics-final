-- Additional private numerical references and producer statistics, append-only.
-- No public quotations, owner authentication, existing cooldowns or applied migrations are rewritten.
-- New adapters remain disabled until checked deployment and project-guarded activation.
-- Monotonic input versions close transactions that overlap the calculation snapshot.
alter table analytics_internal.alfa_index_schedule add column input_changed_at timestamptz;
alter table analytics_internal.alfa_index_schedule add column input_change_id bigint not null default 0 check(input_change_id>=0);
alter table public.data_center_sources drop constraint data_center_sources_check;
alter table public.data_center_sources add constraint data_center_sources_check check(not can_collect or rights_status='approved_open' or(id in('foundry-guidance','vedanta-producers','specmetal-references','westmetall-cash','specmetal-references-extended','fcx-sec-realizations') and rights_status='approved_private_facts'));

CREATE OR REPLACE FUNCTION public.data_center_claim(p_source text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare token uuid;next_at timestamptz;c jsonb;begin
 update analytics_internal.data_center_state st set lease_token=gen_random_uuid(),lease_until=now()+interval '3 minutes',next_allowed_at=now()+make_interval(secs=>s.min_interval_seconds)
 from public.data_center_sources s join public.data_center_health h on h.source_id=s.id
 where st.source_id=p_source and s.id=p_source and s.can_collect and (s.rights_status='approved_open' or (s.id in('foundry-guidance','vedanta-producers','specmetal-references','westmetall-cash','specmetal-references-extended','fcx-sec-realizations') and s.rights_status='approved_private_facts')) and h.adapter_enabled and h.mode='remote'
 and(st.lease_until is null or st.lease_until<now()) and(st.next_allowed_at is null or st.next_allowed_at<=now())
 returning st.lease_token,st.cursor,st.next_allowed_at into token,c,next_at;
 if token is null then return null;end if;
 update public.data_center_health set last_attempt_at=now(),next_allowed_at=next_at where source_id=p_source;
 return jsonb_build_object('token',token,'cursor',c);
end $function$;
CREATE OR REPLACE FUNCTION public.data_center_ingest(p_source text, p_records jsonb, p_url text DEFAULT NULL::text, p_body text DEFAULT NULL::text)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare s public.data_center_sources;r jsonb;h text;pid uuid;inserted integer:=0;n integer;used bigint;host text;rows_before integer;begin
 select * into s from public.data_center_sources where id=p_source;
 if not found or not s.can_collect or not(s.rights_status='approved_open' or (s.id in('foundry-guidance','vedanta-producers','specmetal-references','westmetall-cash','specmetal-references-extended','fcx-sec-realizations') and s.rights_status='approved_private_facts')) then raise exception 'dc_source_not_approved';end if;
 if jsonb_typeof(p_records) is distinct from 'array' or jsonb_array_length(p_records)>10000 or octet_length(p_records::text)>16777216 then raise exception 'dc_invalid_batch';end if;
 if p_source='specmetal-references' and (jsonb_array_length(p_records)>5 or octet_length(p_records::text)>32768 or coalesce(octet_length(p_body),0)>16384) then raise exception 'dc_rare_excerpt_limits';end if;
 if p_source in('westmetall-cash','specmetal-references-extended','fcx-sec-realizations') and (jsonb_array_length(p_records)>case when p_source='westmetall-cash' then 1 else 2 end or octet_length(p_records::text)>32768 or coalesce(octet_length(p_body),0)>16384) then raise exception 'dc_global_excerpt_limits';end if;
 perform 1 from analytics_internal.data_center_storage where singleton for update;
 select count(*) into rows_before from public.data_center_observations;
 if rows_before>=50000 then raise exception 'dc_history_capacity_review';end if;
 if p_body is not null then
  if octet_length(p_body)>2097152 or p_url is null then raise exception 'dc_payload_too_large';end if;
  host:=substring(p_url from '^https://([^/:?#]+)(?:/|$|\?)');
  if host is null or not(host=any(s.allowed_hosts)) then raise exception 'dc_source_host_rejected';end if;
  h:=encode(sha256(convert_to(p_body,'UTF8')),'hex');
  select id into pid from analytics_internal.data_center_payloads where source_id=p_source and content_hash=h;
  if pid is null then
   update analytics_internal.data_center_storage set used_bytes=used_bytes+octet_length(p_body) where singleton and used_bytes+octet_length(p_body)<=67108864 returning used_bytes into used;
   if not found then raise exception 'dc_raw_capacity_review';end if;
   insert into analytics_internal.data_center_payloads(source_id,source_url,content_hash,body) values(p_source,p_url,h,p_body) returning id into pid;
  end if;
 end if;
 for r in select value from jsonb_array_elements(p_records) loop
  if jsonb_typeof(r)<>'object' or(r->>'isPriceInput'='false') is distinct from true or length(coalesce(r->>'recordKey','')) not between 1 and 1000 then raise exception 'dc_invalid_record';end if;
  if p_source='specmetal-references' and not((r->>'kind'='published_assessment' and r->>'metric'='dated_industrial_reference' and r->>'currency'='USD' and r->>'unit'='USD/kg' and r->'specification'->>'taxStatus'='unknown' and r->'specification'->>'massBasis'='product' and r->'provenance'->>'rightsScope'='limited_attributed_private_numerical_research_no_feed_licence' and r->'provenance'->>'publicRedistribution'='false' and (r->>'value')::numeric>0 and (r->>'value')::numeric::text not in('NaN','Infinity','-Infinity')) is true) then raise exception 'dc_rare_record_rejected';end if;
  if p_source='westmetall-cash' and not((
   r->>'sourceId'='westmetall-cash' and r->'metalIds'='["tin"]'::jsonb and r->>'recordKey'='LME_Sn_cash:'||(r->>'periodStart') and r->>'kind'='statistical_indicator' and r->>'metric'='dated_cash_reference' and r->>'currency'='USD' and r->>'unit'='USD/ton' and r->>'datePrecision'='day' and r->>'periodStart'=r->>'periodEnd'
   and r->>'sourceUrl'='https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Sn_cash'
   and r->'specification'->>'profile'='westmetall:tin:lme_cash:USD_kg:product:tax_unknown' and r->'specification'->>'marketBasis'='exchange_cash' and r->'specification'->>'contract'='LME Tin Cash-Settlement' and r->'specification'->>'grade'='not_disclosed' and r->'specification'->>'form'='cash_settlement_reference' and r->'specification'->>'taxStatus'='unknown' and r->'specification'->>'massBasis'='product'
   and r->'provenance'->>'upstream'='LME' and r->'provenance'->>'independenceGroup'='lme_official_cash_tin' and r->'provenance'->>'rightsScope'='limited_attributed_private_numerical_research_no_feed_licence' and r->'provenance'->>'publicRedistribution'='false' and r->'provenance'->>'overviewReconciled'='true' and r->'provenance'->>'licenseUrl'='https://www.westmetall.com/en/impressum.html' and r->'provenance'->>'documentSha256' ~ '^[a-f0-9]{64}$' and r->'provenance'->>'termsSha256'='0478ccaa0298402393f697bcc9ce3aa441f4d7a32a38fe9393f3331c0aa908ea'
   and jsonb_typeof(r->'value')='number' and (r->>'value')::numeric>0 and (r->>'value')::numeric::text not in('NaN','Infinity','-Infinity') and r->'provenance'->'normalization'->>'method'='metric_tonne_to_kg' and (r->'provenance'->'normalization'->>'factor')::numeric=0.001 and (r->'provenance'->'normalization'->>'usdPerKg')::numeric=(r->>'value')::numeric/1000
  ) is true) then raise exception 'dc_global_cash_record_rejected';end if;
  if p_source='specmetal-references-extended' and not((
   r->>'kind'='published_assessment' and r->>'metric'='dated_extended_industrial_reference' and r->>'currency'='USD' and r->>'unit'='USD/t' and r->>'datePrecision'='day' and r->>'periodStart'=r->>'periodEnd' and r->'specification'->>'taxStatus'='unknown' and r->'specification'->>'massBasis'='product'
   and ((r->'metalIds'='["chromium"]'::jsonb and r->>'recordKey'='CR:'||(r->>'periodStart') and r->>'sourceUrl'='https://specmetal.ru/mirovye-ceny/cena-na-hrom' and r->'specification'->>'code'='CR' and r->'specification'->>'grade'='Cr≥99%' and r->'specification'->>'form'='форма не раскрыта') or (r->'metalIds'='["cobalt"]'::jsonb and r->>'recordKey'='LME Cobalt:'||(r->>'periodStart') and r->>'sourceUrl'='https://specmetal.ru/mirovye-ceny/lme-kobalt' and r->'specification'->>'code'='LME Cobalt' and (r->'specification'->'grade')='null'::jsonb and r->'quality'->>'status'='quarantined'))
   and r->'provenance'->>'sourceId'='specmetal-references-extended' and r->'provenance'->>'upstream'='not_disclosed' and r->'provenance'->>'independenceGroup'='specmetal-undisclosed-upstream' and r->'provenance'->>'rightsScope'='limited_attributed_private_numerical_research_no_feed_licence' and r->'provenance'->>'publicRedistribution'='false' and r->'provenance'->>'catalogReconciled'='true' and r->'provenance'->>'licenseUrl'='https://specmetal.ru/tipovye-usloviya-postavki/' and r->'provenance'->>'factSha256' ~ '^[a-f0-9]{64}$' and r->'provenance'->>'termsSha256'='d26c51db2c5e1aebfdb4085953a81aef15d329c1a9e158bf073e0ef13127c711'
   and jsonb_typeof(r->'value')='number' and (r->>'value')::numeric>0 and (r->>'value')::numeric::text not in('NaN','Infinity','-Infinity') and r->'provenance'->'normalization'->>'method'='published_tonne_to_kg_only_no_tax_adjustment' and (r->'provenance'->'normalization'->>'factor')::numeric=0.001 and (r->'provenance'->'normalization'->>'originalValue')::numeric=(r->>'value')::numeric and r->'provenance'->'normalization'->>'originalUnit'='USD/t' and r->'provenance'->'normalization'->>'unit'='USD/kg' and (r->'provenance'->'normalization'->>'value')::numeric=(r->>'value')::numeric/1000
  ) is true) then raise exception 'dc_global_rare_record_rejected';end if;
  if p_source='fcx-sec-realizations' and not((
   r->>'kind'='statistical_indicator' and r->>'metric'='producer_realized_unit_revenue' and r->>'currency'='USD' and r->>'datePrecision'='period' and r->>'periodStart'='2026-07-01' and r->>'periodEnd'='2026-09-30' and r->>'sourceUrl'='https://www.sec.gov/Archives/edgar/data/831259/000083125926000045/a3q2026exhibit991.htm'
   and ((r->'metalIds'='["molybdenum"]'::jsonb and r->>'unit'='USD/lb contained Mo' and r->>'recordKey'='fcx:2026Q3:molybdenum:realized') or (r->'metalIds'='["copper"]'::jsonb and r->>'unit'='USD/lb contained Cu' and r->>'recordKey'='fcx:2026Q3:copper:realized'))
   and r->'specification'->>'productForm'='consolidated_product_mix_not_pure_metal_quote' and r->'specification'->>'basis'='recoverable_contained_metal' and r->'specification'->>'periodAggregation'='three_month_average_realized_price' and r->'specification'->>'taxStatus'='unknown' and r->'specification'->>'forecast'='false' and r->'specification'->>'directMetalConversionAllowed'='false' and (r->'specification'->>'salesRecoverableLb')::numeric>0
   and r->'provenance'->>'publisher'='Freeport-McMoRan' and r->'provenance'->>'independentChain'='freeport-mcmoran' and r->'provenance'->>'regulatoryRepository'='SEC EDGAR Exhibit 99.1' and r->'provenance'->>'rightsScope'='owner_private_regulatory_numerical_statistics' and r->'provenance'->>'isCurrentQuote'='false' and r->'provenance'->>'admitAsPhysicalPrice'='false' and r->'provenance'->>'documentSha256' ~ '^[a-f0-9]{64}$' and r->'provenance'->>'publicationDate'='2026-10-27' and r->'provenance'->>'robotsUrl'='https://www.sec.gov/robots.txt' and r->'provenance'->>'fairAccessUrl'='https://www.sec.gov/about/developer-resources'
   and jsonb_typeof(r->'value')='number' and (r->>'value')::numeric>0 and (r->>'value')::numeric::text not in('NaN','Infinity','-Infinity')
  ) is true) then raise exception 'dc_global_producer_record_rejected';end if;
  host:=substring(r->>'sourceUrl' from '^https://([^/:?#]+)(?:/|$|\?)');
  if host is null or not(host=any(s.allowed_hosts)) then raise exception 'dc_source_host_rejected';end if;
  if r->>'sourceUpdatedAt' is not null and (r->>'sourceUpdatedAt')::timestamptz>now()+interval '2 minutes' then raise exception 'dc_future_source_time';end if;
  if r->>'kind'<>'forecast' and coalesce(r->>'periodEnd',r->>'periodStart') is not null and coalesce(r->>'periodEnd',r->>'periodStart')::date>current_date then raise exception 'dc_future_observation';end if;
  h:=encode(sha256(convert_to((r-'originalReceivedAt'-'existingRef')::text,'UTF8')),'hex');
  insert into public.data_center_observations(source_id,record_key,content_hash,kind,metal_ids,metric,value,unit,currency,period_start,period_end,date_precision,source_updated_at,source_url,original_received_at,quality_status,record,payload_id,existing_ref)
  values(p_source,r->>'recordKey',h,r->>'kind',array(select jsonb_array_elements_text(r->'metalIds')),r->>'metric',nullif(r->>'value','')::numeric,r->>'unit',r->>'currency',nullif(r->>'periodStart','')::date,nullif(r->>'periodEnd','')::date,r->>'datePrecision',nullif(r->>'sourceUpdatedAt','')::timestamptz,r->>'sourceUrl',nullif(r->>'originalReceivedAt','')::timestamptz,r->'quality'->>'status',r,pid,r->'existingRef')
  on conflict(source_id,record_key,content_hash) do nothing;
  get diagnostics n=row_count;inserted:=inserted+n;
  if rows_before+inserted>50000 then raise exception 'dc_history_capacity_review';end if;
 end loop;
 if inserted>0 then
  update public.data_center_health set last_ingested_at=now() where source_id=p_source;
  -- Once per atomic batch, not once per historical row. No unchanged semantic records mark the input dirty.
  if p_source in('bcrp','foundry-guidance','imf-pcps','nbs-circulation','prozorro','specmetal-references','vedanta-producers','westmetall-cash','specmetal-references-extended','fcx-sec-realizations') or exists(select 1 from jsonb_array_elements(p_records) e where e->>'kind'='statistical_indicator' and e->'quality'->>'status'='accepted' and e->>'metric' in('import_mass','export_mass','production_quantity','shipment_quantity','closing_inventory')) then
   update analytics_internal.alfa_index_schedule set input_changed_at=clock_timestamp(),input_change_id=input_change_id+1 where singleton;
  end if;
 end if;
 return inserted;
end $function$;

-- Register exact reviewed channels, not a licence for scraping a publisher's full database.
insert into public.data_center_sources(id,name,category,home_url,candidate_metals,region,independence_group,rights_status,license_url,allowed_hosts,can_collect,min_interval_seconds,metadata)
values
 ('westmetall-cash','Westmetall — dated LME tin cash numerical reference','exchange','https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Sn_cash',array['tin'],'LME international reference; publisher Germany; physical delivery undisclosed','lme_official_cash_tin','approved_private_facts','https://www.westmetall.com/en/impressum.html',array['www.westmetall.com'],false,86400,'{"sourceMode":"existing_pipeline","adapterEnabled":false,"publicRedistribution":false,"defaultPricePublication":false,"purpose":"One dated tin cash factual value and bounded descriptive history summary for private research; not a current physical spot trade or licensed public feed","legalReview":{"date":"2026-12-03","scope":"limited_attributed_private_numerical_research_no_feed_licence","termsSha256":"0478ccaa0298402393f697bcc9ce3aa441f4d7a32a38fe9393f3331c0aa908ea","conditions":"Public listed route and robots reviewed. Only attributed numerical facts and summary, no full history mirror or public redistribution. Stop on changed terms, denial or robots; no commercial feed licence asserted."},"qualityEvidence":"Same-date cash settlement and overview reconcile in raw USD/metric tonne. Tax, physical grade, lot and delivery are not disclosed; no guessed VAT or premium."}'::jsonb),
 ('specmetal-references-extended','СпецМеталлМастер — дополнительные ориентиры Cr/Co','publication','https://specmetal.ru/mirovye-ceny/',array['chromium','cobalt'],'Publisher Russia; price-series region undisclosed','specmetal-undisclosed-upstream','approved_private_facts','https://specmetal.ru/tipovye-usloviya-postavki/',array['specmetal.ru'],false,86400,'{"sourceMode":"remote","adapterEnabled":false,"publicRedistribution":false,"defaultPricePublication":false,"purpose":"Two limited dated numerical facts in original USD/t; chromium preliminary only; cobalt is quarantined pending independent same-date/specification corroboration","legalReview":{"date":"2026-12-03","scope":"limited_attributed_private_numerical_research_no_feed_licence","termsSha256":"d26c51db2c5e1aebfdb4085953a81aef15d329c1a9e158bf073e0ef13127c711","conditions":"Same private factual scope as existing approved reference source; no automated-access prohibition in reviewed public supply terms, robots allowed routes, not a public/commercial feed licence. No full chart/history copied; fail closed if terms/robots/format change."},"qualityEvidence":"Exact chart title, grade/code and raw USD/t unit cross-checked against catalogue. Upstream/region/lot/tax unknown. Same source chain as existing rare references, not extra independent verification."}'::jsonb),
 ('fcx-sec-realizations','Freeport-McMoRan — SEC EDGAR quarterly realized sales statistics','producer','https://www.sec.gov/Archives/edgar/data/831259/000083125926000045/a3q2026exhibit991.htm',array['copper','molybdenum'],'FCX consolidated operations; mixed commercial destinations','freeport-mcmoran','approved_private_facts','https://www.sec.gov/about/developer-resources',array['www.sec.gov'],false,86400,'{"sourceMode":"remote","adapterEnabled":false,"publicRedistribution":false,"defaultPricePublication":false,"purpose":"Historical three-month realized revenue per recoverable pound from a public regulatory filing, never a current pure-metal price","legalReview":{"date":"2026-12-03","scope":"owner_private_regulatory_numerical_statistics","conditions":"Public SEC EDGAR Archives route, robots Allow and SEC identifying User-Agent/fair-access policy. At most one fetch/day with conditional request. Only two attributed numerical facts and hashes stored; no FCX website scraping or full filing mirroring."},"qualityEvidence":"Reviewed Q3 2026 consolidated sales table; actual realized sales and recoverable volumes. Product mix, tax and delivery are not comparable to pure metal; direct physical conversion disabled."}'::jsonb)
on conflict(id) do nothing;
insert into public.data_center_health(source_id,mode,adapter_enabled) select id,case when id='westmetall-cash' then 'existing_pipeline' else 'remote' end,false from public.data_center_sources where id in('westmetall-cash','specmetal-references-extended','fcx-sec-realizations') on conflict(source_id) do nothing;
insert into analytics_internal.data_center_state(source_id) select id from public.data_center_sources where id in('westmetall-cash','specmetal-references-extended','fcx-sec-realizations') on conflict(source_id) do nothing;

alter table public.alfa_index_range_summaries drop constraint alfa_index_range_summaries_source_id_check;
alter table public.alfa_index_range_summaries add constraint alfa_index_range_summaries_source_id_check check(source_id in('specmetal-references','specmetal-references-extended','westmetall-tin-history'));

create or replace function public.alfa_index_range_save(p_rows jsonb) returns integer language plpgsql set search_path='' as $function$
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
  elsif r->>'sourceId'='specmetal-references-extended' then
   if r->>'metalId' is distinct from 'chromium' or r->>'profile' is distinct from 'specmetal-references:CR:USD_kg:product:tax_unknown:region_undisclosed' or r->>'sourceUrl' is distinct from 'https://specmetal.ru/mirovye-ceny/cena-na-hrom' or r->>'termsSha256' is distinct from 'd26c51db2c5e1aebfdb4085953a81aef15d329c1a9e158bf073e0ef13127c711' then raise exception 'index_range_profile';end if;
  elsif r->>'sourceId'='westmetall-tin-history' then
   if r->>'metalId' is distinct from 'tin' or coalesce(r->>'profile','') not in('ftj:sn-cash:UK supplier; delivery destination not stated:unknown','westmetall:tin:lme_cash:USD_kg:product:tax_unknown') or r->>'sourceUrl' is distinct from 'https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Sn_cash' then raise exception 'index_range_profile';end if;
   if r->>'profile'='westmetall:tin:lme_cash:USD_kg:product:tax_unknown' and r->>'termsSha256' is distinct from '0478ccaa0298402393f697bcc9ce3aa441f4d7a32a38fe9393f3331c0aa908ea' then raise exception 'index_range_profile';end if;
  else raise exception 'index_range_source';end if;
  h:=encode(sha256(convert_to((r-'documentSha256')::text,'UTF8')),'hex');
  insert into public.alfa_index_range_summaries(source_id,metal_id,profile,as_of,content_hash,record) values(r->>'sourceId',r->>'metalId',r->>'profile',(r->>'asOf')::date,h,r) on conflict(source_id,metal_id,as_of,content_hash) do nothing;
  get diagnostics n=row_count;written:=written+n;
 end loop;
 return written;
end $function$;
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
 'rangeSummaries',coalesce((select jsonb_agg(x.record order by x.metal_id) from (select distinct on(r.metal_id,r.profile) r.* from public.alfa_index_range_summaries r where r.as_of>=current_date-7 and ((r.source_id in('specmetal-references','specmetal-references-extended') and exists(select 1 from public.data_center_sources s where s.id=r.source_id and s.can_collect and s.rights_status='approved_private_facts')) or (r.source_id='westmetall-tin-history' and exists(select 1 from analytics_internal.automation_state a where a.job='collect-index-ranges' and a.enabled))) order by r.metal_id,r.profile,r.as_of desc,r.received_at desc)x),'[]'::jsonb),
 'currentReferences',coalesce((select jsonb_agg(d.record order by d.record_key) from public.data_center_latest d join public.data_center_sources s on s.id=d.source_id where s.id='westmetall-cash' and s.can_collect and s.rights_status='approved_private_facts' and d.kind='statistical_indicator' and d.metric='dated_cash_reference' and d.quality_status='accepted' and d.currency='USD' and d.unit='USD/ton' and d.period_start>=current_date-7),'[]'::jsonb),
 'extendedRareReferences',coalesce((select jsonb_agg(d.record order by d.record_key) from public.data_center_latest d join public.data_center_sources s on s.id=d.source_id where s.id='specmetal-references-extended' and s.can_collect and s.rights_status='approved_private_facts' and d.metal_ids=array['chromium']::text[] and d.kind='published_assessment' and d.metric='dated_extended_industrial_reference' and d.quality_status='accepted' and d.currency='USD' and d.unit='USD/t' and d.period_start>=current_date-7),'[]'::jsonb),
 'globalProducerEvidence',coalesce((select jsonb_agg(d.record order by d.record_key) from public.data_center_latest d join public.data_center_sources s on s.id=d.source_id where s.id='fcx-sec-realizations' and s.can_collect and s.rights_status='approved_private_facts' and d.kind='statistical_indicator' and d.metric='producer_realized_unit_revenue' and d.quality_status='accepted' and d.currency='USD' and d.period_end>=current_date-400),'[]'::jsonb),
 'calibration',coalesce((select jsonb_agg(record order by id) from analytics_internal.alfa_index_calibration),'[]'::jsonb)
 ) data)
 select data||jsonb_build_object('inputSnapshotAt',statement_timestamp(),'inputSnapshotChangeId',(select input_change_id from analytics_internal.alfa_index_schedule where singleton),'inputRevision',encode(sha256(convert_to(data::text,'UTF8')),'hex')) from core;
$function$;

-- Dedicated quarterly-statistics worker; disabled by default, no old source/job lease is reset.
alter table analytics_internal.automation_state drop constraint automation_state_job_check;
alter table analytics_internal.automation_state add constraint automation_state_job_check check(job in('collect-fx','collect-quotes','collect-reference-prices','collect-trade','compute-orientations','generate-market-report','collect-price-evidence','generate-market-report-daily','generate-market-report-weekly','collect-market-engine','collect-data-center','compute-market-index','compute-alfa-index','collect-producer-prices','collect-index-ranges','collect-global-producer-evidence'));
insert into analytics_internal.automation_state(job,enabled,min_interval_seconds) values('collect-global-producer-evidence',false,86400) on conflict(job) do nothing;
revoke all on function public.data_center_claim(text),public.data_center_ingest(text,jsonb,text,text),public.alfa_index_range_save(jsonb),public.alfa_index_inputs() from public,anon,authenticated;
grant execute on function public.data_center_claim(text),public.data_center_ingest(text,jsonb,text,text),public.alfa_index_range_save(jsonb),public.alfa_index_inputs() to service_role;

-- USD/RUB changes affect the displayed conversion, but do not alter any source price or tax basis.
create function analytics_internal.alfa_index_fx_input_changed() returns trigger language plpgsql security invoker set search_path='' as $$
begin
 if (new.base_currency='USD' and new.quote_currency='RUB') or (TG_OP='UPDATE' and old.base_currency='USD' and old.quote_currency='RUB') then
  if TG_OP='INSERT' or (old.rate,old.rate_date,old.base_currency,old.quote_currency) is distinct from (new.rate,new.rate_date,new.base_currency,new.quote_currency) then
   update analytics_internal.alfa_index_schedule set input_changed_at=clock_timestamp(),input_change_id=input_change_id+1 where singleton;
  end if;
 end if;
 return new;
end $$;
revoke all on function analytics_internal.alfa_index_fx_input_changed() from public,anon,authenticated;
grant execute on function analytics_internal.alfa_index_fx_input_changed() to service_role;
create trigger alfa_index_fx_input_dirty after insert or update of rate,rate_date,base_currency,quote_currency on public.fx_observations for each row execute function analytics_internal.alfa_index_fx_input_changed();

create or replace function analytics_internal.dispatch_alfa_index() returns jsonb language plpgsql security invoker set search_path='' as $$
declare cfg analytics_internal.alfa_index_schedule; st analytics_internal.automation_state; latest text; due timestamptz; base text; request_id bigint; local_day date; revision_ready boolean:=false; latest_report jsonb; snapshot_id bigint; latest_run_snapshot_id bigint;
begin
 select * into cfg from analytics_internal.alfa_index_schedule where singleton for update;
 if cfg.expected_revision is null then return jsonb_build_object('queued',false,'reason','configuration_missing');end if;
 select * into st from analytics_internal.automation_state where job='compute-alfa-index';
 if not found or not st.enabled then return jsonb_build_object('queued',false,'reason','disabled');end if;
 local_day:=(now() at time zone 'Europe/Moscow')::date;
 due:=(local_day+time '21:50') at time zone 'Europe/Moscow';
 if due>now() then due:=due-interval '1 day';end if;
 select report into latest_report from public.alfa_index_reports order by generated_at desc limit 1;
 latest:=latest_report->>'revision';
 -- A cached success may acknowledge an unchanged input hash without rewriting a historical report.
 if latest_report->>'inputSnapshotChangeId' ~ '^[0-9]{1,18}$' then snapshot_id:=(latest_report->>'inputSnapshotChangeId')::bigint;end if;
 select max((details->>'inputSnapshotChangeId')::bigint) into latest_run_snapshot_id from public.automation_runs where job='compute-alfa-index' and status='success' and finished_at>=due and details->>'revision'=latest and details->>'inputSnapshotChangeId' ~ '^[0-9]{1,18}$';
 snapshot_id:=greatest(snapshot_id,latest_run_snapshot_id);
 if latest ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}\.[1-9][0-9]*$' then
  revision_ready:=(substring(latest from 1 for 10)::date,split_part(latest,'.',2)::integer)>=(substring(cfg.expected_revision from 1 for 10)::date,split_part(cfg.expected_revision,'.',2)::integer);
 end if;
 if revision_ready and (cfg.input_change_id=0 or snapshot_id>=cfg.input_change_id) and exists(select 1 from public.automation_runs where job='compute-alfa-index' and status='success' and finished_at>=due and details->>'revision'=latest) then return jsonb_build_object('queued',false,'reason','current','dueAt',due);end if;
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
 'schedule',(select jsonb_build_object('expectedRevision',expected_revision,'lastDispatchedAt',last_dispatched_at,'lastRequestId',last_request_id,'lastDueAt',last_due_at,'inputChangedAt',input_changed_at,'inputChangeId',input_change_id) from analytics_internal.alfa_index_schedule where singleton),
 'runs',coalesce((select jsonb_agg(x order by started_at desc) from(select started_at,finished_at,status,rows_written,error_code,details from public.automation_runs where job='compute-alfa-index' order by started_at desc limit 8)x),'[]'::jsonb),
 'latestReport',(select jsonb_build_object('savedAt',generated_at,'calculatedAt',report->>'generatedAt','revision',report->>'revision','inputSnapshotAt',report->>'inputSnapshotAt','inputSnapshotChangeId',report->'inputSnapshotChangeId','calculatedMetals',report->'experimentalMetals') from public.alfa_index_reports order by generated_at desc limit 1));
$$;
revoke all on function public.alfa_index_automation_status() from public,anon,authenticated;
grant execute on function public.alfa_index_automation_status() to service_role;
notify pgrst,'reload schema';
