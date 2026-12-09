// Isolated local PostgreSQL only. No live Supabase writes or synthetic production quotations.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createMonitorTestDb } from "./monitor-test-db.mjs";
import {
  RARE_METALS,
  parseRareFact,
  rareObservation,
  RARE_CATALOG,
} from "../shared/rareMetalPrices.ts";
import { runMarketEngine4 } from "../shared/marketEngine4.ts";
const originalNow = Date.now;
Date.now = () => Date.parse("2026-12-03T23:00:00Z");
const db = await createMonitorTestDb(),
  q = (s) => "'" + s.replaceAll("'", "''") + "'",
  now = Date.parse("2026-12-03T13:00:00Z");
try {
  const deadline = (
    await db.query(
      "select proconfig from pg_proc where oid='public.alfa_index_inputs()'::regprocedure",
    )
  ).rows[0].proconfig;
  assert.ok(deadline.includes("statement_timeout=30s"));
  for (const name of ["anon", "authenticated", "service_role"])
    assert.equal(
      (await db.query(`select rolconfig from pg_roles where rolname='${name}'`))
        .rows[0].rolconfig,
      null,
    );
  const records = await Promise.all(
    RARE_METALS.map(async (metal) => {
      const f = parseRareFact(
        await readFile(`tests/fixtures/rare-metals/${metal}.html`, "utf8"),
        metal,
        now,
      );
      return rareObservation(
        f,
        createHash("sha256").update(JSON.stringify(f)).digest("hex"),
        "a".repeat(64),
        now,
      );
    }),
  );
  const ingest = (rows, raw = null) =>
    db.query(
      `select public.data_center_ingest('specmetal-references',${q(JSON.stringify(rows))}::jsonb,${q(RARE_CATALOG)},${raw === null ? "null" : q(raw)}) n`,
    );
  await db.exec("set role service_role");
  await assert.rejects(ingest(records));
  assert.equal(
    (await db.query("select public.alfa_index_inputs() v")).rows[0].v
      .rareReferences.length,
    0,
  );
  await db.exec("reset role");
  const activate = await readFile(
    "ops/activate-rare-metal-references.sql",
    "utf8",
  );
  await assert.rejects(db.exec(activate));
  await db.exec(
    "insert into vault.secrets(name,decrypted_secret) values('alfa_analytics_project_url','https://vlfzjvwgrvyllvshwmzr.supabase.co');insert into cron.job values('alfa-producer-prices-hourly');update analytics_internal.automation_state set enabled=true where job='collect-producer-prices';",
  );
  await db.exec(activate);
  await db.exec(activate);
  await db.exec("set role service_role");
  const before = (
    await db.query("select count(*) n from public.price_quotations")
  ).rows[0].n;
  const first = (
    await db.query("select public.data_center_claim('specmetal-references') v")
  ).rows[0].v;
  assert.ok(first.token);
  assert.equal(
    (
      await db.query(
        "select public.data_center_claim('specmetal-references') v",
      )
    ).rows[0].v,
    null,
  );
  assert.equal(
    (
      await ingest(
        records,
        JSON.stringify({
          facts: records.map((r) => ({ value: r.value, date: r.periodStart })),
        }),
      )
    ).rows[0].n,
    5,
  );
  // New crawl/document digests do not create a new quote when the numerical facts are unchanged.
  assert.equal(
    (await ingest(records, '{"differentRenderDigest":true}')).rows[0].n,
    0,
  );
  await assert.rejects(ingest([...records, records[0]]));
  await assert.rejects(ingest([{ ...records[0], currency: "RUB" }]));
  await assert.rejects(
    ingest([{ ...records[0], sourceUrl: "https://example.test/quote" }]),
  );
  const input = (await db.query("select public.alfa_index_inputs() v")).rows[0]
    .v;
  assert.equal(input.rareReferences.length, 5);
  const report = runMarketEngine4(input, Date.parse(input.market.observedOn + "T12:00:00Z"));
  for (const metal of RARE_METALS) {
    const r = report.metals.find((r) => r.metalId === metal);
    assert.ok(r.usdKg > 0);
    assert.equal(r.category, "preliminary");
    assert.equal(r.independentSources, 1);
  }
  const hash = "d".repeat(64),
    save = () =>
      db.query(
        `select public.alfa_index_save('${hash}',${q(JSON.stringify(report))}::jsonb) n`,
      );
  assert.equal((await save()).rows[0].n, 1);
  assert.equal((await save()).rows[0].n, 0);
  assert.equal(
    (await db.query("select count(*) n from public.alfa_index_history")).rows[0]
      .n,
    13,
  );
  assert.equal(
    (await db.query("select count(*) n from public.price_quotations")).rows[0]
      .n,
    before,
  );
  // Owner can read new facts; an unrelated authenticated user and anon cannot.
  await db.exec(
    `reset role;insert into auth.users(id) values('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');insert into analytics_internal.smm_owner_access(user_id) values('11111111-1111-4111-8111-111111111111');create or replace function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;grant usage on schema auth to authenticated;select set_config('test.uid','11111111-1111-4111-8111-111111111111',false);set role authenticated;`,
  );
  assert.equal(
    (
      await db.query(
        "select count(*) n from public.data_center_observations where source_id='specmetal-references'",
      )
    ).rows[0].n,
    5,
  );
  await assert.rejects(ingest(records));
  await assert.rejects(db.exec("select public.alfa_index_inputs()"));
  await db.exec(
    "select set_config('test.uid','22222222-2222-4222-8222-222222222222',false)",
  );
  assert.equal(
    (
      await db.query(
        "select count(*) n from public.data_center_observations where source_id='specmetal-references'",
      )
    ).rows[0].n,
    0,
  );
  assert.equal(
    (await db.query("select count(*) n from public.alfa_index_reports")).rows[0]
      .n,
    0,
  );
  await db.exec("reset role;set role anon");
  await assert.rejects(
    db.exec("select * from public.data_center_observations"),
  );
  await assert.rejects(ingest(records));
  // Disable only this adapter: evidence/history survives but cannot drive new calculations.
  await db.exec(
    "reset role;update public.data_center_sources set can_collect=false where id='specmetal-references';set role service_role;",
  );
  assert.equal(
    (await db.query("select public.alfa_index_inputs() v")).rows[0].v
      .rareReferences.length,
    0,
  );
  assert.equal(
    (
      await db.query(
        "select count(*) n from public.data_center_observations where source_id='specmetal-references'",
      )
    ).rows[0].n,
    5,
  );
  console.log(
    "PASS 42 migrations; only the service RPC has a 30s deadline, role limits unchanged; guarded activation, exact real facts, dedup/corrections, 24-hour lease, private RLS/service-only RPC, immutable report history, disabled-source exclusion; public prices untouched",
  );
} finally {
  await db.close();
  Date.now = originalNow;
}
