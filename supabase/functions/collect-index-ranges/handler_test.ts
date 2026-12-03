import { handler } from "./handler.ts";
import { collectTinRange, tinRobotsAllowed } from "./source.ts";
const assert = (v: unknown) => {
  if (!v) throw Error("assertion_failed");
};
Deno.test(
  "range worker accepts standards-compliant sitemap-only robots, rejects denial/challenges/unreviewed syntax",
  () => {
    assert(
      tinRobotsAllowed(
        "Sitemap: http://www.westmetall.com/sitemap.xml",
        "/en/markdaten.php",
      ),
    );
    assert(
      !tinRobotsAllowed("User-agent: *\nDisallow: /en/", "/en/markdaten.php"),
    );
    for (const body of ["<html>challenge</html>", "Allow: /", "x"]) {
      let failed = false;
      try {
        tinRobotsAllowed(body, "/en/markdaten.php");
      } catch {
        failed = true;
      }
      assert(failed);
    }
  },
);
Deno.test(
  "range source stops on robots denial, changed legal terms, quota or foreign redirect without price fetch/retry",
  async () => {
    for (const mode of ["robots", "terms", "quota", "redirect"]) {
      const calls: string[] = [];
      const fetcher: typeof fetch = async (input) => {
        const u = String(input);
        calls.push(u);
        assert(u.startsWith("https://www.westmetall.com/"));
        if (mode === "quota") return new Response("limited", { status: 429 });
        if (mode === "redirect")
          return new Response(null, {
            status: 302,
            headers: { Location: "https://example.test/x" },
          });
        if (u.endsWith("/robots.txt"))
          return new Response(
            mode === "robots"
              ? "User-agent: *\nDisallow: /en/"
              : "Sitemap: http://www.westmetall.com/sitemap.xml",
          );
        if (u.endsWith("/impressum.html"))
          return new Response(
            "<h2>Legal Notice </h2>TEST_ONLY_CHANGED_TERMS</div>",
          );
        throw Error("unexpected_price_fetch");
      };
      let failed = false;
      try {
        await collectTinRange(
          { date: "2026-11-16", value: 46.895 },
          Date.parse("2026-12-03T14:50:00Z"),
          fetcher,
        );
      } catch {
        failed = true;
      }
      assert(failed);
      assert(calls.length === (mode === "terms" ? 2 : 1));
    }
  },
);
Deno.test(
  "range worker rejects unauthenticated requests and preserves 24-hour job cooldown without source fetch",
  async () => {
    const original = globalThis.fetch,
      url = Deno.env.get("SUPABASE_URL"),
      key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    try {
      Deno.env.set("SUPABASE_URL", "https://test.supabase.co");
      Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", "TEST_ONLY");
      for (const mode of ["unauthorized", "cooldown"]) {
        const calls: string[] = [];
        globalThis.fetch = async (input) => {
          const u = String(input);
          calls.push(u);
          assert(u.startsWith("https://test.supabase.co/"));
          if (u.endsWith("/verify_collector_token"))
            return new Response(JSON.stringify(mode === "cooldown"), {
              headers: { "Content-Type": "application/json" },
            });
          if (u.endsWith("/claim_automation_job"))
            return new Response("null", {
              headers: { "Content-Type": "application/json" },
            });
          throw Error("unexpected_network_call");
        };
        const r = await handler(
          new Request("https://local.test", { method: "POST" }),
        );
        assert(r.status === (mode === "unauthorized" ? 401 : 202));
        assert(calls.length === (mode === "unauthorized" ? 1 : 2));
      }
    } finally {
      globalThis.fetch = original;
      if (url) Deno.env.set("SUPABASE_URL", url);
      else Deno.env.delete("SUPABASE_URL");
      if (key) Deno.env.set("SUPABASE_SERVICE_ROLE_KEY", key);
      else Deno.env.delete("SUPABASE_SERVICE_ROLE_KEY");
    }
  },
);
