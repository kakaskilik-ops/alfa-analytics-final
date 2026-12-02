import assert from 'node:assert/strict';import {createMonitorTestDb} from './monitor-test-db.mjs';import {readFile} from 'node:fs/promises';import {runMarketEngine3} from '../shared/marketEngine3.ts';
import {parseBcrp,bcrpRequest} from '../shared/bcrp.ts';
const db=await createMonitorTestDb();const q=x=>"'"+x.replaceAll("'","''")+"'";
try{
 await import('./prepare-data-center-catalog.mjs');await db.exec(await readFile('work/data-center/catalog-seed.sql','utf8'));
 await db.exec('set role service_role');const input=(await db.query('select public.market3_inputs() x')).rows[0].x;
 assert.equal(input.coverage.length,13);assert.equal(input.monthly.length,0);assert.equal(input.inputRevision.length,64);
 const report=runMarketEngine3(input);assert.equal(report.experimentalMetals,0);assert.equal(report.metals.length,13);
 const hash='a'.repeat(64);await db.exec(`insert into market3_reports(observed_on,input_hash,report) values(current_date,'${hash}',${q(JSON.stringify(report))}::jsonb)`);
 await assert.rejects(db.exec(`insert into market3_reports(observed_on,input_hash,report) values(current_date,'${'b'.repeat(64)}',${q(JSON.stringify({...report,publicPriceWrites:true}))}::jsonb)`));
 assert.equal((await db.query("select count(*) n from data_center_sources where id='prozorro' and can_collect and rights_status='approved_open'")).rows[0].n,1);
 const now=Date.parse('2026-12-02T14:00:00Z'), raw=await readFile('tests/fixtures/data-center/bcrp.response','utf8'), refs=parseBcrp(raw,bcrpRequest(now),now).filter(r=>r.periodStart==='2026-11-30');
 const ingest=()=>db.query(`select public.data_center_ingest('bcrp',${q(JSON.stringify(refs))}::jsonb,${q(bcrpRequest(now))},${q(raw)}) n`);
 assert.equal((await ingest()).rows[0].n,2);assert.equal((await ingest()).rows[0].n,0);
 const daily=(await db.query('select * from public.market3_daily_references order by metal_id')).rows;
 assert.equal(daily.length,2);assert(Math.abs(Number(daily[0].usd_per_kg)-552.339434422926*.01/.45359237)<1e-10);
 assert.equal(daily[0].source_warning,'bcrp_appended_php_notice_1862');
 const owner='11111111-1111-4111-8111-111111111111',other='22222222-2222-4222-8222-222222222222';
 await db.exec(`reset role;insert into auth.users(id) values('${owner}'),('${other}');insert into analytics_internal.smm_owner_access(user_id) values('${owner}');create or replace function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;grant usage on schema auth to authenticated;select set_config('test.uid','${owner}',false);set role authenticated;`);
 assert.equal((await db.query('select count(*) n from market3_reports')).rows[0].n,1);assert.equal((await db.query('select count(*) n from market3_daily_references')).rows[0].n,2);
 for(const sql of ['select public.market3_inputs()','select * from analytics_internal.market3_benchmarks','delete from market3_reports'])await assert.rejects(db.exec(sql));
 await db.exec(`reset role;select set_config('test.uid','${other}',false);set role authenticated;`);assert.equal((await db.query('select count(*) n from market3_reports')).rows[0].n,0);assert.equal((await db.query('select count(*) n from market3_daily_references')).rows[0].n,0);
 await db.exec('reset role;set role anon');await assert.rejects(db.exec('select * from market3_reports'));await assert.rejects(db.exec('select * from market3_daily_references'));await assert.rejects(db.exec('select public.market3_inputs()'));
 console.log('PASS market3 all-migration compatibility, service-only inputs/benchmarks, immutable private report, owner/other/anon RLS, no public price writes');
}finally{await db.close();}
