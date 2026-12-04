import { scheduledJob, JobError } from "../_shared/jobs.ts";
import { collectProducers } from "../collect-data-center/producers.ts";
import { CenterSourceError } from "../collect-data-center/errors.ts";
import { collectRarePrices } from "../collect-data-center/rare.ts";
import { RARE_SOURCE } from "../../../shared/rareMetalPrices.ts";
import { GLOBAL_RARE_SOURCE } from "../../../shared/globalRareProfiles.ts";
import { collectExtendedRarePrices } from "../collect-data-center/globalRare.ts";
const SOURCES = ["vedanta-producers", RARE_SOURCE, GLOBAL_RARE_SOURCE];
/** Isolate PDF extraction from the existing 65-second multi-source collection loop. */
export function handler(req: Request) {
  return scheduledJob(req, "collect-producer-prices", async (db) => {
    const results: {
      source: string;
      written: number;
      seen: number;
      error: string | null;
      cooldown?: boolean;
    }[] = [];
    for (const source of SOURCES) {
      const claim = await db.rpc("data_center_claim", { p_source: source });
      if (claim.error) throw new JobError("dc_source_claim_failed");
      if (!claim.data) {
        results.push({
          source,
          written: 0,
          seen: 0,
          error: null,
          cooldown: true,
        });
        continue;
      }
      let cursor = claim.data.cursor,
        seen = 0,
        error: string | null = null,
        retry = 0,
        written = 0;
      try {
        const data =
          source === GLOBAL_RARE_SOURCE
            ? await collectExtendedRarePrices(Date.now())
            : source === RARE_SOURCE
            ? await collectRarePrices(Date.now())
            : await collectProducers(cursor, Date.now());
        cursor = data.cursor;
        seen = data.seen;
        const saved = await db.rpc("data_center_ingest", {
          p_source: source,
          p_records: data.records,
          p_url: data.url,
          p_body: data.raw,
        });
        if (saved.error) throw new JobError("dc_observation_write_failed");
        written = Number(saved.data);
        if (
          "ranges" in data &&
          Array.isArray(data.ranges) &&
          data.ranges.length
        ) {
          const ranges = await db.rpc("alfa_index_range_save", {
            p_rows: data.ranges,
          });
          if (ranges.error) throw new JobError("index_range_write_failed");
        }
      } catch (e) {
        error =
          e instanceof JobError
            ? e.code
            : e instanceof Error && /^dc_[a-z_]{1,70}$/.test(e.message)
              ? e.message
              : "dc_producer_collection_failed";
        if (e instanceof CenterSourceError) retry = e.retrySeconds;
      }
      const done = await db.rpc("data_center_finish", {
        p_source: source,
        p_token: claim.data.token,
        p_error: error,
        p_cursor: cursor,
        p_seen: seen,
        p_retry_seconds: retry,
      });
      if (done.error) throw new JobError("dc_source_finish_failed");
      results.push({ source, written, seen, error });
    }
    const errors = results.filter((r) => r.error),
      written = results.reduce((s, r) => s + r.written, 0);
    if (errors.length && !written) throw new JobError(errors[0].error!);
    return {
      rows: written,
      ...(errors.length
        ? { status: "partial" as const, code: errors[0].error! }
        : {}),
      details: {
        sources: results,
        recordsSeen: results.reduce((s, r) => s + r.seen, 0),
        sourceCooldown: results.every((r) => r.cooldown),
        publicPricesWritten: 0,
      },
    };
  });
}
