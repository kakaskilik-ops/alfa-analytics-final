import { handler } from "./handler.ts";
function assert(x: unknown): asserts x {
  if (!x) throw Error("assertion_failed");
}
async function scenario(mode: string) {
  const original = globalThis.fetch,
    env = ["SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"].map((k) => [
      k,
      Deno.env.get(k),
    ]),
    calls: string[] = [];
  let saved = false;
  let skippedLogged = false;
  let loggedRevision: string | null = null;
  try {
    Deno.env.set("SUPABASE_URL", "https://test.supabase.co");
    Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "TEST_ONLY");
    globalThis.fetch = async (input, init) => {
      const path = new URL(String(input)).pathname;
      calls.push(path);
      let data: unknown;
      if (path.endsWith("/verify_collector_token")) {
        data = mode !== "unauthorized";
      } else if (path.endsWith("/claim_automation_job")) {
        data =
          mode === "cooldown" ? null : "11111111-1111-4111-8111-111111111111";
      } else if (path.endsWith("/finish_automation_job")) data = true;
      else if (path.endsWith("/automation_runs")) {
        if (init?.method === "POST") {
          const b = JSON.parse(String(init.body));
          if (b.status === "skipped") {
            skippedLogged =
              b.job === "compute-alfa-index" &&
              b.rows_written === 0 &&
              b.error_code === "cooldown_disabled_or_running";
          }
        }
        if (init?.method === "PATCH") {
          const b = JSON.parse(String(init.body));
          if (b.status === "success")
            loggedRevision = b.details?.revision ?? null;
        }
        data = init?.method === "POST" ? { id: "TEST_ONLY_RUN" } : {};
      } else if (path.endsWith("/alfa_index_inputs")) {
        if (mode === "input_timeout")
          return new Response(
            JSON.stringify({
              code: "57014",
              message: "TEST_ONLY_PRIVATE_DB_TIMEOUT_DETAIL",
            }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        data = {
          market: {
            observedOn: new Date().toISOString().slice(0, 10),
            observations: [],
            permissions: [],
            fx: [],
            monthly: [],
            context: [],
            coverage: [],
            benchmarks: [],
            inputRevision: "a".repeat(64),
          },
          daily: [],
          history: [],
          calibration: [],
          rubFx: null,
          inputRevision: "b".repeat(64),
        };
      } else if (path.endsWith("/alfa_index_reports")) {
        data = mode === "cached" ? [{ id: "TEST_ONLY_CACHE" }] : [];
      } else if (path.endsWith("/alfa_index_save")) {
        const b = JSON.parse(String(init?.body));
        saved =
          b.p_report.method === "ALFA-ME-4.0" &&
          b.p_report.metals.length === 13 &&
          b.p_report.metals.every(
            (m: Record<string, unknown>) =>
              m.eligiblePublic === false && m.usdKg === null,
          ) &&
          b.p_report.publicPriceWrites === false;
        if (mode === "save_failure") {
          return new Response(
            JSON.stringify({ message: "TEST_ONLY_PRIVATE_DB_DIAGNOSTIC" }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          );
        }
        data = 1;
      } else throw Error("unexpected_network_path");
      return new Response(JSON.stringify(data), {
        headers: { "Content-Type": "application/json" },
      });
    };
    const r = await handler(
      new Request("https://test.supabase.co/functions/v1/compute-alfa-index", {
        method: "POST",
        headers: { "x-collector-token": "TEST_ONLY" },
      }),
    );
    return {
      status: r.status,
      body: await r.json(),
      calls,
      saved,
      skippedLogged,
      loggedRevision,
    };
  } finally {
    globalThis.fetch = original;
    for (const [k, v] of env) {
      if (v === undefined) Deno.env.delete(k!);
      else Deno.env.set(k!, v);
    }
  }
}
Deno.test(
  "ALFA INDEX denies unauthorised callers and daily cooldown before reading any input",
  async () => {
    const a = await scenario("unauthorized");
    assert(a.status === 401 && a.calls.length === 1);
    const b = await scenario("cooldown");
    assert(
      b.status === 202 &&
        b.skippedLogged &&
        !b.calls.some((p) => p.endsWith("/alfa_index_inputs")),
    );
  },
);
Deno.test(
  "ALFA INDEX caches the same input and atomically saves only private calculations without fabricating prices",
  async () => {
    const a = await scenario("ok");
    assert(
      a.status === 200 &&
        a.saved &&
        a.loggedRevision === a.body.revision &&
        a.body.validatedMetals === 0 &&
        a.body.publicPricesWritten === 0 &&
        a.calls.some((p) => p.endsWith("/finish_automation_job")),
    );
    const b = await scenario("cached");
    assert(
      b.status === 200 &&
        b.body.cached === true &&
        b.loggedRevision === b.body.revision &&
        !b.saved &&
        !b.calls.some((p) => p.endsWith("/alfa_index_save")),
    );
    assert(
      a.calls.every(
        (p) => !p.includes("price_quotations") && !p.includes("ai-analyze"),
      ),
    );
  },
);
Deno.test(
  "ALFA INDEX reports storage failure without exposing private error text and releases its lease",
  async () => {
    const a = await scenario("save_failure");
    assert(
      a.status === 503 &&
        a.body.error === "index4_save_failed" &&
        !JSON.stringify(a.body).includes("PRIVATE_DB_DIAGNOSTIC") &&
        a.calls.some((p) => p.endsWith("/finish_automation_job")),
    );
  },
);
Deno.test(
  "only the large index snapshot receives a bounded 45s transport deadline; database timeout stays explicit and releases the normal lease",
  async () => {
    const original = AbortSignal.timeout,
      deadLines: number[] = [];
    try {
      AbortSignal.timeout = (ms: number) => {
        deadLines.push(ms);
        return original(ms);
      };
      const ok = await scenario("ok");
      assert(ok.status === 200);
      assert(deadLines.includes(45000) && deadLines.includes(15000));
      const fail = await scenario("input_timeout");
      assert(
        fail.status === 503 &&
          fail.body.error === "index4_inputs_timeout" &&
          !fail.saved &&
          !JSON.stringify(fail.body).includes("PRIVATE_DB") &&
          fail.calls.some((p) => p.endsWith("/finish_automation_job")),
      );
    } finally {
      AbortSignal.timeout = original;
    }
  },
);
