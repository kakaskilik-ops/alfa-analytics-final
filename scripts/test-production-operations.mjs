import assert from "node:assert/strict";
import { createMonitorTestDb } from "./monitor-test-db.mjs";
const db = await createMonitorTestDb();
try {
  const owner = "11111111-1111-4111-8111-111111111111",
    analyst = "22222222-2222-4222-8222-222222222222";
  await db.exec(
    `insert into auth.users(id) values('${owner}'),('${analyst}');insert into analytics_internal.smm_owner_access(user_id) values('${owner}');insert into analytics_internal.site_members(user_id,role)values('${analyst}','analyst');create or replace function auth.uid()returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;grant usage on schema auth to authenticated;select set_config('test.uid','${analyst}',false);set role authenticated;`,
  );
  assert.equal(
    (await db.query("select public.site_access_role() role")).rows[0].role,
    "analyst",
  );
  assert.equal(
    (await db.query("select * from private_market_references")).rows.length,
    0,
  );
  for (const q of [
    "select public.request_source_sync('collect-fx')",
    "select public.source_control_snapshot()",
    "select public.benchmark_comparison_inputs()",
    "select public.import_reference_benchmarks('[]')",
    "insert into analytics_internal.site_members(user_id,role)values('33333333-3333-4333-8333-333333333333','analyst')",
    "update price_quotations set original_price=1",
  ]) {
    await assert.rejects(db.exec(q));
  }
  await db.exec(
    `reset role;select set_config('test.uid','${owner}',false);set role authenticated;`,
  );
  assert.equal(
    (await db.query("select public.site_access_role() role")).rows[0].role,
    "owner",
  );
  await db.exec("reset role;set role anon");
  await assert.rejects(db.exec("select public.site_access_role()"));
  await assert.rejects(
    db.exec("select * from analytics_internal.reference_benchmarks"),
  );
  console.log(
    "PASS analyst read-only role, no privilege escalation, private data/benchmark isolation and owner-only operations RPCs",
  );
} finally {
  await db.close();
}
