import { supabase } from "@/lib/supabase";
import { fetchMonitorData, type MonitorRow } from "./monitor";
import type { CenterRow } from "./dataCenter";
import { METAL_IDS } from "../../supabase/functions/_shared/universe";
import { MONITOR_STAGES, MONITOR_PRICE_KINDS, MONITOR_AMOUNT_BASES } from "../../shared/monitor";

export type TenderDirection = "purchase" | "sale" | "unknown";
export interface TenderRecord {
  id: string;
  sourceId: string;
  sourceUrl: string;
  title: string;
  metalIds: string[];
  country: string;
  countryBasis: string;
  stage: string;
  stageLabel: string;
  direction: TenderDirection;
  date: string | null;
  buyer: string | null;
  supplier: string | null;
  amount: number | null;
  currency: string | null;
  amountLabel: string;
  amountBasis: string;
  quantity: number | null;
  quantityUnit: string | null;
  unitPrice: number | null;
  unitPriceUnit: string | null;
  specification: string | null;
  taxBasis: string;
  quality: string;
}
const text = (v: unknown): string | null => typeof v === "string" && v.trim() ? v.trim() : null;
const positive = (v: unknown): number | null => {
  if (typeof v !== "number" && typeof v !== "string") return null;
  const n = typeof v === "number" ? v : /^\d+(?:\.\d+)?$/.test(v) ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};
const safeUrl = (v: string) => { try { const u = new URL(v); return u.protocol === "https:" && !u.username && !u.password; } catch { return false; } };
function direction(v: unknown): TenderDirection {
  const s = String(v ?? "").toLowerCase();
  if (/^(purchase|buy|procurement|закупка)$/.test(s)) return "purchase";
  if (/^(sale|sell|продажа|реализация)$/.test(s)) return "sale";
  return "unknown";
}
function registryDirection(sourceId: string, explicit: unknown): TenderDirection {
  const stated = direction(explicit);
  // These adapters exclusively collect public purchasing notices/awards. This
  // identifies the procedure's direction, not a seller's executed trade.
  return stated !== "unknown" ? stated : ["ted", "usaspending", "contracts-finder", "prozorro", "uk-tenders"].includes(sourceId) ? "purchase" : "unknown";
}
export function monitorTender(row: MonitorRow): TenderRecord | null {
  const e = row.data;
  if (e.stage === "price_publication" || !safeUrl(e.sourceUrl)) return null;
  const unitPrice = e.singleMaterialLine && e.includesServices === false && e.comparable ? positive(e.pricePerKg) : null;
  return {
    id: `monitor:${row.id}`, sourceId: row.sourceId, sourceUrl: e.sourceUrl, title: row.title || e.title,
    metalIds: e.metalIds, country: e.country || "Не указана", countryBasis: e.countryBasis,
    stage: e.stage, stageLabel: MONITOR_STAGES[e.stage], direction: registryDirection(row.sourceId, e.procurementType),
    date: e.signedOn || e.decisionOn || e.publishedOn, buyer: e.buyer, supplier: e.supplier,
    amount: positive(e.amount), currency: e.currency, amountLabel: e.priceKind ? MONITOR_PRICE_KINDS[e.priceKind] : "Опубликованная сумма",
    amountBasis: MONITOR_AMOUNT_BASES[e.amountBasis ?? ""] || "База суммы требует проверки первичного документа",
    quantity: positive(e.quantity), quantityUnit: e.unit, unitPrice, unitPriceUnit: unitPrice !== null ? `${e.currency ?? ""}/кг` : null,
    specification: e.specification, taxBasis: e.taxIncluded === true ? "С НДС" : e.taxIncluded === false ? "Без НДС" : "НДС не указан",
    quality: e.reviewReasons.length ? e.reviewReasons.join("; ") : e.priceReason,
  };
}
export const TENDER_KINDS: Record<string, string> = {
  tender_estimate: "Начальный бюджет / НМЦК", submitted_bid: "Предложение участника", contract_award: "Присуждение контракта",
  signed_contract: "Подписанный контракт", tender_event: "Сведения о процедуре", executed_trade: "Подтверждённое исполнение",
};
export function centerTender(row: CenterRow): TenderRecord | null {
  if (!row.metal_ids.some(id => (METAL_IDS as readonly string[]).includes(id)) || !Object.prototype.hasOwnProperty.call(TENDER_KINDS, row.kind) || !safeUrl(row.source_url)) return null;
  const r = row.record, spec = r.specification ?? {};
  const allocated = r.allocatedToMetal === true && r.includesServices === false && r.metalIds.length === 1;
  const unitPrice = allocated ? positive(r.unitPrice) : null;
  const country = text(r.country) || (row.source_id === "prozorro" || /Украина/u.test(r.region) ? "Украина" : /Великобритания/u.test(r.region) ? "Великобритания" : "Не указана");
  return {
    id: `center:${row.id}`, sourceId: row.source_id, sourceUrl: row.source_url, title: text(r.title) || text(spec.description) || row.record_key,
    metalIds: row.metal_ids, country, countryBasis: text(r.countryBasis) || "registry",
    stage: row.kind, stageLabel: TENDER_KINDS[row.kind], direction: registryDirection(row.source_id, r.direction ?? r.procurementType),
    date: text(r.signedOn) || row.period_end || row.period_start, buyer: text(r.buyer), supplier: Array.isArray(r.suppliers) ? r.suppliers.filter(x => typeof x === "string").join(", ") || null : text(r.supplier),
    amount: positive(row.value), currency: row.metric === "contract_unit_price_net" ? row.unit : row.currency,
    amountLabel: row.metric === "contract_unit_price_net" ? "Цена позиции по договору" : TENDER_KINDS[row.kind],
    amountBasis: row.metric === "contract_unit_price_net" ? "Цена единицы отдельной позиции; не общий итог договора и не мировая рыночная оценка" : allocated ? "Распределённая товарная позиция" : "Общая сумма процедуры / контракта; не цена металла за кг",
    quantity: positive(r.quantity) ?? positive(r.quantityKg), quantityUnit: text(r.quantityUnit) ?? (positive(r.quantityKg) !== null ? "кг" : null), unitPrice,
    unitPriceUnit: unitPrice !== null ? text(r.unitPriceUnit) || row.unit : null,
    specification: text(spec.description) || [text(spec.grade), text(spec.form)].filter(Boolean).join("; ") || null,
    taxBasis: spec.taxStatus === "excluded" ? "Без НДС" : spec.taxStatus === "included" ? "С НДС" : "НДС не указан",
    quality: row.quality_status,
  };
}
export function filterTenders(rows: TenderRecord[], filters: { metal: string; country: string; stage: string; direction: string; search: string }) {
  const search = filters.search.trim().toLocaleLowerCase("ru-RU");
  return rows.filter(r => (!filters.metal || r.metalIds.includes(filters.metal)) && (!filters.country || r.country === filters.country) &&
    (!filters.stage || r.stage === filters.stage) && (!filters.direction || r.direction === filters.direction) &&
    (!search || [r.title, r.buyer, r.supplier, r.specification, r.sourceId].join(" ").toLocaleLowerCase("ru-RU").includes(search)));
}
export async function fetchTenders(): Promise<{ rows: TenderRecord[]; warnings: string[]; truncated: boolean }> {
  if (!supabase) throw Error("Тендеры не подключены к базе. Тестовые закупки не создаются.");
  const [monitor, center] = await Promise.allSettled([
    fetchMonitorData(),
    supabase.from("data_center_latest").select("*").in("kind", Object.keys(TENDER_KINDS))
      .overlaps("metal_ids", [...METAL_IDS])
      .order("period_end", { ascending: false, nullsFirst: false }).order("id").limit(501),
  ]);
  const warnings: string[] = [], rows: TenderRecord[] = [];
  let truncated = false, ok = false;
  if (monitor.status === "fulfilled") {
    ok = true; truncated ||= monitor.value.truncated;
    rows.push(...monitor.value.events.flatMap(r => { const t = monitorTender(r); return t ? [t] : []; }));
  } else warnings.push("Публичный монитор временно недоступен.");
  if (center.status === "fulfilled" && !center.value.error) {
    ok = true; truncated ||= (center.value.data?.length ?? 0) > 500;
    rows.push(...((center.value.data ?? []).slice(0, 500) as CenterRow[]).flatMap(r => { const t = centerTender(r); return t ? [t] : []; }));
  } else warnings.push("Архив центра данных недоступен для текущей сессии.");
  if (!ok) throw Error("Не удалось получить тендеры. Повторите загрузку позже.");
  // Independent registry/entity/stage is the deduplication scope. Repeated
  // monitor publications and owner-center mirrors do not multiply records.
  const unique = new Map<string, TenderRecord>();
  for (const row of rows) {
    const key = `${row.sourceId}|${row.sourceUrl}|${row.stage}|${row.date}|${row.amount}`;
    if (!unique.has(key)) unique.set(key, row);
  }
  return { rows: [...unique.values()].sort((a, b) => (b.date || "").localeCompare(a.date || "")), warnings, truncated };
}
