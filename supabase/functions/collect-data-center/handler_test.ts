import { collectCenterSource, handler } from "./handler.ts";
import { guideRobotsAllowed } from "./foundry.ts";
import { collectProducers } from "./producers.ts";
const assert = (v: unknown) => {
  if (!v) throw Error("assertion_failed");
};
const json = (v: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(v), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
Deno.test(
  "producer collection stops before PDFs when licence clauses or robots deny the reviewed use",
  async () => {
    const original = globalThis.fetch;
    try {
      const calls: string[] = [];
      globalThis.fetch = async (input) => {
        const url = String(input);
        calls.push(url);
        return new Response(
          url.endsWith("/robots.txt")
            ? "User-agent: *\nDisallow: /"
            : "No permission for copying",
        );
      };
      try {
        await collectProducers({}, Date.now());
        throw Error("expected_denial");
      } catch (e) {
        assert(
          e instanceof Error && e.message === "dc_producer_robots_disallowed",
        );
      }
      assert(!calls.some((u) => u.includes("amazonaws")));
      globalThis.fetch = async (input) =>
        new Response(
          String(input).endsWith("/robots.txt")
            ? "User-agent: *\nDisallow: /private"
            : "Permission revoked; access by agreement only",
        );
      try {
        await collectProducers({}, Date.now());
        throw Error("expected_denial");
      } catch (e) {
        assert(
          e instanceof Error && e.message === "dc_producer_rights_changed",
        );
      }
    } finally {
      globalThis.fetch = original;
    }
  },
);
Deno.test(
  "supplier guidance obeys robots and declared FX dates; reads only the fixed route and does not combine futures with cash",
  async () => {
    const original = globalThis.fetch,
      now = Date.parse("2026-12-02T18:00:00Z"),
      html = await Deno.readTextFile(
        "tests/fixtures/index4/foundry-guide.html",
      ),
      fx = await Deno.readTextFile(
        "tests/fixtures/index4/foundry-guide-fx.json",
      );
    try {
      const calls: string[] = [];
      globalThis.fetch = async (input) => {
        const u = String(input);
        calls.push(u);
        if (u.endsWith("/robots.txt")) {
          return new Response("User-agent: *\nDisallow: /admin");
        }
        if (u === "https://www.foundrytradejournal.com/news/metal-prices") {
          return new Response(html);
        }
        if (
          u ===
          "https://api.frankfurter.dev/v2/rates?base=GBP&quotes=USD&date=2026-11-16&expand=providers"
        )
          return new Response(fx);
        throw Error("unexpected_network_path");
      };
      const a = await collectCenterSource("foundry-guidance", {}, now);
      assert(
        a.records.length === 5 &&
          calls.length === 3 &&
          a.records.every((r) => !r.isPriceInput),
      );
      calls.length = 0;
      await collectCenterSource("foundry-guidance", a.cursor, now);
      assert(
        calls.length === 2 && !calls.some((u) => u.includes("frankfurter")),
      );
      assert(!guideRobotsAllowed("User-agent: *\nDisallow: /news/"));
      assert(
        guideRobotsAllowed(
          "User-agent: *\nDisallow: /news/\nAllow: /news/metal-prices",
        ),
      );
      globalThis.fetch = async () =>
        new Response("User-agent: *\nDisallow: /news/");
      try {
        await collectCenterSource("foundry-guidance", {}, now);
        throw Error("expected_robots_rejection");
      } catch (e) {
        assert(
          e instanceof Error && e.message === "dc_guide_robots_disallowed",
        );
      }
    } finally {
      globalThis.fetch = original;
    }
  },
);
Deno.test(
  "bounded BCRP history backfill preserves the real overlapping observation, is resumable and runs once",
  async () => {
    const original = globalThis.fetch,
      now = Date.parse("2026-12-02T14:00:00Z"),
      current = await Deno.readTextFile(
        "tests/fixtures/data-center/bcrp.response",
      ),
      earlier = await Deno.readTextFile(
        "tests/fixtures/index4/bcrp-earlier.response",
      );
    try {
      const calls: string[] = [];
      globalThis.fetch = async (input) => {
        const u = String(input);
        calls.push(u);
        return new Response(
          u.includes("/2026-06-05/2026-09-03/") ? earlier : current,
        );
      };
      const a = await collectCenterSource("bcrp", {}, now);
      assert(
        a.records.length === 254 &&
          a.cursor.historyBackfilled === true &&
          calls.length === 2,
      );
      assert(new Set(a.records.map((r) => r.recordKey)).size === 254);
      calls.length = 0;
      const b = await collectCenterSource("bcrp", a.cursor, now);
      assert(b.records.length === 126 && calls.length === 1);
    } finally {
      globalThis.fetch = original;
    }
  },
);
Deno.test(
  "BCRP uses only its official bounded API, preserves full raw warning and never publishes a commercial price",
  async () => {
    const original = globalThis.fetch,
      now = Date.parse("2026-12-02T14:00:00Z"),
      raw = await Deno.readTextFile("tests/fixtures/data-center/bcrp.response");
    try {
      globalThis.fetch = async (input) => {
        assert(
          String(input) ===
            "https://estadisticas.bcrp.gob.pe/estadisticas/series/api/PD04701XD-PD04703XD/json/2026-09-03/2026-12-02/esp",
        );
        return new Response(raw);
      };
      const r = await collectCenterSource(
        "bcrp",
        { historyBackfilled: true },
        now,
      );
      assert(
        r.records.length === 126 &&
          r.raw === raw &&
          r.records.every((v) => v.isPriceInput === false),
      );
      assert(
        r.records[0].quality.reasons.includes("bcrp_appended_php_notice_1862"),
      );
      globalThis.fetch = async () =>
        new Response("PRIVATE_UPSTREAM", {
          status: 429,
          headers: { "Retry-After": "90000" },
        });
      try {
        await collectCenterSource("bcrp", { historyBackfilled: true }, now);
        throw Error("should_reject");
      } catch (e) {
        assert(e instanceof Error && e.message === "dc_source_rate_limited");
      }
    } finally {
      globalThis.fetch = original;
    }
  },
);
async function configured(task: () => Promise<void>) {
  const original = globalThis.fetch,
    url = Deno.env.get("SUPABASE_URL"),
    key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  try {
    Deno.env.set("SUPABASE_URL", "https://test.supabase.co");
    Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "TEST_ONLY");
    await task();
  } finally {
    globalThis.fetch = original;
    if (url) Deno.env.set("SUPABASE_URL", url);
    else Deno.env.delete("SUPABASE_URL");
    if (key) Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", key);
    else Deno.env.delete("SUPABASE_SERVICE_ROLE_KEY");
  }
}
Deno.test(
  "DATA CENTER rejects invalid collector and job cooldown before any source or raw-data request",
  () =>
    configured(async () => {
      let calls = 0;
      globalThis.fetch = async (input) => {
        calls++;
        assert(String(input).endsWith("/rpc/verify_collector_token"));
        return json(false);
      };
      assert(
        (await handler(new Request("https://example.test", { method: "POST" })))
          .status === 401,
      );
      assert(calls === 1);
      calls = 0;
      globalThis.fetch = async (input) => {
        calls++;
        return json(
          String(input).endsWith("/rpc/verify_collector_token") ? true : null,
        );
      };
      assert(
        (await handler(new Request("https://example.test", { method: "POST" })))
          .status === 202,
      );
      assert(calls === 2);
      assert(
        (await handler(new Request("https://example.test"))).status === 405,
      );
    }),
);
Deno.test(
  "DATA CENTER keeps ingestion server-only, writes authentic ECB fixtures, does not touch quotes and releases the existing lease",
  () =>
    configured(async () => {
      const csv = await Deno.readTextFile("tests/fixtures/data-center/ecb.csv");
      let finished = false,
        saved = false;
      globalThis.fetch = async (input, init) => {
        const u = String(input),
          body = init?.body ? JSON.parse(String(init.body)) : null;
        if (u.endsWith("/rpc/verify_collector_token")) return json(true);
        if (u.endsWith("/rpc/claim_automation_job")) {
          return json("00000000-0000-0000-0000-000000000001");
        }
        if (u.endsWith("/rpc/finish_automation_job")) {
          finished = true;
          return json(null);
        }
        if (u.includes("/automation_runs")) {
          return json(init?.method === "POST" ? { id: "TEST_ONLY_RUN" } : null);
        }
        if (u.endsWith("/rpc/data_center_sync_existing")) {
          return json({ "world-bank": { newRevisions: 0 } });
        }
        if (u.endsWith("/rpc/data_center_claim")) {
          return json(
            body.p_source === "ecb"
              ? { token: "TEST_ONLY_LEASE", cursor: {} }
              : null,
          );
        }
        if (u.startsWith("https://data-api.ecb.europa.eu/")) {
          return new Response(csv);
        }
        if (u.endsWith("/rpc/data_center_ingest")) {
          saved =
            body.p_source === "ecb" &&
            body.p_records.length === 35 &&
            body.p_records.every(
              (r: Record<string, unknown>) =>
                r.isPriceInput === false && r.kind === "reference_fx",
            ) &&
            body.p_body === csv;
          return json(35);
        }
        if (u.endsWith("/rpc/data_center_finish")) {
          assert(body.p_error === null && body.p_token === "TEST_ONLY_LEASE");
          return json(null);
        }
        throw Error("unexpected_request");
      };
      const r = await handler(
          new Request("https://example.test", { method: "POST" }),
        ),
        body = await r.json();
      assert(
        r.status === 200 &&
          body.rowsWritten === 35 &&
          body.stage === "data_collection_only" &&
          body.newPricesPublished === 0 &&
          saved &&
          finished,
      );
    }),
);
Deno.test(
  "DATA CENTER respects provider Retry-After without returning or logging the response body",
  () =>
    configured(async () => {
      let retried = false;
      globalThis.fetch = async (input, init) => {
        const u = String(input),
          body = init?.body ? JSON.parse(String(init.body)) : null;
        if (u.endsWith("/rpc/verify_collector_token")) return json(true);
        if (u.endsWith("/rpc/claim_automation_job")) {
          return json("00000000-0000-0000-0000-000000000001");
        }
        if (u.endsWith("/rpc/finish_automation_job")) return json(null);
        if (u.includes("/automation_runs")) {
          return json(init?.method === "POST" ? { id: "TEST_ONLY_RUN" } : null);
        }
        if (u.endsWith("/rpc/data_center_sync_existing")) return json({});
        if (u.endsWith("/rpc/data_center_claim")) {
          return json(
            body.p_source === "ecb"
              ? { token: "TEST_ONLY_LEASE", cursor: {} }
              : null,
          );
        }
        if (u.startsWith("https://data-api.ecb.europa.eu/")) {
          return new Response("TEST_ONLY_PRIVATE_UPSTREAM_MESSAGE", {
            status: 429,
            headers: { "Retry-After": "7200" },
          });
        }
        if (u.endsWith("/rpc/data_center_finish")) {
          retried =
            body.p_error === "dc_source_rate_limited" &&
            body.p_retry_seconds === 7200;
          return json(null);
        }
        throw Error("unexpected_request");
      };
      const r = await handler(
          new Request("https://example.test", { method: "POST" }),
        ),
        text = await r.text();
      assert(
        retried &&
          text.includes("partial") &&
          !text.includes("PRIVATE_UPSTREAM"),
      );
    }),
);
Deno.test(
  "Find a Tender rejects foreign cursors before fetch and does not invent an observation from a boat purchase",
  async () => {
    const original = globalThis.fetch;
    let calls = 0;
    try {
      globalThis.fetch = async () => {
        calls++;
        return json({
          license:
            "http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3/",
          releases: [
            {
              id: "TEST_ONLY",
              ocid: "TEST_ONLY",
              date: "2026-11-20T12:00:00Z",
              tender: {
                title: "Purchase of aluminium rescue boat equipment",
                value: { amount: 100, currency: "GBP" },
              },
            },
          ],
        });
      };
      let blocked = false;
      try {
        await collectCenterSource("find-a-tender", {
          next: "https://attacker.example/api/1.0/ocdsReleasePackages",
        });
      } catch {
        blocked = true;
      }
      assert(blocked && calls === 0);
      const r = await collectCenterSource("find-a-tender", {});
      assert(r.records.length === 0 && r.seen === 1 && !r.raw.includes("boat"));
    } finally {
      globalThis.fetch = original;
    }
  },
);
Deno.test(
  "IMF uses a bounded official public CSV route, keeps compound/factor roles, and honours upstream failures",
  async () => {
    const original = globalThis.fetch,
      raw = await Deno.readTextFile("tests/fixtures/hybrid/imf-pcps.csv");
    try {
      const calls: string[] = [];
      globalThis.fetch = async (input, init) => {
        calls.push(String(input));
        assert(new Headers(init?.headers).get("Accept") === "text/csv");
        return new Response(raw);
      };
      const result = await collectCenterSource(
        "imf-pcps",
        {},
        Date.parse("2026-12-03T00:00:00Z"),
      );
      assert(
        result.records.length === 2625 &&
          calls.length === 1 &&
          calls[0].startsWith(
            "https://api.imf.org/external/sdmx/3.0/data/dataflow/IMF.RES/PCPS/+/G001.",
          ),
      );
      assert(result.records.every((r) => r.isPriceInput === false));
      assert(
        result.records.some(
          (r) =>
            r.specification.code === "PLMMODY" &&
            r.specification.role === "related_material_only",
        ),
      );
      globalThis.fetch = async () =>
        new Response("UPSTREAM_PRIVATE", {
          status: 429,
          headers: { "Retry-After": "86400" },
        });
      try {
        await collectCenterSource("imf-pcps", {});
        throw Error("expected_429");
      } catch (e) {
        assert(e instanceof Error && e.message === "dc_source_rate_limited");
      }
    } finally {
      globalThis.fetch = original;
    }
  },
);
