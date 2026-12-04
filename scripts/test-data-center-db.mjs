import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createMonitorTestDb } from "./monitor-test-db.mjs";
import { parseEurostat, eurostatRequest } from "../shared/dataCenter.ts";
await import("./prepare-data-center-catalog.mjs");
const db = await createMonitorTestDb();
const literal = (s) => "'" + s.replace(/'/g, "''") + "'";
try {
  await db.exec(await readFile("work/data-center/catalog-seed.sql", "utf8"));
  const records = parseEurostat(
    JSON.parse(
      await readFile("tests/fixtures/data-center/eurostat.json", "utf8"),
    ),
    eurostatRequest(),
  );
  const row = records.find((r) => r.metalIds.includes("niobium"));
  const ingest = (id, rows, url = null, body = null) =>
    db.query(
      `select public.data_center_ingest(${literal(id)},${literal(JSON.stringify(rows))}::jsonb,${url ? literal(url) : "null"},${body ? literal(body) : "null"}) n`,
    );
  await db.exec("set role service_role");
  assert.equal(
    (await ingest("eurostat", [row], row.sourceUrl, "TEST_ONLY_RAW")).rows[0].n,
    1,
  );
  assert.equal(
    (await ingest("eurostat", [row], row.sourceUrl, "TEST_ONLY_RAW")).rows[0].n,
    0,
  );
  assert.equal(
    (
      await ingest(
        "eurostat",
        [{ ...row, value: row.value + 1 }],
        row.sourceUrl,
        "TEST_ONLY_CORRECTION",
      )
    ).rows[0].n,
    1,
  );
  assert.equal(
    (await db.query("select count(*) n from data_center_observations")).rows[0]
      .n,
    2,
  );
  assert.equal(
    (await db.query("select count(*) n from data_center_latest")).rows[0].n,
    1,
  );
  await assert.rejects(ingest("cme-comex", [row]));
  await assert.rejects(ingest("eurostat", [{ ...row, isPriceInput: true }]));
  await assert.rejects(
    ingest("eurostat", [{ ...row, sourceUrl: "https://attacker.example/" }]),
  );
  await assert.rejects(
    ingest("eurostat", [
      { ...row, kind: "executed_trade", allocatedToMetal: false },
    ]),
  );
  const first = (
    await db.query("select public.data_center_claim('eurostat') v")
  ).rows[0].v;
  assert(first?.token);
  assert.equal(
    (await db.query("select public.data_center_claim('eurostat') v")).rows[0].v,
    null,
  );
  await db.exec(
    `select public.data_center_finish('eurostat','${first.token}','dc_source_rate_limited','{}',0,172800);`,
  );
  assert(
    Number(
      (
        await db.query(
          "select extract(epoch from next_allowed_at-now()) seconds from analytics_internal.data_center_state where source_id='eurostat'",
        )
      ).rows[0].seconds,
    ) > 172790,
  );
  const source = (
    await db.query(
      "select connected,working,observations from data_center_source_status where id='eurostat'",
    )
  ).rows[0];
  assert(source.connected);
  assert.equal(source.working, false);
  assert.equal(Number(source.observations), 1);
  const owner = "11111111-1111-4111-8111-111111111111",
    other = "22222222-2222-4222-8222-222222222222";
  await db.exec(
    `reset role;insert into auth.users(id) values('${owner}'),('${other}');insert into analytics_internal.smm_owner_access(user_id) values('${owner}');create or replace function auth.uid() returns uuid language sql as $$select nullif(current_setting('test.uid',true),'')::uuid$$;grant usage on schema auth to authenticated;select set_config('test.uid','${owner}',false);set role authenticated;`,
  );
  assert.equal(
    (await db.query("select count(*) n from data_center_source_status")).rows[0]
      .n,
    146,
  );
  assert.equal(
    (await db.query("select count(*) n from data_center_latest")).rows[0].n,
    1,
  );
  assert.equal(
    (await db.query("select count(*) n from data_center_coverage")).rows[0].n,
    13,
  );
  for (const sql of [
    "select public.data_center_sync_existing()",
    "select public.data_center_claim('ecb')",
    "select * from analytics_internal.data_center_payloads",
    "update data_center_sources set can_collect=true",
    "delete from data_center_observations",
  ])
    await assert.rejects(db.exec(sql));
  await db.exec(
    `reset role;select set_config('test.uid','${other}',false);set role authenticated;`,
  );
  assert.equal(
    (await db.query("select count(*) n from data_center_latest")).rows[0].n,
    0,
  );
  assert.equal(
    (await db.query("select count(*) n from data_center_source_status")).rows[0]
      .n,
    0,
  );
  assert.equal(
    (await db.query("select count(*) n from data_center_coverage")).rows[0].n,
    0,
  );
  await db.exec("reset role;set role anon");
  for (const sql of [
    "select * from data_center_observations",
    "select * from data_center_latest",
    "select * from data_center_source_status",
    "select public.data_center_sync_existing()",
  ])
    await assert.rejects(db.exec(sql));
  await db.exec("reset role;set role service_role");
  const synced = (await db.query("select public.data_center_sync_existing() v"))
    .rows[0].v;
  assert.equal(synced["world-bank"].newRevisions, 0);
  console.log(
    "PASS DATA CENTER registry, append-only revisions/dedup, strict origin/stage constraints, free source gating, Retry-After, owner-only RLS and isolated public prices",
  );
} finally {
  await db.close();
}
