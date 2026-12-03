import { fetchFeed, limitedText } from "../_shared/network.ts";
import { CenterSourceError } from "./errors.ts";
import { retryDelay } from "../collect-market-engine/sourceTypes.ts";
import {
  FOUNDRY_GUIDE_URL,
  FOUNDRY_ROBOTS_URL,
  foundryGuideDate,
  guideFxRequest,
  parseFoundryGuide,
} from "../../../shared/wholesaleGuidance.ts";
const AGENT = "ALFAAnalytics/1.0 (+https://alfammetal.ru)";
export function guideRobotsAllowed(raw: string, path = "/news/metal-prices") {
  const groups: {
    agents: string[];
    rules: { allow: boolean; path: string }[];
  }[] = [];
  let g = {
    agents: [] as string[],
    rules: [] as { allow: boolean; path: string }[],
  };
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*(user-agent|allow|disallow)\s*:\s*([^#]*)/i.exec(line);
    if (!m) continue;
    const k = m[1].toLowerCase(),
      v = m[2].trim();
    if (k === "user-agent") {
      if (g.rules.length) {
        groups.push(g);
        g = { agents: [], rules: [] };
      }
      g.agents.push(v.toLowerCase());
    } else if (g.agents.length && v) {
      g.rules.push({ allow: k === "allow", path: v });
    }
  }
  groups.push(g);
  if (!groups.some((g) => g.agents.length)) {
    throw Error("dc_guide_robots_schema");
  }
  const scored = groups.map((g) => ({
      g,
      n: Math.max(
        -1,
        ...g.agents
          .filter((a) => a === "*" || AGENT.toLowerCase().includes(a))
          .map((a) => (a === "*" ? 0 : a.length)),
      ),
    })),
    best = Math.max(...scored.map((g) => g.n));
  const rules = scored
    .filter((g) => g.n === best && best >= 0)
    .flatMap((g) => g.g.rules)
    .filter((r) => {
      const escaped = r.path
        .replace(/[.+?^{}()|[\]\\]/g, "\\$&")
        .replaceAll("*", ".*");
      return new RegExp("^" + escaped).test(path);
    })
    .sort(
      (a, b) =>
        b.path.replaceAll("*", "").length - a.path.replaceAll("*", "").length ||
        Number(b.allow) - Number(a.allow),
    );
  return rules[0]?.allow ?? true;
}
export async function collectFoundry(
  cursor: Record<string, unknown>,
  now: number,
) {
  const read = async (url: string, host: string, max = 2097152) => {
    const r = await fetchFeed(url, [host], {
      Accept: "text/html,application/json,text/plain;q=0.9",
      "User-Agent": AGENT,
    });
    if (!r.ok) {
      const retry = retryDelay(r.headers.get("retry-after"));
      await r.body?.cancel();
      throw new CenterSourceError("dc_guide_http_" + r.status, retry);
    }
    return limitedText(r, max);
  };
  const robots = await read(
    FOUNDRY_ROBOTS_URL,
    "www.foundrytradejournal.com",
    65536,
  );
  if (!guideRobotsAllowed(robots)) {
    throw new CenterSourceError("dc_guide_robots_disallowed");
  }
  const html = await read(FOUNDRY_GUIDE_URL, "www.foundrytradejournal.com"),
    date = foundryGuideDate(html);
  // One fixed historical-date FX query per guide issue. Re-reading a current guide does not invent a current quotation.
  const fx =
    cursor.date === date && Array.isArray(cursor.fx)
      ? cursor.fx
      : JSON.parse(await read(guideFxRequest(date), "api.frankfurter.dev"));
  const records = parseFoundryGuide(html, fx, now);
  return {
    url: FOUNDRY_GUIDE_URL,
    raw: JSON.stringify({ html, fx, robots }),
    records,
    seen: records.length,
    cursor: { date, fx },
  };
}
