import { fetchFeed, limitedText } from "../_shared/network.ts";
import { JobError } from "../_shared/jobs.ts";
import {
  NBS_INDEX,
  NBS_BOOTSTRAP,
  discoverNbsArticles,
  parseNbsSurvey,
} from "../../../shared/nbsMarketSurvey.ts";
import {
  GOLD_HG_URL,
  CFTC_URL,
  parseGoldHg,
  parseCftcCopper,
} from "../../../shared/freeMarketSignals.ts";

import { collectLme, lmeConfigured } from "./lme.ts";
import { SourceError, retryDelay, type Packet } from "./sourceTypes.ts";
export { SourceError, retryDelay } from "./sourceTypes.ts";
export const SOURCE_IDS = [
  "gold-api-hg",
  "cftc-cot",
  "nbs-circulation",
  "lme-mifid",
] as const;
export function sourceConfigured(id: string) {
  return id !== "lme-mifid" || lmeConfigured();
}
async function read(url: string, host: string, max = 262144) {
  const response = await fetchFeed(url, [host], {
    Accept: "application/json,text/html;q=0.9",
  });
  if (response.status !== 200) {
    const retry = retryDelay(response.headers.get("retry-after"));
    await response.body?.cancel();
    throw new SourceError(
      response.status === 429
        ? "source_rate_limited"
        : `source_http_${response.status}`,
      retry,
    );
  }
  return limitedText(response, max);
}
export function sourceErrorCode(error: unknown) {
  if (error instanceof JobError) return error.code;
  const known = new Set([
    "hg_validation_failed",
    "cftc_validation_failed",
    "cftc_wrong_contract",
    "nbs_invalid_source",
    "nbs_invalid_period",
    "nbs_methodology_changed",
    "nbs_invalid_unit_or_value",
    "nbs_conflicting_copies",
    "nbs_product_specification_changed",
    "body_too_large",
    "feed_host_not_allowed",
    "too_many_redirects",
  ]);
  if (error instanceof Error && known.has(error.message)) return error.message;
  if (error instanceof SyntaxError) return "source_invalid_json";
  if (
    error instanceof Error &&
    ["TimeoutError", "AbortError"].includes(error.name)
  )
    return "source_timeout";
  if (error instanceof TypeError) return "source_transport_failed";
  return "source_validation_or_network_failed";
}
/** Fixed, permission-reviewed URLs only. No submitted endpoints, credentials or paid services. */
export async function collectSource(
  id: (typeof SOURCE_IDS)[number],
): Promise<{ packets: Packet[]; warning?: string }> {
  if (!(SOURCE_IDS as readonly string[]).includes(id))
    throw new SourceError("unsupported_source");
  if (id === "lme-mifid") return collectLme();
  if (id !== "nbs-circulation") {
    const url = id === "cftc-cot" ? CFTC_URL : GOLD_HG_URL;
    const raw = await read(
      url,
      id === "cftc-cot" ? "publicreporting.cftc.gov" : "api.gold-api.com",
    );
    const rows =
      id === "cftc-cot"
        ? parseCftcCopper(JSON.parse(raw))
        : parseGoldHg(JSON.parse(raw));
    if (!rows.length) throw new SourceError("source_no_observations");
    return { packets: [{ url, raw, rows }] };
  }
  const index = await read(NBS_INDEX, "www.stats.gov.cn", 1048576);
  const latest = discoverNbsArticles(index);
  if (!latest.length) throw new SourceError("nbs_index_schema_changed");
  const urls = [...new Set([...latest, ...NBS_BOOTSTRAP])]
    .sort()
    .reverse()
    .slice(0, 3);
  const packets: Packet[] = [];
  let warning: string | undefined;
  for (const [i, url] of urls.entries()) {
    try {
      const html = await read(url, "www.stats.gov.cn", 1048576);
      const rows = parseNbsSurvey(html, url);
      const bytes = new TextEncoder().encode(html);
      const hash = [
        ...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes)),
      ]
        .map((x) => x.toString(16).padStart(2, "0"))
        .join("");
      // Retain the statistical excerpt and full-response checksum, not the site's layout/programs.
      const raw = JSON.stringify({
        kind: "nbs_statistical_excerpt",
        sourceUrl: url,
        originalBytes: bytes.length,
        originalSha256: hash,
        rows: rows.map(({ received_at: _received, ...r }) => r),
      });
      packets.push({ url, raw, rows });
    } catch (error) {
      // A broken backfill must not suppress a valid latest release; the warning remains visible.
      if (i === 0) throw error;
      warning = "nbs_history_unavailable";
    }
  }
  return { packets, ...(warning ? { warning } : {}) };
}
