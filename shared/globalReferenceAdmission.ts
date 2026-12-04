/** Strict admission of the separately reviewed Cr series. Co stays quarantined. */
import type { CenterObservation } from "./dataCenter.ts";
import type { AnalyticalEstimate, PriceAnchor } from "./adaptiveIndex.ts";
import { preliminaryAnchor } from "./adaptiveIndex.ts";
import { GLOBAL_RARE_SOURCE, globalRareProfile, globalRareUrl } from "./globalRareProfiles.ts";
import { RARE_PUBLISHER, RARE_REGION, RARE_RIGHTS_SCOPE, RARE_TERMS } from "./rareMetalPrices.ts";
import { day, sameNumber, type RangeSummary } from "./indexRanges.ts";

const TERMS = "d26c51db2c5e1aebfdb4085953a81aef15d329c1a9e158bf073e0ef13127c711";
export function admittedExtendedRare(rows: CenterObservation[], metalId: string, asOf: string) {
  if (metalId !== "chromium" || !day(asOf) || rows.length > 100) return [];
  const eligible = rows.filter(r => {
    const p = r.provenance, s = r.specification, n = p?.normalization as Record<string, unknown> | undefined;
    return r.metalIds?.length === 1 && r.metalIds[0] === metalId &&
      r.kind === "published_assessment" && r.metric === "dated_extended_industrial_reference" &&
      r.isPriceInput === false && r.unit === "USD/t" && r.currency === "USD" &&
      typeof r.value === "number" && Number.isFinite(r.value) && r.value > 0 &&
      !!r.periodStart && day(r.periodStart) && r.periodEnd === r.periodStart &&
      r.periodStart <= asOf && Date.parse(asOf) - Date.parse(r.periodStart) <= 7 * 86400000 &&
      r.datePrecision === "day" && r.sourceUrl === globalRareUrl("chromium") &&
      r.region === RARE_REGION && r.quality?.status === "accepted" &&
      s?.grade === "Cr≥99%" && s.code === "CR" && s.form === "форма не раскрыта" &&
      s.taxStatus === "unknown" && s.massBasis === "product" &&
      p?.sourceId === GLOBAL_RARE_SOURCE && p.upstream === "not_disclosed" &&
      p.independenceGroup === RARE_PUBLISHER && p.rightsScope === RARE_RIGHTS_SCOPE &&
      p.publicRedistribution === false && p.termsSha256 === TERMS &&
      typeof p.factSha256 === "string" && /^[a-f0-9]{64}$/.test(p.factSha256) &&
      p.licenseUrl === RARE_TERMS && p.catalogReconciled === true &&
      n?.method === "published_tonne_to_kg_only_no_tax_adjustment" &&
      n.originalValue === r.value && n.originalUnit === "USD/t" && n.unit === "USD/kg" &&
      n.factor === 0.001 && typeof n.value === "number" && sameNumber(n.value, r.value / 1000);
  });
  const dates = new Map<string, CenterObservation[]>();
  for (const r of eligible) dates.set(r.periodStart!, [...(dates.get(r.periodStart!) ?? []), r]);
  return [...dates.values()].filter(rs => new Set(rs.map(r => r.value)).size === 1)
    .map(rs => rs[0]).sort((a,b) => b.periodStart!.localeCompare(a.periodStart!));
}
export function extendedRareEstimate(rows: CenterObservation[], metalId: string, asOf: string): AnalyticalEstimate | null {
  const r = admittedExtendedRare(rows, metalId, asOf)[0];
  if (!r) return null;
  const anchor: PriceAnchor = {
    metalId, profile: globalRareProfile("chromium"),
    specification: "Хром Cr≥99%; датированный справочный ряд CR, исходная единица USD/т. Форма, регион, партия, поставка и НДС не раскрыты.",
    sourceId: GLOBAL_RARE_SOURCE, publisher: RARE_PUBLISHER, sourceUrl: r.sourceUrl,
    id: r.recordKey, date: r.periodStart!, price: r.value! / 1000,
    minimum: null, maximum: null, taxStatus: "unknown", massBasis: "product", region: RARE_REGION,
    kind: "dated_industrial_reference",
  };
  const result = preliminaryAnchor([anchor], asOf)!;
  result.method = "dated_published_reference_anchor_no_unmeasured_adjustment";
  result.target = "preliminary_industrial_reference_not_verified_wholesale_market";
  result.limitations.push(
    "USD/т пересчитаны в USD/кг делением на 1000; налоговая поправка, физическая премия и подгонка к Argus не выполнялись.",
    "Одна информационная цепочка СпецМеталлМастер; исходное агентство и репрезентативность для мирового оптового рынка не установлены.",
    "Численные факты доступны только для приватного анализа владельца. Точность относительно Argus не подтверждена.",
  );
  const range = r.range as RangeSummary | undefined;
  if (range?.documentSha256 === r.provenance.factSha256)
    result.currentRange = range; // indexRange validates profile, anchor, dates and provenance again.
  return result;
}
