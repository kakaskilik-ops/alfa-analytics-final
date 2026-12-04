/** Two additional reviewed pages; separate daily source lease from the old five references. */
import { fetchFeed, limitedText } from "../_shared/network.ts";
import { CenterSourceError } from "./errors.ts";
import { guideRobotsAllowed } from "./foundry.ts";
import { retryDelay } from "../collect-market-engine/sourceTypes.ts";
import { REVIEWED_RARE_TERMS } from "./rare.ts";
import { RARE_ORIGIN, RARE_CATALOG, RARE_TERMS, rareTermsText } from "../../../shared/rareMetalPrices.ts";
import { GLOBAL_RARE_PROFILES, globalRareUrl, parseGlobalRareFact, verifyGlobalRareCatalog, globalRareObservation, type GlobalRareMetal } from "../../../shared/globalRareProfiles.ts";

export async function collectExtendedRarePrices(now: number, fetcher: typeof fetch = fetch) {
  const read = async (url: string, max = 524288) => {
    const r = await fetchFeed(url, ["specmetal.ru"], {
      Accept: "text/html,text/plain;q=0.9", "User-Agent": "ALFAAnalytics/1.0 (+https://alfammetal.ru)",
    }, fetcher);
    if (!r.ok) {
      const retry = retryDelay(r.headers.get("retry-after"));
      await r.body?.cancel();
      throw new CenterSourceError("dc_rare_http_" + r.status, retry);
    }
    return limitedText(r, max);
  };
  const digest = async (s: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map(n => n.toString(16).padStart(2, "0")).join("");
  const metals = Object.keys(GLOBAL_RARE_PROFILES) as GlobalRareMetal[];
  const robots = await read(RARE_ORIGIN + "/robots.txt", 65536);
  if ([RARE_CATALOG, RARE_TERMS, ...metals.map(globalRareUrl)].some(u => !guideRobotsAllowed(robots, new URL(u).pathname)))
    throw new CenterSourceError("dc_rare_robots_disallowed");
  const termsHash = await digest(rareTermsText(await read(RARE_TERMS)));
  if (termsHash !== REVIEWED_RARE_TERMS) throw new CenterSourceError("dc_rare_terms_review_required");
  const catalog = await read(RARE_CATALOG), records = [], excerpts = [];
  for (const metal of metals) {
    const html = await read(globalRareUrl(metal)), fact = parseGlobalRareFact(html, metal, now);
    verifyGlobalRareCatalog(catalog, fact);
    const documentSha256 = await digest(html), record = globalRareObservation(fact, documentSha256, termsHash, now);
    records.push(record);
    excerpts.push({ metal, value: fact.originalValue, unit: fact.originalUnit, date: fact.date, documentSha256 });
  }
  return {
    url: RARE_CATALOG, records, seen: records.length,
    raw: JSON.stringify({ facts: excerpts, termsSha256: termsHash, robotsSha256: await digest(robots), scope: "owner_private_factual_research" }),
    cursor: { lastCheckedAt: new Date(now).toISOString(), latestDates: Object.fromEntries(records.map(r => [r.metalIds[0], r.periodStart])) },
  };
}
