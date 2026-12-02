import { limitedText } from "../_shared/network.ts";
import {
  LME_CONTRACTS,
  LME_PTT_ENDPOINT,
  parseLmeMifid,
  type LmeContract,
} from "../../../shared/lmeMifid.ts";
import { SourceError, type Packet, retryDelay } from "./sourceTypes.ts";
let tokenCache: { value: string; expires: number; username: string } | null =
  null;
export function lmeConfigured() {
  return (
    !!Deno.env.get("LME_MIFID_USERNAME") && !!Deno.env.get("LME_MIFID_PASSWORD")
  );
}
/** All credentials/tokens remain on the server. No licence purchase or portal action is performed. */
export async function collectLme(
  fetcher: typeof fetch = fetch,
  pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
) {
  const username = Deno.env.get("LME_MIFID_USERNAME"),
    password = Deno.env.get("LME_MIFID_PASSWORD");
  if (!username || !password)
    throw new SourceError("lme_registration_required");
  if (
    !tokenCache ||
    tokenCache.username !== username ||
    tokenCache.expires < Date.now() + 60000
  ) {
    const r = await fetcher("https://sso.lmelive.com/as/token.oauth2", {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "password",
        client_id: "xmlfeeds",
        username,
        password,
      }),
      signal: AbortSignal.timeout(15000),
    });
    if (r.status !== 200) {
      const retry = retryDelay(r.headers.get("retry-after"));
      await r.body?.cancel();
      throw new SourceError(`lme_auth_${r.status}`, retry);
    }
    const b = JSON.parse(await limitedText(r, 16384));
    if (
      typeof b.access_token !== "string" ||
      !b.access_token.trim() ||
      b.token_type?.toLowerCase() !== "bearer" ||
      !Number.isFinite(Number(b.expires_in)) ||
      Number(b.expires_in) <= 60 ||
      Number(b.expires_in) > 86400
    )
      throw new SourceError("lme_invalid_auth_response");
    tokenCache = {
      value: b.access_token,
      expires: Date.now() + Number(b.expires_in) * 1000,
      username,
    };
  }
  const packets: Packet[] = [];
  let warning: string | undefined;
  for (const [index, contract] of (
    Object.keys(LME_CONTRACTS) as LmeContract[]
  ).entries()) {
    if (index) await pause(1100); // Official maximum: one PTT request per second.
    try {
      const url = `${LME_PTT_ENDPOINT}?contract=${contract}`;
      const r = await fetcher(url, {
        headers: { Authorization: `Bearer ${tokenCache.value}` },
        redirect: "error",
        signal: AbortSignal.timeout(15000),
      });
      if (r.status !== 200) {
        const retry = retryDelay(r.headers.get("retry-after"));
        await r.body?.cancel();
        throw new SourceError(`lme_feed_${r.status}`, retry);
      }
      const xml = await limitedText(r, 4194304),
        rows = await parseLmeMifid(xml, contract);
      if (rows.length)
        packets.push({
          url,
          raw: JSON.stringify({
            kind: "lme_bounded_book_snapshot",
            contract,
            rows: rows.map(({ received_at: _received, ...r }) => r),
          }),
          rows,
        });
    } catch (error) {
      // Stop after an entitlement/rate error; never retry credentials or switch to a paid feed.
      if (
        error instanceof SourceError &&
        /^lme_(?:feed_(?:401|403|429)|auth_)/.test(error.code)
      )
        throw error;
      warning = "lme_contract_feed_unavailable";
    }
  }
  return {
    packets,
    ...(warning
      ? { warning }
      : !packets.length
        ? { warning: "lme_no_matching_quotes" }
        : {}),
  };
}
