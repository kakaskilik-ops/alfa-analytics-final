import { handler } from "./handler.ts";
import { collectGlobalProducerEvidence, SEC_AGENT } from "./source.ts";
import {
  FCX_SEC_RELEASE,
  FCX_SEC_ROBOTS,
} from "../../../shared/globalProducerEvidence.ts";
import { CenterSourceError } from "../collect-data-center/errors.ts";
const assert = (v: unknown) => {
  if (!v) throw Error("assertion_failed");
};
const json = (v: unknown) =>
  new Response(JSON.stringify(v), {
    headers: { "content-type": "application/json" },
  });
const now = Date.parse("2026-12-03T23:30:00Z");
const robots =
  "User-agent: *\nAllow: /Archives/edgar/data\nDisallow: /cgi-bin\n";
const fixture = () =>
  Deno.readTextFile("tests/fixtures/global-producers/fcx-q3-2026.txt");

Deno.test("SEC numerical collector identifies itself, caches one immutable reviewed quarter and stores only tiny facts", async () => {
  const calls: string[] = [];
  const text = await fixture();
  const fetcher: typeof fetch = (input, init) => {
    const url = String(input);
    calls.push(url);
    assert(new Headers(init?.headers).get("User-Agent") === SEC_AGENT);
    assert(url.startsWith("https://www.sec.gov/"));
    return Promise.resolve(
      new Response(url === FCX_SEC_ROBOTS ? robots : text, {
        headers: {
          "Content-Type": url === FCX_SEC_ROBOTS ? "text/plain" : "text/html",
          ETag: '"quarterly-doc"',
        },
      }),
    );
  };
  const first = await collectGlobalProducerEvidence({}, now, fetcher);
  assert(calls.length === 2 && first.records.length === 2 && first.seen === 2);
  assert(
    first.raw.length < 2000 && !first.raw.includes("SUMMARY OPERATING DATA"),
  );
  assert(
    first.records[1].value === 32.46 &&
      first.records.every((r) => !r.isPriceInput),
  );
  const cached = await collectGlobalProducerEvidence(
    first.cursor,
    now + 60_000,
    fetcher,
  );
  assert(calls.length === 2 && cached.unchanged && cached.records.length === 0);
  const conditional = await collectGlobalProducerEvidence(
    first.cursor,
    now + 86_400_000,
    (input, init) => {
      if (String(input) === FCX_SEC_ROBOTS) {
        return Promise.resolve(
          new Response(robots),
        );
      }
      assert(String(input) === FCX_SEC_RELEASE);
      assert(
        new Headers(init?.headers).get("If-None-Match") === '"quarterly-doc"',
      );
      return Promise.resolve(new Response(null, { status: 304 }));
    },
  );
  assert(conditional.unchanged && conditional.records.length === 0);
});

Deno.test("SEC denial, quota, changed robots, redirects and oversize documents fail closed without retries or fallback mirrors", async () => {
  for (const mode of ["robots", "403", "429", "oversize", "redirect", "mime"]) {
    const calls: string[] = [];
    let caught: unknown = null;
    try {
      await collectGlobalProducerEvidence({}, now, (input) => {
        const url = String(input);
        calls.push(url);
        if (url === FCX_SEC_ROBOTS) {
          return Promise.resolve(
            new Response(
              mode === "robots"
                ? "User-agent: *\nDisallow: /Archives/\n"
                : robots,
            ),
          );
        }
        if (mode === "403" || mode === "429") {
          return Promise.resolve(
            new Response("denied", {
              status: Number(mode),
              headers: { "Retry-After": "3600" },
            }),
          );
        }
        if (mode === "redirect") {
          return Promise.resolve(
            new Response(null, {
              status: 302,
              headers: { location: "https://untrusted.invalid/copy" },
            }),
          );
        }
        return Promise.resolve(
          new Response(
            mode === "oversize" ? "x".repeat(3 * 1024 * 1024 + 1) : "not-html",
            {
              headers: {
                "content-type": mode === "mime"
                  ? "application/pdf"
                  : "text/html",
              },
            },
          ),
        );
      });
    } catch (e) {
      caught = e;
    }
    assert(caught !== null);
    assert(calls.length === (mode === "robots" ? 1 : 2));
    assert(calls.every((u) => u.startsWith("https://www.sec.gov/")));
    if (mode === "429") {
      assert(
        caught instanceof CenterSourceError && caught.retrySeconds === 3600,
      );
    }
  }
});

Deno.test("dedicated SEC scheduled job preserves authorization, job/source limits, private facts and both leases", async () => {
  const original = globalThis.fetch;
  const envUrl = Deno.env.get("SUPABASE_URL"),
    envKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  try {
    Deno.env.set("SUPABASE_URL", "https://test.supabase.co");
    Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "TEST_ONLY");
    const text = await fixture();
    for (
      const mode of [
        "unauthorized",
        "job_cooldown",
        "source_cooldown",
        "success",
        "source_error",
      ]
    ) {
      const calls: string[] = [];
      globalThis.fetch = (input, init) => {
        const url = String(input);
        calls.push(url);
        if (url === FCX_SEC_ROBOTS) {
          return Promise.resolve(new Response(robots));
        }
        if (url === FCX_SEC_RELEASE) {
          return Promise.resolve(
            mode === "source_error"
              ? new Response("denied", { status: 403 })
              : new Response(text, {
                headers: { "content-type": "text/html" },
              }),
          );
        }
        assert(url.startsWith("https://test.supabase.co/"));
        if (url.endsWith("/verify_collector_token")) {
          return Promise.resolve(json(mode !== "unauthorized"));
        }
        if (url.endsWith("/claim_automation_job")) {
          assert(
            JSON.parse(String(init?.body)).p_job ===
              "collect-global-producer-evidence",
          );
          return Promise.resolve(
            json(mode === "job_cooldown" ? null : "test-job-lease"),
          );
        }
        if (url.includes("/automation_runs")) {
          return Promise.resolve(
            json(init?.method === "POST" ? { id: "test-run" } : null),
          );
        }
        if (url.endsWith("/data_center_claim")) {
          return Promise.resolve(json(
            mode === "source_cooldown"
              ? null
              : { cursor: {}, token: "test-source-lease" },
          ));
        }
        if (url.endsWith("/data_center_ingest")) {
          const body = JSON.parse(String(init?.body));
          assert(
            body.p_source === "fcx-sec-realizations" &&
              body.p_body.length < 2000,
          );
          assert(
            body.p_records.length === 2 &&
              body.p_records.every((
                r: { kind: string; isPriceInput: boolean },
              ) =>
                r.kind === "statistical_indicator" && r.isPriceInput === false
              ),
          );
          return Promise.resolve(json(2));
        }
        if (url.endsWith("/data_center_finish")) {
          const body = JSON.parse(String(init?.body));
          assert(body.p_token === "test-source-lease");
          assert(
            body.p_error ===
              (mode === "source_error" ? "dc_global_producer_http_403" : null),
          );
          return Promise.resolve(json(null));
        }
        if (url.endsWith("/finish_automation_job")) {
          return Promise.resolve(json(null));
        }
        throw Error("unexpected_network_call");
      };
      const response = await handler(
        new Request("https://local.test/", {
          method: "POST",
          headers: { "x-collector-token": "TEST_ONLY" },
        }),
      );
      assert(
        response.status ===
          (mode === "unauthorized"
            ? 401
            : mode === "job_cooldown"
            ? 202
            : mode === "source_error"
            ? 503
            : 200),
      );
      if (mode === "unauthorized") assert(calls.length === 1);
      if (["unauthorized", "job_cooldown", "source_cooldown"].includes(mode)) {
        assert(!calls.some((u) => u.startsWith("https://www.sec.gov/")));
      }
      if (mode === "success" || mode === "source_error") {
        assert(calls.some((u) => u.endsWith("/data_center_finish")));
        assert(calls.some((u) => u.endsWith("/finish_automation_job")));
      }
    }
  } finally {
    globalThis.fetch = original;
    if (envUrl) Deno.env.set("SUPABASE_URL", envUrl);
    else Deno.env.delete("SUPABASE_URL");
    if (envKey) Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", envKey);
    else Deno.env.delete("SUPABASE_SERVICE_ROLE_KEY");
  }
});
