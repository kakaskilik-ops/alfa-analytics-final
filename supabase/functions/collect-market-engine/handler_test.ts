import { handler } from "./handler.ts";
const assert = (v: unknown) => {
  if (!v) throw Error("assertion_failed");
};
const json = (v: unknown, status = 200, headers = {}) =>
  new Response(JSON.stringify(v), {
    status,
    headers: { "Content-Type": "application/json", ...headers },
  });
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
  "market engine rejects GET and invalid collector before any external request",
  () =>
    configured(async () => {
      assert(
        (await handler(new Request("https://example.test"))).status === 405,
      );
      let count = 0;
      globalThis.fetch = async (input) => {
        count++;
        assert(String(input).endsWith("/rpc/verify_collector_token"));
        return json(false);
      };
      assert(
        (await handler(new Request("https://example.test", { method: "POST" })))
          .status === 401,
      );
      assert(count === 1);
    }),
);
Deno.test(
  "market engine respects existing job lease cooldown without resetting it",
  () =>
    configured(async () => {
      let calls = 0;
      globalThis.fetch = async (input) => {
        calls++;
        const u = String(input);
        if (u.endsWith("/rpc/verify_collector_token")) return json(true);
        assert(u.endsWith("/rpc/claim_automation_job"));
        return json(null);
      };
      assert(
        (await handler(new Request("https://example.test", { method: "POST" })))
          .status === 202,
      );
      assert(calls === 2);
    }),
);
Deno.test(
  "market engine saves a real-context report without inventing physical prices; honors provider Retry-After and releases lease",
  () =>
    configured(async () => {
      let released = false,
        saved = false,
        retry = false,
        contextRows = 0;
      globalThis.fetch = async (input, init) => {
        const u = String(input),
          body = init?.body ? JSON.parse(String(init.body)) : null;
        if (u.endsWith("/rpc/verify_collector_token")) return json(true);
        if (u.endsWith("/rpc/claim_automation_job"))
          return json("00000000-0000-0000-0000-000000000001");
        if (u.endsWith("/rpc/finish_automation_job")) {
          released = true;
          return json(null);
        }
        if (u.includes("/automation_runs"))
          return json(init?.method === "POST" ? { id: "TEST_ONLY_RUN" } : null);
        if (u.includes("/market_engine_reports") && init?.method === "HEAD")
          return new Response(null, { headers: { "Content-Range": "0-0/0" } });
        if (u.endsWith("/rpc/claim_engine_source"))
          return json(body.p_source !== "nbs-circulation");
        if (u.endsWith("/rpc/finish_engine_source")) {
          if (body.p_source === "gold-api-hg")
            retry =
              body.p_error === "source_rate_limited" &&
              body.p_retry_seconds === 7200;
          return json(null);
        }
        if (u.startsWith("https://api.gold-api.com/"))
          return json({ error: "TEST_ONLY" }, 429, { "Retry-After": "7200" });
        if (u.startsWith("https://publicreporting.cftc.gov/"))
          return json([
            {
              cftc_contract_market_code: "085692",
              market_and_exchange_names: "COPPER- #1 - COMMODITY EXCHANGE INC.",
              report_date_as_yyyy_mm_dd: "2026-11-24T00:00:00.000",
              open_interest_all: "293181",
              m_money_positions_long_all: "47460",
              m_money_positions_short_all: "23879",
            },
          ]);
        if (u.includes("/market_engine_signals")) {
          contextRows = body.length;
          assert(
            body[0].unit === "contracts" &&
              body[0].details.commercialPrice === false,
          );
          return json([{ id: "TEST_ONLY" }]);
        }
        if (u.includes("/ingestion_payloads")) {
          if (init?.method === "POST") {
            assert(
              body.source_id === "cftc-cot" &&
                body.content_sha256.length === 64,
            );
            return json(null);
          }
          return json({ id: "TEST_ONLY_RAW_CFTC" });
        }
        if (u.includes("/data_sources")) return json(null);
        if (u.endsWith("/rpc/market_engine_runtime_inputs"))
          return json({
            permissions: [],
            observations: [],
            context: { monthly: [], trade: [], fx: [], signals: [] },
            sourceHealth: [],
          });
        if (u.includes("/market_engine_reports") && init?.method === "POST") {
          saved =
            body.calculated_metals === 0 &&
            body.report.metals.length === 13 &&
            body.report.budgetUsd === 0;
          return json([{ id: "TEST_ONLY_REPORT" }]);
        }
        throw Error("unexpected_request");
      };
      const response = await handler(
        new Request("https://example.test", { method: "POST" }),
      );
      const result = await response.json();
      assert(
        response.status === 200 &&
          result.status === "partial" &&
          result.rowsWritten === 2,
      );
      assert(released && saved && retry && contextRows === 1);
    }),
);
