/** Strict private cash references, never claims of physical trades or independently verified market assessments. */
import {
  validateCenterObservation,
  type CenterObservation,
} from "./dataCenter.ts";
import {
  parseTinCashHistory,
  TIN_RANGE_URL,
  TIN_TERMS,
} from "./tinRangeHistory.ts";
import {
  day,
  sameNumber,
  summarizeRange,
  type RangeSummary,
} from "./indexRanges.ts";
import type { AnalyticalEstimate, PriceAnchor } from "./adaptiveIndex.ts";
export const CURRENT_TIN_SOURCE = "westmetall-cash";
export const CURRENT_TIN_RANGE_SOURCE = "westmetall-tin-history";
export const CURRENT_TIN_PROFILE =
  "westmetall:tin:lme_cash:USD_kg:product:tax_unknown";
export const CURRENT_TIN_CHAIN = "lme_official_cash_tin";
export const CURRENT_TIN_RIGHTS =
  "limited_attributed_private_numerical_research_no_feed_licence";
export const CURRENT_TIN_TERMS_HASH =
  "0478ccaa0298402393f697bcc9ce3aa441f4d7a32a38fe9393f3331c0aa908ea";
export const CURRENT_TIN_SPECIFICATION =
  "LME Tin Cash-Settlement, USD/metric tonne; биржевой cash-ориентир. Физическая марка, форма поставки, размер партии, премия, Incoterm и НДС в таблице не раскрыты; не подтверждённая цена сделки промышленного металла.";
export interface CurrentMarketReference extends CenterObservation {
  sourceId: typeof CURRENT_TIN_SOURCE;
  value: number;
  unit: "USD/ton";
  currency: "USD";
  periodStart: string;
  periodEnd: string;
  specification: {
    profile: typeof CURRENT_TIN_PROFILE;
    marketBasis: "exchange_cash";
    contract: "LME Tin Cash-Settlement";
    grade: "not_disclosed";
    form: "cash_settlement_reference";
    taxStatus: "unknown";
    massBasis: "product";
  };
  range: RangeSummary;
}
/** Called with the SAME already-fetched HTML/overview responses as parseTinRange, no additional request. */
export function tinCashObservation(
  html: string,
  overview: string,
  documentSha256: string,
  termsSha256: string,
  now = Date.now(),
): CurrentMarketReference {
  return tinCashObservationFromHistory(
    parseTinCashHistory(html, overview, now),
    documentSha256,
    termsSha256,
    now,
  );
}
/** Reuse the validated rows when the range worker also computes a legacy summary. */
export function tinCashObservationFromHistory(
  history: ReturnType<typeof parseTinCashHistory>,
  documentSha256: string,
  termsSha256: string,
  now = Date.now(),
): CurrentMarketReference {
  if (
    !/^[a-f0-9]{64}$/.test(documentSha256) ||
    termsSha256 !== CURRENT_TIN_TERMS_HASH
  )
    throw Error("current_reference_provenance");
  const { latest, points } = history,
    asOf = new Date(now).toISOString().slice(0, 10);
  const range = summarizeRange(
    points,
    latest,
    {
      metalId: "tin",
      profile: CURRENT_TIN_PROFILE,
      sourceId: CURRENT_TIN_RANGE_SOURCE,
      sourceUrl: TIN_RANGE_URL,
      documentSha256,
      termsSha256,
    },
    asOf,
  );
  const age = (Date.parse(asOf) - Date.parse(latest.date)) / 86400000;
  const observation: CurrentMarketReference = {
    sourceId: CURRENT_TIN_SOURCE,
    recordKey: `LME_Sn_cash:${latest.date}`,
    metalIds: ["tin"],
    kind: "statistical_indicator",
    metric: "dated_cash_reference",
    value: latest.originalValue,
    unit: "USD/ton",
    currency: "USD",
    periodStart: latest.date,
    periodEnd: latest.date,
    datePrecision: "day",
    sourceUpdatedAt: null,
    sourceUrl: TIN_RANGE_URL,
    region:
      "LME international cash reference; publisher Germany; physical delivery terms unresolved",
    specification: {
      profile: CURRENT_TIN_PROFILE,
      marketBasis: "exchange_cash",
      contract: "LME Tin Cash-Settlement",
      grade: "not_disclosed",
      form: "cash_settlement_reference",
      taxStatus: "unknown",
      massBasis: "product",
    },
    quality: {
      status: age <= 7 ? "accepted" : "quarantined",
      reasons: age <= 7 ? [] : ["source_price_older_than_seven_days"],
    },
    provenance: {
      publisher: "Westmetall GmbH & Co. KG",
      upstream: "LME",
      independenceGroup: CURRENT_TIN_CHAIN,
      rightsScope: CURRENT_TIN_RIGHTS,
      publicRedistribution: false,
      termsSha256,
      documentSha256,
      licenseUrl: TIN_TERMS,
      overviewReconciled: true,
      originalUnit: "USD/metric tonne",
      normalization: {
        method: "metric_tonne_to_kg",
        factor: 0.001,
        usdPerKg: latest.value,
      },
      limitations:
        "One LME information chain; not an extra independent source versus other LME mirrors. Numerical private research only, no commercial/public feed licence asserted. Cash differs from 3-month futures, stocks and physical producer offers.",
    },
    range,
    isPriceInput: false,
  };
  return validateCenterObservation(observation, now) as CurrentMarketReference;
}
const validSummary = (r: CurrentMarketReference, asOf: string) => {
  const s = r.range,
    p = r.provenance;
  return (
    !!s &&
    s.sourceId === CURRENT_TIN_RANGE_SOURCE &&
    s.profile === CURRENT_TIN_PROFILE &&
    s.metalId === "tin" &&
    s.scope === "owner_private_range_statistics" &&
    s.unit === "USD/kg" &&
    s.massBasis === "product" &&
    s.taxStatus === "unknown" &&
    s.sourceUrl === TIN_RANGE_URL &&
    s.termsSha256 === CURRENT_TIN_TERMS_HASH &&
    s.documentSha256 === p.documentSha256 &&
    day(s.asOf) &&
    s.asOf <= asOf &&
    Date.parse(asOf) - Date.parse(s.asOf) <= 7 * 86400000 &&
    day(s.start) &&
    day(s.end) &&
    s.start <= r.periodStart &&
    s.end === r.periodStart &&
    Date.parse(s.start) >= Date.parse(s.asOf) - 89 * 86400000 &&
    day(s.minimumDate) &&
    day(s.maximumDate) &&
    s.minimumDate >= s.start &&
    s.minimumDate <= s.end &&
    s.maximumDate >= s.start &&
    s.maximumDate <= s.end &&
    Number.isInteger(s.count) &&
    s.count >= 2 &&
    s.count <= 90 &&
    s.anchorDate === r.periodStart &&
    sameNumber(s.anchorUsdKg, r.value / 1000) &&
    Number.isFinite(s.minimum) &&
    Number.isFinite(s.maximum) &&
    s.minimum > 0 &&
    s.minimum <= s.anchorUsdKg &&
    s.maximum >= s.anchorUsdKg
  );
};
/** Closed source/profile guard again at calculation time. One date with corrections must be unambiguous. */
export function admittedCurrentReferences(
  rows: CurrentMarketReference[],
  metalId: string,
  asOf: string,
): CurrentMarketReference[] {
  if (metalId !== "tin" || !day(asOf) || rows.length > 100) return [];
  const eligible = rows.filter((r) => {
    const p = r.provenance,
      s = r.specification,
      n = p?.normalization as Record<string, unknown> | undefined;
    return (
      r.sourceId === CURRENT_TIN_SOURCE &&
      r.metalIds?.length === 1 &&
      r.metalIds[0] === metalId &&
      r.kind === "statistical_indicator" &&
      r.metric === "dated_cash_reference" &&
      r.isPriceInput === false &&
      r.unit === "USD/ton" &&
      r.currency === "USD" &&
      Number.isFinite(r.value) &&
      r.value > 0 &&
      day(r.periodStart) &&
      r.periodEnd === r.periodStart &&
      r.periodStart <= asOf &&
      Date.parse(asOf) - Date.parse(r.periodStart) <= 7 * 86400000 &&
      r.datePrecision === "day" &&
      r.sourceUrl === TIN_RANGE_URL &&
      s?.profile === CURRENT_TIN_PROFILE &&
      s.marketBasis === "exchange_cash" &&
      s.contract === "LME Tin Cash-Settlement" &&
      s.grade === "not_disclosed" &&
      s.form === "cash_settlement_reference" &&
      s.taxStatus === "unknown" &&
      s.massBasis === "product" &&
      r.quality?.status === "accepted" &&
      p?.upstream === "LME" &&
      p.independenceGroup === CURRENT_TIN_CHAIN &&
      p.rightsScope === CURRENT_TIN_RIGHTS &&
      p.publicRedistribution === false &&
      p.termsSha256 === CURRENT_TIN_TERMS_HASH &&
      typeof p.documentSha256 === "string" &&
      /^[a-f0-9]{64}$/.test(p.documentSha256) &&
      p.licenseUrl === TIN_TERMS &&
      p.overviewReconciled === true &&
      n?.method === "metric_tonne_to_kg" &&
      n.factor === 0.001 &&
      typeof n.usdPerKg === "number" &&
      sameNumber(n.usdPerKg, r.value / 1000) &&
      validSummary(r, asOf)
    );
  });
  const byDate = new Map<string, CurrentMarketReference[]>();
  for (const row of eligible)
    byDate.set(row.periodStart, [...(byDate.get(row.periodStart) ?? []), row]);
  return [...byDate.values()]
    .filter((group) => new Set(group.map((r) => r.value)).size === 1)
    .map((group) => group[0])
    .sort((a, b) => b.periodStart.localeCompare(a.periodStart));
}
export function currentReferenceEstimate(
  rows: CurrentMarketReference[],
  metalId: string,
  asOf: string,
): (AnalyticalEstimate & { currentRange: RangeSummary }) | null {
  const r = admittedCurrentReferences(rows, metalId, asOf)[0];
  if (!r) return null;
  const price = r.value / 1000,
    anchor: PriceAnchor = {
      metalId: "tin",
      profile: CURRENT_TIN_PROFILE,
      specification: CURRENT_TIN_SPECIFICATION,
      sourceId: CURRENT_TIN_SOURCE,
      publisher: CURRENT_TIN_CHAIN,
      sourceUrl: TIN_RANGE_URL,
      id: r.recordKey,
      date: r.periodStart,
      price,
      minimum: null,
      maximum: null,
      taxStatus: "unknown",
      massBasis: "product",
      region: r.region,
      kind: "dated_exchange_cash_reference",
    };
  return {
    category: "preliminary",
    price,
    minimum: null,
    maximum: null,
    sourceAsOf: r.periodStart,
    profile: CURRENT_TIN_PROFILE,
    specification: CURRENT_TIN_SPECIFICATION,
    taxStatus: "unknown",
    massBasis: "product",
    region: r.region,
    method: "last_available_exchange_cash_reference",
    independentSources: 1,
    observationCount: 1,
    uncertainty: "unidentifiable_from_single_cash_reference",
    limitations: [
      "Последний датированный cash-ориентир сохранён без произвольной временной, региональной или физической премии. Это не новая сделка на дату расчёта.",
      "Физическая марка, партия, условия поставки и налоговый базис не установлены; НДС не вычитался. Не объединяется с ценой чистого олова иной спецификации.",
      "Westmetall и другие представления LME образуют одну информационную цепочку, не дополнительные независимые ценовые основания.",
      "Исторический min–max сохраняется отдельно: это диапазон наблюдений, не доверительный интервал текущей стоимости и не bid/ask. Точность относительно Argus не установлена.",
      "Условия использования ограничены небольшими численными фактами для приватного анализа владельца; публичная/коммерческая ретрансляция источника не разрешалась.",
    ],
    inputs: [anchor],
    sourceWeights: [{ publisher: CURRENT_TIN_CHAIN, weight: 1 }],
    weightingAudit: [],
    timeModel: null,
    asOf,
    target: "dated_exchange_cash_reference_not_physical_spot",
    currentRange: r.range,
  };
}
