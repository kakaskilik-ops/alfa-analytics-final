import { fetchFeed, limitedText } from "../_shared/network.ts";
import { guideRobotsAllowed } from "../collect-data-center/foundry.ts";
import { CenterSourceError } from "../collect-data-center/errors.ts";
import { retryDelay } from "../collect-market-engine/sourceTypes.ts";
import {
  FCX_EVIDENCE_SCOPE,
  FCX_SEC_RELEASE,
  FCX_SEC_ROBOTS,
  parseFcxQuarterlyRealizations,
} from "../../../shared/globalProducerEvidence.ts";

export const GLOBAL_PRODUCER_SOURCE = "fcx-sec-realizations";
// SEC fair access uses an identifying User-Agent. Only the public project URL is sent.
// This is an analytical
// contact, not a credential. One bounded document check per day, no parallel crawl.
export const SEC_AGENT =
  "ALFAAnalytics/1.0 (+https://alfammetal.ru)";
const MAX_DOCUMENT_BYTES = 3 * 1024 * 1024;
const digest = async (s: string) =>
  [
    ...new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)),
    ),
  ]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
const headerValue = (v: unknown) =>
  typeof v === "string" && v.length <= 512 && !/[\r\n]/.test(v) ? v : null;

export async function collectGlobalProducerEvidence(
  cursor: Record<string, unknown>,
  now: number,
  fetcher: typeof fetch = fetch,
) {
  const previous = Date.parse(String(cursor.lastCheckedAt ?? ""));
  const base = {
    url: FCX_SEC_RELEASE,
    records: [] as ReturnType<typeof parseFcxQuarterlyRealizations>,
    seen: 0,
    raw: "",
    unchanged: true,
    cursor,
  };
  if (
    cursor.reviewedEdition === "2026Q3" &&
    typeof cursor.documentSha256 === "string" &&
    /^[a-f0-9]{64}$/.test(cursor.documentSha256) &&
    Number.isFinite(previous) &&
    previous <= now &&
    now - previous < 86_400_000
  ) return base;

  const read = async (url: string, extra: Record<string, string> = {}) => {
    const r = await fetchFeed(
      url,
      ["www.sec.gov"],
      {
        "User-Agent": SEC_AGENT,
        Accept: "text/html,text/plain;q=0.9",
        ...extra,
      },
      fetcher,
    );
    if (!r.ok && r.status !== 304) {
      const retry = retryDelay(r.headers.get("retry-after"));
      await r.body?.cancel();
      throw new CenterSourceError("dc_global_producer_http_" + r.status, retry);
    }
    return r;
  };
  const rr = await read(FCX_SEC_ROBOTS);
  if (rr.status === 304) {
    throw new CenterSourceError("dc_global_producer_robots_schema");
  }
  const robots = await limitedText(rr, 65_536);
  if (
    /<\s*(?:html|!doctype)/i.test(robots) ||
    !guideRobotsAllowed(robots, new URL(FCX_SEC_RELEASE).pathname)
  ) {
    throw new CenterSourceError("dc_global_producer_robots_disallowed");
  }
  const headers: Record<string, string> = {};
  if (
    cursor.reviewedEdition === "2026Q3" &&
    /^[a-f0-9]{64}$/.test(String(cursor.documentSha256))
  ) {
    const etag = headerValue(cursor.etag),
      modified = headerValue(cursor.lastModified);
    if (etag) headers["If-None-Match"] = etag;
    else if (modified) headers["If-Modified-Since"] = modified;
  }
  const response = await read(FCX_SEC_RELEASE, headers);
  if (response.status === 304) {
    await response.body?.cancel();
    if (!Object.keys(headers).length) {
      throw new CenterSourceError("dc_global_producer_invalid_not_modified");
    }
    return {
      ...base,
      cursor: { ...cursor, lastCheckedAt: new Date(now).toISOString() },
    };
  }
  if (!/^text\/html(?:;|$)/i.test(response.headers.get("content-type") ?? "")) {
    await response.body?.cancel();
    throw new CenterSourceError("dc_global_producer_content_type");
  }
  const html = await limitedText(response, MAX_DOCUMENT_BYTES),
    documentSha256 = await digest(html),
    records = parseFcxQuarterlyRealizations(html, documentSha256, now),
    robotsSha256 = await digest(robots);
  const nextCursor = {
    reviewedEdition: "2026Q3",
    lastCheckedAt: new Date(now).toISOString(),
    documentSha256,
    etag: headerValue(response.headers.get("etag")),
    lastModified: headerValue(response.headers.get("last-modified")),
  };
  if (documentSha256 === cursor.documentSha256) {
    return { ...base, cursor: nextCursor };
  }
  return {
    url: FCX_SEC_RELEASE,
    records,
    seen: records.length,
    unchanged: false,
    // Store just numerical facts and audit digests; never the issuer's full release.
    raw: JSON.stringify({
      publisher: "Freeport-McMoRan",
      documentSha256,
      robotsSha256,
      scope: FCX_EVIDENCE_SCOPE,
      facts: records.map((r) => ({
        metalId: r.metalIds[0],
        metric: r.metric,
        value: r.value,
        unit: r.unit,
        periodStart: r.periodStart,
        periodEnd: r.periodEnd,
        salesRecoverableLb: r.specification.salesRecoverableLb,
      })),
    }),
    cursor: nextCursor,
  };
}
