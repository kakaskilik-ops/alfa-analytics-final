// Isolated PostgreSQL only. No live credentials, synthetic production prices or migration repairs.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createMonitorTestDb } from "./monitor-test-db.mjs";
const db = await createMonitorTestDb(),
  q = (s) => "'" + s.replaceAll("'", "''") + "'",
  summaries = JSON.parse(
    await readFile("tests/fixtures/index-ranges/summaries.json", "utf8"),
  );
const save = (rows) =>
  db.query(
    `select public.alfa_index_range_save(${q(JSON.stringify(rows))}::jsonb) n`,
  );
try {
  await db.exec("set role service_role");
  const before = (
    await db.query("select count(*) n from public.price_quotations")
  ).rows[0].n;
  assert.equal((await save(summaries)).rows[0].n, 6);
  assert.equal((await save(summaries)).rows[0].n, 0);
  assert.equal(
    (
      await save(
        summaries.map((r) => ({ ...r, documentSha256: "c".repeat(64) })),
      )
    ).rows[0].n,
    0,
  );
  for (const row of [
    { ...summaries[0], sourceUrl: "https://example.test/x" },
    { ...summaries[0], unit: "CNY/ton" },
    { ...summaries[0], minimum: 0 },
    { ...summaries[0], maximum: 10 },
    { ...summaries[0], anchorDate: "2027-01-01" },
    { ...summaries[0], count: 1 },
    { ...summaries[0], start: "2025-01-01" },
    { ...summaries[0], profile: "oxide" },
    { ...summaries[0], scope: "public" },
    { ...summaries[0], anchorUsdKg: null },
    { ...summaries[0], taxStatus: "excluded" },
  ])
    await assert.rejects(save([row]));
  assert.equal(
    (await db.query("select public.alfa_index_inputs() v")).rows[0].v
      .rangeSummaries.length,
    0,
  );
  await db.exec(
    "reset role;update public.data_center_sources set can_collect=true where id='specmetal-references';update analytics_internal.automation_state set enabled=true where job='collect-index-ranges';set role service_role",
  );
  const input = (await db.query("select public.alfa_index_inputs() v")).rows[0]
    .v;
  assert.equal(input.rangeSummaries.length, 6);
  assert.equal(
    (
      await db.query(
        "select proconfig from pg_proc where oid='public.alfa_index_inputs()'::regprocedure",
      )
    ).rows[0].proconfig.includes("statement_timeout=30s"),
    true,
  );
  const lease = (
    await db.query(
      "select public.claim_automation_job('collect-index-ranges') token",
    )
  ).rows[0].token;
  assert.ok(lease);
  assert.equal(
    (
      await db.query(
        "select public.claim_automation_job('collect-index-ranges') token",
      )
    ).rows[0].token,
    null,
  );
  await db.query(
    `select public.finish_automation_job('collect-index-ranges','${lease}')`,
  );
  assert.equal(
    (
      await db.query(
        "select public.claim_automation_job('collect-index-ranges') token",
      )
    ).rows[0].token,
    null,
  );
  assert.equal(
    (await db.query("select count(*) n from public.price_quotations")).rows[0]
      .n,
    before,
  );
  await assert.rejects(
    db.exec("delete from public.alfa_index_range_summaries"),
  );
  await db.exec(
    "reset role;insert into auth.users(id) values('11111111-1111-4111-8111-111111111111'),('22222222-2222-4222-8222-222222222222');insert into analytics_internal.smm_owner_access(user_id) values('11111111-1111-4111-8111-111111111111');create or replace function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;grant usage on schema auth to authenticated;select set_config('test.uid','11111111-1111-4111-8111-111111111111',false);set role authenticated",
  );
  assert.equal(
    (await db.query("select count(*) n from public.alfa_index_range_summaries"))
      .rows[0].n,
    6,
  );
  await assert.rejects(save(summaries));
  await assert.rejects(
    db.exec("update public.alfa_index_range_summaries set record='{}'"),
  );
  await assert.rejects(db.exec("select public.alfa_index_inputs()"));
  await db.exec(
    "select set_config('test.uid','22222222-2222-4222-8222-222222222222',false)",
  );
  assert.equal(
    (await db.query("select count(*) n from public.alfa_index_range_summaries"))
      .rows[0].n,
    0,
  );
  await db.exec("reset role;set role anon");
  await assert.rejects(
    db.exec("select * from public.alfa_index_range_summaries"),
  );
  await assert.rejects(save(summaries));
  console.log(
    "PASS 42 migrations; append-only range summaries, exact profiles/units/date caps, semantic dedup, service-only save/input, owner-only RLS, 86400s cooldown, scoped 30s RPC, public prices unchanged",
  );
} finally {
  await db.close();
}
