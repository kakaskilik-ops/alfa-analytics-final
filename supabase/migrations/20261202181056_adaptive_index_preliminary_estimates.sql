-- Private preliminary estimates do not require three publishers. Existing strict commercial validation and RLS remain intact.
alter table public.alfa_index_history drop constraint alfa_index_history_kind_check;
alter table public.alfa_index_history add constraint alfa_index_history_kind_check check(kind in('commercial_assessment','reference_forecast','insufficient_evidence','analytical_estimate','preliminary_estimate'));
alter table public.alfa_index_history drop constraint alfa_index_history_check;
alter table public.alfa_index_history add constraint alfa_index_history_check check((
 (usd_kg is null and low_usd_kg is null and high_usd_kg is null and rub_kg is null and kind='insufficient_evidence') or
 (usd_kg>0 and usd_kg::text not in('NaN','Infinity','-Infinity') and kind<>'insufficient_evidence' and (
   (low_usd_kg>0 and low_usd_kg::text not in('NaN','Infinity','-Infinity') and low_usd_kg<=usd_kg and high_usd_kg>=usd_kg and high_usd_kg::text not in('NaN','Infinity','-Infinity')) or
   (low_usd_kg is null and high_usd_kg is null and kind='preliminary_estimate')
 ))
) is true);
create or replace function public.alfa_index_inputs() returns jsonb language sql stable security invoker set search_path='' as $$
 with core as(select jsonb_build_object(
 'market',public.market3_inputs(),
 'daily',coalesce((select jsonb_agg(to_jsonb(d) order by metal_id,observed_on) from (select metal_id,observed_on,usd_per_kg,source_url,source_id,record_key from public.market3_daily_references where observed_on>=current_date-180)d),'[]'::jsonb),
 'surveys',coalesce((select jsonb_agg(jsonb_build_object('record_key',record_key,'metal_ids',metal_ids,'value',value,'period_start',period_start,'period_end',period_end,'source_url',source_url,'record',jsonb_build_object('specification',record->'specification')) order by record_key) from public.data_center_latest where source_id='nbs-circulation' and metric='wholesale_period_average' and kind='statistical_indicator' and quality_status='accepted' and currency='CNY' and unit='CNY/ton' and period_end>=current_date-45),'[]'::jsonb),
 'contracts',coalesce((select jsonb_agg(jsonb_build_object('record_key',record_key,'metal_ids',metal_ids,'value',value,'unit',unit,'currency',currency,'period_start',period_start,'source_url',source_url,'record',jsonb_build_object('quantityKg',record->'quantityKg','normalization',record->'normalization','specification',record->'specification')) order by record_key) from public.data_center_latest where source_id='prozorro' and metric='contract_unit_price_net' and kind='signed_contract' and quality_status='accepted' and period_start>=current_date-730),'[]'::jsonb),
 'history',coalesce((select jsonb_agg(to_jsonb(h) order by metal_id,calculated_on) from (select distinct on(metal_id,calculated_on) metal_id,calculated_on,generated_at,series_key,kind,usd_kg,low_usd_kg,high_usd_kg,rub_kg,model_version from public.alfa_index_history where calculated_on>=(now() at time zone 'Europe/Moscow')::date-400 and calculated_on<(now() at time zone 'Europe/Moscow')::date order by metal_id,calculated_on,generated_at desc)h),'[]'::jsonb),
 'rubFx',(select jsonb_build_object('date',rate_date::date,'rate',rate,'sourceUrl',source_url,'origin',origin) from public.fx_observations where base_currency='USD' and quote_currency='RUB' and rate_date::date<=(now() at time zone 'Europe/Moscow')::date order by rate_date desc,source_id limit 1),
 'calibration',coalesce((select jsonb_agg(record order by id) from analytics_internal.alfa_index_calibration),'[]'::jsonb)
 ) data)
 select data||jsonb_build_object('inputRevision',encode(sha256(convert_to(data::text,'UTF8')),'hex')) from core;
$$;
revoke all on function public.alfa_index_inputs() from public,anon,authenticated;
grant execute on function public.alfa_index_inputs() to service_role;
create or replace function public.alfa_index_save(p_hash text,p_report jsonb) returns integer language plpgsql security invoker set search_path='' as $$
declare saved uuid;m jsonb;begin
 if jsonb_typeof(p_report->'metals') is distinct from 'array' or jsonb_array_length(p_report->'metals')<>13 then raise exception 'index4_invalid_materials';end if;
 if (select count(distinct value->>'metalId') from jsonb_array_elements(p_report->'metals'))<>13 then raise exception 'index4_duplicate_materials';end if;
 for m in select value from jsonb_array_elements(p_report->'metals') loop
  if (m->>'eligiblePublic'='false' and m->>'commercialValidated'='false') is distinct from true then raise exception 'index4_publication_not_approved';end if;
  if m->>'category'='confirmed' then raise exception 'index4_commercial_validation_not_available';end if;
  if m->>'kind'='preliminary_estimate' and (m->>'category'='preliminary' and m#>>'{analytical,uncertainty}' is not null) is distinct from true then raise exception 'index4_invalid_preliminary_category';end if;
  if m->>'kind'='analytical_estimate' and (m->>'category'='analytical' and m#>>'{analytical,timeModel,validation,selectionFrozenBeforeTest}'='true') is distinct from true then raise exception 'index4_invalid_analytical_category';end if;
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
