/** Descriptive observed envelopes are NOT confidence intervals or current bid/ask ranges. */
import type { Engine4Input } from "./marketEngine4.ts";
export interface RangeSummary {
  metalId: string;
  sourceId:
    | "specmetal-references"
    | "specmetal-references-extended"
    | "westmetall-tin-history"
    | "nbs-circulation";
  profile: string;
  asOf: string;
  start: string;
  end: string;
  count: number;
  minimum: number;
  maximum: number;
  minimumDate: string;
  maximumDate: string;
  anchorDate: string;
  anchorUsdKg: number;
  sourceUrl: string;
  documentSha256: string;
  termsSha256: string;
  unit: "USD/kg";
  massBasis: "product";
  taxStatus: "unknown";
  scope: "owner_private_range_statistics";
}
export interface IndexRangeEvidence {
  kind:
    | "published_range"
    | "model_error_interval"
    | "historical_observed_envelope";
  method: string;
  start: string | null;
  end: string | null;
  observations: number | null;
  sources: { name: string; url: string }[];
  limitations: string[];
  confidenceLevel: number | null;
}
export const RANGE_WINDOW_DAYS = 90;
export const day = (s: string) =>
  /^20\d{2}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
export const sameNumber = (a: number, b: number) =>
  Number.isFinite(a) &&
  Number.isFinite(b) &&
  Math.abs(a - b) <= Math.max(1, Math.abs(a), Math.abs(b)) * 1e-10;
export function summarizeRange(
  points: { date: string; value: number }[],
  anchor: { date: string; value: number },
  metadata: Pick<
    RangeSummary,
    | "metalId"
    | "profile"
    | "sourceId"
    | "sourceUrl"
    | "documentSha256"
    | "termsSha256"
  >,
  asOf: string,
): RangeSummary {
  if (
    !day(asOf) ||
    !day(anchor.date) ||
    anchor.date > asOf ||
    !(anchor.value > 0) ||
    !Number.isFinite(anchor.value)
  )
    throw Error("index_range_anchor");
  const cutoff = Date.parse(asOf) - (RANGE_WINDOW_DAYS - 1) * 86400000,
    map = new Map<string, number>();
  for (const p of points) {
    if (
      !day(p.date) ||
      p.date > asOf ||
      !Number.isFinite(p.value) ||
      p.value <= 0
    )
      throw Error("index_range_point");
    if (map.has(p.date) && !sameNumber(map.get(p.date)!, p.value))
      throw Error("index_range_conflicting_date");
    if (Date.parse(p.date) >= cutoff) map.set(p.date, p.value);
  }
  if (!sameNumber(map.get(anchor.date) ?? NaN, anchor.value) || map.size < 2)
    throw Error("index_range_not_reconciled");
  const ordered = [...map].sort(([a], [b]) => a.localeCompare(b)),
    low = [...ordered].sort((a, b) => a[1] - b[1])[0],
    high = [...ordered].sort((a, b) => b[1] - a[1])[0];
  return {
    ...metadata,
    asOf,
    start: ordered[0][0],
    end: ordered.slice(-1)[0][0],
    count: map.size,
    minimum: low[1],
    maximum: high[1],
    minimumDate: low[0],
    maximumDate: high[0],
    anchorDate: anchor.date,
    anchorUsdKg: anchor.value,
    unit: "USD/kg",
    massBasis: "product",
    taxStatus: "unknown",
    scope: "owner_private_range_statistics",
  };
}
interface SelectedRow {
  metalId: string;
  usdKg: number | null;
  minimum: number | null;
  maximum: number | null;
  sourceAsOf: string | null;
  seriesKey: string;
  taxStatus: string;
  massBasis: string;
  analytical?: {
    method: string;
    inputs: { sourceUrl: string; publisher: string; fx?: { rate: number } }[];
    observationCount?: number;
    currentRange?: RangeSummary;
  } | null;
  research?: { sourceUrl: string } | null;
}
export function indexRange(
  row: SelectedRow,
  input: Engine4Input,
  asOf: string,
): {
  minimum: number | null;
  maximum: number | null;
  rangeEvidence: IndexRangeEvidence | null;
} {
  const existing = {
    minimum: row.minimum,
    maximum: row.maximum,
    rangeEvidence: null as IndexRangeEvidence | null,
  };
  if (row.usdKg === null) return existing;
  const sources =
    row.analytical?.inputs.map((p) => ({
      name: p.publisher,
      url: p.sourceUrl,
    })) ??
    (row.research
      ? [{ name: "Источник справочного ряда", url: row.research.sourceUrl }]
      : []);
  if (row.minimum !== null && row.maximum !== null)
    return {
      ...existing,
      rangeEvidence: {
        kind:
          row.analytical?.method === "published_supplier_range_midpoint"
            ? "published_range"
            : "model_error_interval",
        method:
          row.analytical?.method === "published_supplier_range_midpoint"
            ? "Опубликованные минимальная и максимальная цены выбранного поставщика; сохранённый валютный пересчёт"
            : "Сохранённый интервал ошибки выбранной модели по её исторической проверке",
        start: row.sourceAsOf,
        end: row.sourceAsOf,
        observations: row.analytical?.observationCount ?? null,
        sources,
        limitations: [
          "Границы относятся к выбранной спецификации и методике; независимая коммерческая точность не подтверждена.",
        ],
        confidenceLevel: null,
      },
    };
  if (row.massBasis !== "product" || row.taxStatus !== "unknown")
    return existing;
  // Only like-for-like history with an exact same-day anchor reconciliation may fill an absent range.
  const candidates = [
    ...(input.rangeSummaries ?? []),
    ...(row.analytical?.currentRange ? [row.analytical.currentRange] : []),
  ]
    .filter(
      (s) =>
        s.metalId === row.metalId &&
        s.profile === row.seriesKey &&
        s.anchorDate === row.sourceAsOf &&
        sameNumber(s.anchorUsdKg, row.usdKg!) &&
        s.scope === "owner_private_range_statistics" &&
        s.unit === "USD/kg" &&
        s.massBasis === row.massBasis &&
        s.taxStatus === row.taxStatus &&
        day(s.asOf) &&
        s.asOf <= asOf &&
        Date.parse(asOf) - Date.parse(s.asOf) <= 7 * 86400000 &&
        day(s.start) &&
        day(s.end) &&
        s.start <= s.anchorDate &&
        s.end >= s.anchorDate &&
        s.end <= s.asOf &&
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
        Number.isFinite(s.minimum) &&
        Number.isFinite(s.maximum) &&
        s.minimum > 0 &&
        s.minimum <= row.usdKg! &&
        s.maximum >= row.usdKg! &&
        /^[a-f0-9]{64}$/.test(s.documentSha256) &&
        /^[a-f0-9]{64}$/.test(s.termsSha256) &&
        ((s.sourceId === "specmetal-references" &&
          s.profile.startsWith("specmetal-references:") &&
          s.sourceUrl.startsWith("https://specmetal.ru/mirovye-ceny/")) ||
          (s.sourceId === "specmetal-references-extended" &&
            row.metalId === "chromium" &&
            s.profile ===
              "specmetal-references:CR:USD_kg:product:tax_unknown:region_undisclosed" &&
            s.sourceUrl === "https://specmetal.ru/mirovye-ceny/cena-na-hrom" &&
            s.termsSha256 ===
              "d26c51db2c5e1aebfdb4085953a81aef15d329c1a9e158bf073e0ef13127c711" &&
            s.end === s.anchorDate) ||
          (s.sourceId === "westmetall-tin-history" &&
            row.metalId === "tin" &&
            (s.profile ===
              "ftj:sn-cash:UK supplier; delivery destination not stated:unknown" ||
              (s.profile ===
                "westmetall:tin:lme_cash:USD_kg:product:tax_unknown" &&
                s.end === s.anchorDate &&
                s.termsSha256 ===
                  "0478ccaa0298402393f697bcc9ce3aa441f4d7a32a38fe9393f3331c0aa908ea")) &&
            s.sourceUrl ===
              "https://www.westmetall.com/en/markdaten.php?action=table&field=LME_Sn_cash")),
    )
    .sort((a, b) => b.asOf.localeCompare(a.asOf));
  let summary = candidates[0];
  let fxNote = "";
  if (
    !summary &&
    row.metalId === "aluminum" &&
    row.seriesKey === "nbs:aluminum:A00; Al ≥99,7%:tax_unspecified"
  ) {
    const fx = row.analytical?.inputs[0]?.fx?.rate;
    if (fx && Number.isFinite(fx) && fx > 0) {
      const points = (input.surveys ?? [])
        .filter(
          (p) =>
            p.metal_ids.length === 1 &&
            p.metal_ids[0] === "aluminum" &&
            p.record.specification.grade === "A00; Al ≥99,7%" &&
            p.record.specification.form === "слиток" &&
            p.period_end <= asOf &&
            Date.parse(p.period_end) >= Date.parse(asOf) - 89 * 86400000,
        )
        .map((p) => ({ date: p.period_end, value: (p.value * fx) / 1000 }));
      try {
        summary = summarizeRange(
          points,
          { date: row.sourceAsOf!, value: row.usdKg },
          {
            metalId: row.metalId,
            profile: row.seriesKey,
            sourceId: "nbs-circulation",
            sourceUrl: sources[0]?.url ?? "",
            documentSha256: "",
            termsSha256: "",
          },
          asOf,
        );
        fxNote =
          "Исторические средние NBS в CNY/т пересчитаны по тому же сохранённому курсу CNY/USD, что и текущая оценка. Это условный пересчёт при фиксированном курсе, не исторические USD-котировки. Средние включают налоги и издержки; НДС не вычитался.";
      } catch {
        /* Missing/mismatched series cannot justify invented bounds. */
      }
    }
  }
  if (!summary) return existing;
  return {
    minimum: summary.minimum,
    maximum: summary.maximum,
    rangeEvidence: {
      kind: "historical_observed_envelope",
      method:
        "Минимум–максимум реально опубликованных сопоставимых наблюдений за доступную часть последних 90 календарных дней",
      start: summary.start,
      end: summary.end,
      observations: summary.count,
      sources: [
        {
          name:
            summary.sourceId === "westmetall-tin-history"
              ? "LME Cash Settlement через Westmetall · тот же биржевой первоисточник"
              : fxNote
                ? "NBS — средние оптовые цены A00"
                : "СпецМеталлМастер — тот же промышленный справочный ряд",
          url: summary.sourceUrl,
        },
      ],
      limitations: [
        "Описательный исторический коридор. Это не доверительный интервал текущей рыночной стоимости, не опубликованный bid/ask и не гарантия покрытия будущих цен.",
        "Время расчёта не обновляет дату исходной цены. Точечная оценка и количество независимых ценовых источников не изменены.",
        ...(fxNote ? [fxNote] : []),
        ...(summary.sourceId === "westmetall-tin-history"
          ? [
              "Сверка с выбранным cash-рядом: одинаковая дата и цена якоря. Трёхмесячные фьючерсы и биржевые запасы не использованы. Дополнительной независимости от LME не создаёт; частный численный анализ, права публичной ретрансляции не заявлены.",
            ]
          : []),
      ],
      confidenceLevel: null,
    },
  };
}
