import { handler, createHandler } from "./handler.ts";
import {
  collectTinRange,
  collectTinMarketReferences,
  tinRobotsAllowed,
} from "./source.ts";
import {
  tinCashObservation,
  CURRENT_TIN_TERMS_HASH,
  CURRENT_TIN_PROFILE,
} from "../../../shared/currentMarketReferences.ts";
const assert = (v: unknown) => {
  if (!v) throw Error("assertion_failed");
};
Deno.test(
  "range worker accepts standards-compliant sitemap-only robots, rejects denial/challenges/unreviewed syntax",
  () => {
    assert(
      tinRobotsAllowed(
        "Sitemap: http://www.westmetall.com/sitemap.xml",
        "/en/markdaten.php",
      ),
    );
    assert(
      !tinRobotsAllowed("User-agent: *\nDisallow: /en/", "/en/markdaten.php"),
    );
    for (const body of ["<html>challenge</html>", "Allow: /", "x"]) {
      let failed = false;
      try {
        tinRobotsAllowed(body, "/en/markdaten.php");
      } catch {
        failed = true;
      }
      assert(failed);
    }
  },
);
Deno.test(
  "range source stops on robots denial, changed legal terms, quota or foreign redirect without price fetch/retry",
  async () => {
    for (const mode of ["robots", "terms", "quota", "redirect"]) {
      const calls: string[] = [];
      const fetcher: typeof fetch = async (input) => {
        const u = String(input);
        calls.push(u);
        assert(u.startsWith("https://www.westmetall.com/"));
        if (mode === "quota") return new Response("limited", { status: 429 });
        if (mode === "redirect")
          return new Response(null, {
            status: 302,
            headers: { Location: "https://example.test/x" },
          });
        if (u.endsWith("/robots.txt"))
          return new Response(
            mode === "robots"
              ? "User-agent: *\nDisallow: /en/"
              : "Sitemap: http://www.westmetall.com/sitemap.xml",
          );
        if (u.endsWith("/impressum.html"))
          return new Response(
            "<h2>Legal Notice </h2>TEST_ONLY_CHANGED_TERMS</div>",
          );
        throw Error("unexpected_price_fetch");
      };
      let failed = false;
      try {
        await collectTinRange(
          { date: "2026-11-16", value: 46.895 },
          Date.parse("2026-12-03T14:50:00Z"),
          fetcher,
        );
      } catch {
        failed = true;
      }
      assert(failed);
      assert(calls.length === (mode === "terms" ? 2 : 1));
    }
  },
);
Deno.test(
  "range worker rejects unauthenticated requests and preserves 24-hour job cooldown without source fetch",
  async () => {
    const original = globalThis.fetch,
      url = Deno.env.get("SUPABASE_URL"),
      key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    try {
      Deno.env.set("SUPABASE_URL", "https://test.supabase.co");
      Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "TEST_ONLY");
      for (const mode of ["unauthorized", "cooldown"]) {
        const calls: string[] = [];
        globalThis.fetch = async (input) => {
          const u = String(input);
          calls.push(u);
          assert(u.startsWith("https://test.supabase.co/"));
          if (u.endsWith("/verify_collector_token"))
            return new Response(JSON.stringify(mode === "cooldown"), {
              headers: { "Content-Type": "application/json" },
            });
          if (u.endsWith("/claim_automation_job"))
            return new Response("null", {
              headers: { "Content-Type": "application/json" },
            });
          throw Error("unexpected_network_call");
        };
        const r = await handler(
          new Request("https://local.test", { method: "POST" }),
        );
        assert(r.status === (mode === "unauthorized" ? 401 : 202));
        assert(calls.length === (mode === "unauthorized" ? 1 : 2));
      }
    } finally {
      globalThis.fetch = original;
      if (url) Deno.env.set("SUPABASE_URL", url);
      else Deno.env.delete("SUPABASE_URL");
      if (key) Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", key);
      else Deno.env.delete("SUPABASE_SERVICE_ROLE_KEY");
    }
  },
);
Deno.test(
  "range worker persists only private bounded cash facts and correctly profiled history, including when a legacy report anchor is absent",
  async () => {
    // Minimal TEST-ONLY schema fixture. No upstream network or production data writes.
    const html =
        "<h2>Tin</h2>field=LME_Sn_cash<table><tr><th>date</th><th>LME Tin Cash-Settlement</th><th>LME Tin 3-month</th><th>LME Tin stock</th></tr><tr><td>02. December 2026</td><td>41,900.00</td><td>45,000.00</td><td>3,475</td></tr><tr><td>01. December 2026</td><td>41,050.00</td><td>45,050.00</td><td>3,400</td></tr></table>",
      overview =
        '<table class="marginalia extended-head"><tr><th>Official LME-Prices in US Dollar per ton Settlement Kasse 02. December 2026</th></tr><tr><td>Tin</td><td>41,900.00</td><td>45,000.00</td></tr></table>',
      currentReference = tinCashObservation(
        html,
        overview,
        "a".repeat(64),
        CURRENT_TIN_TERMS_HASH,
        Date.parse("2026-12-03T19:00Z"),
      ),
      original = globalThis.fetch,
      url = Deno.env.get("SUPABASE_URL"),
      key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    try {
      Deno.env.set("SUPABASE_URL", "https://test.supabase.co");
      Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "TEST_ONLY");
      for (const mode of [
        "current_anchor",
        "no_anchor",
        "write_error",
        "range_error",
        "collect_error",
      ]) {
        let collected = 0,
          ingested = 0,
          saved = 0,
          health = 0,
          released = 0;
        const collect: typeof collectTinMarketReferences = async (anchor) => {
          collected++;
          if (mode === "collect_error") throw Error("index_range_http_503");
          assert(
            mode !== "current_anchor" ||
              anchor?.profile === CURRENT_TIN_PROFILE,
          );
          assert(mode !== "no_anchor" || anchor === undefined);
          return { summary: currentReference.range, currentReference };
        };
        globalThis.fetch = async (input, init) => {
          const u = String(input),
            body = JSON.parse(String(init?.body ?? "null"));
          assert(u.startsWith("https://test.supabase.co/"));
          const json = (body: unknown, status = 200) =>
            new Response(JSON.stringify(body), {
              status,
              headers: { "Content-Type": "application/json" },
            });
          if (u.endsWith("/verify_collector_token")) return json(true);
          if (u.endsWith("/claim_automation_job"))
            return json("TEST_ONLY_LEASE");
          if (u.includes("/automation_runs"))
            return json(
              init?.method === "POST" ? { id: "TEST_ONLY_RUN" } : null,
            );
          if (u.includes("/alfa_index_reports"))
            return json({
              metals:
                mode === "no_anchor"
                  ? []
                  : [
                      {
                        metalId: "tin",
                        seriesKey: CURRENT_TIN_PROFILE,
                        sourceAsOf: "2026-12-02",
                        usdKg: 41.9,
                      },
                    ],
            });
          if (u.endsWith("/data_center_ingest")) {
            ingested++;
            assert(body.p_source === "westmetall-cash");
            assert(body.p_body === null);
            assert(
              body.p_records.length === 1 &&
                body.p_records[0].metric === "dated_cash_reference",
            );
            assert(
              body.p_records[0].value === 41900 &&
                body.p_records[0].unit === "USD/ton",
            );
            assert(body.p_records[0].provenance.publicRedistribution === false);
            return mode === "write_error"
              ? json({ code: "TEST_ONLY", message: "rejected" }, 400)
              : json(1);
          }
          if (u.endsWith("/alfa_index_range_save")) {
            saved++;
            assert(
              body.p_rows.length === 1 &&
                body.p_rows[0].profile === CURRENT_TIN_PROFILE,
            );
            assert(body.p_rows[0].anchorDate === "2026-12-02");
            assert(body.p_rows[0].anchorUsdKg === 41.9);
            return mode === "range_error"
              ? json({ code: "TEST_ONLY", message: "rejected" }, 400)
              : json(1);
          }
          if (u.includes("/data_center_health")) {
            health++;
            assert(saved === 1 && ingested === 1);
            assert(u.includes("source_id=eq.westmetall-cash"));
            assert(
              body.adapter_enabled === true &&
                body.mode === "existing_pipeline",
            );
            assert(body.error_code === null && body.records_seen === 1);
            assert(
              Date.parse(body.upstream_success_at) >=
                Date.parse(body.last_attempt_at),
            );
            assert(
              Date.parse(body.next_allowed_at) -
                Date.parse(body.last_attempt_at) ===
                86400000,
            );
            assert(body.last_ingested_at === undefined);
            return json({ source_id: "westmetall-cash" });
          }
          if (u.endsWith("/finish_automation_job")) {
            released++;
            return json(null);
          }
          throw Error("unexpected_network_call");
        };
        const nativeHandler = createHandler(collect) as Deno.ServeHandler;
        const result = await nativeHandler(
            new Request("https://local.test", { method: "POST" }),
            {
              remoteAddr: {
                transport: "tcp",
                hostname: "127.0.0.1",
                port: 43210,
              },
            } as Deno.ServeHandlerInfo,
          ),
          body = await result.json();
        assert(collected === 1 && released === 1);
        if (mode === "write_error") {
          assert(
            result.status === 503 &&
              body.error === "index_range_reference_write_failed" &&
              saved === 0 &&
              ingested === 1 &&
              health === 0,
          );
        } else if (mode === "range_error") {
          assert(
            result.status === 503 &&
              body.error === "index_range_write_failed" &&
              ingested === 1 &&
              saved === 1 &&
              health === 0,
          );
        } else if (mode === "collect_error") {
          assert(
            result.status === 503 &&
              body.error === "index_range_http_503" &&
              ingested === 0 &&
              saved === 0 &&
              health === 0,
          );
        } else {
          assert(
            result.status === 200 &&
              body.rowsWritten === 2 &&
              saved === 1 &&
              ingested === 1 &&
              health === 1,
          );
          assert(
            body.currentReferenceDate === "2026-12-02" &&
              body.publicPricesWritten === 0,
          );
        }
      }
    } finally {
      globalThis.fetch = original;
      if (url) Deno.env.set("SUPABASE_URL", url);
      else Deno.env.delete("SUPABASE_URL");
      if (key) Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", key);
      else Deno.env.delete("SUPABASE_SERVICE_ROLE_KEY");
    }
  },
);
