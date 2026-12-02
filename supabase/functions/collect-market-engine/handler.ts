import { scheduledJob, JobError, storePayload } from "../_shared/jobs.ts";
import {
  SOURCE_IDS,
  SourceError,
  collectSource,
  sourceErrorCode,
  sourceConfigured,
} from "./sources.ts";
import { evaluateMarketModels } from "../../../shared/marketEngineModels.ts";
export async function handler(req: Request) {
  return scheduledJob(req, "collect-market-engine", async (db) => {
    const { count, error: capError } = await db
      .from("market_engine_reports")
      .select("id", { count: "exact", head: true });
    if (capError) throw new JobError("engine_history_unavailable");
    if ((count ?? 0) >= 2000)
      throw new JobError("engine_history_capacity_review");
    let written = 0,
      failed = 0;
    for (const sourceId of SOURCE_IDS) {
      if (!sourceConfigured(sourceId)) continue;
      const claim = await db.rpc("claim_engine_source", {
        p_source: sourceId,
      });
      if (claim.error) throw new JobError("engine_source_claim_failed");
      if (!claim.data) continue;
      let code: string | null = null,
        retry = 0;
      try {
        const result = await collectSource(sourceId);
        for (const packet of result.packets) {
          const payloadId = await storePayload(
            db,
            sourceId,
            packet.url,
            packet.raw,
          );
          const rows = packet.rows.map((r) => ({
            ...r,
            details: { ...r.details, rawPayloadId: payloadId },
          }));
          const save = await db
            .from("market_engine_signals")
            .upsert(rows, { onConflict: "id", ignoreDuplicates: true })
            .select("id");
          if (save.error) throw new JobError("engine_signal_write_failed");
          written += save.data?.length ?? 0;
        }
        if (result.warning) {
          code = result.warning;
          failed++;
        }
      } catch (error) {
        failed++;
        code = sourceErrorCode(error);
        if (error instanceof SourceError) retry = error.retrySeconds;
      }
      const done = await db.rpc("finish_engine_source", {
        p_source: sourceId,
        p_error: code,
        p_retry_seconds: retry,
      });
      if (done.error) throw new JobError("engine_source_state_failed");
      const health = await db
        .from("data_sources")
        .update(
          code
            ? { status: "error", last_error: code }
            : {
                status: "connected",
                last_error: null,
                last_success_at: new Date().toISOString(),
              },
        )
        .eq("id", sourceId);
      if (health.error) throw new JobError("engine_source_state_failed");
    }
    const envelope = await db.rpc("market_engine_runtime_inputs");
    if (envelope.error || !envelope.data)
      throw new JobError("engine_inputs_unavailable");
    const hasSourceErrors = (envelope.data.sourceHealth ?? []).some(
      (s: { error_code?: string }) => !!s.error_code,
    );
    const partial = failed > 0 || hasSourceErrors;
    const report = {
      ...evaluateMarketModels(envelope.data),
      sourceHealth: envelope.data.sourceHealth ?? [],
      runtime: "supabase_edge",
    };
    const hashInput = JSON.stringify([
      report.method,
      new Date().toISOString().slice(0, 13),
      envelope.data,
    ]);
    const hash = [
      ...new Uint8Array(
        await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(hashInput),
        ),
      ),
    ]
      .map((v) => v.toString(16).padStart(2, "0"))
      .join("");
    const saved = await db
      .from("market_engine_reports")
      .upsert(
        {
          input_hash: hash,
          report,
          calculated_metals: report.calculatedMetalCount,
          generated_at: report.generatedAt,
        },
        { onConflict: "input_hash", ignoreDuplicates: true },
      )
      .select("id");
    if (saved.error) throw new JobError("engine_report_write_failed");
    return {
      rows: written + (saved.data?.length ?? 0),
      status: partial ? "partial" : "success",
      ...(partial ? { code: "engine_context_source_unavailable" } : {}),
      details: {
        calculatedMetals: report.calculatedMetalCount,
        models: report.metals.length,
        commercialGoalComplete: false,
        budgetUsd: 0,
      },
    };
  });
}
