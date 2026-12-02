-- Separate official ten-day survey averages from physical quotations and futures signals.
alter table public.market_engine_signals drop constraint market_engine_signals_kind_check;
alter table public.market_engine_signals add constraint market_engine_signals_kind_check
 check(kind in('provider_reference','futures_positioning','wholesale_survey','exchange_bidask'));
alter table public.market_engine_signals add constraint engine_context_not_commercial
 check((details->>'commercialPrice'='false') is true);
alter table public.market_engine_signals add constraint nbs_survey_metadata_check check(
 kind<>'wholesale_survey' or (
   source_id='nbs-circulation' and unit='CNY/ton' and value>0
   and metal_id in('copper','aluminum','zinc')
   and source_url~'^https://www\.stats\.gov\.cn/sj/(zxfb|zxfbhjd)/20[0-9]{4}/t20[0-9]{6}_[0-9]+\.html$'
   and (details->>'statistic'='wholesale_period_average'
     and details->>'datePrecision'='ten_day_period'
     and details->>'taxStatus'='unknown' and details->>'vatRate' is null
     and details->>'priceInput'='false'
     and (details->>'periodStart')~'^20[0-9]{2}-[0-9]{2}-[0-9]{2}$'
     and (details->>'periodEnd')~'^20[0-9]{2}-[0-9]{2}-[0-9]{2}$') is true
 ));
insert into public.data_sources(id,name,url,api_endpoint,market_type,region,quality_score,status,attribution,license,free_tier_limit,independence_id)
 values('nbs-circulation','NBS China — оптовые цены за десятидневный период','https://www.stats.gov.cn/sj/zxfb/','https://www.stats.gov.cn/sj/zxfb/','statistics','Китай',0.85,'pending',
 '国家统计局网站 (NBS China); 中国统计信息服务中心 / 卓创资讯. Ten-day wholesale survey average, including circulation costs/profits/taxes; not today''s spot quotation.',
 'https://www.stats.gov.cn/wzgl/202302/t20230217_1912857.html — section III permits downloading and using published statistics; preserve attribution, original period and meaning.',
 'Проверка один раз в сутки; публикация трижды в месяц. Ставка НДС отдельно не подтверждена.', 'nbs-china')
 on conflict(id) do nothing;
insert into analytics_internal.engine_fetch_state(source_id,min_interval_seconds) values('nbs-circulation',86400) on conflict(source_id) do nothing;

-- Keep prior commercial inputs and history. Select context by observation date, not re-download date.
create index market_engine_signals_observation_idx on public.market_engine_signals(source_id,metal_id,kind,coalesce(observed_at,source_updated_at) desc,received_at desc,id desc);
create or replace function public.market_engine_runtime_inputs() returns jsonb language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
 'permissions',coalesce((select jsonb_agg(r.record order by r.source_id) from analytics_internal.engine_source_rights r),'[]'::jsonb),
 'observations',coalesce((select jsonb_agg(r.record order by r.id) from (select id,record from analytics_internal.engine_evidence order by approved_at desc,id limit 5000)r),'[]'::jsonb),
 'context',jsonb_build_object(
 'monthly',coalesce((select jsonb_agg(to_jsonb(r)-'payload_id') from (select * from public.reference_price_observations where period_start>=date_trunc('year',now())::date-interval '2 years' order by period_start desc,retrieved_at desc,id limit 500)r),'[]'::jsonb),
 'trade',coalesce((select jsonb_agg(to_jsonb(r)-'payload_id') from (select * from public.market_statistics where period_year>=extract(year from now())-2 order by metal_id,source_id,metric,country_code,period_year desc limit 5000)r),'[]'::jsonb),
 'fx',coalesce((select jsonb_agg(to_jsonb(r)-'payload_id') from (select * from public.fx_observations where rate_date>=current_date-35 order by rate_date desc,base_currency,quote_currency limit 1000)r),'[]'::jsonb),
 'signals',coalesce((select jsonb_agg(to_jsonb(r)-'context_rank' order by source_id,metal_id,kind,observed_at desc nulls last,source_updated_at desc nulls last,received_at desc,id) from (
   select s.*,row_number() over(partition by source_id,metal_id,kind order by coalesce(observed_at,source_updated_at) desc nulls last,received_at desc,id desc) context_rank
   from public.market_engine_signals s
 )r where context_rank<=12),'[]'::jsonb)),
 'sourceHealth',coalesce((select jsonb_agg(to_jsonb(r)) from analytics_internal.engine_fetch_state r),'[]'::jsonb));
$$;
revoke all on function public.market_engine_runtime_inputs() from public,anon,authenticated;
grant execute on function public.market_engine_runtime_inputs() to service_role;

-- Official MiFID service is free for limited internal use, requires separately issued credentials.
insert into public.data_sources(id,name,url,api_endpoint,market_type,region,quality_score,status,attribution,license,free_tier_limit,independence_id)
 values('lme-mifid','LME MiFID II — отложенный Bid/Ask, внутренний доступ','https://www.lme.com/en/market-data/accessing-market-data/reference-and-transparency-data','https://pttxml.lmelive.com/PTTService.svc/ptt.xml','exchange','LME; регион физической поставки не устанавливается',0.9,'pending','London Metal Exchange MiFID II 15-minute delayed pre-trade transparency. Order book, not executed physical transactions.',
 'https://www.lme.com/en/market-data/accessing-market-data/reference-and-transparency-data — free for limited internal use after registration. No public redistribution; existing owner-only RLS required.',
 'Проверка раз в сутки; до пяти контрактов, не чаще одного запроса в секунду. Без LME_MIFID_USERNAME/PASSWORD нет запросов.', 'lme') on conflict(id) do nothing;
insert into analytics_internal.engine_fetch_state(source_id,min_interval_seconds) values('lme-mifid',86400) on conflict(source_id) do nothing;
alter table public.market_engine_signals add constraint lme_mifid_context_check check(kind<>'exchange_bidask' or (
 source_id='lme-mifid' and metal_id in('aluminum','copper','zinc','tin','cobalt') and unit='USD/ton' and value>0
 and source_url~'^https://pttxml\.lmelive\.com/PTTService\.svc/ptt\.xml\?contract=(AH|CA|ZS|SN|CO)$'
 and (details->>'scope'='owner_internal' and details->>'marketBasis'='futures' and details->>'contractType'='F' and details->>'priceInput'='false' and details->>'physicalPurchases'='false' and details->>'sizeUnit'='lots') is true
));
