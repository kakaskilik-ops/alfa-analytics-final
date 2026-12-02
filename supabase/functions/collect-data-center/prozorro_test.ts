import { collectProzorro } from "./prozorro.ts";
import { CenterSourceError } from "./errors.ts";
function assert(x: unknown): asserts x {
  if (!x) throw Error("assertion_failed");
}
Deno.test(
  "Prozorro fetches the real documented seed and retains awarded amounts without inheriting tender quantity",
  async () => {
    const saved = globalThis.fetch,
      calls: string[] = [];
    try {
      const fixture = JSON.parse(
        await Deno.readTextFile("tests/fixtures/market3/prozorro-copper.json"),
      );
      globalThis.fetch = async (input) => {
        const u = new URL(String(input));
        calls.push(u.href);
        assert(u.origin === "https://public.api.openprocurement.org");
        return new Response(
          JSON.stringify(
            u.pathname.endsWith("/tenders")
              ? {
                  data: [{ id: "a".repeat(32) }],
                  next_page: {
                    uri: "https://public.api.openprocurement.org/api/2.5/tenders?offset=TEST_ONLY",
                  },
                }
              : fixture,
          ),
        );
      };
      const r = await collectProzorro({}, Date.parse("2026-12-02T15:00:00Z"));
      assert(
        calls.length === 2 &&
          r.records.length === 3 &&
          r.records[0].quantityKg === 500 &&
          r.records[1].quantity === null &&
          r.cursor.seeded === true,
      );
      assert(
        !r.raw.includes("contactPoint") && !r.raw.includes("deliveryAddress"),
      );
    } finally {
      globalThis.fetch = saved;
    }
  },
);
Deno.test(
  "Prozorro rejects foreign cursors before fetch and propagates 429 Retry-After",
  async () => {
    const saved = globalThis.fetch;
    let calls = 0;
    try {
      globalThis.fetch = async () => {
        calls++;
        return new Response("PRIVATE_UPSTREAM", {
          status: 429,
          headers: { "Retry-After": "7200" },
        });
      };
      let rejected = false;
      try {
        await collectProzorro(
          { next: "https://evil.example/api/2.5/tenders" },
          Date.now(),
        );
      } catch {
        rejected = true;
      }
      assert(rejected && calls === 0);
      let caught: unknown;
      try {
        await collectProzorro({}, Date.now());
      } catch (e) {
        caught = e;
      }
      assert(
        caught instanceof CenterSourceError &&
          caught.retrySeconds >= 7199 &&
          caught.code === "dc_prozorro_http_429",
      );
    } finally {
      globalThis.fetch = saved;
    }
  },
);
