import { handler } from "./handler.ts";
function assert(x: unknown): asserts x {
  if (!x) throw Error("assertion_failed");
}
async function scenario(mode: string) {
  const original = globalThis.fetch,
    env = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"].map((k) => [
      k,
      Deno.env.get(k),
    ]);
  const calls: string[] = [];
  try {
    Deno.env.set("SUPABASE_URL", "https://test.supabase.co");
    Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "TEST_SERVICE");
    globalThis.fetch = async (input, init) => {
      const u = new URL(String(input)),
        path = u.pathname;
      calls.push(path);
      let data: unknown;
      if (path.endsWith("/verify_collector_token"))
        data = mode !== "unauthorized";
      else if (path.endsWith("/claim_automation_job"))
        data =
          mode === "cooldown" ? null : "11111111-1111-4111-8111-111111111111";
      else if (path.endsWith("/finish_automation_job")) data = true;
      else if (path.endsWith("/market3_inputs"))
        data = {
          observedOn: new Date().toISOString().slice(0, 10),
          permissions: [],
          observations: [],
          fx: [],
          monthly: [],
          context: [],
          coverage: [],
          benchmarks: [],
          inputRevision: "a".repeat(64),
        };
      else if (path.endsWith("/automation_runs"))
        data = init?.method === "POST" ? { id: "TEST_RUN" } : {};
      else if (path.endsWith("/market3_reports")) {
        if (init?.method === "POST") {
          const body = JSON.parse(String(init.body));
          assert(
            body.report.publicPriceWrites === false &&
              body.report.scope === "owner_experimental" &&
              body.report.metals.length === 13,
          );
          data = {};
        } else data = mode === "cached" ? [{ id: "TEST_ONLY_CACHE" }] : [];
      } else throw Error("unexpected_network_path");
      return new Response(JSON.stringify(data), {
        headers: { "Content-Type": "application/json" },
      });
    };
    const r = await handler(
      new Request(
        "https://test.supabase.co/functions/v1/compute-market-index",
        { method: "POST", headers: { "x-collector-token": "TEST_TOKEN" } },
      ),
    );
    return { status: r.status, body: await r.json(), calls };
  } finally {
    globalThis.fetch = original;
    for (const [k, v] of env) {
      if (v === undefined) Deno.env.delete(k!);
      else Deno.env.set(k!, v);
    }
  }
}
Deno.test(
  "index denies anonymous callers and respects the ordinary global lease",
  async () => {
    const a = await scenario("unauthorized");
    assert(a.status === 401 && a.calls.length === 1);
    const b = await scenario("cooldown");
    assert(
      b.status === 202 && !b.calls.some((x) => x.endsWith("/market3_inputs")),
    );
  },
);
Deno.test(
  "index saves only a private 13-material report and always releases the lease",
  async () => {
    const r = await scenario("ok");
    assert(
      r.status === 200 &&
        r.body.rowsWritten === 1 &&
        r.body.publicPricesWritten === 0,
    );
    assert(r.calls.at(-1)?.endsWith("/finish_automation_job"));
    assert(
      !r.calls.some((x) =>
        /price_quotations|private_market_references|ai-analyze/.test(x),
      ),
    );
  },
);
Deno.test(
  "same daily inputs use cache without inserting another report",
  async () => {
    const r = await scenario("cached");
    assert(
      r.status === 200 && r.body.cached === true && r.body.rowsWritten === 0,
    );
    assert(r.calls.filter((x) => x.endsWith("/market3_reports")).length === 1);
  },
);
