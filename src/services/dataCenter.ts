import { supabase } from "@/lib/supabase";
import type { CenterObservation } from "../../shared/dataCenter";
export interface CenterSource {
  id: string;
  name: string;
  category: string;
  home_url: string;
  region: string;
  candidate_metals: string[];
  independence_group: string | null;
  rights_status: string;
  license_url: string | null;
  min_interval_seconds: number;
  observations: number;
  accepted: number;
  quarantined: number;
  confirmed_trades: number;
  offers: number;
  connected: boolean;
  working: boolean;
  can_collect: boolean;
  adapter_enabled: boolean;
  latest_period: string | null;
  upstream_success_at: string | null;
  last_ingested_at: string | null;
  last_attempt_at: string | null;
  error_code: string | null;
  records_seen: number;
  mode: string;
  metadata: {
    purpose: string;
    qualityEvidence: string;
    legalReview?: { conditions?: string; note?: string };
    registration?: { url: string; service: string; instruction: string } | null;
  };
}
export interface CenterCoverage {
  metal_id: string;
  observations: number;
  accepted: number;
  sources: number;
  trade_statistics: number;
  production_statistics: number;
  confirmed_trades: number;
  commercial_offers: number;
  latest_period: string | null;
  stage: string;
  price_publication_enabled: false;
}
export interface CenterRow {
  id: string;
  source_id: string;
  record_key: string;
  kind: string;
  metal_ids: string[];
  metric: string;
  value: number | null;
  unit: string | null;
  currency: string | null;
  period_start: string | null;
  period_end: string | null;
  received_at: string;
  quality_status: string;
  record: CenterObservation;
  source_url: string;
}
export async function fetchCenterRegistry() {
  if (!supabase) throw Error("Нет подключения к базе");
  const [sources, coverage] = await Promise.all([
    supabase
      .from("data_center_source_status")
      .select("*")
      .order("category")
      .order("name"),
    supabase.from("data_center_coverage").select("*"),
  ]);
  if (sources.error || coverage.error)
    throw Error("Не удалось загрузить ALFA DATA CENTER");
  return {
    sources: sources.data as CenterSource[],
    coverage: coverage.data as CenterCoverage[],
  };
}
export async function fetchCenterObservations(filter: {
  source: string;
  metal: string;
  mode: string;
}) {
  if (!supabase) throw Error("Нет подключения к базе");
  let q = supabase
    .from("data_center_latest")
    .select("*")
    .order("period_end", { ascending: false, nullsFirst: false })
    .order("received_at", { ascending: false })
    .limit(100);
  if (filter.source) q = q.eq("source_id", filter.source);
  if (filter.metal) q = q.contains("metal_ids", [filter.metal]);
  if (filter.mode === "tender")
    q = q.in("kind", [
      "tender_estimate",
      "submitted_bid",
      "contract_award",
      "signed_contract",
      "tender_event",
    ]);
  if (filter.mode === "statistics") q = q.eq("kind", "statistical_indicator");
  if (filter.mode === "fx") q = q.eq("kind", "reference_fx");
  const r = await q;
  if (r.error) throw Error("Не удалось загрузить наблюдения");
  return r.data as CenterRow[];
}
export const CENTER_KIND_LABELS: Record<string, string> = {
  statistical_indicator: "Статистический показатель",
  reference_fx: "Справочный валютный курс",
  exchange_bid: "Биржевая заявка Bid",
  exchange_ask: "Биржевая заявка Ask",
  exchange_trade: "Биржевая сделка",
  tender_estimate: "Начальная сумма тендера",
  submitted_bid: "Предложение участника",
  contract_award: "Присуждение контракта",
  signed_contract: "Подписанный контракт",
  executed_trade: "Подтверждённая исполненная сделка",
  commercial_offer: "Коммерческое предложение",
  published_assessment: "Опубликованная оценка",
  forecast: "Прогноз",
  tender_event: "Сведения о процедуре",
};
