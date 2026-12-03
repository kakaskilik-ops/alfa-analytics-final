import { CenterSourceError } from "./errors.ts";
import { bcrpRequest, parseBcrp } from "../../../shared/bcrp.ts";
import { collectProzorro } from "./prozorro.ts";
import { collectFoundry } from "./foundry.ts";
import { collectProducers } from "./producers.ts";
import { IMF_REQUEST, parseImfMarkets } from "../../../shared/imfMarkets.ts";
import { JobError, scheduledJob } from "../_shared/jobs.ts";
import { fetchFeed, limitedText } from "../_shared/network.ts";
import {
  BANK_CANADA_URL,
  type CenterObservation,
  DATA_CENTER_STAGE,
  ECB_URL,
  eurostatRequest,
  parseBankCanada,
  parseEcb,
  parseEurostat,
  parseTenderRelease,
} from "../../../shared/dataCenter.ts";
import { retryDelay } from "../collect-market-engine/sourceTypes.ts";
import {
  parseStatcan,
  STATCAN_DATA_URL,
  STATCAN_META_URL,
  statcanRequests,
} from "../../../shared/dataCenterStatcan.ts";

export const REMOTE_SOURCES = [
  "vedanta-producers",
  "foundry-guidance",
  "bcrp",
  "imf-pcps",
  "eurostat",
  "statcan",
  "bank-canada",
  "ecb",
  "find-a-tender",
  "prozorro",
] as const;
function safeError(e: unknown) {
  if (e instanceof JobError) return e.code;
  if (e instanceof Error && /^dc_[a-z_]{1,70}$/.test(e.message)) {
    return e.message;
  }
  if (e instanceof Error && ["TimeoutError", "AbortError"].includes(e.name)) {
    return "dc_source_timeout";
  }
  return "dc_source_transport_or_validation_failed";
}
async function read(
  url: string,
  host: string,
  accept = "application/json,text/csv;q=0.9",
) {
  const r = await fetchFeed(url, [host], {
    Accept: accept,
  });
  if (!r.ok) {
    const retry = retryDelay(r.headers.get("retry-after"));
    await r.body?.cancel();
    throw new CenterSourceError(
      r.status === 429
        ? "dc_source_rate_limited"
        : `dc_source_http_${r.status}`,
      retry,
    );
  }
  return limitedText(r, 2097152);
}
async function postStatcan(url: string, body: unknown) {
  const u = new URL(url);
  if (
    u.origin !== "https://www150.statcan.gc.ca" ||
    ![STATCAN_META_URL, STATCAN_DATA_URL].includes(url)
  ) {
    throw new CenterSourceError("dc_source_host_rejected");
  }
  const r = await fetch(url, {
    method: "POST",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) {
    const retry = retryDelay(r.headers.get("retry-after"));
    await r.body?.cancel();
    throw new CenterSourceError(
      r.status === 429
        ? "dc_source_rate_limited"
        : `dc_source_http_${r.status}`,
      retry,
    );
  }
  return JSON.parse(await limitedText(r, 2097152));
}
/** Fixed reviewed routes. The registry does not permit users to supply arbitrary endpoints. */
export async function collectCenterSource(
  id: (typeof REMOTE_SOURCES)[number],
  cursor: Record<string, unknown>,
  now = Date.now(),
): Promise<{
  url: string;
  raw: string;
  records: CenterObservation[];
  seen: number;
  cursor: Record<string, unknown>;
}> {
  if (id === "foundry-guidance") return collectFoundry(cursor, now);
  if (id === "vedanta-producers") return collectProducers(cursor, now);
  if (id === "imf-pcps") {
    // IMF negotiates by Accept before the format query parameter; JSON-first returns SDMX JSON.
    const raw = await read(IMF_REQUEST, "api.imf.org", "text/csv"),
      records = parseImfMarkets(raw, IMF_REQUEST, now);
    return {
      url: IMF_REQUEST,
      raw,
      records,
      seen: records.length,
      cursor: {
        latestMonth: records
          .map((r) => r.periodStart!)
          .sort()
          .at(-1),
      },
    };
  }
  if (id === "prozorro") return collectProzorro(cursor, now);
  if (id === "bcrp") {
    const url = bcrpRequest(now),
      raw = await read(url, "estadisticas.bcrp.gob.pe");
    let records = parseBcrp(raw, url, now),
      body = raw;
    if (cursor.historyBackfilled !== true) {
      const olderUrl = bcrpRequest(now - 90 * 86400000),
        olderRaw = await read(olderUrl, "estadisticas.bcrp.gob.pe"),
        older = parseBcrp(olderRaw, olderUrl, now);
      records = [
        ...new Map(
          [...older, ...records].map((r) => [r.recordKey, r]),
        ).values(),
      ];
      body = JSON.stringify({
        responses: [
          { url: olderUrl, raw: olderRaw },
          { url, raw },
        ],
      });
    }
    if (!records.length) {
      throw new CenterSourceError("dc_source_no_observations");
    }
    return {
      url,
      raw: body,
      records,
      seen: records.length,
      cursor: { historyBackfilled: true },
    };
  }
  if (id === "eurostat") {
    const url = eurostatRequest(now),
      raw = await read(url, "ec.europa.eu"),
      body = JSON.parse(raw),
      records = parseEurostat(body, url, now);
    if (!records.length) {
      throw new CenterSourceError("dc_source_no_observations");
    }
    return { url, raw, records, seen: records.length, cursor: {} };
  }
  if (id === "statcan") {
    const metadata = await postStatcan(STATCAN_META_URL, [
      { productId: 16100019 },
    ]);
    const request = statcanRequests(metadata);
    await new Promise((resolve) => setTimeout(resolve, 1100));
    const data = await postStatcan(STATCAN_DATA_URL, request),
      records = parseStatcan(metadata, data, now);
    if (!records.length) {
      throw new CenterSourceError("dc_source_no_observations");
    }
    return {
      url: STATCAN_DATA_URL,
      raw: JSON.stringify({ metadata, request, data }),
      records,
      seen: records.length,
      cursor: {},
    };
  }
  if (id === "bank-canada") {
    const raw = await read(BANK_CANADA_URL, "www.bankofcanada.ca"),
      records = parseBankCanada(JSON.parse(raw), BANK_CANADA_URL, now);
    if (!records.length) {
      throw new CenterSourceError("dc_source_no_observations");
    }
    return {
      url: BANK_CANADA_URL,
      raw,
      records,
      seen: records.length,
      cursor: {},
    };
  }
  if (id === "ecb") {
    const raw = await read(ECB_URL, "data-api.ecb.europa.eu"),
      records = parseEcb(raw, ECB_URL, now);
    if (!records.length) {
      throw new CenterSourceError("dc_source_no_observations");
    }
    return { url: ECB_URL, raw, records, seen: records.length, cursor: {} };
  }
  if (id !== "find-a-tender") throw new CenterSourceError("dc_unknown_source");
  const today = new Date(now).toISOString().slice(0, 10),
    yesterday = new Date(now - 86400000).toISOString().slice(0, 10);
  const first = new URL(
    "https://www.find-tender.service.gov.uk/api/1.0/ocdsReleasePackages",
  );
  first.searchParams.set("updatedFrom", yesterday + "T00:00:00Z");
  first.searchParams.set("updatedTo", today + "T00:00:00Z");
  first.searchParams.set("limit", "100");
  let url = first.href;
  if (typeof cursor.next === "string") {
    const u = new URL(cursor.next);
    if (
      u.protocol !== "https:" ||
      u.hostname !== first.hostname ||
      u.pathname !== first.pathname ||
      u.username ||
      u.password ||
      u.port ||
      cursor.next.length > 5000
    ) {
      throw new CenterSourceError("dc_invalid_cursor");
    }
    url = u.href;
  }
  const raw = await read(url, first.hostname),
    body = JSON.parse(raw);
  if (
    !Array.isArray(body.releases) ||
    body.releases.length > 100 ||
    !/nationalarchives\.gov\.uk\/doc\/open-government-licence\/version\/3/.test(
      String(body.license),
    )
  ) {
    throw new CenterSourceError("dc_tender_package_schema");
  }
  const records: CenterObservation[] = body.releases.flatMap(
    (r: Record<string, unknown>) =>
      parseTenderRelease(
        r,
        `https://www.find-tender.service.gov.uk/Notice/${encodeURIComponent(
          String(r.id),
        )}`,
        now,
      ),
  );
  const next = body.links?.next;
  if (next !== undefined) {
    const u = new URL(next);
    if (
      u.origin !== first.origin ||
      u.pathname !== first.pathname ||
      u.username ||
      u.password ||
      u.port
    ) {
      throw new CenterSourceError("dc_invalid_cursor");
    }
  }
  // Save only matched original releases; unrelated contacts/documents are not copied into the center.
  const keys = new Set(
    records.map((r) => String(r.recordKey).split(":").at(-1)),
  );
  const excerpt = JSON.stringify({
    kind: "matched_ocds_releases",
    sourceUrl: url,
    sourceSha256: [
      ...new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(raw)),
      ),
    ]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join(""),
    license: body.license,
    releases: body.releases.filter((r: Record<string, unknown>) =>
      keys.has(String(r.id)),
    ),
  });
  return {
    url,
    raw: excerpt,
    records,
    seen: body.releases.length,
    cursor: next ? { next } : {},
  };
}

export async function handler(req: Request) {
  return scheduledJob(req, "collect-data-center", async (db) => {
    let written = 0,
      failed = 0,
      skipped = 0;
    const mirrored = await db.rpc("data_center_sync_existing");
    if (mirrored.error) throw new JobError("dc_existing_sync_failed");
    for (const s of Object.values(mirrored.data ?? {}) as {
      newRevisions?: number;
      upstreamError?: string | null;
    }[]) {
      written += s.newRevisions ?? 0;
      if (s.upstreamError) failed++;
    }
    const started = Date.now();
    for (const id of REMOTE_SOURCES) {
      if (Date.now() - started > 65000) {
        skipped++;
        continue;
      }
      const claim = await db.rpc("data_center_claim", { p_source: id });
      if (claim.error) throw new JobError("dc_source_claim_failed");
      if (!claim.data) {
        skipped++;
        continue;
      }
      let error: string | null = null,
        retry = 0,
        seen = 0,
        cursor = claim.data.cursor;
      try {
        const r = await collectCenterSource(id, cursor);
        seen = r.seen;
        cursor = r.cursor;
        const save = await db.rpc("data_center_ingest", {
          p_source: id,
          p_records: r.records,
          p_url: r.url,
          p_body: r.raw,
        });
        if (save.error) throw new JobError("dc_observation_write_failed");
        written += save.data ?? 0;
      } catch (e) {
        failed++;
        error = safeError(e);
        if (e instanceof CenterSourceError) retry = e.retrySeconds;
      }
      const done = await db.rpc("data_center_finish", {
        p_source: id,
        p_token: claim.data.token,
        p_error: error,
        p_cursor: cursor,
        p_seen: seen,
        p_retry_seconds: retry,
      });
      if (done.error) throw new JobError("dc_source_finish_failed");
    }
    return {
      rows: written,
      status: failed ? "partial" : "success",
      ...(failed ? { code: "dc_source_refresh_partial" } : {}),
      details: {
        stage: DATA_CENTER_STAGE,
        newPricesPublished: 0,
        failed,
        skipped,
      },
    };
  });
}
