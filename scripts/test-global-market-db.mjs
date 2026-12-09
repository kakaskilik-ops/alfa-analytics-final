// Isolated PostgreSQL fixtures only. No live credentials, public price writes or quota resets.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createMonitorTestDb } from "./monitor-test-db.mjs";
import {
  CURRENT_TIN_CHAIN,
  CURRENT_TIN_PROFILE,
  CURRENT_TIN_RIGHTS,
  CURRENT_TIN_TERMS_HASH,
} from "../shared/currentMarketReferences.ts";
import {
  globalRareObservation,
  parseGlobalRareFact,
  GLOBAL_RARE_PROFILES,
} from "../shared/globalRareProfiles.ts";

const originalNow = Date.now;
Date.now = () => Date.parse("2026-12-03T23:00:00Z");
const db = await createMonitorTestDb();
const q = (s) => "'" + s.replaceAll("'", "''") + "'";
const now = Date.parse("2026-12-03T23:00:00Z");
const sourceIds = ["westmetall-cash", "specmetal-references-extended", "fcx-sec-realizations"];
const range = {
  ...JSON.parse(await readFile("tests/fixtures/index-ranges/summaries.json", "utf8")).find((r) => r.metalId === "tin"),
  profile: CURRENT_TIN_PROFILE,
  termsSha256: CURRENT_TIN_TERMS_HASH,
  anchorDate: "2026-12-02",
  anchorUsdKg: 41.9,
  minimum: 38.2,
  maximum: 55.1,
};
const tin = {
  sourceId: "westmetall-cash", recordKey: "LME_Sn_cash:2026-12-02", metalIds: ["tin"],
  kind: "statistical_indicator", metric: "dated_cash_reference", value: 41900,
  unit: "USD/ton", currency: "USD", periodStart: "2026-12-02", periodEnd: "2026-12-02",
  datePrecision: "day", sourceUpdatedAt: null, sourceUrl: range.sourceUrl,
  region: "LME international reference; physical delivery undisclosed",
  specification: { profile: CURRENT_TIN_PROFILE, marketBasis: "exchange_cash", contract: "LME Tin Cash-Settlement", grade: "not_disclosed", form: "cash_settlement_reference", taxStatus: "unknown", massBasis: "product" },
  quality: { status: "accepted", reasons: [] },
  provenance: { publisher: "Westmetall GmbH & Co. KG", upstream: "LME", independenceGroup: CURRENT_TIN_CHAIN,
    rightsScope: CURRENT_TIN_RIGHTS, publicRedistribution: false, termsSha256: CURRENT_TIN_TERMS_HASH,
    documentSha256: range.documentSha256, licenseUrl: "https://www.westmetall.com/en/impressum.html", overviewReconciled: true,
    normalization: { method: "metric_tonne_to_kg", factor: 0.001, usdPerKg: 41.9 } },
  range, isPriceInput: false,
};
const rareRow = (metal, values, dates) => {
  const p = GLOBAL_RARE_PROFILES[metal];
  const html = `<h1>${p.title}</h1>${p.grade ? `<div class="sub">Содержание: ${p.grade}</div>` : ""}<div class="sub">Индекс металла: ${p.code}</div><script>var item = ${JSON.stringify({ label: p.chartUnit, labels: dates, data: values })};</script>`;
  return globalRareObservation(parseGlobalRareFact(html, metal, now), "a".repeat(64), "d26c51db2c5e1aebfdb4085953a81aef15d329c1a9e158bf073e0ef13127c711", now);
};
const chromium = rareRow("chromium", [9541, 9545], ["02.12.2026", "03.12.2026"]);
const cobalt = rareRow("cobalt", [33080, 46150], ["23.11.2026", "01.12.2026"]);
const fcx = {
  recordKey: "fcx:2026Q3:molybdenum:realized", metalIds: ["molybdenum"], kind: "statistical_indicator",
  metric: "producer_realized_unit_revenue", value: 32.46, unit: "USD/lb contained Mo", currency: "USD",
  periodStart: "2026-07-01", periodEnd: "2026-09-30", datePrecision: "period", sourceUpdatedAt: null,
  sourceUrl: "https://www.sec.gov/Archives/edgar/data/831259/000083125926000045/a3q2026exhibit991.htm",
  region: "FCX consolidated operations; destination mix not disclosed",
  specification: { productForm: "consolidated_product_mix_not_pure_metal_quote", purity: null, taxStatus: "unknown", deliveryTerms: "actual consolidated third-party contract terms; mixed", basis: "recoverable_contained_metal", periodAggregation: "three_month_average_realized_price", salesRecoverableLb: 22000000, forecast: false, directMetalConversionAllowed: false },
  quality: { status: "accepted", reasons: ["historical_quarterly_producer_statistic_not_current_spot"] },
  provenance: { publisher: "Freeport-McMoRan", independentChain: "freeport-mcmoran", regulatoryRepository: "SEC EDGAR Exhibit 99.1", documentSha256: "b".repeat(64), publicationDate: "2026-10-27", rightsScope: "owner_private_regulatory_numerical_statistics", robotsUrl: "https://www.sec.gov/robots.txt", fairAccessUrl: "https://www.sec.gov/about/developer-resources", isCurrentQuote: false, admitAsPhysicalPrice: false },
  isPriceInput: false,
};
const ingest = (source, rows, body = null) => db.query(`select public.data_center_ingest(${q(source)},${q(JSON.stringify(rows))}::jsonb,null,${body === null ? "null" : q(body)}) n`);
const inputs = async () => (await db.query("select public.alfa_index_inputs() v")).rows[0].v;
const rangeSave = (rows) => db.query(`select public.alfa_index_range_save(${q(JSON.stringify(rows))}::jsonb) n`);
try {
  assert.equal((await db.query(`select count(*) n from public.data_center_sources where id in(${sourceIds.map(q).join(",")}) and not can_collect`)).rows[0].n, 3);
  assert.equal((await db.query("select enabled from analytics_internal.automation_state where job='collect-global-producer-evidence'")).rows[0].enabled, false);
  assert.equal((await db.query("select proconfig from pg_proc where oid='public.alfa_index_inputs()'::regprocedure")).rows[0].proconfig.includes("statement_timeout=30s"), true);
  const before = (await db.query("select count(*) n from public.price_quotations")).rows[0].n;
  await db.exec("set role service_role");
  await assert.rejects(ingest(sourceIds[0], [tin]), /dc_source_not_approved/);
  assert.deepEqual((await inputs()).currentReferences, []);
  await db.exec(`reset role;update public.data_center_sources set can_collect=true where id in(${sourceIds.map(q).join(",")});update public.data_center_health set adapter_enabled=true where source_id in(${sourceIds.map(q).join(",")});set role service_role`);
  for (const [source, records] of [[sourceIds[0], [tin]], [sourceIds[1], [chromium, cobalt]], [sourceIds[2], [fcx]]]) {
    const lease = (await db.query(`select public.data_center_claim(${q(source)}) v`)).rows[0].v;
    if (source !== sourceIds[0]) assert.ok(lease.token);
    else assert.equal(lease, null);
    assert.equal((await db.query(`select public.data_center_claim(${q(source)}) v`)).rows[0].v, null);
    assert.equal((await ingest(source, records)).rows[0].n, records.length);
    assert.equal((await ingest(source, records)).rows[0].n, 0);
  }
  const input = await inputs();
  assert.equal(input.inputSnapshotChangeId, 3);
  assert.ok(Number.isFinite(Date.parse(input.inputSnapshotAt)));
  const same = await inputs();
  assert.equal(same.inputRevision, input.inputRevision);
  assert.equal(same.inputSnapshotChangeId, input.inputSnapshotChangeId);
  assert.equal(input.currentReferences.length, 1);
  assert.equal(input.currentReferences[0].value, 41900);
  assert.equal(input.extendedRareReferences.length, 1);
  assert.deepEqual(input.extendedRareReferences[0].metalIds, ["chromium"]);
  assert.equal(input.globalProducerEvidence.length, 1);
  assert.equal(input.globalProducerEvidence[0].periodEnd, "2026-09-30");
  assert.equal((await db.query("select quality_status from public.data_center_observations where source_id='specmetal-references-extended' and metal_ids=array['cobalt']")).rows[0].quality_status, "quarantined");
  for (const row of [
    { ...tin, unit: "USD/kg" }, { ...tin, sourceUrl: "https://www.westmetall.com/en/markdaten.php?field=LME_Sn_3m" },
    { ...tin, kind: "executed_trade" }, { ...tin, isPriceInput: true },
    { ...tin, specification: { ...tin.specification, taxStatus: "excluded" } },
    { ...tin, provenance: { ...tin.provenance, normalization: { method: "metric_tonne_to_kg", factor: 1, usdPerKg: 41900 } } },
    { ...tin, provenance: { ...tin.provenance, publicRedistribution: true } },
    { ...tin, provenance: { ...tin.provenance, termsSha256: "c".repeat(64) } },
  ]) await assert.rejects(ingest(sourceIds[0], [row]));
  await assert.rejects(ingest(sourceIds[0], [tin, tin]));
  await assert.rejects(ingest(sourceIds[0], [tin], "x".repeat(16385)));
  for (const row of [
    { ...cobalt, quality: { status: "accepted", reasons: [] } },
    { ...chromium, unit: "USD/kg" },
    { ...chromium, specification: { ...chromium.specification, grade: "Cr2O3" } },
    { ...chromium, provenance: { ...chromium.provenance, termsSha256: null } },
  ]) await assert.rejects(ingest(sourceIds[1], [row]));
  for (const row of [
    { ...fcx, periodEnd: "2026-12-03" }, { ...fcx, kind: "commercial_offer" },
    { ...fcx, unit: "USD/kg" }, { ...fcx, sourceUrl: "https://www.fcx.com/financials" },
    { ...fcx, specification: { ...fcx.specification, directMetalConversionAllowed: true } },
    { ...fcx, provenance: { ...fcx.provenance, isCurrentQuote: true } },
  ]) await assert.rejects(ingest(sourceIds[2], [row]));
  assert.equal((await rangeSave([range])).rows[0].n, 1);
  assert.equal((await rangeSave([range])).rows[0].n, 0);
  const crRange = { ...range, sourceId: sourceIds[1], metalId: "chromium", profile: "specmetal-references:CR:USD_kg:product:tax_unknown:region_undisclosed", sourceUrl: chromium.sourceUrl, termsSha256: chromium.provenance.termsSha256, end: "2026-12-03", anchorDate: "2026-12-03", anchorUsdKg: 9.545, minimum: 9.541, maximum: 9.545 };
  assert.equal((await rangeSave([crRange])).rows[0].n, 1);
  await assert.rejects(rangeSave([{ ...crRange, metalId: "cobalt" }]));
  await assert.rejects(rangeSave([{ ...range, termsSha256: "a".repeat(64) }]));
  assert.equal((await db.query("select count(*) n from public.price_quotations")).rows[0].n, before);
  await db.exec("reset role;insert into auth.users(id) values('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');insert into analytics_internal.smm_owner_access(user_id) values('11111111-1111-4111-8111-111111111111');create or replace function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;grant usage on schema auth to authenticated;select set_config('test.uid','11111111-1111-4111-8111-111111111111',false);set role authenticated");
  assert.equal((await db.query("select count(*) n from public.data_center_observations")).rows[0].n, 4);
  assert.equal((await db.query("select count(*) n from public.alfa_index_range_summaries")).rows[0].n, 2);
  await assert.rejects(ingest(sourceIds[0], [tin]));
  await assert.rejects(inputs());
  await db.exec("select set_config('test.uid','22222222-2222-4222-8222-222222222222',false)");
  assert.equal((await db.query("select count(*) n from public.data_center_observations")).rows[0].n, 0);
  assert.equal((await db.query("select count(*) n from public.alfa_index_range_summaries")).rows[0].n, 0);
  await db.exec("reset role;set role anon");
  await assert.rejects(db.exec("select * from public.data_center_observations"));
  await assert.rejects(inputs());
  await db.exec(`reset role;update public.data_center_sources set can_collect=false where id in(${sourceIds.map(q).join(",")});set role service_role`);
  const disabled = await inputs();
  assert.deepEqual(disabled.currentReferences, []);
  assert.deepEqual(disabled.extendedRareReferences, []);
  assert.deepEqual(disabled.globalProducerEvidence, []);
  assert.equal((await db.query("select count(*) n from public.data_center_observations")).rows[0].n, 4);
  console.log("PASS 43 migrations: exact cash/Cr/Co/SEC semantics, quarantine, tax/unit guards, bounded excerpts, semantic dedup, 24h leases, disabled source exclusion, scoped timeout, service RPCs and owner RLS; public prices and old history unchanged");
} finally {
  await db.close();
  Date.now = originalNow;
}
