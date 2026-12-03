import { scheduledJob, JobError } from "../_shared/jobs.ts";
import { collectProducers } from "../collect-data-center/producers.ts";
import { CenterSourceError } from "../collect-data-center/errors.ts";
const SOURCE = "vedanta-producers";
/** Isolate PDF extraction from the existing 65-second multi-source collection loop. */
export function handler(req: Request) {
  return scheduledJob(req, "collect-producer-prices", async (db) => {
    const claim = await db.rpc("data_center_claim", { p_source: SOURCE });
    if (claim.error) throw new JobError("dc_source_claim_failed");
    if (!claim.data)
      return {
        rows: 0,
        details: {
          source: SOURCE,
          sourceCooldown: true,
          publicPricesWritten: 0,
        },
      };
    let cursor = claim.data.cursor,
      seen = 0,
      error: string | null = null,
      retry = 0,
      written = 0;
    try {
      const data = await collectProducers(cursor, Date.now());
      cursor = data.cursor;
      seen = data.seen;
      const saved = await db.rpc("data_center_ingest", {
        p_source: SOURCE,
        p_records: data.records,
        p_url: data.url,
        p_body: data.raw,
      });
      if (saved.error) throw new JobError("dc_observation_write_failed");
      written = Number(saved.data);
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
      p_source: SOURCE,
      p_token: claim.data.token,
      p_error: error,
      p_cursor: cursor,
      p_seen: seen,
      p_retry_seconds: retry,
    });
    if (done.error) throw new JobError("dc_source_finish_failed");
    if (error) throw new JobError(error);
    return {
      rows: written,
      details: { source: SOURCE, recordsSeen: seen, publicPricesWritten: 0 },
    };
  });
}
