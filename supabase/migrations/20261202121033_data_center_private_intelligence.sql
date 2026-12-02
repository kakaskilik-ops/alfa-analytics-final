-- ALFA DATA CENTER: private evidence only. No quotation/history/auth table is altered.
create table public.data_center_sources(
 id text primary key check(id~'^[a-z0-9-]+$'),name text not null,category text not null,
 home_url text not null check(home_url like 'https://%'),candidate_metals text[] not null,
 region text not null,independence_group text,rights_status text not null default 'unconfirmed' check(rights_status in('approved_open','registration_required','permission_required','unconfirmed','not_applicable')),
 license_url text,allowed_hosts text[] not null,can_collect boolean not null default false,
 min_interval_seconds integer not null default 86400 check(min_interval_seconds>=900),
 metadata jsonb not null default '{}',check(jsonb_typeof(metadata)='object'),
 check(candidate_metals<@array['tungsten','molybdenum','ferromolybdenum','ferrotungsten','tin','zinc','copper','aluminum','chromium','cobalt','zirconium','niobium','tantalum']::text[]),
 check(not can_collect or rights_status='approved_open')
);
create table public.data_center_health(
 source_id text primary key references public.data_center_sources(id),
 last_attempt_at timestamptz,upstream_success_at timestamptz,last_ingested_at timestamptz,
 next_allowed_at timestamptz,error_code text,records_seen integer not null default 0 check(records_seen>=0),
 adapter_enabled boolean not null default false,mode text not null default 'research' check(mode in('research','existing_pipeline','remote'))
);
create table analytics_internal.data_center_state(
 source_id text primary key references public.data_center_sources(id),cursor jsonb not null default '{}',
 lease_token uuid,lease_until timestamptz,next_allowed_at timestamptz,failures integer not null default 0 check(failures>=0)
);
create table analytics_internal.data_center_storage(singleton boolean primary key default true check(singleton),used_bytes bigint not null default 0 check(used_bytes>=0));
insert into analytics_internal.data_center_storage default values;
create table analytics_internal.data_center_payloads(
 id uuid primary key default gen_random_uuid(),source_id text not null references public.data_center_sources(id),
 source_url text not null check(source_url like 'https://%'),content_hash text not null check(content_hash~'^[a-f0-9]{64}$'),
 body text not null check(octet_length(body)<=2097152),received_at timestamptz not null default now(),unique(source_id,content_hash)
);
create table public.data_center_observations(
 id uuid primary key default gen_random_uuid(),source_id text not null references public.data_center_sources(id),
 record_key text not null check(length(record_key) between 1 and 1000),content_hash text not null,
 kind text not null check(kind in('statistical_indicator','reference_fx','exchange_bid','exchange_ask','exchange_trade','tender_estimate','submitted_bid','contract_award','signed_contract','executed_trade','commercial_offer','published_assessment','forecast','tender_event')),
 metal_ids text[] not null,metric text not null,value numeric,unit text,currency text,
 period_start date,period_end date,date_precision text not null check(date_precision in('day','month','year','period','unknown')),
 source_updated_at timestamptz,source_url text not null check(source_url like 'https://%'),
 received_at timestamptz not null default now(),original_received_at timestamptz,
 quality_status text not null check(quality_status in('accepted','quarantined')),
 record jsonb not null check(jsonb_typeof(record)='object' and octet_length(record::text)<=65536),
 payload_id uuid references analytics_internal.data_center_payloads(id),existing_ref jsonb,
 is_price_input boolean not null default false check(not is_price_input),
 unique(source_id,record_key,content_hash),
 check(content_hash~'^[a-f0-9]{64}$'),check(value is null or (value>=0 and value::text not in('NaN','Infinity','-Infinity'))),
 check(currency is null or currency~'^[A-Z]{3}$'),check(period_start is null or period_end is null or period_start<=period_end),
 check(metal_ids<@array['tungsten','molybdenum','ferromolybdenum','ferrotungsten','tin','zinc','copper','aluminum','chromium','cobalt','zirconium','niobium','tantalum']::text[]),
 check((record->>'isPriceInput'='false') is true),
 check(kind<>'executed_trade' or (record->>'deliveryConfirmed'='true' and record->>'firmEvidence'='true' and record->>'includesServices'='false' and record->>'allocatedToMetal'='true') is true),
 check(kind<>'exchange_trade' or (record->>'executionConfirmed'='true' and record->>'firmEvidence'='true' and record->>'marketBasis' in('futures','exchange_cash') and record->'specification'->>'contractCode' is not null) is true)
);
create index data_center_observations_latest_idx on public.data_center_observations(source_id,record_key,source_updated_at desc nulls last,received_at desc,id desc);
create index data_center_observations_metals_idx on public.data_center_observations using gin(metal_ids);
create index data_center_observations_kind_idx on public.data_center_observations(kind,quality_status,period_end desc);

do $$ declare t text;begin
 foreach t in array array['data_center_sources','data_center_health','data_center_observations'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant select on public.%I to authenticated',t);
  execute format('grant all on public.%I to service_role',t);
  execute format('create policy dc_owner_read on public.%I for select to authenticated using((select public.has_smm_owner_access()))',t);
  execute format('create policy dc_service_write on public.%I for all to service_role using(true) with check(true)',t);
 end loop;
 foreach t in array array['data_center_state','data_center_storage','data_center_payloads'] loop
  execute format('alter table analytics_internal.%I enable row level security',t);
  execute format('revoke all on analytics_internal.%I from public,anon,authenticated',t);
  execute format('grant all on analytics_internal.%I to service_role',t);
  execute format('create policy dc_service_only on analytics_internal.%I for all to service_role using(true) with check(true)',t);
 end loop;
end $$;

create view public.data_center_latest with(security_invoker=true) as
 select distinct on(source_id,record_key) * from public.data_center_observations order by source_id,record_key,source_updated_at desc nulls last,received_at desc,id desc;
revoke all on public.data_center_latest from public,anon,authenticated;
grant select on public.data_center_latest to authenticated,service_role;
create view public.data_center_source_status with(security_invoker=true) as
 select s.*,h.last_attempt_at,h.upstream_success_at,h.last_ingested_at,h.next_allowed_at,h.error_code,h.records_seen,h.adapter_enabled,h.mode,
 coalesce(o.observations,0) observations,coalesce(o.accepted,0) accepted,coalesce(o.quarantined,0) quarantined,
 coalesce(o.confirmed_trades,0) confirmed_trades,coalesce(o.offers,0) offers,o.latest_period,
 coalesce(o.observations,0)>0 connected,
 (coalesce(o.observations,0)>0 and h.error_code is null and h.upstream_success_at>=now()-make_interval(secs=>s.min_interval_seconds*2)) working
 from public.data_center_sources s left join public.data_center_health h on h.source_id=s.id
 left join lateral(select count(*) observations,count(*) filter(where quality_status='accepted') accepted,count(*) filter(where quality_status='quarantined') quarantined,
 count(*) filter(where kind='executed_trade' and quality_status='accepted') confirmed_trades,
 count(*) filter(where kind='exchange_trade' and quality_status='accepted') exchange_trades,
 count(*) filter(where kind='commercial_offer' and quality_status='accepted') offers,max(period_end) latest_period
 from public.data_center_latest o where o.source_id=s.id)o on true;
revoke all on public.data_center_source_status from public,anon,authenticated;
grant select on public.data_center_source_status to authenticated,service_role;

create function public.data_center_claim(p_source text) returns jsonb language plpgsql security invoker set search_path='' as $$
declare token uuid;next_at timestamptz;c jsonb;begin
 update analytics_internal.data_center_state st set lease_token=gen_random_uuid(),lease_until=now()+interval '3 minutes',next_allowed_at=now()+make_interval(secs=>s.min_interval_seconds)
 from public.data_center_sources s join public.data_center_health h on h.source_id=s.id
 where st.source_id=p_source and s.id=p_source and s.can_collect and s.rights_status='approved_open' and h.adapter_enabled and h.mode='remote'
 and(st.lease_until is null or st.lease_until<now()) and(st.next_allowed_at is null or st.next_allowed_at<=now())
 returning st.lease_token,st.cursor,st.next_allowed_at into token,c,next_at;
 if token is null then return null;end if;
 update public.data_center_health set last_attempt_at=now(),next_allowed_at=next_at where source_id=p_source;
 return jsonb_build_object('token',token,'cursor',c);
end $$;
create function public.data_center_finish(p_source text,p_token uuid,p_error text,p_cursor jsonb,p_seen integer,p_retry_seconds integer default 0) returns void language plpgsql security invoker set search_path='' as $$
declare next_at timestamptz;begin
 update analytics_internal.data_center_state set lease_token=null,lease_until=null,
 cursor=case when p_error is null then coalesce(p_cursor,'{}') else cursor end,
 failures=case when p_error is null then 0 else least(failures+1,20) end,
 next_allowed_at=greatest(next_allowed_at,now()+make_interval(secs=>least(604800,greatest(p_retry_seconds,case when p_error is null then 0 else least(86400,(900*power(2,least(failures,6)))::integer) end))))
 where source_id=p_source and lease_token=p_token returning next_allowed_at into next_at;
 if not found then raise exception 'dc_stale_lease';end if;
 update public.data_center_health set upstream_success_at=case when p_error is null then now() else upstream_success_at end,error_code=p_error,
 records_seen=greatest(p_seen,0),next_allowed_at=next_at where source_id=p_source;
end $$;

-- Batch ingestion is atomic: provenance and observations succeed together. Never writes price tables.
create function public.data_center_ingest(p_source text,p_records jsonb,p_url text default null,p_body text default null) returns integer language plpgsql security invoker set search_path='' as $$
declare s public.data_center_sources;r jsonb;h text;pid uuid;inserted integer:=0;n integer;used bigint;host text;rows_before integer;begin
 select * into s from public.data_center_sources where id=p_source;
 if not found or not s.can_collect or s.rights_status<>'approved_open' then raise exception 'dc_source_not_approved';end if;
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
end $$;
revoke all on function public.data_center_claim(text),public.data_center_finish(text,uuid,text,jsonb,integer,integer),public.data_center_ingest(text,jsonb,text,text) from public,anon,authenticated;
grant execute on function public.data_center_claim(text),public.data_center_finish(text,uuid,text,jsonb,integer,integer),public.data_center_ingest(text,jsonb,text,text) to service_role;

alter table analytics_internal.automation_state drop constraint automation_state_job_check;
alter table analytics_internal.automation_state add constraint automation_state_job_check check(job in('collect-fx','collect-quotes','collect-reference-prices','collect-trade','compute-orientations','generate-market-report','collect-price-evidence','generate-market-report-daily','generate-market-report-weekly','collect-market-engine','collect-data-center'));
insert into analytics_internal.automation_state(job,enabled,min_interval_seconds) values('collect-data-center',false,3500);

-- Reuse the already collected records in this database; no second upstream HTTP poll.
create function public.data_center_sync_existing() returns jsonb language plpgsql security invoker set search_path='' as $$
declare src text;batch jsonb;n integer;result jsonb:='{}';upstream timestamptz;err text;begin
 foreach src in array array['world-bank','un-comtrade','nbs-circulation','cftc-cot','cbr','frankfurter','ted','usaspending','contracts-finder'] loop
  if not exists(select 1 from public.data_center_sources where id=src and can_collect and rights_status='approved_open') then continue;end if;
  batch:='[]';upstream:=null;err:=null;
  if src='world-bank' then
   select coalesce(jsonb_agg(jsonb_build_object(
    'recordKey',r.id,'metalIds',jsonb_build_array(r.metal_id),'kind','statistical_indicator','metric','monthly_reference_price','value',r.price,'unit',r.unit,'currency',r.currency,
    'periodStart',r.period_start,'periodEnd',(r.period_start+interval '1 month'-interval '1 day')::date,'datePrecision','month','sourceUpdatedAt',null,'sourceUrl',r.source_url,'region',r.region,
    'specification',jsonb_build_object('description',r.specification,'scope','monthly_reference','taxStatus','unknown','vatRate',null),
    'quality',jsonb_build_object('status','accepted','reasons',jsonb_build_array('not_current_commercial_price')),
    'provenance',jsonb_build_object('upstreamGroup','world-bank:aggregate_unresolved','upstreamIndependenceConfirmed',false,'fieldPath','reference_price_observations.price'),
    'originalReceivedAt',r.retrieved_at,'existingRef',jsonb_build_object('table','reference_price_observations','id',r.id,'payloadId',r.payload_id),'isPriceInput',false)),'[]'),max(r.retrieved_at)
    into batch,upstream from public.reference_price_observations r where r.period_start<date_trunc('month',now())::date;
  elsif src='un-comtrade' then
   select coalesce(jsonb_agg(jsonb_build_object(
    'recordKey',r.id,'metalIds',jsonb_build_array(r.metal_id),'kind','statistical_indicator','metric',r.metric,'value',r.value,'unit',r.unit,'currency',case when r.unit='USD' then 'USD' else null end,
    'periodStart',make_date(r.period_year,1,1),'periodEnd',make_date(r.period_year,12,31),'datePrecision','year','sourceUpdatedAt',null,'sourceUrl',r.source_url,'region',r.region,
    'specification',jsonb_build_object('commodityCode',r.commodity_code,'description',r.product_description,'scope',case when r.metal_id in('cobalt','ferrotungsten') then 'mixed_customs_group' else 'customs_product' end,'taxStatus','unknown','vatRate',null),
    'quality',jsonb_build_object('status','accepted','reasons',case when r.estimated then jsonb_build_array('source_estimated') else '[]'::jsonb end),
    'provenance',jsonb_build_object('upstreamGroup','customs:'||case r.country_code when 'DEU' then 'DE' when 'CHN' then 'CN' when 'USA' then 'US' else r.country_code end,'sourceReported',r.source_reported,'sourceAggregate',r.source_aggregate,'fieldPath','market_statistics.value'),
    'originalReceivedAt',r.retrieved_at,'existingRef',jsonb_build_object('table','market_statistics','id',r.id,'payloadId',r.payload_id),'isPriceInput',false)),'[]'),max(r.retrieved_at)
    into batch,upstream from public.market_statistics r where r.source_id='un-comtrade';
  elsif src in('nbs-circulation','cftc-cot') then
   select coalesce(jsonb_agg(jsonb_build_object(
    'recordKey',case when src='nbs-circulation' then r.metal_id||':'||(r.details->>'periodEnd') else r.id end,
    'metalIds',jsonb_build_array(r.metal_id),'kind','statistical_indicator','metric',case when src='nbs-circulation' then 'wholesale_period_average' else 'futures_open_interest' end,'value',r.value,'unit',r.unit,'currency',case when src='nbs-circulation' then 'CNY' else null end,
    'periodStart',case when src='nbs-circulation' then r.details->>'periodStart' else r.observed_at::date::text end,'periodEnd',case when src='nbs-circulation' then r.details->>'periodEnd' else r.observed_at::date::text end,'datePrecision',case when src='nbs-circulation' then 'period' else 'day' end,
    'sourceUpdatedAt',r.source_updated_at,'sourceUrl',r.source_url,'region',case when src='nbs-circulation' then 'Китай, 31 провинция' else 'США; фьючерсные позиции, не физические закупки' end,
    'specification',r.details||jsonb_build_object('taxStatus','unknown','vatRate',null),
    'quality',jsonb_build_object('status','accepted','reasons',jsonb_build_array('not_physical_spot_price')),
    'provenance',jsonb_build_object('upstreamGroup',case when src='nbs-circulation' then 'nbs-sci' else 'cftc:comex-copper-positions' end,'fieldPath','market_engine_signals.value'),
    'originalReceivedAt',r.received_at,'existingRef',jsonb_build_object('table','market_engine_signals','id',r.id,'payloadId',r.details->>'rawPayloadId'),'isPriceInput',false)),'[]'),max(r.received_at)
    into batch,upstream from public.market_engine_signals r where r.source_id=src;
   select coalesce(last_success_at,upstream),error_code into upstream,err from analytics_internal.engine_fetch_state where source_id=src;
  elsif src in('cbr','frankfurter') then
   select coalesce(jsonb_agg(jsonb_build_object(
    'recordKey',r.id,'metalIds','[]'::jsonb,'kind','reference_fx','metric','official_reference_fx','value',r.rate,'unit',r.quote_currency||'/'||r.base_currency,'currency',r.quote_currency,
    'periodStart',r.rate_date::date,'periodEnd',r.rate_date::date,'datePrecision','day','sourceUpdatedAt',null,'sourceUrl',r.source_url,'region',case when src='cbr' then 'Банк России' else 'Провайдеры Frankfurter' end,
    'specification',jsonb_build_object('baseCurrency',r.base_currency,'quoteCurrency',r.quote_currency,'taxStatus','not_applicable'),
    'quality',jsonb_build_object('status','accepted','reasons','[]'::jsonb),
    'provenance',jsonb_build_object('upstreamGroup',case when src='cbr' then 'cbr:reference-fx' else 'frankfurter:provider_lineage_requires_review' end,'providerDetails',r.provider_details,'upstreamIndependenceConfirmed',src='cbr','fieldPath','fx_observations.rate'),
    'originalReceivedAt',r.retrieved_at,'existingRef',jsonb_build_object('table','fx_observations','id',r.id,'payloadId',r.payload_id),'isPriceInput',false)),'[]'),max(r.retrieved_at)
    into batch,upstream from public.fx_observations r where (src='cbr' and r.source_id like 'cbr%') or(src='frankfurter' and r.source_id='frankfurter-v2');
  else
   select coalesce(jsonb_agg(jsonb_build_object(
    'recordKey',r.entity_id,'metalIds',r.data->'metalIds',
    'kind',case r.data->>'priceKind' when 'initial' then 'tender_estimate' when 'bid' then 'submitted_bid' when 'award' then 'contract_award' when 'signed_contract' then 'signed_contract' else 'tender_event' end,
    'metric',coalesce(r.data->>'amountBasis','procurement_metadata'),'value',case when r.data->>'amount'~'^\d+(\.\d+)?$' then(r.data->>'amount')::numeric else null end,'unit',null,'currency',r.data->>'currency',
    'periodStart',r.published_on,'periodEnd',r.published_on,'datePrecision',case when r.published_on is null then 'unknown' else 'day' end,
    'sourceUpdatedAt',case when r.data->>'sourceVersion'~'T.*(Z|[+-][0-9]{2}:[0-9]{2})$' then r.data->>'sourceVersion' else null end,'sourceUrl',r.data->>'sourceUrl','region',r.data->>'region',
    'title',r.data->>'title','procedureStatus',r.data->>'stage','signedOn',r.data->>'signedOn','buyer',r.data->>'buyer','supplier',r.data->>'supplier','quantity',r.data->'quantity','quantityUnit',r.data->>'unit','unitPrice',null,'includesServices',r.data->'includesServices','allocatedToMetal',false,'deliveryConfirmed',false,
    'specification',jsonb_build_object('description',r.data->>'specification','grade',null,'purity',null,'massBasis',null,'taxStatus',coalesce(r.data->>'taxBasis','unknown'),'vatRate',null),
    'quality',jsonb_build_object('status',case when r.publication_status='published' and jsonb_array_length(coalesce(r.data->'reviewReasons','[]'))=0 then 'accepted' else 'quarantined' end,'reasons',coalesce(r.data->'reviewReasons','[]')),
    'provenance',jsonb_build_object('upstreamGroup','procurement:'||src||':'||r.process_id,'countryBasis',r.data->>'countryBasis','fieldPaths',r.data->'fieldPaths','revision',r.revision,'amountNotUnitPrice',true),
    'originalReceivedAt',r.last_checked_at,'existingRef',jsonb_build_object('table','monitor_events','id',r.id,'documentId',r.document_id),'isPriceInput',false)),'[]'),max(r.last_checked_at)
    into batch,upstream from public.monitor_events r where r.source_id=src;
   select coalesce(last_success_at,upstream),error_code into upstream,err from public.monitor_sources where id=src;
  end if;
  n:=public.data_center_ingest(src,batch);
  update public.data_center_health set last_attempt_at=now(),upstream_success_at=upstream,error_code=err,records_seen=jsonb_array_length(batch),adapter_enabled=true,mode='existing_pipeline' where source_id=src;
  result:=result||jsonb_build_object(src,jsonb_build_object('existingRecords',jsonb_array_length(batch),'newRevisions',n,'upstreamError',err));
 end loop;
 return result;
end $$;
revoke all on function public.data_center_sync_existing() from public,anon,authenticated;
grant execute on function public.data_center_sync_existing() to service_role;

create view public.data_center_coverage with(security_invoker=true) as
 select a.metal_id,count(o.id) observations,count(o.id) filter(where o.quality_status='accepted') accepted,
 count(distinct o.source_id) sources,
 count(o.id) filter(where o.metric in('import_value','export_value','import_mass','export_mass')) trade_statistics,
 count(o.id) filter(where o.metric in('production_quantity','shipment_quantity','closing_inventory')) production_statistics,
 count(o.id) filter(where o.kind='executed_trade' and o.quality_status='accepted') confirmed_trades,
 count(o.id) filter(where o.kind='exchange_trade' and o.quality_status='accepted') exchange_trades,
 count(o.id) filter(where o.kind='commercial_offer' and o.quality_status='accepted') commercial_offers,
 max(o.period_end) latest_period,'data_collection_only'::text stage,false price_publication_enabled
 from unnest(array['tungsten','molybdenum','ferromolybdenum','ferrotungsten','tin','zinc','copper','aluminum','chromium','cobalt','zirconium','niobium','tantalum']) a(metal_id)
 left join public.data_center_latest o on a.metal_id=any(o.metal_ids)
 group by a.metal_id;
revoke all on public.data_center_coverage from public,anon,authenticated;
grant select on public.data_center_coverage to authenticated,service_role;
