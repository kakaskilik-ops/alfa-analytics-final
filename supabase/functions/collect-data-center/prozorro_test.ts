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
        if (u.pathname.includes("/contracts/"))
          return new Response("{}", { status: 404 });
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
        calls.length === 6 &&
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
  "Full Prozorro contracts retain real own quantities/net unit prices, attributed dated FX and reuse cached FX without new requests",
  async () => {
    const original = globalThis.fetch,
      contracts = JSON.parse(
        await Deno.readTextFile("tests/fixtures/index4/contracts.json"),
      ),
      fx = JSON.parse(
        await Deno.readTextFile("tests/fixtures/index4/contract-fx.json"),
      ),
      now = Date.parse("2026-12-02T15:00:00Z");
    let fxCalls = 0;
    try {
      globalThis.fetch = async (input) => {
        const u = new URL(String(input));
        if (u.hostname === "api.frankfurter.dev") {
          fxCalls++;
          return new Response(JSON.stringify(fx));
        }
        if (u.pathname.endsWith("/tenders"))
          return new Response(JSON.stringify({ data: [] }));
        const c = contracts.find((c: { data: { id: string } }) =>
          u.pathname.endsWith("/contracts/" + c.data.id),
        );
        assert(c);
        return new Response(JSON.stringify(c));
      };
      const first = await collectProzorro({ seeded: true }, now);
      assert(first.records.length === 3 && fxCalls === 1);
      assert(
        first.records.every(
          (r) =>
            r.kind === "signed_contract" &&
            r.isPriceInput === false &&
            r.quantityEvidence !== null,
        ),
      );
      const second = await collectProzorro(first.cursor, now + 3600000);
      assert(
        fxCalls === 1 &&
          JSON.stringify(first.records) === JSON.stringify(second.records),
      );
      assert(
        !first.raw.includes("contactPoint") &&
          !first.raw.includes("Signature=") &&
          !first.raw.includes("suppliers"),
      );
    } finally {
      globalThis.fetch = original;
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
