import { scheduledJob, JobError } from "../_shared/jobs.ts";
import { collectTinRange } from "./source.ts";
import { TIN_PROFILE } from "../../../shared/tinRangeHistory.ts";
/** Protected daily range statistics only. Does not alter any selected price or public table. */
export function handler(req: Request) {
  return scheduledJob(req, "collect-index-ranges", async (db) => {
    const r = await db
      .from("alfa_index_reports")
      .select("metals:report->metals")
      .order("generated_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (r.error) throw new JobError("index_range_anchor_unavailable");
    const metals = r.data?.metals as unknown,
      anchor = Array.isArray(metals)
        ? metals.find((m) => m.metalId === "tin" && m.seriesKey === TIN_PROFILE)
        : null;
    if (!anchor || typeof anchor.sourceAsOf !== "string" || !(anchor.usdKg > 0))
      throw new JobError("index_range_anchor_unavailable");
    let summary;
    try {
      summary = await collectTinRange({
        date: anchor.sourceAsOf,
        value: anchor.usdKg,
      });
    } catch (e) {
      throw new JobError(
        e instanceof Error && /^index_range_[a-z_0-9]{1,70}$/.test(e.message)
          ? e.message
          : "index_range_collection_failed",
      );
    }
    const saved = await db.rpc("alfa_index_range_save", { p_rows: [summary] });
    if (saved.error) throw new JobError("index_range_write_failed");
    return {
      rows: Number(saved.data),
      details: {
        source: "westmetall-tin-history",
        summaryCount: 1,
        observations: summary.count,
        rangeOnly: true,
        publicPricesWritten: 0,
      },
    };
  });
}
