import { scheduledJob, JobError } from "../_shared/jobs.ts";
import { collectTinMarketReferences } from "./source.ts";
import { TIN_PROFILE } from "../../../shared/tinRangeHistory.ts";
import {
  CURRENT_TIN_PROFILE,
  CURRENT_TIN_SOURCE,
} from "../../../shared/currentMarketReferences.ts";
/** Protected daily private statistics/reference refresh. Never writes public prices. */
export function createHandler(collect = collectTinMarketReferences) {
  return (req: Request) =>
    scheduledJob(req, "collect-index-ranges", async (db) => {
      const attemptedAt = new Date().toISOString();
      const r = await db
        .from("alfa_index_reports")
        .select("metals:report->metals")
        .order("generated_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (r.error) throw new JobError("index_range_anchor_unavailable");
      const metals = r.data?.metals as unknown,
        anchor = Array.isArray(metals)
          ? metals.find(
              (m) =>
                m.metalId === "tin" &&
                [TIN_PROFILE, CURRENT_TIN_PROFILE].includes(m.seriesKey),
            )
          : null;
      let result;
      try {
        result = await collect(
          anchor && typeof anchor.sourceAsOf === "string" && anchor.usdKg > 0
            ? {
                date: anchor.sourceAsOf,
                value: anchor.usdKg,
                profile: anchor.seriesKey,
              }
            : undefined,
        );
      } catch (e) {
        throw new JobError(
          e instanceof Error && /^index_range_[a-z_0-9]{1,70}$/.test(e.message)
            ? e.message
            : "index_range_collection_failed",
        );
      }
      const { summary, currentReference } = result;
      const upstreamAt = new Date().toISOString();
      // Store only bounded numerical reference facts and provenance. The source
      // HTML archive is not copied into Supabase or exposed by the private API.
      const reference = await db.rpc("data_center_ingest", {
        p_source: CURRENT_TIN_SOURCE,
        p_records: [currentReference],
        p_url: currentReference.sourceUrl,
        p_body: null,
      });
      if (reference.error)
        throw new JobError("index_range_reference_write_failed");
      const saved = await db.rpc("alfa_index_range_save", {
        p_rows: [
          summary,
          ...(summary.profile !== currentReference.range.profile
            ? [currentReference.range]
            : []),
        ],
      });
      if (saved.error) throw new JobError("index_range_write_failed");
      // This handler reaches here only after its real scheduled source fetch and
      // both writes succeed. Offline backfill/recalculation never uses this path
      // and must retain the old upstream timestamp.
      const health = await db
        .from("data_center_health")
        .update({
          last_attempt_at: attemptedAt,
          upstream_success_at: upstreamAt,
          error_code: null,
          records_seen: 1,
          adapter_enabled: true,
          mode: "existing_pipeline",
          next_allowed_at: new Date(
            Date.parse(attemptedAt) + 86400000,
          ).toISOString(),
        })
        .eq("source_id", CURRENT_TIN_SOURCE)
        .select("source_id")
        .single();
      if (health.error) throw new JobError("index_range_health_write_failed");
      return {
        rows: Number(saved.data) + Number(reference.data ?? 0),
        details: {
          source: "westmetall-tin-history",
          summaryCount:
            summary.profile === currentReference.range.profile ? 1 : 2,
          observations: summary.count,
          currentReferenceRows: Number(reference.data ?? 0),
          currentReferenceDate: currentReference.periodStart,
          rangeOnly: false,
          publicPricesWritten: 0,
        },
      };
    });
}

// Deno supplies ServeHandlerInfo as argument two; dependencies belong in the factory, never that position.
export const handler = createHandler();
