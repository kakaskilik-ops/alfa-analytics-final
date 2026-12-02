import assert from "node:assert/strict";
import { createMonitorTestDb } from "./monitor-test-db.mjs";
const db = await createMonitorTestDb();
try {
  // Isolated local roles and identities only. No live login or database changes.
  const owner = "11111111-1111-4111-8111-111111111111",
    other = "22222222-2222-4222-8222-222222222222";
  await db.exec(`insert into auth.users(id) values('${owner}'),('${other}');
    insert into analytics_internal.smm_owner_access(user_id) values('${owner}');
    create or replace function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;
    grant usage on schema auth to authenticated;
    insert into market_engine_reports(input_hash,report,calculated_metals) values(repeat('a',64),'{"method":"ALFA-MA-2","budgetUsd":0}',0);`);
  for (const record of ["{}", '{"sourceId":"test","accessCost":"paid"}'])
    await assert.rejects(
      db.exec(
        `insert into analytics_internal.engine_source_rights values('test','${record}')`,
      ),
    );
  await db.exec(
    `insert into analytics_internal.engine_source_rights values('test','{"sourceId":"test","accessCost":"free"}');`,
  );
  await assert.rejects(
    db.exec(
      `insert into analytics_internal.engine_evidence values('test','test','copper','{"id":"test","sourceId":"test","spec":{"metalId":"copper"},"marketBasis":"futures"}',now(),'TEST_ONLY');`,
    ),
  );
  await assert.rejects(
    db.exec(
      `insert into market_engine_reports(input_hash,report,calculated_metals) values(repeat('b',64),'{}',0)`,
    ),
  );
  const asUser = (id) =>
    db.exec(
      `reset role;select set_config('test.uid','${id}',false);set role authenticated`,
    );
  await asUser(owner);
  assert.equal(
    (await db.query("select * from market_engine_reports")).rows.length,
    1,
  );
  for (const query of [
    "delete from market_engine_reports",
    "update market_engine_reports set calculated_metals=13",
    "select public.claim_engine_source('gold-api-hg')",
    "select public.market_engine_runtime_inputs()",
    "select * from analytics_internal.engine_source_rights",
  ])
    await assert.rejects(db.exec(query));
  await asUser(other);
  assert.equal(
    (await db.query("select * from market_engine_reports")).rows.length,
    0,
  );
  assert.equal(
    (await db.query("select * from market_engine_signals")).rows.length,
    0,
  );
  await db.exec("reset role;set role anon");
  await assert.rejects(db.exec("select * from market_engine_reports"));
  await assert.rejects(db.exec("select public.market_engine_runtime_inputs()"));
  await db.exec("reset role;set role service_role");
  assert.equal(
    (await db.query("select public.claim_engine_source('gold-api-hg') ok"))
      .rows[0].ok,
    true,
  );
  assert.equal(
    (await db.query("select public.claim_engine_source('gold-api-hg') ok"))
      .rows[0].ok,
    false,
  );
  await db.exec(
    "select public.finish_engine_source('gold-api-hg','source_rate_limited',7200)",
  );
  const delay = (
    await db.query(
      "select extract(epoch from next_allowed_at-now()) seconds from analytics_internal.engine_fetch_state where source_id='gold-api-hg'",
    )
  ).rows[0].seconds;
  assert(Number(delay) > 7190);
  const envelope = (
    await db.query("select public.market_engine_runtime_inputs() value")
  ).rows[0].value;
  assert.equal(envelope.observations.length, 0);
  assert.equal(envelope.sourceHealth.length, 2);
  assert(!JSON.stringify(envelope).includes("private_smm"));
  console.log(
    "PASS ALFA-MA-2 owner-only RLS, service-only inputs, zero-budget/physical constraints, atomic cooldown and Retry-After",
  );
} finally {
  await db.close();
}
