import { handler } from "./handler.ts";
import { producerBackupEligible } from "../collect-data-center/producers.ts";
import { CenterSourceError } from "../collect-data-center/errors.ts";
const assert = (v: unknown) => {
  if (!v) throw Error("assertion_failed");
};
const json = (v: unknown) =>
  new Response(JSON.stringify(v), {
    headers: { "Content-Type": "application/json" },
  });
Deno.test(
  "producer reserve handles temporary availability only; never evades denial, quota, schema or licensing restrictions",
  () => {
    for (const e of [
      new TypeError("network"),
      new DOMException("timeout", "TimeoutError"),
      new CenterSourceError("dc_producer_http_503"),
    ])
      assert(producerBackupEligible(e));
    for (const e of [
      new CenterSourceError("dc_producer_http_403"),
      new CenterSourceError("dc_producer_http_429", 3600),
      new CenterSourceError("dc_producer_http_401"),
      new Error("dc_producer_rights_changed"),
      new Error("dc_producer_catalog_schema"),
      new Error("dc_producer_robots_disallowed"),
    ])
      assert(!producerBackupEligible(e));
  },
);
Deno.test(
  "dedicated producer job rejects unauthenticated calls and preserves both job and daily source limits without an upstream fetch",
  async () => {
    const original = globalThis.fetch,
      envUrl = Deno.env.get("SUPABASE_URL"),
      envKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    try {
      Deno.env.set("SUPABASE_URL", "https://test.supabase.co");
      Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "TEST_ONLY");
      for (const mode of ["unauthorized", "job_cooldown", "source_cooldown"]) {
        const calls: string[] = [];
        globalThis.fetch = async (input, init) => {
          const url = String(input);
          calls.push(url);
          assert(url.startsWith("https://test.supabase.co/"));
          if (url.endsWith("/verify_collector_token"))
            return json(mode !== "unauthorized");
          if (url.endsWith("/claim_automation_job")) {
            assert(
              JSON.parse(String(init?.body)).p_job ===
                "collect-producer-prices",
            );
            return json(mode === "job_cooldown" ? null : "test-lease");
          }
          if (url.includes("/automation_runs"))
            return json(init?.method === "POST" ? { id: "test-run" } : null);
          if (url.endsWith("/data_center_claim")) {
            assert(
              ["vedanta-producers", "specmetal-references", "specmetal-references-extended"].includes(
                JSON.parse(String(init?.body)).p_source,
              ),
            );
            return json(null);
          }
          if (url.endsWith("/finish_automation_job")) return json(null);
          throw Error("unexpected_network_call");
        };
        const r = await handler(
          new Request("https://local.test/", {
            method: "POST",
            headers: { "x-collector-token": "TEST_ONLY" },
          }),
        );
        assert(
          r.status ===
            (mode === "unauthorized"
              ? 401
              : mode === "job_cooldown"
                ? 202
                : 200),
        );
        if (mode === "unauthorized") assert(calls.length === 1);
        if (mode === "source_cooldown") {
          const body = await r.json();
          assert(
            body.rowsWritten === 0 &&
              body.sourceCooldown === true &&
              calls.some((u) => u.includes("finish_automation_job")),
          );
        }
      }
    } finally {
      globalThis.fetch = original;
      if (envUrl) Deno.env.set("SUPABASE_URL", envUrl);
      else Deno.env.delete("SUPABASE_URL");
      if (envKey) Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", envKey);
      else Deno.env.delete("SUPABASE_SERVICE_ROLE_KEY");
    }
  },
);
