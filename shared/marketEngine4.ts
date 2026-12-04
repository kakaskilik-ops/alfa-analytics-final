import { indexRange, type RangeSummary } from "./indexRanges.ts";
/** Owner-only experiments. No observed source price or statistical forecast is a verified physical assessment. */
import {
  compareBenchmarks,
  type Engine3Input,
  quantile,
  runMarketEngine3,
} from "./marketEngine3.ts";
import { commercialKey } from "./commercialPrices.ts";
import { analyticalEstimate, ESTIMATE_LABELS } from "./adaptiveIndex.ts";
import type { RareEvidence } from "./rareMetalPrices.ts";
import { evaluateMarketFactors } from "./marketFactors.ts";
import type { WholesaleGuidance } from "./wholesaleGuidance.ts";
import type { RelatedMarketPoint } from "./imfMarkets.ts";
import type { CurrentMarketReference } from "./currentMarketReferences.ts";
import type { CenterObservation } from "./dataCenter.ts";
import {
  producerEvidenceProfiles,
  type ProducerEvidence,
} from "./producerPrices.ts";
export const ENGINE4_VERSION = "ALFA-ME-4.0" as const;
export const ENGINE4_REVISION = "2026-12-04.1" as const;
export interface DailyReference {
  metal_id: string;
  observed_on: string;
  usd_per_kg: number;
  source_url: string;
  source_id: string;
  record_key: string;
}
export interface IndexHistory {
  metal_id: string;
  calculated_on: string;
  generated_at: string;
  series_key: string;
  kind: string;
  usd_kg: number | null;
  low_usd_kg: number | null;
  high_usd_kg: number | null;
  rub_kg: number | null;
  model_version: string;
}
export interface SourceCalibration {
  sourceId: string;
  publisherId: string;
  labelPublisherId: string;
  commercialKey: string;
  date: string;
  estimate: number;
  actual: number;
  labelKind: string;
  verification: string;
  derivationAllowed: boolean;
  evidenceUrl: string;
  currency: string;
  unit: string;
}
export interface Engine4Input {
  market: Engine3Input;
  daily: DailyReference[];
  history: IndexHistory[];
  rubFx: {
    date: string;
    rate: number;
    sourceUrl: string;
    origin: string;
  } | null;
  calibration: SourceCalibration[];
  inputRevision: string;
  inputSnapshotAt?: string;
  inputSnapshotChangeId?: number;
  wholesaleGuidance?: WholesaleGuidance[];
  relatedMarkets?: RelatedMarketPoint[];
  producerEvidence?: ProducerEvidence[];
  rareReferences?: RareEvidence[];
  contracts?: ContractEvidence[];
  rangeSummaries?: RangeSummary[];
  currentReferences?: CurrentMarketReference[];
  extendedRareReferences?: CenterObservation[];
  globalProducerEvidence?: CenterObservation[];
  surveys?: {
    record_key: string;
    metal_ids: string[];
    value: number;
    period_start: string;
    period_end: string;
    source_url: string;
    record: { specification: { grade: string; form: string } };
  }[];
}
export interface ContractEvidence {
  record_key: string;
  metal_ids: string[];
  value: number;
  unit: string;
  currency: string;
  period_start: string;
  source_url: string;
  record: {
    quantityKg: number;
    normalization: {
      usdPerKg: number | null;
      revaluation?: {
        date: string;
        rate: number;
        sourceUrl: string;
        origin: string;
        usdPerKg: number;
        assumption: string;
      } | null;
      method: string;
      fx: {
        date: string;
        rate: number;
        sourceUrl: string;
        origin: string;
      } | null;
    };
    specification: {
      description: string;
      grade: string | null;
      taxStatus: string;
    };
  };
}
const mean = (a: number[]) => a.reduce((s, n) => s + n, 0) / a.length;
const day = (s: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
const positive = (n: unknown): n is number =>
  typeof n === "number" && Number.isFinite(n) && n > 0;
const https = (s: string) => {
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !u.username && !u.password;
  } catch {
    return false;
  }
};

/** Weights are fitted from independent, verified executed-price labels, never Argus anchors.
 * Exact commercial key; same-upstream labels and duplicate publisher/date labels are rejected.
 * Source count alone does not establish accuracy. Missing calibration returns null, not made-up weights.
 */
export function sourceReliability(
  samples: SourceCalibration[],
  key: string,
  before: string,
) {
  if (!key) {
    return {
      status: "insufficient_independent_calibration",
      weights: null,
      models: [],
    };
  }
  const grouped = new Map<string, SourceCalibration[]>(),
    seen = new Set<string>();
  for (const s of samples) {
    if (
      s.commercialKey !== key ||
      !day(s.date) ||
      s.date >= before ||
      s.labelKind !== "executed_physical_price" ||
      s.verification !== "document_verified" ||
      !s.derivationAllowed ||
      s.currency !== "USD" ||
      s.unit !== "kg" ||
      !s.publisherId ||
      !s.labelPublisherId ||
      s.publisherId === s.labelPublisherId ||
      !https(s.evidenceUrl) ||
      !positive(s.actual) ||
      !positive(s.estimate)
    ) {
      continue;
    }
    const identity = s.publisherId + ":" + s.date;
    if (seen.has(identity)) throw Error("index4_conflicting_calibration");
    seen.add(identity);
    grouped.set(s.publisherId, [...(grouped.get(s.publisherId) ?? []), s]);
  }
  const groups = [...grouped].filter(([, rs]) => rs.length >= 45);
  const common = groups.length
    ? new Set(
        groups[0][1]
          .map((r) => r.date)
          .filter(
            (date) =>
              groups.every(([, rs]) => rs.some((r) => r.date === date)) &&
              (() => {
                const labels = groups.map(
                  ([, rs]) => rs.find((r) => r.date === date)!,
                );
                return (
                  labels.every(
                    (r) =>
                      r.actual === labels[0].actual &&
                      r.labelPublisherId === labels[0].labelPublisherId &&
                      r.evidenceUrl === labels[0].evidenceUrl,
                  ) &&
                  !groups.some(
                    ([publisher]) => publisher === labels[0].labelPublisherId,
                  )
                );
              })(),
          ),
      )
    : new Set<string>();
  const fitted = groups.flatMap(([publisherId, sourceRows]) => {
    const rows = sourceRows.filter((r) => common.has(r.date));
    rows.sort((a, b) => a.date.localeCompare(b.date));
    if (rows.length < 45) return [];
    const split = rows.length - 15,
      train = rows.slice(0, split),
      test = rows.slice(split);
    return [
      {
        publisherId,
        training: train.length,
        holdout: test.length,
        mse: mean(train.map((s) => ((s.estimate - s.actual) / s.actual) ** 2)),
        holdoutMape:
          mean(test.map((s) => Math.abs(s.estimate / s.actual - 1))) * 100,
        trainingEnd: train[train.length - 1]!.date,
        holdoutStart: test[0].date,
      },
    ];
  });
  if (fitted.length < 3) {
    return {
      status: "insufficient_independent_calibration",
      weights: null,
      models: fitted,
    };
  }
  const exact = fitted.filter((s) => s.mse === 0);
  const raw = fitted.map((s) =>
      exact.length ? (s.mse === 0 ? 1 : 0) : 1 / s.mse,
    ),
    sum = raw.reduce((a, b) => a + b, 0);
  if (!Number.isFinite(sum) || sum <= 0) {
    return { status: "unstable_calibration", weights: null, models: fitted };
  }
  return {
    status: "private_calibration_not_argus_validation",
    weights: Object.fromEntries(
      fitted.map((s, i) => [s.publisherId, raw[i] / sum]),
    ),
    models: fitted,
  };
}

/** AR(1) on log returns, fitted separately to strictly preceding source observations. */
function forecastCandidates(prices: number[]) {
  const returns = prices.slice(1).map((p, i) => Math.log(p / prices[i])),
    x = returns.slice(0, -1),
    y = returns.slice(1);
  const mx = mean(x),
    my = mean(y),
    xx = x.reduce((s, v) => s + (v - mx) ** 2, 0),
    slope =
      xx > Number.EPSILON
        ? x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0) / xx
        : 0,
    intercept = my - slope * mx,
    naive = prices[prices.length - 1]!;
  if (!Number.isFinite(slope) || Math.abs(slope) >= 1) {
    return {
      naive,
      ar: naive,
      intercept: 0,
      slope: 0,
      rejected: "unstable_return_fit",
    };
  }
  const ar = naive * Math.exp(intercept + slope * returns[returns.length - 1]!);
  if (!positive(ar)) throw Error("index4_forecast_numeric");
  return { naive, ar, intercept, slope, rejected: null };
}
function blendWeights(rows: { actual: number; naive: number; ar: number }[]) {
  const mse = (key: "naive" | "ar") =>
    mean(rows.map((r) => Math.log(r[key] / r.actual) ** 2));
  const n = mse("naive"),
    a = mse("ar");
  if (n === 0 && a === 0) return { naive: 0.5, ar: 0.5 };
  if (n === 0) return { naive: 1, ar: 0 };
  if (a === 0) return { naive: 0, ar: 1 };
  // Algebraically identical to normalised inverse MSE, avoiding huge inverse weights.
  return { naive: a / (a + n), ar: n / (a + n) };
}
export function researchForecast(rows: DailyReference[], asOf: string) {
  const sorted = [...rows].sort((a, b) =>
      a.observed_on.localeCompare(b.observed_on),
    ),
    unique = new Set<string>();
  for (const r of sorted) {
    if (
      !day(r.observed_on) ||
      r.observed_on > asOf ||
      !positive(r.usd_per_kg) ||
      !https(r.source_url) ||
      r.source_id !== "bcrp"
    ) {
      throw Error("index4_invalid_daily_reference");
    }
    const expected =
      r.metal_id === "copper"
        ? "PD04701XD"
        : r.metal_id === "zinc"
          ? "PD04703XD"
          : null;
    if (
      !expected ||
      r.record_key !== expected + ":" + r.observed_on ||
      r.source_url !==
        `https://estadisticas.bcrp.gob.pe/estadisticas/series/diarias/resultados/${expected}/html` ||
      r.metal_id !== sorted[0].metal_id
    ) {
      throw Error("index4_reference_lineage_mismatch");
    }
    if (unique.has(r.observed_on)) {
      throw Error("index4_duplicate_reference_day");
    }
    unique.add(r.observed_on);
  }
  if (sorted.length < 60) return null;
  const latest = sorted[sorted.length - 1]!,
    ageDays = (Date.parse(asOf) - Date.parse(latest.observed_on)) / 86400000;
  if (ageDays > 4) return null; // Existing daily-reference freshness policy; never an economic correction.
  const validationStart = sorted.length - 30,
    testStart = sorted.length - 15;
  const replay = sorted.slice(validationStart).map((r, i) => {
    const t = validationStart + i,
      f = forecastCandidates(sorted.slice(0, t).map((x) => x.usd_per_kg));
    return {
      date: r.observed_on,
      actual: r.usd_per_kg,
      naive: f.naive,
      ar: f.ar,
      trainingEnd: sorted[t - 1].observed_on,
      sourceUrl: r.source_url,
    };
  });
  const calibration = replay.slice(0, 15),
    test = replay.slice(15),
    weights = blendWeights(calibration),
    predicted = (r: { naive: number; ar: number }) =>
      r.naive * weights.naive + r.ar * weights.ar,
    loss = (rs: typeof replay) =>
      100 * mean(rs.map((r) => Math.abs(predicted(r) / r.actual - 1))),
    errors = calibration.map((r) =>
      Math.abs(Math.log(predicted(r) / r.actual)),
    ),
    score = quantile(errors, 0.9)!,
    fit = forecastCandidates(sorted.map((r) => r.usd_per_kg)),
    price = predicted(fit),
    holdout = test.map((r) => ({ ...r, predicted: predicted(r) })),
    naiveMape = 100 * mean(test.map((r) => Math.abs(r.naive / r.actual - 1))),
    holdoutMape = loss(test),
    calibrationMape = loss(calibration);
  return {
    kind: "reference_forecast" as const,
    price,
    minimum: price * Math.exp(-score),
    maximum: price * Math.exp(score),
    observedOn: latest.observed_on,
    calculatedOn: asOf,
    horizon: "next_available_source_observation",
    dateOfTarget: null,
    region: "Лондон; тип контракта не уточнён BCRP",
    taxStatus: "unknown",
    independentSources: 1,
    sourceRows: sorted.length,
    sourceUrl: latest.source_url,
    upstream: "Reuters via BCRPData",
    interval: {
      kind: "empirical_log_error_envelope",
      calibrationRows: 15,
      confidenceLevel: null,
    },
    specification:
      "Дневной справочный ряд Лондона; марка, форма и физическая премия не установлены",
    model: {
      type: "separately_fitted_log_return_ar1_and_persistence",
      weights,
      intercept: fit.intercept,
      slope: fit.slope,
      rejected: fit.rejected,
    },
    validation: {
      trainingRows: validationStart,
      calibrationRows: 15,
      holdoutRows: 15,
      calibrationEnd: calibration[calibration.length - 1]!.date,
      holdoutStart: sorted[testStart].observed_on,
      holdoutMape,
      naiveMape,
      calibrationMape,
      betterThanNaive: holdoutMape < naiveMape,
      drift:
        holdoutMape > calibrationMape
          ? "holdout_error_exceeds_calibration"
          : "no_increase_in_observed_holdout_error",
      promotion: "not_eligible_for_commercial_publication",
      argusAccuracy: null,
    },
    replay: holdout,
    limitations: [
      "Прогноз следующего наблюдения справочного ряда, не цена физического металла сегодня.",
      "Диапазон рассчитан по прошлым ошибкам модели; вероятность покрытия не подтверждена.",
      "Тест использует текущую ревизию истории, не архив последовательных публикаций источника.",
      "Цена физического металла, его марка, НДС, доставка и премия не подтверждены.",
    ],
    factors: [
      {
        factor: "AR(1) и перенос последней точки",
        naiveWeight: weights.naive,
        arWeight: weights.ar,
        lastLogReturn: Math.log(
          sorted[sorted.length - 1]!.usd_per_kg /
            sorted[sorted.length - 2]!.usd_per_kg,
        ),
        forecastLogReturn: Math.log(price / latest.usd_per_kg),
        meaning:
          "Вклад в математический прогноз; причинность рыночных событий не утверждается.",
      },
    ],
  };
}
export function indexChanges(
  current: number | null,
  key: string,
  metalId: string,
  kind: string,
  asOf: string,
  history: IndexHistory[],
) {
  return [1, 7, 30].map((days) => {
    const target = new Date(Date.parse(asOf) - days * 86400000)
        .toISOString()
        .slice(0, 10),
      matches = history
        .filter(
          (h) =>
            h.metal_id === metalId &&
            h.calculated_on === target &&
            h.series_key === key &&
            h.kind === kind &&
            h.model_version === ENGINE4_REVISION &&
            positive(h.usd_kg),
        )
        .sort((a, b) => b.generated_at.localeCompare(a.generated_at));
    const prev = matches[0]?.usd_kg;
    return {
      days,
      comparedOn: target,
      absolute: positive(current) && positive(prev) ? current - prev : null,
      percent:
        positive(current) && positive(prev) ? (current / prev - 1) * 100 : null,
      reason: matches.length
        ? "exact_saved_calculation"
        : "comparable_saved_calculation_missing",
    };
  });
}
const MISSING: Record<string, string[]> = {
  tungsten: [
    "Промышленные сделки или firm-оферты чистого W с формой, чистотой, массой и условиями поставки.",
    "Оксиды, APT, концентраты и карбид не заменяют W.",
  ],
  molybdenum: [
    "Промышленные сделки чистого Mo; отдельные серии прутка/слитка/порошка.",
    "Для договоров нужны собственная масса и цена единицы; оксид и FeMo исключаются.",
  ],
  ferromolybdenum: [
    "Цена и масса сделки FeMo, фактическое содержание Mo, марка и примеси.",
    "Явная база: килограмм сплава или содержащегося Mo; срок оплаты и поставка.",
  ],
  ferrotungsten: [
    "Цена и масса сделки FeW, подтверждённое содержание W, марка и примеси.",
    "Явная база kg W / kg сплава; FeSiW не считается FeW.",
  ],
  tin: [
    "Физическое рафинированное олово: сорт, бренд, склад и премия.",
    "Текущая коммерческая цена и налоговый базис; месячная история недостаточна.",
  ],
  zinc: [
    "Сделки SHG/иного сорта с подтверждёнными налогами и поставкой.",
    "BCRP не раскрывает сорт, cash/futures и физическую премию.",
  ],
  copper: [
    "Катодная медь: марка, фактическая масса договора, цена единицы, премия и склад.",
    "BCRP не раскрывает сорт, cash/futures и налоговый базис.",
  ],
  aluminum: [
    "Первичный нелегированный металл: марка, склад, duty-paid/unpaid и премия.",
    "Текущие физические сделки и подтверждённые налоги.",
  ],
  chromium: [
    "Оптовые сделки чистого Cr с чистотой, примесями и формой.",
    "Феррохром, оксид и хромит не являются чистым Cr.",
  ],
  cobalt: [
    "Рафинированный металл: сорт, бренд, форма, промышленная партия.",
    "Подтверждённые Bid/Ask либо сделки с массой; гидроксид/сульфат исключаются.",
  ],
  zirconium: [
    "Сопоставимые партии губки/слитка/прутка с чистотой и содержанием Hf.",
    "Ядерная квалификация, поставка и налоги — отдельные признаки.",
  ],
  niobium: [
    "Чистый Nb: форма, чистота, масса, цена единицы и коммерческие условия.",
    "Цена FeNb не заменяет металлический Nb.",
  ],
  tantalum: [
    "Промышленные сделки Ta с формой, чистотой и содержанием кислорода.",
    "Танталит, Ta2O5 и лабораторные навески не являются сопоставимой ценой металла.",
  ],
};
export function runMarketEngine4(input: Engine4Input, now = Date.now()) {
  const market = runMarketEngine3(input.market, now),
    asOf = input.market.observedOn;
  if (!day(asOf)) throw Error("index4_invalid_asof");
  if (
    input.daily.length > 10000 ||
    input.history.length > 10000 ||
    input.calibration.length > 10000
  ) {
    throw Error("index4_input_limit");
  }
  const fx =
    input.rubFx &&
    day(input.rubFx.date) &&
    input.rubFx.date <= asOf &&
    Date.parse(asOf) - Date.parse(input.rubFx.date) <= 4 * 86400000 &&
    positive(input.rubFx.rate) &&
    https(input.rubFx.sourceUrl)
      ? input.rubFx
      : null;
  const metals = market.metals.map((m) => {
    const eligible = m.series.filter(
        (s) => s.price !== null && s.status === "experimental_assessment",
      ),
      commercial = eligible.length === 1 ? eligible[0] : null;
    const research = !commercial
      ? researchForecast(
          input.daily.filter((r) => r.metal_id === m.metalId),
          asOf,
        )
      : null;
    const analytical = !commercial
      ? analyticalEstimate(input, m.metalId)
      : null;
    const productCost = analyticalEstimate(input, m.metalId, true);
    const key = commercial
        ? commercialKey(commercial.spec)
        : analytical
          ? analytical.profile
          : research
            ? "reference:bcrp:" + m.metalId + ":next_observation"
            : "insufficient:" + m.metalId,
      reliability = sourceReliability(
        input.calibration,
        commercial ? commercialKey(commercial.spec) : "",
        asOf,
      );
    // Adaptive quote weights require independent calibration and its holdout; never override trade VWAP or Bid/Ask.
    const weights = reliability.weights,
      canWeight =
        commercial?.estimator === "independent_source_median" &&
        weights &&
        commercial.inputs.every(
          (s) => typeof weights[s.publisherId] === "number",
        ) &&
        reliability.models.every((s) => s.holdoutMape <= 5);
    let price =
      commercial?.price ?? analytical?.price ?? research?.price ?? null;
    if (commercial && canWeight) {
      const total = commercial.inputs.reduce(
        (s, r) => s + weights![r.publisherId],
        0,
      );
      if (total > 0) {
        price =
          commercial.inputs.reduce(
            (s, r) => s + r.value * weights![r.publisherId],
            0,
          ) / total;
      }
    }
    const minimum = commercial
        ? commercial.minimum
        : analytical
          ? analytical.minimum
          : (research?.minimum ?? null),
      maximum = commercial
        ? commercial.maximum
        : analytical
          ? analytical.maximum
          : (research?.maximum ?? null),
      kind = commercial
        ? "commercial_assessment"
        : analytical
          ? analytical.category === "analytical"
            ? "analytical_estimate"
            : "preliminary_estimate"
          : research
            ? "reference_forecast"
            : "insufficient_evidence";
    return {
      metalId: m.metalId,
      symbol: m.symbol,
      material: m.material,
      exclude: m.exclude,
      kind,
      seriesKey: key,
      usdKg: price,
      minimum,
      maximum,
      rubKg: price !== null && fx ? price * fx.rate : null,
      rubFx: fx,
      taxStatus:
        commercial?.spec.taxStatus ?? analytical?.taxStatus ?? "unknown",
      massBasis:
        commercial?.spec.massBasis ?? analytical?.massBasis ?? m.method.basis,
      specification:
        commercial?.spec ??
        analytical?.specification ??
        research?.specification ??
        m.material,
      // Only a fully documented commercial profile can be compared with an owner benchmark.
      // A reference index, survey or string description does not prove physical delivery terms.
      comparisonSpec: commercial?.spec ?? null,
      independentSources:
        commercial?.independentObservations ??
        analytical?.independentSources ??
        research?.independentSources ??
        0,
      calculatedOn: asOf,
      sourceAsOf:
        commercial?.observedOn ??
        analytical?.sourceAsOf ??
        research?.observedOn ??
        null,
      sourceFreshness: {
        ageDays:
          (commercial?.observedOn ??
          analytical?.sourceAsOf ??
          research?.observedOn)
            ? Math.floor(
                (Date.parse(asOf) -
                  Date.parse(
                    commercial?.observedOn ??
                      analytical?.sourceAsOf ??
                      research!.observedOn,
                  )) /
                  86400000,
              )
            : null,
        calculatedDateIsNotQuoteDate: true,
        status:
          (commercial?.observedOn ??
          analytical?.sourceAsOf ??
          research?.observedOn)
            ? (commercial?.observedOn ??
                analytical?.sourceAsOf ??
                research?.observedOn) === asOf
              ? "observation_on_calculation_date"
              : "dated_input_not_a_new_quote"
            : "no_price_input",
      },
      category:
        analytical?.category ??
        (commercial || research ? "preliminary" : "insufficient"),
      categoryLabel:
        ESTIMATE_LABELS[
          analytical?.category ??
            (commercial || research ? "preliminary" : "insufficient")
        ],
      analytical,
      productCost,
      admission: {
        target: "wholesale_market",
        productCostExcludedFromMarketPrice: productCost !== null,
        reason: productCost
          ? "specified_product_small_lot_or_unverified_grade_not_world_wholesale_market"
          : null,
      },
      model: {
        ...m.method,
        revision: ENGINE4_REVISION,
        sourceReliability: reliability,
        adaptiveSourceWeightsApplied: !!canWeight,
      },
      confidence: commercial
        ? "experimental_without_independent_commercial_validation"
        : analytical
          ? analytical.uncertainty
          : research
            ? "research_reference_only"
            : "insufficient_data",
      eligiblePublic: false,
      commercialValidated: false,
      benchmark: commercial
        ? compareBenchmarks(
            [{ ...commercial, price }],
            input.market.benchmarks.filter(
              (b) => (b.metal_id ?? b.metalId) === m.metalId,
            ),
          )
        : m.benchmark,
      missing: [
        ...MISSING[m.metalId],
        "Независимые эталоны той же даты, спецификации, региона и налогового базиса для проверки точности.",
      ],
      changes: indexChanges(price, key, m.metalId, kind, asOf, input.history),
      research,
      historicalContext: m.history,
      relationships: m.relationships,
      factorStudies: evaluateMarketFactors(input.market, m.metalId),
      commercialInputs: commercial?.inputs ?? [],
      contractEvidence: (input.contracts ?? []).filter((c) =>
        c.metal_ids.includes(m.metalId),
      ),
      producerEvidence: producerEvidenceProfiles(
        input.producerEvidence ?? [],
        m.metalId,
        asOf,
      ),
      // Quarterly consolidated revenues are context, never a current pure-metal price.
      globalProducerEvidence: (input.globalProducerEvidence ?? []).filter((r) =>
        r.metalIds.includes(m.metalId) && r.isPriceInput === false &&
        r.kind === "statistical_indicator" && r.metric === "producer_realized_unit_revenue" &&
        r.provenance?.rightsScope === "owner_private_regulatory_numerical_statistics" &&
        r.provenance?.admitAsPhysicalPrice === false,
      ),
      excluded: m.excluded,
    };
  });
  const rangedMetals = metals.map((m) => ({
    ...m,
    ...indexRange(m, input, asOf),
  }));
  return {
    method: ENGINE4_VERSION,
    revision: ENGINE4_REVISION,
    inputSnapshotAt: input.inputSnapshotAt ?? null,
    inputSnapshotChangeId: input.inputSnapshotChangeId ?? null,
    scope: "owner_experimental",
    publicPriceWrites: false,
    budgetUsd: 0,
    generatedAt: new Date(now).toISOString(),
    observedOn: asOf,
    inputRevision: input.inputRevision,
    experimentalMetals: metals.filter((m) => m.usdKg !== null).length,
    analyticalMetals: metals.filter((m) => m.category === "analytical").length,
    preliminaryMetals: metals.filter((m) => m.category === "preliminary")
      .length,
    commercialExperimentalMetals: metals.filter(
      (m) => m.kind === "commercial_assessment",
    ).length,
    validatedMetals: 0,
    argusAccuracy: "not_established",
    metals: rangedMetals,
  };
}
