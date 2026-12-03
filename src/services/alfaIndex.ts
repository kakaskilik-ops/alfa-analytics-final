import { METALS } from "@/data/metals";
import type { runMarketEngine4 } from "../../shared/marketEngine4";

export type AlfaIndexReport = ReturnType<typeof runMarketEngine4>;
export type AlfaIndexMetal = AlfaIndexReport["metals"][number];
export type IndexCurrency = "USD" | "RUB";
const positive = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v > 0;
const price = (v: unknown) => v === null || positive(v);

/** Read the latest complete saved calculation as-is. No source-price fallback or client-side valuation. */
export function parseLatestIndexReport(value: unknown): AlfaIndexReport | null {
  if (!value || typeof value !== "object") return null;
  const r = value as AlfaIndexReport;
  if (
    r.method !== "ALFA-ME-4.0" ||
    r.scope !== "owner_experimental" ||
    !Number.isFinite(Date.parse(r.generatedAt)) ||
    !Array.isArray(r.metals) ||
    r.metals.length !== METALS.length ||
    new Set(r.metals.map((m) => m?.metalId)).size !== METALS.length ||
    r.metals.some(
      (m) =>
        !m ||
        !METALS.some((known) => known.id === m.metalId) ||
        !price(m.usdKg) ||
        !price(m.rubKg) ||
        (m.usdKg === null && m.rubKg !== null),
    )
  )
    return null;
  return r;
}
export function indexValue(
  metal: AlfaIndexMetal | null | undefined,
  currency: IndexCurrency,
): number | null {
  const value = currency === "RUB" ? metal?.rubKg : metal?.usdKg;
  return positive(value) ? value! : null;
}
export function formatIndexPrice(
  value: number | null | undefined,
  currency: IndexCurrency = "USD",
): string {
  return positive(value)
    ? new Intl.NumberFormat("ru-RU", {
        maximumFractionDigits: currency === "RUB" ? 2 : 4,
      }).format(value!)
    : "Нет данных";
}
