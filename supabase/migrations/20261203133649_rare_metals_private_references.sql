-- Five small current numerical references, owner-only. No public prices/auth, applied migrations, quotas or history changed.
-- Public pages/robots and supply terms reviewed; no feed/republication licence claimed.
-- Activation is separate and project-guarded after deploying the checked collector.
alter table public.data_center_sources drop constraint data_center_sources_check;
alter table public.data_center_sources add constraint data_center_sources_check check(not can_collect or rights_status='approved_open' or(id in('foundry-guidance','vedanta-producers','specmetal-references') and rights_status='approved_private_facts'));
CREATE OR REPLACE FUNCTION public.data_center_claim(p_source text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare token uuid;next_at timestamptz;c jsonb;begin
 update analytics_internal.data_center_state st set lease_token=gen_random_uuid(),lease_until=now()+interval '3 minutes',next_allowed_at=now()+make_interval(secs=>s.min_interval_seconds)
 from public.data_center_sources s join public.data_center_health h on h.source_id=s.id
 where st.source_id=p_source and s.id=p_source and s.can_collect and (s.rights_status='approved_open' or (s.id in('foundry-guidance','vedanta-producers','specmetal-references') and s.rights_status='approved_private_facts')) and h.adapter_enabled and h.mode='remote'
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
 if not found or not s.can_collect or not(s.rights_status='approved_open' or (s.id in('foundry-guidance','vedanta-producers','specmetal-references') and s.rights_status='approved_private_facts')) then raise exception 'dc_source_not_approved';end if;
 if p_source='specmetal-references' and (jsonb_array_length(p_records)>5 or octet_length(p_records::text)>32768 or coalesce(octet_length(p_body),0)>16384) then raise exception 'dc_rare_excerpt_limits';end if;
 if jsonb_typeof(p_records) is distinct from 'array' or jsonb_array_length(p_records)>10000 or octet_length(p_records::text)>16777216 then raise exception 'dc_invalid_batch';end if;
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
 if inserted>0 then update public.data_center_health set last_ingested_at=now() where source_id=p_source;end if;
 return inserted;
end $function$;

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
 'producerEvidence',coalesce((select jsonb_agg(jsonb_build_object('record_key',record_key,'metal_ids',metal_ids,'value',value,'period_start',period_start,'source_url',source_url,'record',record) order by record_key) from public.data_center_latest where source_id='vedanta-producers' and kind='commercial_offer' and metric='producer_list_price' and quality_status='accepted' and currency='INR' and unit='INR/ton' and period_start>=current_date-365),'[]'::jsonb),
 'rareReferences',coalesce((select jsonb_agg(d.record order by d.record_key) from public.data_center_latest d join public.data_center_sources s on s.id=d.source_id where s.id='specmetal-references' and s.can_collect and s.rights_status='approved_private_facts' and d.kind='published_assessment' and d.metric='dated_industrial_reference' and d.quality_status='accepted' and d.currency='USD' and d.unit='USD/kg' and d.period_start>=current_date-7),'[]'::jsonb),
 'calibration',coalesce((select jsonb_agg(record order by id) from analytics_internal.alfa_index_calibration),'[]'::jsonb)
 ) data)
 select data||jsonb_build_object('inputRevision',encode(sha256(convert_to(data::text,'UTF8')),'hex')) from core;
$function$;
revoke all on function public.alfa_index_inputs() from public,anon,authenticated;
grant execute on function public.alfa_index_inputs() to service_role;

revoke all on function public.data_center_claim(text),public.data_center_ingest(text,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.data_center_claim(text),public.data_center_ingest(text,jsonb,text,text) to service_role;
insert into public.data_center_sources(id,name,category,home_url,candidate_metals,region,independence_group,rights_status,license_url,allowed_hosts,can_collect,min_interval_seconds,metadata)
values('specmetal-references','СпецМеталлМастер — датированные промышленные ориентиры','publication','https://specmetal.ru/mirovye-ceny/',array['tungsten','molybdenum','zirconium','niobium','tantalum'],'Publisher Russia; price-series region undisclosed','specmetal-undisclosed-upstream','approved_private_facts','https://specmetal.ru/tipovye-usloviya-postavki/',array['specmetal.ru'],false,86400,
'{"sourceMode":"remote","adapterEnabled":false,"publicRedistribution":false,"defaultPricePublication":false,"purpose":"Five dated numerical facts for owner private preliminary research; not a licensed commercial feed or verified global wholesale quote","legalReview":{"date":"2026-12-03","scope":"limited_attributed_private_numerical_research_no_feed_licence","termsSha256":"d26c51db2c5e1aebfdb4085953a81aef15d329c1a9e158bf073e0ef13127c711","basis":"Only selected factual numbers and citation, no articles/full HTML/history mirrored. Public listed routes allowed by robots; public supply terms contain no automated-access prohibition. Copyright notice remains; robots is not a data licence. Explicit public/commercial redistribution permission is absent and is not asserted. Stop on changed terms/robots/denial; never access SMM API, login or archives."},"qualityEvidence":"Public chart USD/kg, explicit purity and current source date cross-checked against the list page; upstream/region/lot/tax undisclosed. One price chain, not independent Argus verification; Mo rod remains rod, Nb/Zr form stays unknown. No range, VAT deduction or oxide-to-metal premium invented."}'::jsonb)
on conflict(id) do nothing;
insert into public.data_center_health(source_id,mode,adapter_enabled) values('specmetal-references','remote',false) on conflict(source_id) do nothing;
insert into analytics_internal.data_center_state(source_id) values('specmetal-references') on conflict(source_id) do nothing;
-- Existing revision-aware dispatcher will catch up once the matching checked Edge Function is active.
update analytics_internal.alfa_index_schedule set expected_revision='2026-12-03.4' where singleton;
