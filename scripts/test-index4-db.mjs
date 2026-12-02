import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createMonitorTestDb } from "./monitor-test-db.mjs";
import { bcrpRequest, parseBcrp } from "../shared/bcrp.ts";
import { runMarketEngine4 } from "../shared/marketEngine4.ts";
import { parseContract } from "../shared/prozorroContracts.ts";
import {
  FOUNDRY_GUIDE_URL,
  parseFoundryGuide,
} from "../shared/wholesaleGuidance.ts";
import { actualAdaptiveInput } from "../tests/helpers/adaptive-input.ts";
// Freeze only this isolated fixture database's JS/WASM wall clock; production still uses its real Moscow business date.
const originalNow = Date.now;
Date.now = () => Date.parse("2026-12-02T15:00:00Z");
const db = await createMonitorTestDb(),
  q = (s) => "'" + s.replaceAll("'", "''") + "'";
try {
  await db.exec("set role service_role");
  const now = Date.parse("2026-12-02T15:00:00Z"),
    raw = await readFile("tests/fixtures/data-center/bcrp.response", "utf8"),
    rows = parseBcrp(raw, bcrpRequest(now), now);
  await db.query(
    `select public.data_center_ingest('bcrp',${q(
      JSON.stringify(rows),
    )}::jsonb,${q(bcrpRequest(now))},${q(raw)})`,
  );
  const contracts = JSON.parse(
      await readFile("tests/fixtures/index4/contracts.json", "utf8"),
    ),
    fx = JSON.parse(
      await readFile("tests/fixtures/index4/contract-fx.json", "utf8"),
    );
  const contractRows = contracts.flatMap((c) => parseContract(c, fx, now));
  await db.query(
    `select public.data_center_ingest('prozorro',${q(
      JSON.stringify(contractRows),
    )}::jsonb)`,
  );
  const guidance = parseFoundryGuide(
    await readFile("tests/fixtures/index4/foundry-guide.html", "utf8"),
    JSON.parse(
      await readFile("tests/fixtures/index4/foundry-guide-fx.json", "utf8"),
    ),
    now,
  );
  await db.query(
    `select public.data_center_ingest('foundry-guidance',${q(
      JSON.stringify(guidance),
    )}::jsonb)`,
  );
  const input = (await db.query("select public.alfa_index_inputs() v")).rows[0]
    .v;
  assert.equal(input.daily.length, 126);
  assert.equal(input.contracts.length, 3);
  assert.equal(input.history.length, 0);
  assert.equal(input.calibration.length, 0);
  const report = runMarketEngine4(input, now),
    hash = "c".repeat(64),
    save = (h, r) =>
      db.query(
        `select public.alfa_index_save('${h}',${q(
          JSON.stringify(r),
        )}::jsonb) n`,
      );
  assert.equal(report.experimentalMetals, 6);
  assert.equal((await save(hash, report)).rows[0].n, 1);
  assert.equal((await save(hash, report)).rows[0].n, 0);
  assert.equal(
    report.metals.find((m) => m.metalId === "molybdenum").contractEvidence
      .length,
    2,
  );
  assert.equal(report.commercialExperimentalMetals, 0);
  assert.equal(
    (await db.query("select count(*) n from alfa_index_reports")).rows[0].n,
    1,
  );
  assert.equal(
    (await db.query("select count(*) n from alfa_index_history")).rows[0].n,
    13,
  );
  assert.equal(
    (
      await db.query(
        "select count(*) n from alfa_index_history where usd_kg is not null",
      )
    ).rows[0].n,
    6,
  );
  assert.equal(
    report.metals.find((m) => m.metalId === "molybdenum").minimum,
    null,
  );
  assert.equal(
    report.metals.find((m) => m.metalId === "molybdenum").category,
    "insufficient",
  );
  const mislabeled = {
    ...report,
    metals: report.metals.map((m) =>
      m.metalId === "molybdenum" ? { ...m, category: "confirmed" } : m,
    ),
  };
  await assert.rejects(save("e".repeat(64), mislabeled));
  // Current-day writes do not recursively change today's input fingerprint or fabricate yesterday's history.
  assert.equal(
    (await db.query("select public.alfa_index_inputs() v")).rows[0].v
      .inputRevision,
    input.inputRevision,
  );
  for (const mutate of [
    (m) => ({ ...m, eligiblePublic: true }),
    (m) => ({ ...m, minimum: null }),
    (m) => ({ ...m, usdKg: -1 }),
  ]) {
    const bad = {
      ...report,
      metals: report.metals.map((m) =>
        m.metalId === "copper" ? mutate(m) : m,
      ),
    };
    await assert.rejects(save("d".repeat(64), bad));
  }
  assert.equal(
    (await db.query("select count(*) n from alfa_index_reports")).rows[0].n,
    1,
  );
  const fullReport = runMarketEngine4(actualAdaptiveInput(), now);
  assert.equal(fullReport.experimentalMetals, 7);
  assert.equal((await save("f".repeat(64), fullReport)).rows[0].n, 1);
  assert.equal(
    (
      await db.query(
        "select count(*) n from alfa_index_history where report_id=(select id from alfa_index_reports where input_hash='" +
          "f".repeat(64) +
          "') and usd_kg is not null",
      )
    ).rows[0].n,
    7,
  );
  const owner = "11111111-1111-4111-8111-111111111111",
    other = "22222222-2222-4222-8222-222222222222";
  await db.exec(
    `reset role;insert into auth.users(id) values('${owner}'),('${other}');insert into analytics_internal.smm_owner_access(user_id) values('${owner}');create or replace function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;grant usage on schema auth to authenticated;select set_config('test.uid','${owner}',false);set role authenticated;`,
  );
  assert.equal(
    (await db.query("select count(*) n from alfa_index_reports")).rows[0].n,
    2,
  );
  assert.equal(
    (await db.query("select count(*) n from alfa_index_history")).rows[0].n,
    26,
  );
  for (const sql of [
    "select public.alfa_index_inputs()",
    "select public.alfa_index_automation_status()",
    `select public.alfa_index_save('${hash}','{}'::jsonb)`,
    "select * from analytics_internal.alfa_index_calibration",
    "delete from alfa_index_history",
  ]) {
    await assert.rejects(db.exec(sql));
  }
  await db.exec(
    `reset role;select set_config('test.uid','${other}',false);set role authenticated;`,
  );
  assert.equal(
    (await db.query("select count(*) n from alfa_index_reports")).rows[0].n,
    0,
  );
  assert.equal(
    (await db.query("select count(*) n from alfa_index_history")).rows[0].n,
    0,
  );
  await db.exec("reset role;set role anon");
  await assert.rejects(db.exec("select * from alfa_index_reports"));
  await assert.rejects(db.exec("select * from alfa_index_history"));
  console.log(
    "PASS ALFA INDEX all-migration compatibility, 126 real daily inputs/seven wholesale/reference estimates plus preserved product costs, atomic immutable report/13-point history, dedup/fingerprint, failed-publication rollback and owner/other/anon RLS",
  );
} finally {
  Date.now = originalNow;
  await db.close();
}
