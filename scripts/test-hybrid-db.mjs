// Isolated PostgreSQL/WASM only. Network, Auth, Vault and pg_cron dispatch are test stubs, never production calls.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createMonitorTestDb } from "./monitor-test-db.mjs";
import { parseImfMarkets, IMF_REQUEST } from "../shared/imfMarkets.ts";
import { runMarketEngine4, ENGINE4_REVISION } from "../shared/marketEngine4.ts";
const originalNow = Date.now;
Date.now = () => Date.parse("2026-12-03T00:00:00Z");
const db = await createMonitorTestDb(),
  q = (s) => "'" + s.replaceAll("'", "''") + "'";
try {
  await db.exec("set role service_role");
  const producerRows = JSON.parse(
    await readFile("tests/fixtures/producers/observations.json", "utf8"),
  );
  const ingestProducers = async (rows) =>
    (
      await db.query(
        `select public.data_center_ingest('vedanta-producers',${q(JSON.stringify(rows))}::jsonb) n`,
      )
    ).rows[0].n;
  assert.equal(await ingestProducers(producerRows), 4);
  assert.equal(await ingestProducers(producerRows), 0);
  await assert.rejects(
    ingestProducers([
      { ...producerRows[0], sourceUrl: "https://unreviewed.example/quote.pdf" },
    ]),
  );
  const raw = await readFile("tests/fixtures/hybrid/imf-pcps.csv", "utf8"),
    rows = parseImfMarkets(raw, IMF_REQUEST, Date.now());
  let saved = 0;
  for (let offset = 0; offset < rows.length; offset += 500)
    saved += (
      await db.query(
        `select public.data_center_ingest('imf-pcps',${q(JSON.stringify(rows.slice(offset, offset + 500)))}::jsonb) n`,
      )
    ).rows[0].n;
  assert.equal(saved, 2625);
  const repeat = await db.query(
    `select public.data_center_ingest('imf-pcps',${q(JSON.stringify(rows.slice(0, 100)))}::jsonb) n`,
  );
  assert.equal(repeat.rows[0].n, 0);
  const input = (await db.query("select public.alfa_index_inputs() v")).rows[0]
    .v;
  assert.equal(input.relatedMarkets.length, 2625);
  assert.equal(input.producerEvidence.length, 4);
  assert.equal(
    input.relatedMarkets.find((r) => r.code === "PLMMODY").role,
    "related_material_only",
  );
  const report = runMarketEngine4(input, Date.now());
  assert.equal(
    report.metals.find((r) => r.metalId === "cobalt").category,
    "preliminary",
  );
  assert.equal(
    report.metals.find((r) => r.metalId === "molybdenum").usdKg,
    null,
  );
  assert.equal(
    report.metals.find((r) => r.metalId === "zinc").producerEvidence[0]
      .originalValue,
    386300,
  );
  assert.equal(
    report.metals.find((r) => r.metalId === "zinc").producerEvidence[0]
      .independentValidation,
    false,
  );
  assert.equal(
    report.metals.find((r) => r.metalId === "aluminum").producerEvidence[0]
      .specification.taxStatus,
    "unknown",
  );
  await db.query(
    `select public.alfa_index_save('${"a".repeat(64)}',${q(JSON.stringify(report))}::jsonb)`,
  );
  const publicPrices = (
    await db.query("select count(*) n from public.price_quotations")
  ).rows[0].n;
  assert.equal(
    (await db.query("select count(*) n from public.alfa_index_history")).rows[0]
      .n,
    13,
  );
  // The scheduler can only be executed by its database owner (pg_cron), not any browser or API role.
  await assert.rejects(
    db.exec("select analytics_internal.dispatch_alfa_index()"),
  );
  await db.exec(`reset role;create schema net;create table net.test_requests(id bigserial,url text,headers jsonb,body jsonb);create function net.http_post(url text,headers jsonb,body jsonb,timeout_milliseconds integer) returns bigint language sql as $$insert into net.test_requests(url,headers,body) values(url,headers,body) returning id$$;
 insert into vault.secrets(name,decrypted_secret) values('alfa_analytics_project_url','https://vlfzjvwgrvyllvshwmzr.supabase.co');`);
  const dispatch = async () =>
    (await db.query("select analytics_internal.dispatch_alfa_index() v"))
      .rows[0].v;
  assert.equal((await dispatch()).reason, "disabled");
  await db.exec(
    "update analytics_internal.automation_state set enabled=true,last_started_at=now()-interval '10 minutes' where job='compute-alfa-index'",
  );
  assert.equal((await dispatch()).queued, true);
  assert.equal((await dispatch()).reason, "retry_interval");
  assert.equal(
    (await db.query("select count(*) n from net.test_requests")).rows[0].n,
    1,
  );
  assert.equal(
    (await db.query("select body->>'trigger' v from net.test_requests")).rows[0]
      .v,
    "scheduled",
  );
  assert.equal(
    (await db.query("select url from net.test_requests")).rows[0].url,
    "https://vlfzjvwgrvyllvshwmzr.supabase.co/functions/v1/compute-alfa-index",
  );
  const clearDispatch = () =>
    db.exec(
      "update analytics_internal.alfa_index_schedule set last_dispatched_at=now()-interval '10 minutes'",
    );
  await clearDispatch();
  await db.exec(
    "update analytics_internal.automation_state set last_started_at=now() where job='compute-alfa-index'",
  );
  assert.equal((await dispatch()).reason, "retry_interval");
  await db.exec(
    "update analytics_internal.automation_state set last_started_at=now()-interval '10 minutes',lease_until=now()+interval '1 minute' where job='compute-alfa-index'",
  );
  assert.equal((await dispatch()).reason, "lease_running");
  await db.exec(
    "update analytics_internal.automation_state set lease_until=null where job='compute-alfa-index'",
  );
  // A separately saved report is not proof of a successful scheduled run.
  assert.equal((await dispatch()).queued, true);
  await clearDispatch();
  await db.exec(
    `insert into public.automation_runs(job,status,rows_written,started_at,finished_at,details) values('compute-alfa-index','success',1,now()-interval '2 seconds',now(),'{"revision":"${ENGINE4_REVISION}","cached":false}')`,
  );
  assert.equal((await dispatch()).reason, "current");
  // A newer release satisfies an older required revision, preventing an endless five-minute revision mismatch loop.
  await db.exec(
    "update public.alfa_index_reports set report=jsonb_set(report,'{revision}','\"2026-12-03.3\"');update public.automation_runs set details=jsonb_set(details,'{revision}','\"2026-12-03.3\"') where job='compute-alfa-index'",
  );
  assert.equal((await dispatch()).reason, "current");
  // An old success does not cover the current daily due time: retry remains possible, without resetting a claim.
  await db.exec(
    "update public.automation_runs set started_at=now()-interval '2 days',finished_at=now()-interval '2 days' where job='compute-alfa-index'",
  );
  assert.equal((await dispatch()).queued, true);
  assert.equal(
    (
      await db.query(
        "select min_interval_seconds from analytics_internal.automation_state where job='compute-alfa-index'",
      )
    ).rows[0].min_interval_seconds,
    300,
  );
  assert.equal(
    (await db.query("select count(*) n from public.price_quotations")).rows[0]
      .n,
    publicPrices,
  );
  for (const role of ["anon", "authenticated"]) {
    await db.exec("set role " + role);
    for (const sql of [
      "select * from analytics_internal.alfa_index_schedule",
      "select analytics_internal.dispatch_alfa_index()",
      "select public.alfa_index_inputs()",
      "select public.alfa_index_automation_status()",
    ])
      await assert.rejects(db.exec(sql));
    await assert.rejects(ingestProducers(producerRows));
    if (role === "authenticated")
      assert.equal(
        (
          await db.query(
            "select count(*) n from public.data_center_latest where source_id='vedanta-producers'",
          )
        ).rows[0].n,
        0,
      );
    else
      await assert.rejects(db.exec("select * from public.data_center_latest"));
    await db.exec("reset role");
  }
  // Activation is idempotent, target-guarded, and retains the daily 21:50 Moscow execution plus retries.
  await db.exec(
    "alter table cron.job add column schedule text;alter table cron.job add column command text;create unique index cron_test_job_name on cron.job(jobname);create function cron.schedule(n text,s text,c text) returns bigint language sql as $$insert into cron.job values(n,s,c) on conflict(jobname) do update set schedule=excluded.schedule,command=excluded.command returning 1::bigint$$;",
  );
  const activate = await readFile("ops/activate-hybrid-index.sql", "utf8");
  await db.exec(activate);
  await db.exec(activate);
  assert.equal(
    (await db.query("select count(*) n from cron.job")).rows[0].n,
    2,
  );
  assert.equal(
    (
      await db.query(
        "select schedule from cron.job where jobname='alfa-index-daily'",
      )
    ).rows[0].schedule,
    "50 18 * * *",
  );
  assert.equal(
    (
      await db.query(
        "select schedule from cron.job where jobname='alfa-index-retry'",
      )
    ).rows[0].schedule,
    "*/5 * * * *",
  );
  await db.exec(
    "update vault.secrets set decrypted_secret='https://wrong-project.example.test' where name='alfa_analytics_project_url'",
  );
  await assert.rejects(db.exec(activate));
  console.log(
    "PASS real IMF corpus → private PostgreSQL inputs → own forecast, oxide separation, dedup and preserved public prices",
  );
  console.log(
    "PASS actual schedule rules: disabled, lease, retry interval, revision-aware catch-up, current-success suppression, next-due recovery, target guard and anon/owner/service denial",
  );
} finally {
  await db.close();
  Date.now = originalNow;
}
