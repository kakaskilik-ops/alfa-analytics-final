import { collectSource, retryDelay, sourceErrorCode } from "./sources.ts";
import { NBS_BOOTSTRAP, NBS_INDEX } from "../../../shared/nbsMarketSurvey.ts";
const assert = (v: unknown) => {
  if (!v) throw Error("assertion_failed");
};
Deno.test(
  "NBS bounded latest/history collection persists source-linked statistical excerpts; historical failure is visible without suppressing valid current release",
  async () => {
    const original = globalThis.fetch;
    const html = await Deno.readTextFile(
      "tests/fixtures/prices/nbs-nov2026.html",
    );
    try {
      const urls: string[] = [];
      globalThis.fetch = async (input) => {
        const url = String(input);
        urls.push(url);
        if (url === NBS_INDEX)
          return new Response(
            `<a href="${NBS_BOOTSTRAP[0]}">流通领域重要生产资料市场价格</a>`,
          );
        if (url === NBS_BOOTSTRAP[0]) return new Response(html);
        return new Response("TEST_ONLY", { status: 503 });
      };
      const r = await collectSource("nbs-circulation");
      assert(
        r.packets.length === 1 &&
          r.warning === "nbs_history_unavailable" &&
          urls.length === 4,
      );
      const p = r.packets[0],
        raw = JSON.parse(p.raw);
      assert(
        p.rows.length === 3 &&
          p.rows[0].value === 107780.7 &&
          p.rows[0].details.priceInput === false,
      );
      assert(
        raw.originalSha256.length === 64 &&
          raw.originalBytes > 0 &&
          raw.sourceUrl === NBS_BOOTSTRAP[0],
      );
      assert(!p.raw.includes("<table") && !p.raw.includes("received_at"));
      globalThis.fetch = async () => new Response("<h1>Unexpected index</h1>");
      try {
        await collectSource("nbs-circulation");
        assert(false);
      } catch (e) {
        assert(sourceErrorCode(e) === "nbs_index_schema_changed");
      }
    } finally {
      globalThis.fetch = original;
    }
  },
);
Deno.test(
  "engine Retry-After honors both HTTP-date and seconds; untrusted exceptions never enter logs",
  () => {
    const now = Date.parse("2026-12-02T10:00:00Z");
    assert(retryDelay("7200", now) === 7200);
    assert(retryDelay("Wed, 02 Dec 2026 12:00:00 GMT", now) === 7200);
    assert(retryDelay("999999999", now) === 604800);
    assert(
      sourceErrorCode(new Error("TEST_ONLY_PASSWORD")) ===
        "source_validation_or_network_failed",
    );
    assert(
      sourceErrorCode(new SyntaxError("TEST_ONLY_BODY")) ===
        "source_invalid_json",
    );
  },
);
