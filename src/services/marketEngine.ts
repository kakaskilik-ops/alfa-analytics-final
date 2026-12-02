import { supabase } from "@/lib/supabase";
import type { evaluateMarketModels } from "../../shared/marketEngineModels";
export type MarketEngineReport = ReturnType<typeof evaluateMarketModels> & {
  sourceHealth?: {
    source_id: string;
    last_success_at: string | null;
    error_code: string | null;
  }[];
};
/** Optional additive feature: failure never hides existing reference or owner prices. */
export async function fetchMarketEngineReport(): Promise<MarketEngineReport | null> {
  if (!supabase) return null;
  const result = await supabase
    .from("market_engine_reports")
    .select("report,generated_at")
    .order("generated_at", { ascending: false })
    .limit(1);
  if (result.error) return null;
  const r = result.data?.[0]?.report;
  if (
    !r ||
    r.method !== "ALFA-MA-2" ||
    r.budgetUsd !== 0 ||
    !Array.isArray(r.metals) ||
    r.metals.length !== 13 ||
    !Number.isFinite(Date.parse(r.generatedAt))
  )
    return null;
  return r;
}
