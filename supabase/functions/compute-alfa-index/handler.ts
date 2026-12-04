import { scheduledJob, JobError } from "../_shared/jobs.ts";
import {
  runMarketEngine4,
  ENGINE4_VERSION,
  ENGINE4_REVISION,
  type Engine4Input,
} from "../../../shared/marketEngine4.ts";
export async function handler(req: Request) {
  return scheduledJob(req, "compute-alfa-index", async (db) => {
    // This service-only snapshot is several MB. Leave room for its scoped 30s
    // database deadline; do not extend every job/browser request or any quota.
    const r = await db
      .rpc("alfa_index_inputs")
      .abortSignal(AbortSignal.timeout(45000));
    if (r.error || !r.data)
      throw new JobError(
        r.error?.code === "57014"
          ? "index4_inputs_timeout"
          : "index4_inputs_unavailable",
      );
    const input = r.data as Engine4Input,
      bytes = new TextEncoder().encode(
        [
          ENGINE4_VERSION,
          ENGINE4_REVISION,
          input.market.observedOn,
          input.inputRevision,
        ].join(":"),
      ),
      hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))]
        .map((x) => x.toString(16).padStart(2, "0"))
        .join("");
    const cache = await db
      .from("alfa_index_reports")
      .select("id")
      .eq("input_hash", hash)
      .limit(1);
    if (cache.error) throw new JobError("index4_cache_unavailable");
    if (cache.data?.length)
      return {
        rows: 0,
        details: {
          method: ENGINE4_VERSION,
          revision: ENGINE4_REVISION,
          cached: true,
          inputSnapshotAt: input.inputSnapshotAt ?? null,
          inputSnapshotChangeId: input.inputSnapshotChangeId ?? null,
          publicPricesWritten: 0,
        },
      };
    const report = runMarketEngine4(input),
      saved = await db.rpc("alfa_index_save", {
        p_hash: hash,
        p_report: report,
      });
    if (saved.error) throw new JobError("index4_save_failed");
    return {
      rows: Number(saved.data),
      details: {
        method: ENGINE4_VERSION,
        revision: ENGINE4_REVISION,
        cached: false,
        inputSnapshotAt: input.inputSnapshotAt ?? null,
        inputSnapshotChangeId: input.inputSnapshotChangeId ?? null,
        experimentalMetals: report.experimentalMetals,
        commercialExperimentalMetals: report.commercialExperimentalMetals,
        validatedMetals: 0,
        publicPricesWritten: 0,
      },
    };
  });
}
