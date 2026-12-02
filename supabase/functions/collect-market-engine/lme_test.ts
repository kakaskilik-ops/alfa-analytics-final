import { collectLme, lmeConfigured } from "./lme.ts";
import { SourceError } from "./sourceTypes.ts";
const assert = (v: unknown) => {
  if (!v) throw Error("assertion_failed");
};
async function credentials(task: () => Promise<void>, enabled = true) {
  const names = ["LME_MIFID_USERNAME", "LME_MIFID_PASSWORD"],
    old = names.map((k) => Deno.env.get(k));
  try {
    names.forEach((k, i) =>
      enabled
        ? Deno.env.set(k, `TEST_ONLY_${i}_${crypto.randomUUID()}`)
        : Deno.env.delete(k),
    );
    await task();
  } finally {
    names.forEach((k, i) =>
      old[i] === undefined ? Deno.env.delete(k) : Deno.env.set(k, old[i]!),
    );
  }
}
Deno.test("LME unconfigured source performs no network request", () =>
  credentials(async () => {
    let calls = 0;
    assert(!lmeConfigured());
    try {
      await collectLme(async () => {
        calls++;
        throw Error("unexpected_request");
      });
      assert(false);
    } catch (e) {
      assert(
        e instanceof SourceError && e.code === "lme_registration_required",
      );
    }
    assert(calls === 0);
  }, false),
);
Deno.test(
  "LME credentials travel only to official SSO; feed receives bearer only, maximum one request per second and canonical snapshots contain no secrets",
  () =>
    credentials(async () => {
      const calls: string[] = [],
        pauses: number[] = [];
      const now = new Date(Date.now() - 20 * 60000),
        stamp =
          now.toISOString().slice(0, 10).replace(/-/g, "") +
          " " +
          now.toISOString().slice(11, 23);
      const prompt = new Date(Date.now() + 86400000)
        .toISOString()
        .slice(0, 10)
        .replace(/-/g, "");
      const username = Deno.env.get("LME_MIFID_USERNAME")!,
        password = Deno.env.get("LME_MIFID_PASSWORD")!,
        token = "TEST_ONLY_BEARER";
      const result = await collectLme(
        async (input, init) => {
          const url = String(input);
          calls.push(url);
          assert(init?.redirect === "error");
          if (url === "https://sso.lmelive.com/as/token.oauth2") {
            assert(init?.method === "POST");
            const body = new URLSearchParams(String(init?.body));
            assert(
              body.get("username") === username &&
                body.get("password") === password &&
                body.get("client_id") === "xmlfeeds",
            );
            return Response.json({
              access_token: token,
              token_type: "Bearer",
              expires_in: 86400,
            });
          }
          assert(
            new URL(url).hostname === "pttxml.lmelive.com" &&
              init?.body === undefined,
          );
          assert(
            new Headers(init?.headers).get("Authorization") ===
              `Bearer ${token}`,
          );
          const c = new URL(url).searchParams.get("contract");
          return new Response(
            `<QueryResponse><ContractRequested>${c}</ContractRequested><Instrument><Product>${c}</Product><ContractType>F</ContractType><Currency>USD</Currency><PromptDate>${prompt}</PromptDate><Venues><Venue Code="EL"><DepthLevels><DepthLevel><Level>1</Level><Bid>100</Bid><Ask>102</Ask><BidTime>${stamp}</BidTime><AskTime>${stamp}</AskTime></DepthLevel></DepthLevels></Venue></Venues></Instrument></QueryResponse>`,
          );
        },
        async (ms) => {
          pauses.push(ms);
        },
      );
      assert(
        calls.length === 6 &&
          pauses.length === 4 &&
          pauses.every((ms) => ms >= 1000),
      );
      assert(
        result.packets.length === 5 &&
          result.packets.every((p) => p.rows[0].details.priceInput === false),
      );
      assert(
        ![username, password, token].some((s) =>
          JSON.stringify(result).includes(s),
        ),
      );
    }),
);
Deno.test(
  "LME 401 and 429 stop immediately and expose only static errors and bounded Retry-After",
  () =>
    credentials(async () => {
      let calls = 0;
      try {
        await collectLme(async () => {
          calls++;
          return Response.json(
            { error: "TEST_ONLY_PRIVATE_MESSAGE" },
            { status: 401 },
          );
        });
        assert(false);
      } catch (e) {
        assert(
          e instanceof SourceError &&
            e.code === "lme_auth_401" &&
            !String(e).includes("PRIVATE"),
        );
      }
      assert(calls === 1);
      calls = 0;
      try {
        await collectLme(async () => {
          calls++;
          return calls === 1
            ? Response.json({
                access_token: "TEST_ONLY",
                token_type: "Bearer",
                expires_in: 86400,
              })
            : new Response("TEST_ONLY_PRIVATE_MESSAGE", {
                status: 429,
                headers: { "Retry-After": "7200" },
              });
        });
        assert(false);
      } catch (e) {
        assert(
          e instanceof SourceError &&
            e.code === "lme_feed_429" &&
            e.retrySeconds === 7200,
        );
      }
      assert(calls === 2);
    }),
);
