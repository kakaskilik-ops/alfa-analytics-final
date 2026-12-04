import { JobError, scheduledJob } from "../_shared/jobs.ts";
import { CenterSourceError } from "../collect-data-center/errors.ts";
import {
  collectGlobalProducerEvidence,
  GLOBAL_PRODUCER_SOURCE,
} from "./source.ts";

export function handler(req: Request) {
  return scheduledJob(req, "collect-global-producer-evidence", async (db) => {
    const claim = await db.rpc("data_center_claim", {
      p_source: GLOBAL_PRODUCER_SOURCE,
    });
    if (claim.error) throw new JobError("dc_source_claim_failed");
    if (!claim.data) {
      return {
        rows: 0,
        details: {
          source: GLOBAL_PRODUCER_SOURCE,
          sourceCooldown: true,
          publicPricesWritten: 0,
        },
      };
    }
    let cursor = claim.data.cursor ?? {},
      seen = 0,
      written = 0,
      retry = 0,
      error: string | null = null;
    let unchanged = false;
    try {
      const data = await collectGlobalProducerEvidence(cursor, Date.now());
      cursor = data.cursor;
      seen = data.seen;
      unchanged = data.unchanged;
      if (data.records.length) {
        const saved = await db.rpc("data_center_ingest", {
          p_source: GLOBAL_PRODUCER_SOURCE,
          p_records: data.records,
          p_url: data.url,
          p_body: data.raw,
        });
        if (saved.error) throw new JobError("dc_observation_write_failed");
        written = Number(saved.data);
      }
    } catch (e) {
      error = e instanceof JobError ? e.code : e instanceof Error &&
          /^(?:dc_|producer_fcx_)[a-z_]{1,70}$/.test(e.message)
        ? e.message
        : "dc_global_producer_collection_failed";
      if (e instanceof CenterSourceError) retry = e.retrySeconds;
    }
    const done = await db.rpc("data_center_finish", {
      p_source: GLOBAL_PRODUCER_SOURCE,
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
      details: {
        source: GLOBAL_PRODUCER_SOURCE,
        recordsSeen: seen,
        unchanged,
        publicPricesWritten: 0,
      },
    };
  });
}
