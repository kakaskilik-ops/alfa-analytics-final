// Isolated PostgreSQL/WASM only. No live credentials, requests or real Argus labels.
import assert from "node:assert/strict";
import { createMonitorTestDb } from "./monitor-test-db.mjs";
import {
  parseIndexBenchmarks,
  validateIndexHistory,
} from "../shared/indexValidation.ts";
import { runMarketEngine4 } from "../shared/marketEngine4.ts";
const db = await createMonitorTestDb(),
  q = (s) => "'" + s.replaceAll("'", "''") + "'";
try {
  await db.exec("set role service_role");
  const core = (await db.query("select public.alfa_index_inputs() v")).rows[0]
    .v;
  // This scenario's benchmark/report dates are fixed historical fixtures.
  core.market.observedOn = "2026-12-03";
  const r = runMarketEngine4(core, Date.parse("2026-12-03T10:00:00Z"));
  await db.query(
    `select public.alfa_index_save('${"e".repeat(64)}',${q(JSON.stringify(r))}::jsonb)`,
  );
  const rows = parseIndexBenchmarks(
    [
      {
        metal_id: "copper",
        observed_on: "2026-12-03",
        series_name: "TEST_ONLY_NOT_A_REAL_PRICE",
        price: 10,
        currency: "USD",
        unit: "kg",
        grade: "TEST_ONLY",
        form: "cathode",
        region: "TEST_ONLY",
        country: "TEST_ONLY",
        delivery: "TEST_ONLY",
        tax_status: "unknown",
        mass_basis: "product",
        source_url: "https://example.test/TEST_ONLY",
        license_reference: "TEST_ONLY_PERMISSION",
      },
    ],
    true,
    "2026-12-03",
  );
  const ingest = (records) =>
    db.query(
      `select public.import_alfa_index_benchmarks(${q(JSON.stringify(records))}::jsonb) n`,
    );
  assert.equal((await ingest(rows)).rows[0].n, 1);
  assert.equal((await ingest(rows)).rows[0].n, 0);
  const fixed = [{ ...rows[0], price: 11, usdKg: 11 }];
  assert.equal((await ingest(fixed)).rows[0].n, 1);
  assert.equal(
    (await db.query("select count(*) n from public.alfa_index_benchmarks"))
      .rows[0].n,
    2,
  );
  const data = (
    await db.query("select public.alfa_index_validation_inputs() v")
  ).rows[0].v;
  assert.equal(data.benchmarks.length, 1);
  assert.equal(data.benchmarks[0].record.usdKg, 11);
  assert.equal(data.reports.length, 1);
  assert.equal(data.reports[0].metals.length, 13);
  assert.equal(
    validateIndexHistory(data.benchmarks, data.reports, "2026-12-03").windows[0]
      .mape,
    null,
  );
  const after = (await db.query("select public.alfa_index_inputs() v")).rows[0]
    .v;
  assert.equal(
    after.inputRevision,
    core.inputRevision,
    "validation imports cannot alter pricing inputs or calibration",
  );
  await assert.rejects(ingest([{ ...rows[0], usdKg: -1 }]));
  await db.exec(
    `reset role;insert into auth.users(id) values('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');insert into analytics_internal.smm_owner_access(user_id) values('11111111-1111-4111-8111-111111111111');create or replace function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;grant usage on schema auth to authenticated;select set_config('test.uid','11111111-1111-4111-8111-111111111111',false);set role authenticated;`,
  );
  assert.equal(
    (await db.query("select count(*) n from public.alfa_index_benchmarks"))
      .rows[0].n,
    2,
  );
  await assert.rejects(ingest(rows));
  await assert.rejects(db.exec("select public.alfa_index_validation_inputs()"));
  await assert.rejects(db.exec("delete from public.alfa_index_benchmarks"));
  await db.exec(
    "select set_config('test.uid','22222222-2222-4222-8222-222222222222',false)",
  );
  assert.equal(
    (await db.query("select count(*) n from public.alfa_index_benchmarks"))
      .rows[0].n,
    0,
  );
  await db.exec("reset role;set role anon");
  await assert.rejects(db.exec("select * from public.alfa_index_benchmarks"));
  await assert.rejects(ingest(rows));
  await assert.rejects(db.exec("select public.alfa_index_validation_inputs()"));
  console.log(
    "PASS append-only private benchmark revisions/dedup, strict service RPC, actual owner/other/anon RLS; pricing-input hash unchanged",
  );
} finally {
  await db.close();
}
