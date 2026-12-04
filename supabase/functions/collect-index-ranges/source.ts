import { fetchFeed, limitedText } from "../_shared/network.ts";
import { guideRobotsAllowed } from "../collect-data-center/foundry.ts";
import {
  parseTinCashHistory,
  TIN_PROFILE,
  tinTermsText,
  TIN_RANGE_URL,
  TIN_OVERVIEW,
  TIN_TERMS,
} from "../../../shared/tinRangeHistory.ts";
import {
  CURRENT_TIN_PROFILE,
  tinCashObservationFromHistory,
} from "../../../shared/currentMarketReferences.ts";
import { summarizeRange } from "../../../shared/indexRanges.ts";
export const REVIEWED_TIN_TERMS =
  "0478ccaa0298402393f697bcc9ce3aa441f4d7a32a38fe9393f3331c0aa908ea";
export const digest = async (s: string) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    ),
  ]
    .map((n) => n.toString(16).padStart(2, "0"))
    .join("");
export function tinRobotsAllowed(text: string, path: string) {
  if (text.length > 65536 || /<\s*(?:html|!doctype)/i.test(text))
    throw Error("index_range_robots_schema");
  if (/^\s*user-agent\s*:/im.test(text)) return guideRobotsAllowed(text, path);
  // RFC 9309: a valid sitemap-only robots file has no crawler groups or prohibitions.
  const lines = text
    .split(/\r?\n/)
    .map((s) => s.replace(/#.*/, "").trim())
    .filter(Boolean);
  if (
    !lines.length ||
    !lines.every((s) =>
      /^Sitemap:\s*https?:\/\/www\.westmetall\.com\/sitemap\.xml\s*$/i.test(s),
    )
  )
    throw Error("index_range_robots_schema");
  return true;
}
export async function collectTinMarketReferences(
  anchor?: { date: string; value: number; profile?: string },
  now = Date.now(),
  fetcher: typeof fetch = fetch,
) {
  const read = async (url: string, max = 524288) => {
    const r = await fetchFeed(
      url,
      ["www.westmetall.com"],
      {
        Accept: "text/html,text/plain;q=0.9",
        "User-Agent": "ALFAAnalytics/1.0 (+https://alfammetal.ru)",
      },
      fetcher,
    );
    if (!r.ok) {
      await r.body?.cancel();
      throw Error("index_range_http_" + r.status);
    }
    return limitedText(r, max);
  };
  const robots = await read("https://www.westmetall.com/robots.txt", 65536);
  if (
    [TIN_RANGE_URL, TIN_OVERVIEW, TIN_TERMS].some(
      (u) => !tinRobotsAllowed(robots, new URL(u).pathname),
    )
  )
    throw Error("index_range_robots_disallowed");
  const termsHash = await digest(tinTermsText(await read(TIN_TERMS)));
  if (termsHash !== REVIEWED_TIN_TERMS)
    throw Error("index_range_terms_review_required");
  const overview = await read(TIN_OVERVIEW),
    html = await read(TIN_RANGE_URL);
  const documentSha256 = await digest(html),
    history = parseTinCashHistory(html, overview, now),
    currentReference = tinCashObservationFromHistory(
      history,
      documentSha256,
      termsHash,
      now,
    );
  // The current cash profile must not inherit the unrelated historical FTJ
  // delivery specification. A missing/stale legacy anchor cannot discard a
  // separately validated current cash observation.
  let summary = currentReference.range;
  if (anchor && (!anchor.profile || anchor.profile === TIN_PROFILE)) {
    try {
      summary = summarizeRange(
        history.points,
        anchor,
        {
          metalId: "tin",
          sourceId: "westmetall-tin-history",
          profile: TIN_PROFILE,
          sourceUrl: TIN_RANGE_URL,
          documentSha256,
          termsSha256: termsHash,
        },
        new Date(now).toISOString().slice(0, 10),
      );
    } catch (error) {
      if (
        !(error instanceof Error) ||
        error.message !== "index_range_not_reconciled"
      )
        throw error;
      // Old report anchor has left the bounded window or was superseded.
      // Keep the new profile's own correctly anchored summary instead.
    }
  } else if (anchor && anchor.profile !== CURRENT_TIN_PROFILE) {
    throw Error("index_range_anchor_profile");
  }
  return { summary, currentReference };
}
/** Compatibility wrapper for callers requesting only the range summary. */
export async function collectTinRange(
  anchor: { date: string; value: number },
  now = Date.now(),
  fetcher: typeof fetch = fetch,
) {
  const { summary } = await collectTinMarketReferences(anchor, now, fetcher);
  if (summary.profile !== TIN_PROFILE)
    throw Error("index_range_not_reconciled");
  return summary;
}
