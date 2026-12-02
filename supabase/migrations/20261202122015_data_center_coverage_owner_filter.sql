-- Owner-only coverage also suppresses the static zero-valued skeleton for other authenticated users.
-- No observations, sources or existing migration history are changed.
create or replace view public.data_center_coverage with(security_invoker=true) as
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
 where current_user in ('service_role','postgres') or (select public.has_smm_owner_access())
 group by a.metal_id;
revoke all on public.data_center_coverage from public,anon,authenticated;
grant select on public.data_center_coverage to authenticated,service_role;
