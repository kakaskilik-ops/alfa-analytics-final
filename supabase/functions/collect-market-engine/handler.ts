import { scheduledJob, JobError } from "../_shared/jobs.ts";
import { fetchFeed, limitedText } from "../_shared/network.ts";
import {
  GOLD_HG_URL,
  CFTC_URL,
  parseGoldHg,
  parseCftcCopper,
} from "../../../shared/freeMarketSignals.ts";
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
    for (const source of [
      {
        id: "gold-api-hg",
        url: GOLD_HG_URL,
        host: "api.gold-api.com",
        parse: parseGoldHg,
      },
      {
        id: "cftc-cot",
        url: CFTC_URL,
        host: "publicreporting.cftc.gov",
        parse: parseCftcCopper,
      },
    ]) {
      const claim = await db.rpc("claim_engine_source", {
        p_source: source.id,
      });
      if (claim.error) throw new JobError("engine_source_claim_failed");
      if (!claim.data) continue;
      let code: string | null = null,
        retry = 0;
      try {
        const response = await fetchFeed(source.url, [source.host], {
          Accept: "application/json",
        });
        if (response.status !== 200) {
          retry = Math.min(
            604800,
            Math.max(0, Number(response.headers.get("retry-after")) || 0),
          );
          await response.body?.cancel();
          throw new JobError(
            response.status === 429
              ? "source_rate_limited"
              : `source_http_${response.status}`,
          );
        }
        const rows = source.parse(
          JSON.parse(await limitedText(response, 262144)),
        );
        if (!rows.length) throw new JobError("source_no_observations");
        if (rows.length) {
          const save = await db
            .from("market_engine_signals")
            .upsert(rows, { onConflict: "id", ignoreDuplicates: true })
            .select("id");
          if (save.error) throw new JobError("engine_signal_write_failed");
          written += save.data?.length ?? 0;
        }
      } catch (error) {
        failed++;
        code =
          error instanceof JobError
            ? error.code
            : "source_validation_or_network_failed";
      }
      const done = await db.rpc("finish_engine_source", {
        p_source: source.id,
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
        .eq("id", source.id);
      if (health.error) throw new JobError("engine_source_state_failed");
    }
    const envelope = await db.rpc("market_engine_runtime_inputs");
    if (envelope.error || !envelope.data)
      throw new JobError("engine_inputs_unavailable");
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
      status: failed ? "partial" : "success",
      ...(failed ? { code: "engine_context_source_unavailable" } : {}),
      details: {
        calculatedMetals: report.calculatedMetalCount,
        models: report.metals.length,
        commercialGoalComplete: false,
        budgetUsd: 0,
      },
    };
  });
}
