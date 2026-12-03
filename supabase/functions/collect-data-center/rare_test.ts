import { collectRarePrices } from "./rare.ts";
import { CenterSourceError } from "./errors.ts";
const assert = (v: unknown) => {
  if (!v) throw Error("assertion_failed");
};
Deno.test(
  "rare numerical source stops before prices on robots denial, changed terms, rate limits and foreign redirects",
  async () => {
    for (const mode of ["robots", "terms", "quota", "foreign_redirect"]) {
      const calls: string[] = [];
      const fetcher: typeof fetch = async (input) => {
        const url = String(input);
        calls.push(url);
        assert(url.startsWith("https://specmetal.ru/"));
        if (mode === "quota")
          return new Response("limited", {
            status: 429,
            headers: { "Retry-After": "3600" },
          });
        if (mode === "foreign_redirect")
          return new Response(null, {
            status: 302,
            headers: { Location: "https://example.test/prices" },
          });
        if (url.endsWith("/robots.txt"))
          return new Response(
            mode === "robots"
              ? "User-agent: *\nDisallow: /mirovye-ceny/"
              : "User-agent: *\nDisallow: /manager/",
          );
        if (url.endsWith("/tipovye-usloviya-postavki/"))
          return new Response(
            '<section class="usage max_width page_desc"><h1>Типовые условия поставки</h1>TEST_ONLY_CHANGED_TERMS</section>',
          );
        throw Error("unexpected_price_fetch");
      };
      let caught: unknown;
      try {
        await collectRarePrices(Date.parse("2026-12-03T13:00:00Z"), fetcher);
      } catch (e) {
        caught = e;
      }
      assert(caught instanceof Error);
      assert(calls.length === (mode === "terms" ? 2 : 1));
      if (mode === "quota")
        assert(
          caught instanceof CenterSourceError &&
            caught.retrySeconds === 3600 &&
            caught.message === "dc_rare_http_429",
        );
      if (mode === "robots")
        assert((caught as Error).message === "dc_rare_robots_disallowed");
      if (mode === "terms")
        assert((caught as Error).message === "dc_rare_terms_review_required");
      if (mode === "foreign_redirect")
        assert((caught as Error).message === "feed_host_not_allowed");
    }
  },
);
