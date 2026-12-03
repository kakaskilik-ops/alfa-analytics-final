import { handler } from "./handler.ts";
function assert(value: unknown): asserts value {
  if (!value) throw Error("assertion_failed");
}
const owner = "11111111-1111-4111-8111-111111111111";
async function fixture(
  task: (set: (value: string) => void, calls: string[]) => Promise<void>,
) {
  const env = {
    SUPABASE_URL: "https://test.supabase.co",
    SUPABASE_SERVICE_ROLE_KEY: "LOCAL_SERVICE_FIXTURE",
  };
  const before = Object.keys(env).map((k) => [k, Deno.env.get(k)] as const);
  const original = globalThis.fetch;
  let mode = "owner";
  const calls: string[] = [];
  for (const [k, v] of Object.entries(env)) Deno.env.set(k, v);
  globalThis.fetch = async (input, init) => {
    const url = new URL(String(input));
    assert(url.origin === "https://test.supabase.co");
    calls.push(url.pathname);
    let data: unknown;
    if (url.pathname.endsWith("/user"))
      data = {
        user: {
          id:
            mode === "analyst" ? "22222222-2222-4222-8222-222222222222" : owner,
          aud: "authenticated",
          role: "authenticated",
          app_metadata: {},
          user_metadata: {},
          created_at: "2026-01-01T00:00:00Z",
        },
      };
    else if (url.pathname.endsWith("/site_owner_id")) data = owner;
    else if (url.pathname.endsWith("/benchmark_comparison_inputs")) data = [];
    else if (url.pathname.endsWith("/alfa_index_validation_inputs"))
      data = { benchmarks: [], reports: [] };
    else if (url.pathname.endsWith("/import_alfa_index_benchmarks")) {
      const rows = JSON.parse(String(init?.body)).p_rows;
      assert(
        rows[0].verification === "owner_attested_not_independently_verified" &&
          !rows[0].publishedAt,
      );
      data = rows.length;
    } else if (url.pathname.endsWith("/source_control_snapshot"))
      data = {
        jobs: [],
        news: [],
        coverage: [],
        schedules: [],
        reports: [],
        benchmarks: 0,
      };
    else if (url.pathname.endsWith("/request_source_sync")) {
      assert(JSON.parse(String(init?.body)).p_job === "collect-fx");
      data = mode === "cooldown" ? null : 123;
    } else throw Error("unexpected_request");
    return new Response(JSON.stringify(data), {
      headers: { "Content-Type": "application/json" },
    });
  };
  try {
    await task((value) => {
      mode = value;
    }, calls);
  } finally {
    globalThis.fetch = original;
    for (const [k, v] of before)
      if (v === undefined) Deno.env.delete(k);
      else Deno.env.set(k, v);
  }
}
function request(
  body: unknown,
  token = "LOCAL_OWNER_SESSION",
  origin = "https://alfammetal.ru",
) {
  return new Request("https://test.supabase.co/functions/v1/owner-operations", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Origin: origin,
      ...(token ? { Authorization: "Bearer " + token } : {}),
    },
    body: JSON.stringify(body),
  });
}
Deno.test(
  "ALFA INDEX validation is owner-only and import cannot bypass server-side format/rights checks or write pricing inputs",
  async () => {
    await fixture(async (set, calls) => {
      set("analyst");
      assert(
        (await handler(request({ action: "indexValidation" }))).status === 403,
      );
      assert(
        (
          await handler(
            request({ action: "importIndexBenchmarks", records: [] }),
          )
        ).status === 403,
      );
      assert(
        !calls.some(
          (p) =>
            p.includes("alfa_index_validation_inputs") ||
            p.includes("import_alfa_index_benchmarks"),
        ),
      );
      set("owner");
      const r = await handler(request({ action: "indexValidation" }));
      assert(r.status === 200);
      const v = await r.json();
      assert(
        v.windows.length === 3 &&
          v.windows.every((w: { mape: number | null }) => w.mape === null),
      );
      const row = {
        metal_id: "copper",
        observed_on: "2026-11-01",
        series_name: "TEST_ONLY",
        price: 10,
        currency: "USD",
        unit: "kg",
        grade: "TEST_ONLY",
        form: "cathode",
        region: "TEST_ONLY",
        country: "TEST_ONLY",
        delivery: "TEST_ONLY",
        mass_basis: "product",
        tax_status: "unknown",
        source_url: "https://example.test/TEST_ONLY",
        license_reference: "TEST_ONLY",
      };
      assert(
        (
          await handler(
            request({
              action: "importIndexBenchmarks",
              records: [row],
              rightsAttested: false,
            }),
          )
        ).status === 400,
      );
      assert(
        (
          await handler(
            request({
              action: "importIndexBenchmarks",
              records: [row],
              rightsAttested: true,
            }),
          )
        ).status === 200,
      );
      assert(
        !calls.some((p) =>
          /alfa_index_save|alfa_index_calibration|market3_benchmarks/.test(p),
        ),
      );
    });
  },
);
Deno.test(
  "owner operations require a verified owner; analyst cannot read status or dispatch collectors",
  async () => {
    await fixture(async (set, calls) => {
      assert((await handler(request({ action: "status" }, ""))).status === 401);
      assert(calls.length === 0);
      set("analyst");
      assert(
        (await handler(request({ action: "sync", job: "collect-fx" })))
          .status === 403,
      );
      assert(!calls.some((p) => p.includes("request_source_sync")));
      assert((await handler(request({ action: "status" }))).status === 403);
      set("owner");
      const response = await handler(request({ action: "status" }));
      assert(response.status === 200);
      const body = await response.text();
      assert(!body.includes(owner) && !body.includes("LOCAL_SERVICE_FIXTURE"));
    });
  },
);
Deno.test(
  "owner dispatch preserves cooldown and cannot invoke arbitrary functions or unlicensed benchmark imports",
  async () => {
    await fixture(async (set, calls) => {
      assert(
        (await handler(request({ action: "sync", job: "collect-fx" })))
          .status === 202,
      );
      set("cooldown");
      assert(
        (await handler(request({ action: "sync", job: "collect-fx" })))
          .status === 429,
      );
      assert(
        (await handler(request({ action: "sync", job: "delete-everything" })))
          .status === 400,
      );
      assert(
        (
          await handler(
            request({ action: "importBenchmarks", records: [{ price: 123 }] }),
          )
        ).status === 400,
      );
      assert(!calls.some((p) => p.includes("import_reference_benchmarks")));
      const count = calls.length;
      assert(
        (
          await handler(
            request({ action: "status" }, "TEST", "https://other.example.test"),
          )
        ).status === 403,
      );
      assert(calls.length === count);
    });
  },
);
