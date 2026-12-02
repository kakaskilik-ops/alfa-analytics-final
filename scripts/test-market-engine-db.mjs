import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseNbsSurvey, NBS_BOOTSTRAP } from "../shared/nbsMarketSurvey.ts";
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
  const survey = parseNbsSurvey(
    readFileSync("tests/fixtures/prices/nbs-nov2026.html", "utf8"),
    NBS_BOOTSTRAP[0],
    Date.parse("2026-12-02T10:00:00Z"),
  )[0];
  const insertSignal = (r) =>
    db.exec(
      `insert into public.market_engine_signals select * from jsonb_populate_record(null::public.market_engine_signals,'${JSON.stringify(r).replace(/'/g, "''")}');`,
    );
  await insertSignal(survey);
  await assert.rejects(
    insertSignal({
      ...survey,
      id: "TEST_ONLY_BAD_TAX",
      details: { ...survey.details, taxStatus: "excluded" },
    }),
  );
  await assert.rejects(
    insertSignal({ ...survey, id: "TEST_ONLY_BAD_UNIT", unit: "USD/kg" }),
  );
  await assert.rejects(
    insertSignal({
      ...survey,
      id: "TEST_ONLY_BAD_PRICE_INPUT",
      details: { ...survey.details, priceInput: true },
    }),
  );
  await assert.rejects(
    insertSignal({
      ...survey,
      id: "TEST_ONLY_BAD_PERMISSION",
      details: { ...survey.details, commercialPrice: true },
    }),
  );
  await insertSignal({
    ...survey,
    id: "TEST_ONLY_OLDER_REDOWNLOADED",
    observed_at: "2026-11-10T00:00:00Z",
    received_at: "2026-12-02T11:00:00Z",
  });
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
    (await db.query("select * from market_engine_signals")).rows.length,
    2,
  );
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
  assert.equal(envelope.context.signals[0].id, survey.id);
  assert.equal(envelope.context.signals.length, 2);
  assert(!Object.hasOwn(envelope.context.signals[0], "context_rank"));
  assert.equal(envelope.observations.length, 0);
  assert(
    envelope.sourceHealth.some(
      (s) =>
        s.source_id === "nbs-circulation" && s.min_interval_seconds === 86400,
    ),
  );
  assert(!JSON.stringify(envelope).includes("private_smm"));
  console.log(
    "PASS ALFA-MA-2 owner-only RLS, service-only inputs, context kind/tax/unit restrictions, observation-date history, atomic cooldown and Retry-After",
  );
} finally {
  await db.close();
}
