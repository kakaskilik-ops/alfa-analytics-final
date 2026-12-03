import { fetchFeed, limitedText } from "../_shared/network.ts";
import { retryDelay } from "../collect-market-engine/sourceTypes.ts";
import { CenterSourceError } from "./errors.ts";
import { guideRobotsAllowed } from "./foundry.ts";
import {
  RARE_METALS,
  RARE_ORIGIN,
  RARE_CATALOG,
  RARE_TERMS,
  rareUrl,
  rareTermsText,
  parseRareFact,
  parseRareRange,
  verifyRareCatalog,
  rareObservation,
} from "../../../shared/rareMetalPrices.ts";

const AGENT = "ALFAAnalytics/1.0 (+https://alfammetal.ru)";
// Review of the public supply terms, NOT a licence to republish the website/database.
export const REVIEWED_RARE_TERMS =
  "d26c51db2c5e1aebfdb4085953a81aef15d329c1a9e158bf073e0ef13127c711";
export async function collectRarePrices(
  now: number,
  fetcher: typeof fetch = fetch,
) {
  const read = async (url: string, max = 524288) => {
    const r = await fetchFeed(
      url,
      ["specmetal.ru"],
      { Accept: "text/html,text/plain;q=0.9", "User-Agent": AGENT },
      fetcher,
    );
    if (!r.ok) {
      const retry = retryDelay(r.headers.get("retry-after"));
      await r.body?.cancel();
      throw new CenterSourceError("dc_rare_http_" + r.status, retry);
    }
    return limitedText(r, max);
  };
  const digest = async (s: string) =>
    [
      ...new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
      ),
    ]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("");
  const robots = await read(RARE_ORIGIN + "/robots.txt", 65536),
    paths = [RARE_CATALOG, RARE_TERMS, ...RARE_METALS.map(rareUrl)];
  if (paths.some((u) => !guideRobotsAllowed(robots, new URL(u).pathname)))
    throw new CenterSourceError("dc_rare_robots_disallowed");
  const termsHash = await digest(rareTermsText(await read(RARE_TERMS)));
  if (termsHash !== REVIEWED_RARE_TERMS)
    throw new CenterSourceError("dc_rare_terms_review_required");
  const catalog = await read(RARE_CATALOG),
    records = [],
    snapshots = [],
    ranges = [];
  // Same five requests and daily lease; persist current facts and bounded min/max summaries, never the full archive.
  for (let i = 0; i < RARE_METALS.length; i += 2) {
    const batch = await Promise.all(
      RARE_METALS.slice(i, i + 2).map(async (metal) => {
        const html = await read(rareUrl(metal)),
          fact = parseRareFact(html, metal, now);
        verifyRareCatalog(catalog, fact);
        const documentSha256 = await digest(html),
          record = rareObservation(
            fact,
            await digest(JSON.stringify(fact)),
            termsHash,
            now,
          );
        return {
          record,
          range: (() => {
            try {
              return parseRareRange(
                html,
                metal,
                documentSha256,
                termsHash,
                now,
              );
            } catch (e) {
              // A valid current point must still be collected when recent history has fewer than two dates.
              if (
                e instanceof Error &&
                e.message === "index_range_not_reconciled"
              )
                return null;
              throw e;
            }
          })(),
          snapshot: { ...fact, documentSha256 },
        };
      }),
    );
    for (const b of batch) {
      records.push(b.record);
      snapshots.push(b.snapshot);
      if (b.range) ranges.push(b.range);
    }
  }
  return {
    url: RARE_CATALOG,
    // Persist only a small numerical excerpt and document digests. No full pages, articles or publisher archive copied.
    raw: JSON.stringify({
      facts: snapshots,
      termsSha256: termsHash,
      robotsSha256: await digest(robots),
      scope: "owner_private_factual_research",
    }),
    records,
    ranges,
    seen: records.length,
    cursor: {
      lastCheckedAt: new Date(now).toISOString(),
      latestDates: Object.fromEntries(snapshots.map((s) => [s.metal, s.date])),
    },
  };
}
