-- Owner validation labels are append-only and deliberately excluded from alfa_index_inputs().
-- No existing quotations, history, owner credentials or source quotas are modified.
create table public.alfa_index_benchmarks (
 id uuid primary key default gen_random_uuid(),
 imported_at timestamptz not null default now(),
 benchmark_key text not null check(benchmark_key~'^[a-f0-9]{64}$'),
 content_hash text not null check(content_hash~'^[a-f0-9]{64}$'),
 metal_id text not null references public.metals(id),
 observed_on date not null,
 record jsonb not null,
 unique(benchmark_key,content_hash),
 check(octet_length(record::text)<=10000),
 check((record->>'provider'='argus' and record->>'metalId'=metal_id and
  record->>'observedOn'=observed_on::text and record->>'rightsAttested'='true' and
  record->>'verification'='owner_attested_not_independently_verified' and
  record->'spec'->>'metalId'=metal_id and (record->>'usdKg')::numeric>0 and
  (record->>'usdKg')::numeric::text not in('NaN','Infinity','-Infinity') and
  record->>'sourceUrl'~'^https://[^/@[:space:]]+/' and length(record->>'licenseReference')>0) is true)
);
create index alfa_index_benchmarks_date_idx on public.alfa_index_benchmarks(observed_on desc);
alter table public.alfa_index_benchmarks enable row level security;
revoke all on public.alfa_index_benchmarks from public,anon,authenticated;
grant select on public.alfa_index_benchmarks to authenticated;
grant all on public.alfa_index_benchmarks to service_role;
create policy alfa_benchmarks_owner_read on public.alfa_index_benchmarks for select to authenticated using((select public.has_smm_owner_access()));
create policy alfa_benchmarks_service on public.alfa_index_benchmarks for all to service_role using(true) with check(true);

create function public.import_alfa_index_benchmarks(p_rows jsonb) returns integer
 language plpgsql security invoker set search_path='' as $$
declare r jsonb;k text;h text;n integer;inserted integer:=0;begin
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 25 or octet_length(p_rows::text)>65536 then raise exception 'index_benchmark_batch';end if;
 perform pg_advisory_xact_lock(hashtext('alfa_index_benchmarks_import'));
 if (select count(*) from public.alfa_index_benchmarks)>10000 then raise exception 'index_benchmark_capacity_review';end if;
 for r in select value from jsonb_array_elements(p_rows) loop
  if jsonb_typeof(r) is distinct from 'object' or (r->>'observedOn')::date>(now() at time zone 'Europe/Moscow')::date then raise exception 'index_benchmark_date';end if;
  k:=encode(sha256(convert_to(jsonb_build_array(r->>'provider',r->>'metalId',r->>'observedOn',r->>'seriesName',r->'spec')::text,'UTF8')),'hex');
  h:=encode(sha256(convert_to(r::text,'UTF8')),'hex');
  insert into public.alfa_index_benchmarks(benchmark_key,content_hash,metal_id,observed_on,record)
   values(k,h,r->>'metalId',(r->>'observedOn')::date,r) on conflict(benchmark_key,content_hash) do nothing;
  get diagnostics n=row_count;inserted:=inserted+n;
 end loop;
 return inserted;
end $$;
revoke all on function public.import_alfa_index_benchmarks(jsonb) from public,anon,authenticated;
grant execute on function public.import_alfa_index_benchmarks(jsonb) to service_role;

create function public.alfa_index_validation_inputs() returns jsonb
 language sql stable security invoker set search_path='' as $$
 select jsonb_build_object(
  'benchmarks',coalesce((select jsonb_agg(jsonb_build_object('id',id,'importedAt',imported_at,'record',record) order by observed_on,benchmark_key)
    from(select distinct on(benchmark_key) id,imported_at,record,observed_on,benchmark_key from public.alfa_index_benchmarks
     where observed_on>=(now() at time zone 'Europe/Moscow')::date-89 order by benchmark_key,imported_at desc,id desc)b),'[]'::jsonb),
  'reports',coalesce((select jsonb_agg(jsonb_build_object('id',id,'savedAt',generated_at,'calculatedOn',calculated_on,'revision',report->>'revision',
   'metals',(select jsonb_agg(jsonb_build_object('metalId',m->>'metalId','usdKg',m->'usdKg','sourceAsOf',m->'sourceAsOf','category',m->>'category','comparisonSpec',m->'comparisonSpec')) from jsonb_array_elements(report->'metals')m)) order by generated_at)
   from public.alfa_index_reports where calculated_on>=(now() at time zone 'Europe/Moscow')::date-89),'[]'::jsonb)
 );
$$;
revoke all on function public.alfa_index_validation_inputs() from public,anon,authenticated;
grant execute on function public.alfa_index_validation_inputs() to service_role;

-- Same producer/group, a second officially published document channel, not a second independent price source.
update public.data_center_sources set allowed_hosts=(select array_agg(distinct h) from unnest(allowed_hosts||array['d2cwogunyrfjf.cloudfront.net','www.balcoindia.com']) h),
 metadata=metadata||'{"backupChannel":"https://www.balcoindia.com/what-we-do/our-products/price-circular/","backupIsIndependent":false,"backupPolicy":"Only temporary transport/5xx failures; never bypass 401/403/429 or legal/robots denial. Retain the document date."}'::jsonb
 where id='vedanta-producers';
-- Revision-aware scheduled catch-up; retain existing leases, daily source limits and history.
update analytics_internal.alfa_index_schedule set expected_revision='2026-12-03.3' where singleton;
