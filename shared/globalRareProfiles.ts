/** Additional dated references from the existing Russian publisher. These are
 * a single undisclosed upstream chain, never independent commercial evidence.
 * USD/tonne is explicitly verified before conversion; tax is never inferred.
 */
import { RARE_ORIGIN, RARE_PUBLISHER, RARE_RIGHTS_SCOPE, RARE_REGION, RARE_TERMS } from "./rareMetalPrices.ts";
import { validateCenterObservation, type CenterObservation } from "./dataCenter.ts";
import { summarizeRange } from "./indexRanges.ts";

export const GLOBAL_RARE_SOURCE = "specmetal-references-extended";

export const GLOBAL_RARE_PROFILES = {
  chromium: {
    path: "/mirovye-ceny/cena-na-hrom",
    title: "Цена на ХРОМ",
    code: "CR",
    grade: "Cr≥99%",
    form: "форма не раскрыта",
    chartUnit: "Цены в USD за т",
  },
  cobalt: {
    path: "/mirovye-ceny/lme-kobalt",
    title: "LME КОБАЛЬТ | LME Cobalt",
    code: "LME Cobalt",
    grade: null,
    form: "форма, чистота и базис LME не раскрыты издателем",
    chartUnit: "Цены в USD за тонну",
  },
} as const;
export type GlobalRareMetal = keyof typeof GLOBAL_RARE_PROFILES;
export const globalRareUrl = (metal: GlobalRareMetal) => new URL(GLOBAL_RARE_PROFILES[metal].path, RARE_ORIGIN).href;
export const globalRareProfile = (metal: GlobalRareMetal) =>
  `specmetal-references:${GLOBAL_RARE_PROFILES[metal].code}:USD_kg:product:tax_unknown:region_undisclosed`;
const plain = (s: string) => s.replace(/<[^>]*>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/&ge;|&#8805;/g, "≥").replace(/\s+/g, " ").trim();
function day(value: unknown): string {
  const m = typeof value === "string" && /^(\d{2})\.(\d{2})\.(20\d{2})$/.exec(value);
  const date = m ? `${m[3]}-${m[2]}-${m[1]}` : "";
  if (!date || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) throw Error("dc_global_rare_date");
  return date;
}
export interface GlobalRareFact {
  metal: GlobalRareMetal;
  value: number;
  originalValue: number;
  originalUnit: "USD/t";
  date: string;
  url: string;
  grade: string | null;
  independenceGroup: typeof RARE_PUBLISHER;
  rightsScope: typeof RARE_RIGHTS_SCOPE;
  publicRedistribution: false;
  observations: { date: string; value: number }[];
}
/** Reads only the chart delivered in public HTML, never requests a hidden API. */
export function parseGlobalRareFact(html: string, metal: GlobalRareMetal, now = Date.now()): GlobalRareFact {
  if (html.length > 524288) throw Error("dc_global_rare_page_size");
  const p = GLOBAL_RARE_PROFILES[metal];
  const h1 = plain(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? "");
  const subs = [...html.matchAll(/<div\b[^>]*class=["']sub["'][^>]*>([\s\S]*?)<\/div>/gi)].map(m => plain(m[1]));
  if (h1 !== p.title || !subs.includes(`Индекс металла: ${p.code}`) ||
      (p.grade !== null ? !subs.includes(`Содержание: ${p.grade}`) : subs.some(s => s.startsWith("Содержание:")))) throw Error("dc_global_rare_specification_changed");
  const matches = [...html.matchAll(/\bvar\s+item\s*=\s*(\{[^\r\n]+\})\s*;/g)];
  if (matches.length !== 1 || matches[0][1].length > 100000) throw Error("dc_global_rare_chart_schema");
  let chart;
  try { chart = JSON.parse(matches[0][1]); } catch { throw Error("dc_global_rare_chart_schema"); }
  if (chart.label !== p.chartUnit || !Array.isArray(chart.labels) || !Array.isArray(chart.data) || !chart.labels.length || chart.labels.length > 2000 || chart.labels.length !== chart.data.length) throw Error("dc_global_rare_unit_or_schema");
  const today = new Date(now).toISOString().slice(0, 10), prices = new Map<string, number>();
  for (let i = 0; i < chart.labels.length; i++) {
    const date = day(chart.labels[i]), value = chart.data[i];
    if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) throw Error("dc_global_rare_price");
    if (date > today) throw Error("dc_global_rare_future");
    if (prices.has(date) && prices.get(date) !== value) throw Error("dc_global_rare_conflict");
    prices.set(date, value);
  }
  const dates = [...prices.keys()].sort(), date = dates[dates.length - 1], originalValue = prices.get(date)!;
  return { metal, value: originalValue / 1000, originalValue, originalUnit: "USD/t", date, url: globalRareUrl(metal), grade: p.grade, independenceGroup: RARE_PUBLISHER, rightsScope: RARE_RIGHTS_SCOPE, publicRedistribution: false, observations: dates.map(date => ({ date, value: prices.get(date)! / 1000 })) };
}
/** A second public page must reconcile the exact title, date and raw tonne value. */
export function verifyGlobalRareCatalog(html: string, fact: GlobalRareFact): void {
  if (html.length > 524288) throw Error("dc_global_rare_page_size");
  const blocks = [...html.matchAll(/<a\b[^>]*href=["']([^"']+)["'][^>]*class=["']world-prices-item-wrapper["'][^>]*>([\s\S]*?)<\/a>/gi)]
    .filter(m => { try { return new URL(m[1], RARE_ORIGIN + "/").href === globalRareUrl(fact.metal); } catch { return false; } });
  if (blocks.length !== 1) throw Error("dc_global_rare_catalog_schema");
  const block = blocks[0][2];
  const title = plain(/<div class="world-prices-label">([\s\S]*?)<\/div>/.exec(block)?.[1] ?? "");
  const value = Number(plain(/<div class="worldprice-x3">([\s\S]*?)<\/div>/.exec(block)?.[1] ?? "").replace(",", "."));
  const date = day(plain(/<div class="world-last-price-date">([\s\S]*?)<\/div>/.exec(block)?.[1] ?? ""));
  if (title !== GLOBAL_RARE_PROFILES[fact.metal].title || value !== fact.originalValue || date !== fact.date || fact.value !== fact.originalValue / 1000) throw Error("dc_global_rare_catalog_mismatch");
}

/** Raw tonne values remain raw, normalized USD/kg stays in provenance. Cobalt's
 * uncorroborated jump is not allowed into a price calculation. */
export function globalRareObservation(fact: GlobalRareFact, documentSha256: string, termsSha256: string, now = Date.now()): CenterObservation {
  if (!/^[a-f0-9]{64}$/.test(documentSha256) || !/^[a-f0-9]{64}$/.test(termsSha256)) throw Error("dc_global_rare_hash");
  const p = GLOBAL_RARE_PROFILES[fact.metal];
  const age = (Date.parse(new Date(now).toISOString().slice(0, 10)) - Date.parse(fact.date)) / 86400000;
  const last = fact.observations[fact.observations.length - 1], previous = fact.observations[fact.observations.length - 2];
  const jump = last && previous ? (last.value / previous.value - 1) * 100 : null;
  const reasons = [
    ...(age > 7 ? ["source_price_older_than_seven_days"] : []),
    ...(fact.metal === "cobalt" ? ["cobalt_basis_and_grade_undisclosed", "single_publisher_reference_requires_independent_corroboration"] : []),
  ];
  return validateCenterObservation({
    recordKey: `${p.code}:${fact.date}`, metalIds: [fact.metal], kind: "published_assessment", metric: "dated_extended_industrial_reference",
    value: fact.originalValue, unit: "USD/t", currency: "USD", periodStart: fact.date, periodEnd: fact.date, datePrecision: "day", sourceUpdatedAt: null,
    sourceUrl: fact.url, region: RARE_REGION,
    specification: { grade: p.grade, form: p.form, taxStatus: "unknown", massBasis: "product", code: p.code },
    quality: { status: reasons.length ? "quarantined" : "accepted", reasons },
    provenance: { publisher: "ООО ГК СпецМеталлМастер", upstream: "not_disclosed", independenceGroup: RARE_PUBLISHER,
      factSha256: documentSha256, termsSha256, rightsScope: RARE_RIGHTS_SCOPE, licenseUrl: RARE_TERMS, publicRedistribution: false,
      originalUnit: "USD/t", catalogReconciled: true, sourceId: GLOBAL_RARE_SOURCE,
      normalization: { originalValue: fact.originalValue, originalUnit: "USD/t", value: fact.value, unit: "USD/kg", factor: 0.001, method: "published_tonne_to_kg_only_no_tax_adjustment" },
      previousObservation: previous ?? null, lastChangePercent: jump,
      limitations: "Один издатель, первичный источник не раскрыт; нет подтверждения сделки/партии/доставки/региона/НДС. Название LME не подтверждает прямую биржевую лицензию или физический spot-базис." },
    range: fact.metal === "chromium" ? summarizeRange(fact.observations, { date: fact.date, value: fact.value }, {
      metalId: fact.metal, sourceId: GLOBAL_RARE_SOURCE, profile: globalRareProfile(fact.metal), sourceUrl: fact.url, documentSha256, termsSha256,
    }, new Date(now).toISOString().slice(0, 10)) : null,
    isPriceInput: false,
  }, now);
}
