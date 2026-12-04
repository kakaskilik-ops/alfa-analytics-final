/** Private preliminary valuations. No Argus anchors, guessed premiums or tax rates. */
import { quantile } from "./marketEngine3.ts";
import type { Engine4Input } from "./marketEngine4.ts";
import { kalmanLogLevel } from "./kalmanPrice.ts";
import { FOUNDRY_GUIDE_URL, guideFxRequest } from "./wholesaleGuidance.ts";
import { hybridMonthlyModel } from "./hybridMarketModel.ts";
import { IMF_REQUEST, IMF_SERIES } from "./imfMarkets.ts";
import { currentReferenceEstimate } from "./currentMarketReferences.ts";
import { extendedRareEstimate } from "./globalReferenceAdmission.ts";
import type { RangeSummary } from "./indexRanges.ts";
import {
  admittedRareEvidence,
  rareProfile,
  rareSpecification,
  RARE_PUBLISHER,
  RARE_SOURCE,
  RARE_REGION,
  type RareMetal,
} from "./rareMetalPrices.ts";
export type EstimateCategory =
  | "confirmed"
  | "analytical"
  | "preliminary"
  | "insufficient";
export const ESTIMATE_LABELS: Record<EstimateCategory, string> = {
  confirmed: "Подтверждённая рыночная оценка",
  analytical: "Расчётная аналитическая цена",
  preliminary: "Предварительная оценка с повышенной неопределённостью",
  insufficient: "Недостаточно данных для расчёта",
};
export interface PricePoint {
  date: string;
  price: number;
  sourceUrl: string;
  id: string;
}
export interface PriceAnchor {
  metalId: string;
  profile: string;
  specification: string;
  sourceId: string;
  publisher: string;
  sourceUrl: string;
  id: string;
  date: string;
  price: number;
  minimum: number | null;
  maximum: number | null;
  taxStatus: string;
  massBasis: string;
  region: string;
  kind: string;
  quantityKg?: number;
  historicalUsdKg?: number;
  conditionalFx?: boolean;
  fx?: {
    from?: string;
    date: string;
    rate: number;
    sourceUrl: string;
    origin?: string;
  };
}
const positive = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;
const mean = (a: number[]) => a.reduce((s, n) => s + n, 0) / a.length;
const median = (a: number[]) => quantile(a, 0.5)!;
const dayNumber = (s: string) => Date.parse(s) / 86400000;
const monthNumber = (s: string) =>
  Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7)) - 1;
const dateValid = (s: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
const safeUrl = (s: string) => {
  try {
    const u = new URL(s);
    return u.protocol === "https:" && !u.username && !u.password;
  } catch {
    return false;
  }
};

/** A neutral symmetric prior when there are no comparable errors, not an invented quality score.
 * One upstream publisher gets one vote. Measured independent errors may replace this prior.
 */
export function aggregateAnchors(
  rows: PriceAnchor[],
  pairedErrors: Record<string, number[]> = {},
) {
  if (!rows.length) return null;
  const profile = rows[0].profile;
  if (
    rows.some(
      (r) =>
        r.profile !== profile ||
        r.metalId !== rows[0].metalId ||
        r.taxStatus !== rows[0].taxStatus ||
        r.massBasis !== rows[0].massBasis ||
        r.region !== rows[0].region ||
        !positive(r.price) ||
        !dateValid(r.date) ||
        !safeUrl(r.sourceUrl),
    )
  ) {
    throw Error("adaptive_incomparable_anchor");
  }
  const publishers = new Map<string, PriceAnchor>();
  for (const r of rows) {
    const old = publishers.get(r.publisher);
    if (old?.date === r.date && old.price !== r.price) {
      throw Error("adaptive_conflicting_publisher");
    }
    if (!old || r.date > old.date) publishers.set(r.publisher, r);
  }
  const selected = [...publishers.values()].sort((a, b) =>
    a.publisher.localeCompare(b.publisher),
  );
  // All dates must match: no unmeasured age decay or blending old and new markets.
  const date = selected
    .map((r) => r.date)
    .sort()
    .slice(-1)[0];
  const sameDate = selected.filter((r) => r.date === date);
  const values = sameDate.map((r) => r.price),
    q1 = quantile(values, 0.25)!,
    q3 = quantile(values, 0.75)!,
    iqr = q3 - q1;
  // Tukey's outer observations are excluded before weights, median and range.
  // With fewer than four independent publishers, there is no robust outlier decision.
  const anomalous =
    sameDate.length >= 4
      ? sameDate
          .filter((r) => r.price < q1 - 1.5 * iqr || r.price > q3 + 1.5 * iqr)
          .map((r) => r.id)
      : [];
  const current = sameDate.filter((r) => !anomalous.includes(r.id));
  if (!current.length) return null;
  const calibrated = current.every(
    (r) =>
      (pairedErrors[r.publisher]?.length ?? 0) >= 15 &&
      pairedErrors[r.publisher].every((e) => Number.isFinite(e) && e >= 0),
  );
  const errors = current.map((r) =>
    calibrated ? mean(pairedErrors[r.publisher]) : 1,
  );
  const exact = errors.some((e) => e === 0);
  const raw = errors.map((e) =>
    exact ? (e === 0 ? 1 : 0) : Math.min(...errors) / e,
  );
  const sum = raw.reduce((s, n) => s + n, 0),
    weights = raw.map((w) => w / sum);
  const sorted = current
    .map((r, i) => ({ ...r, weight: weights[i] }))
    .sort((a, b) => a.price - b.price);
  let cumulative = 0,
    price = sorted[sorted.length - 1].price;
  for (let i = 0; i < sorted.length; i++) {
    cumulative += sorted[i].weight;
    if (cumulative >= 0.5 - Number.EPSILON) {
      price =
        Math.abs(cumulative - 0.5) < 1e-14 && sorted[i + 1]
          ? (sorted[i].price + sorted[i + 1].price) / 2
          : sorted[i].price;
      break;
    }
  }
  return {
    price,
    inputs: current,
    weights: current.map((r, i) => ({
      publisher: r.publisher,
      weight: weights[i],
    })),
    weightMethod: calibrated
      ? "inverse_observed_paired_error"
      : "equal_exchangeable_prior_no_quality_claim",
    method: "publisher_balanced_weighted_median",
    independentSources: current.length,
    anomalous,
    excluded: selected
      .filter((r) => !current.includes(r))
      .map((r) => ({
        id: r.id,
        publisher: r.publisher,
        date: r.date,
        weight: 0,
        reason: anomalous.includes(r.id)
          ? "tukey_iqr_outlier"
          : "older_than_latest_comparable_date",
      })),
    minimum:
      current.length > 1
        ? Math.min(...current.map((r) => r.minimum ?? r.price))
        : current[0].minimum,
    maximum:
      current.length > 1
        ? Math.max(...current.map((r) => r.maximum ?? r.price))
        : current[0].maximum,
  };
}
const CANDIDATES = [
  "persistence",
  "mean_log_drift",
  "median_log_drift",
  "ar1_log_returns",
  "kalman_log_local_level",
] as const;
type Candidate = (typeof CANDIDATES)[number];
function forecasts(
  points: PricePoint[],
  target: number,
  clock: (s: string) => number,
) {
  const times = points.map((p) => clock(p.date)),
    prices = points.map((p) => p.price),
    last = prices[prices.length - 1],
    horizon = target - times[times.length - 1],
    rate = prices
      .slice(1)
      .map((p, i) => Math.log(p / prices[i]) / (times[i + 1] - times[i])),
    x = rate.slice(0, -1),
    y = rate.slice(1),
    mx = mean(x),
    my = mean(y),
    xx = x.reduce((s, v) => s + (v - mx) ** 2, 0),
    slope =
      xx > 1e-16
        ? x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0) / xx
        : 0,
    intercept = my - slope * mx,
    stable = Number.isFinite(slope) && Math.abs(slope) < 1;
  // Recursively project the AR return for the whole horizon; retain calendar-day spacing.
  let arRate = rate[rate.length - 1],
    arReturn = 0;
  for (let step = 0; step < horizon; step++) {
    arRate = stable ? intercept + slope * arRate : 0;
    arReturn += arRate;
  }
  const raw = {
    persistence: last,
    mean_log_drift: last * Math.exp(mean(rate) * horizon),
    median_log_drift: last * Math.exp(median(rate) * horizon),
    ar1_log_returns: last * Math.exp(arReturn),
    kalman_log_local_level: kalmanLogLevel(prices, times, target).price,
  };
  for (const k of CANDIDATES) if (!positive(raw[k])) raw[k] = last;
  return {
    values: raw,
    coefficients: {
      slope: stable ? slope : null,
      intercept: stable ? intercept : null,
      arRejected: !stable,
    },
  };
}
/** Chronological selection followed by an untouched later test, with target-horizon matching.
 * No future observation, Argus label or invented current-day value enters an earlier prediction.
 */
export function selectTimeModel(
  input: PricePoint[],
  asOf: string,
  frequency: "day" | "month",
) {
  const clock = frequency === "day" ? dayNumber : monthNumber,
    now = clock(asOf);
  const points = [...input].sort((a, b) => a.date.localeCompare(b.date));
  if (
    points.some(
      (p) =>
        !dateValid(p.date) ||
        p.date > asOf ||
        !positive(p.price) ||
        !safeUrl(p.sourceUrl),
    ) ||
    new Set(points.map((p) => p.date)).size !== points.length
  ) {
    throw Error("adaptive_invalid_history");
  }
  if (points.length < 60) return null;
  if (
    frequency === "month" &&
    points.some(
      (p, i) =>
        p.date.slice(-2) !== "01" ||
        (i > 0 && clock(p.date) - clock(points[i - 1].date) !== 1),
    )
  ) {
    return null;
  }
  const last = points[points.length - 1],
    gap = now - clock(last.date),
    horizon = Math.max(1, gap);
  // Freshness policies, not coefficients: sparse historic series cannot masquerade as current data.
  if (gap < 0 || gap > (frequency === "day" ? 7 : 3)) return null;
  const replay = [];
  for (let i = 20; i < points.length; i++) {
    const target = points[i],
      cutoff = clock(target.date) - horizon,
      training = points.slice(0, i).filter((p) => clock(p.date) <= cutoff);
    if (training.length < 20) continue;
    replay.push({
      date: target.date,
      actual: target.price,
      trainingEnd: training[training.length - 1].date,
      sourceUrl: target.sourceUrl,
      id: target.id,
      ...forecasts(training, clock(target.date), clock),
    });
  }
  const size = frequency === "day" ? 15 : 24;
  if (replay.length < size * 2) return null;
  const hasAcceptance = replay.length >= size * 3,
    calibration = hasAcceptance
      ? replay.slice(-size * 3, -size * 2)
      : replay.slice(-size * 2, -size),
    acceptance = hasAcceptance ? replay.slice(-size * 2, -size) : [],
    test = replay.slice(-size),
    mse = (k: Candidate) =>
      mean(calibration.map((r) => Math.log(r.values[k] / r.actual) ** 2)),
    losses = CANDIDATES.map((k) => mse(k)),
    zero = losses.some((v) => v === 0),
    raw = losses.map((v) =>
      zero ? (v === 0 ? 1 : 0) : Math.min(...losses) / v,
    ),
    sum = raw.reduce((a, b) => a + b, 0),
    weights = Object.fromEntries(
      CANDIDATES.map((k, i) => [k, raw[i] / sum]),
    ) as Record<Candidate, number>,
    blend = (r: Record<Candidate, number>) =>
      CANDIDATES.reduce((s, k) => s + r[k] * weights[k], 0),
    blendMse = mean(
      calibration.map((r) => Math.log(blend(r.values) / r.actual) ** 2),
    ),
    proposed = [
      ...CANDIDATES.map((k, i) => ({ method: k as string, mse: losses[i] })),
      { method: "inverse_error_ensemble", mse: blendMse },
    ].sort((a, b) =>
      Math.abs(a.mse - b.mse) <= 16 * Number.EPSILON * Math.max(1, a.mse, b.mse)
        ? [...CANDIDATES, "inverse_error_ensemble"].indexOf(
            a.method as Candidate,
          ) -
          [...CANDIDATES, "inverse_error_ensemble"].indexOf(
            b.method as Candidate,
          )
        : a.mse - b.mse,
    )[0].method,
    candidateValue = (r: Record<Candidate, number>, method: string) =>
      method === "inverse_error_ensemble" ? blend(r) : r[method as Candidate],
    acceptanceLoss = (method: string) =>
      acceptance.length
        ? mean(
            acceptance.map(
              (r) => Math.log(candidateValue(r.values, method) / r.actual) ** 2,
            ),
          )
        : null,
    acceptanceCandidateLoss = acceptanceLoss(proposed),
    acceptanceBaselineLoss = acceptanceLoss("persistence"),
    accepted =
      acceptanceCandidateLoss !== null &&
      acceptanceBaselineLoss !== null &&
      acceptanceCandidateLoss <
        acceptanceBaselineLoss -
          16 * Number.EPSILON * Math.max(1, acceptanceBaselineLoss),
    selected =
      proposed === "persistence" || accepted ? proposed : "persistence",
    predict = (r: Record<Candidate, number>) =>
      selected === "inverse_error_ensemble"
        ? blend(r)
        : r[selected as Candidate],
    q = quantile(
      calibration.map((r) => Math.abs(Math.log(predict(r.values) / r.actual))),
      0.9,
    )!,
    current = forecasts(points, now, clock),
    price = gap === 0 ? last.price : predict(current.values),
    held = test.map((r) => ({ ...r, predicted: predict(r.values) })),
    mape = (rs: typeof test, k: string) =>
      100 *
      mean(
        rs.map((r) =>
          Math.abs(
            (k === "inverse_error_ensemble"
              ? blend(r.values)
              : r.values[k as Candidate]) /
              r.actual -
              1,
          ),
        ),
      ),
    candidates = [...CANDIDATES, "inverse_error_ensemble"].map((method) => ({
      method,
      selectionMse:
        method === "inverse_error_ensemble"
          ? blendMse
          : mse(method as Candidate),
      holdoutMape: mape(test, method),
    })),
    error = 100 * mean(held.map((r) => Math.abs(r.predicted / r.actual - 1))),
    baseline = mape(test, "persistence");
  return {
    price,
    minimum: price * Math.exp(-q),
    maximum: price * Math.exp(q),
    sourceAsOf: last.date,
    targetDate: asOf,
    method: gap === 0 ? "current_observation_anchor" : selected,
    selectedMethod: selected,
    frequency,
    horizon,
    sourceRows: points.length,
    weights,
    coefficients: current.coefficients,
    independentSources: 1,
    validation: {
      calibrationRows: size,
      holdoutRows: size,
      calibrationEnd: calibration[calibration.length - 1].date,
      acceptanceRows: acceptance.length,
      acceptanceStart: acceptance[0]?.date ?? null,
      acceptanceEnd: acceptance[acceptance.length - 1]?.date ?? null,
      proposedMethod: proposed,
      methodUpdateAccepted: proposed === "persistence" || accepted,
      promotionReason:
        proposed === "persistence"
          ? "baseline_selected"
          : !hasAcceptance
            ? "insufficient_separate_acceptance_history"
            : accepted
              ? "improved_on_separate_acceptance_segment"
              : "failed_separate_acceptance_comparison",
      acceptanceCandidateLoss,
      acceptanceBaselineLoss,
      holdoutStart: test[0].date,
      holdoutMape: error,
      baselineMape: baseline,
      betterThanBaseline: error < baseline,
      selectionFrozenBeforeTest: true,
      intervalCoverage: mean(
        held.map((r) =>
          Math.abs(Math.log(r.predicted / r.actual)) <= q ? 1 : 0,
        ),
      ),
      intervalKind:
        "empirical_selection_error_envelope_not_guaranteed_confidence",
      confidenceLevel: null,
      argusAccuracy: null,
      candidates,
    },
    replay: held.map((r) => ({
      date: r.date,
      trainingEnd: r.trainingEnd,
      sourceUrl: r.sourceUrl,
      id: r.id,
      actual: r.actual,
      predicted: r.predicted,
    })),
    limitation:
      "Тест по текущей ревизии истории, без архива винтажей; ошибка справочного ряда не равна ошибке физической коммерческой цены.",
  };
}
export interface AnalyticalEstimate {
  currentRange?: RangeSummary;
  category: EstimateCategory;
  price: number;
  minimum: number | null;
  maximum: number | null;
  sourceAsOf: string;
  profile: string;
  specification: string;
  taxStatus: string;
  massBasis: string;
  region: string;
  method: string;
  independentSources: number;
  observationCount: number;
  uncertainty: string;
  limitations: string[];
  inputs: PriceAnchor[];
  sourceWeights: { publisher: string; weight: number }[];
  weightingAudit?: {
    id: string;
    publisher: string;
    date: string;
    weight: number;
    reason: string;
  }[];
  timeModel: ReturnType<typeof selectTimeModel>;
  hybridModel?: NonNullable<ReturnType<typeof hybridMonthlyModel>>;
  asOf: string;
  target: string;
}
/** No minimum publisher/trade count for a private preliminary anchor. No guessed uncertainty %. */
export function preliminaryAnchor(
  rows: PriceAnchor[],
  asOf: string,
): AnalyticalEstimate | null {
  const eligible = rows.filter(
    (r) => r.date <= asOf && dayNumber(asOf) - dayNumber(r.date) <= 90,
  );
  if (!eligible.length) return null;
  const profiles = new Map<string, PriceAnchor[]>();
  for (const r of eligible) {
    profiles.set(r.profile, [...(profiles.get(r.profile) ?? []), r]);
  }
  // Never combine unknown grades/forms, or pick whichever price resembles a supplied benchmark.
  const profile = [...profiles].sort(
    (a, b) =>
      b[1]
        .map((r) => r.date)
        .sort()
        .slice(-1)[0]
        .localeCompare(
          a[1]
            .map((r) => r.date)
            .sort()
            .slice(-1)[0],
        ) || a[0].localeCompare(b[0]),
  )[0];
  const a = aggregateAnchors(profile[1]);
  if (!a) return null;
  const anchor = a.inputs[0];
  return {
    category: "preliminary",
    price: a.price,
    minimum: a.minimum,
    maximum: a.maximum,
    sourceAsOf: anchor.date,
    profile: profile[0],
    specification: anchor.specification,
    taxStatus: anchor.taxStatus,
    massBasis: anchor.massBasis,
    region: anchor.region,
    method:
      a.inputs.length === 1
        ? "last_available_comparable_price_anchor"
        : a.method,
    independentSources: a.independentSources,
    observationCount: profile[1].length,
    uncertainty:
      a.minimum !== null
        ? "observed_input_range_not_confidence_interval"
        : "unidentifiable_from_sparse_prices",
    limitations: [
      "Нейтральный перенос последнего сопоставимого ценового основания; измеренной поправки на последующие изменения рынка нет.",
      "Нет независимой проверки текущей рыночной стоимости, физической премии и репрезентативности партии.",
      "Для одиночной цены без опубликованного диапазона численные границы неопределённости не определены; это не нулевая ошибка.",
      ...(a.anomalous.length
        ? [
            "Статистические выбросы исключены из медианы, весов и диапазона; причины сохранены для проверки.",
          ]
        : []),
    ],
    inputs: a.inputs,
    sourceWeights: a.weights,
    weightingAudit: a.excluded,
    timeModel: null,
    asOf,
    target: "specified_product_cost_conditional_on_last_observation",
  };
}

export function analyticalEstimate(
  input: Engine4Input,
  metalId: string,
  productCostOnly = false,
): AnalyticalEstimate | null {
  const asOf = input.market.observedOn;
  if (!productCostOnly) {
    // Closed, individually reviewed profiles. A fresh cash/reference series is
    // not pooled with an older physical offer or selected against Argus.
    const current = currentReferenceEstimate(input.currentReferences ?? [], metalId, asOf)
      ?? extendedRareEstimate(input.extendedRareReferences ?? [], metalId, asOf);
    if (current) return current;
    const rows = admittedRareEvidence(
      input.rareReferences ?? [],
      metalId,
      asOf,
    );
    const anchors: PriceAnchor[] = rows.map((r) => ({
      metalId,
      profile: rareProfile(metalId as RareMetal),
      specification: rareSpecification(metalId as RareMetal),
      sourceId: RARE_SOURCE,
      publisher: RARE_PUBLISHER,
      sourceUrl: r.sourceUrl,
      id: r.recordKey,
      date: r.periodStart,
      price: r.value,
      minimum: null,
      maximum: null,
      taxStatus: "unknown",
      massBasis: "product",
      region: RARE_REGION,
      kind: "dated_industrial_reference",
    }));
    const estimate = preliminaryAnchor(anchors, asOf);
    if (estimate) {
      estimate.method =
        "dated_published_reference_anchor_no_unmeasured_adjustment";
      estimate.target =
        "preliminary_industrial_reference_not_verified_wholesale_market";
      estimate.limitations.push(
        "Датированный числовой ориентир СпецМеталлМастер. Это не подтверждённая сделка и не твёрдое коммерческое предложение; исходное агентство не раскрыто, независимость от других агентств не доказана.",
        "НДС, партия, оптовый/розничный характер, регион ряда и условия поставки неизвестны. Для Nb/Zr форма не раскрыта; для Mo сохранён базис промышленного прутка. Пересчёт в слиток/губку или цену без НДС не выполнялся.",
        "Сохраняются только выбранные числовые факты с указанием источника для личного исследования. Лицензия на публичную или коммерческую ретрансляцию данных не заявляется.",
        "Опубликован только точечный ориентир: диапазон от–до и измеренная погрешность отсутствуют. Наблюдение старше семи дней автоматически исключается из расчёта.",
      );
      return estimate;
    }
  }
  // The new reference profile does not replace existing physical/supplier/region profiles.
  // Pure Mo is deliberately NOT inferred from the IMF oxide/concentrate series.
  if (
    !productCostOnly &&
    metalId === "cobalt" &&
    input.relatedMarkets?.length
  ) {
    const model = hybridMonthlyModel(input.relatedMarkets, metalId, asOf);
    if (model) {
      const periodEnd = new Date(
        Date.UTC(
          Number(model.sourceAsOf.slice(0, 4)),
          Number(model.sourceAsOf.slice(5, 7)),
          0,
        ),
      )
        .toISOString()
        .slice(0, 10);
      const anchor: PriceAnchor = {
        metalId,
        profile: "imf:PCOBA:monthly_reference_basis_unresolved",
        specification: IMF_SERIES.PCOBA.specification,
        sourceId: "imf-pcps",
        publisher: IMF_SERIES.PCOBA.upstream,
        sourceUrl: IMF_REQUEST,
        id: `PCOBA:${model.sourceAsOf}`,
        date: periodEnd,
        price: model.lastObservedUsdKg,
        minimum: null,
        maximum: null,
        taxStatus: "unknown",
        massBasis: "product",
        region: "IMF reference; LME / US-cathode catalogue conflict unresolved",
        kind: "monthly_reference",
      };
      return {
        category: "preliminary",
        price: model.price,
        minimum: model.minimum,
        maximum: model.maximum,
        sourceAsOf: periodEnd,
        profile: anchor.profile,
        specification: anchor.specification,
        taxStatus: "unknown",
        massBasis: "product",
        region: anchor.region,
        method: `hybrid_monthly_selection:${model.method}`,
        independentSources: 1,
        observationCount: model.sourceRows,
        uncertainty: model.validation.intervalKind,
        limitations: [
          ...model.limitations,
          `Контрольный ретроспективный MAPE: ${model.validation.holdoutMape.toFixed(2)}%; baseline ${model.validation.baselineMape.toFixed(2)}%, ${model.validation.holdoutRows} месяцев. Это не точность Argus.`,
          `Проверено десять вариантов; выбран ${model.method}. Рыночные факторы ${model.factorsApplied ? "применены после отдельного статистического допуска" : "не применены: улучшение не подтверждено"}.`,
          "У IMF противоречат друг другу подписи USD/lb и USD/т, LME и US cathodes. Пересчёт /1000 основан на технической таблице USD/metric ton и проверенном XLSX; физический базис остаётся неподтверждённым.",
        ],
        inputs: [anchor],
        sourceWeights: [{ publisher: anchor.publisher, weight: 1 }],
        timeModel: null,
        hybridModel: model,
        asOf,
        target:
          "current_month_statistical_reference_forecast_not_physical_spot",
      };
    }
  }
  const daily = input.daily.filter((r) => r.metal_id === metalId);
  if (!productCostOnly && daily.length) {
    const model = selectTimeModel(
      daily.map((r) => ({
        date: r.observed_on,
        price: r.usd_per_kg,
        sourceUrl: r.source_url,
        id: r.record_key,
      })),
      asOf,
      "day",
    );
    if (model) {
      const last = [...daily]
          .sort((a, b) => a.observed_on.localeCompare(b.observed_on))
          .slice(-1)[0],
        anchor: PriceAnchor = {
          metalId,
          profile: `bcrp:${metalId}:london_reference`,
          specification:
            "Дневной ориентир Лондона BCRP/Reuters; физическая марка, премия и налоговый базис не раскрыты",
          sourceId: "bcrp",
          publisher: "reuters_london_reference",
          sourceUrl: last.source_url,
          id: last.record_key,
          date: last.observed_on,
          price: last.usd_per_kg,
          minimum: null,
          maximum: null,
          taxStatus: "unknown",
          massBasis: "product",
          region: "London",
          kind: "daily_reference",
        };
      return {
        category: "analytical",
        price: model.price,
        minimum: model.minimum,
        maximum: model.maximum,
        sourceAsOf: model.sourceAsOf,
        profile: anchor.profile,
        specification: anchor.specification,
        taxStatus: "unknown",
        massBasis: "product",
        region: anchor.region,
        method: model.method,
        independentSources: 1,
        observationCount: daily.length,
        uncertainty: model.validation.intervalKind,
        limitations: [
          model.limitation,
          "Модельная текущая стоимость справочного базиса; физическая премия и НДС не добавлены.",
          "Точность относительно Argus не установлена.",
        ],
        inputs: [anchor],
        sourceWeights: [{ publisher: anchor.publisher, weight: 1 }],
        timeModel: model,
        asOf,
        target: "current_day_reference_basis_nowcast",
      };
    }
  }
  if (!productCostOnly) {
    const rows = (input.wholesaleGuidance ?? []).filter((r) => {
      const n = r.record?.normalization,
        s = r.record?.specification;
      const expected: Record<
          string,
          { metal: string; unit: string; basis: string; publisher: string }
        > = {
          "femo-carbon-free": {
            metal: "ferromolybdenum",
            unit: "GBP/kg_Mo",
            basis: "contained_mo",
            publisher: "william-rowland",
          },
          few: {
            metal: "ferrotungsten",
            unit: "GBP/kg_W",
            basis: "contained_w",
            publisher: "william-rowland",
          },
          "cr-99": {
            metal: "chromium",
            unit: "GBP/ton",
            basis: "product",
            publisher: "william-rowland",
          },
          "cr-995": {
            metal: "chromium",
            unit: "GBP/ton",
            basis: "product",
            publisher: "asmet",
          },
          "sn-cash": {
            metal: "tin",
            unit: "USD/ton",
            basis: "product",
            publisher: "lme-cash-via-reazn",
          },
        },
        e = expected[r.record?.profile],
        factor = r.unit.endsWith("/ton") ? 1000 : 1;
      if (
        !e ||
        e.metal !== metalId ||
        e.unit !== r.unit ||
        e.basis !== s?.massBasis ||
        e.publisher !== r.record.publisher ||
        r.currency !== (r.unit.startsWith("USD/") ? "USD" : "GBP")
      )
        return false;
      const point = r.record.minimum === null && r.record.maximum === null;
      const interval =
        positive(r.record.minimum) &&
        positive(r.record.maximum) &&
        r.record.maximum >= r.record.minimum &&
        Math.abs(r.value - (r.record.minimum + r.record.maximum) / 2) < 1e-8;
      return (
        r.metal_ids.length === 1 &&
        r.metal_ids[0] === metalId &&
        r.source_url === FOUNDRY_GUIDE_URL &&
        dateValid(r.period_start) &&
        r.period_start <= asOf &&
        dayNumber(asOf) - dayNumber(r.period_start) <= 62 &&
        s.taxStatus === "unknown" &&
        positive(r.value) &&
        (point || interval) &&
        dateValid(n?.date) &&
        n.date <= r.period_start &&
        dayNumber(r.period_start) - dayNumber(n.date) <= 4 &&
        n.sourceUrl ===
          (r.currency === "USD"
            ? FOUNDRY_GUIDE_URL
            : guideFxRequest(r.period_start)) &&
        positive(n.rate) &&
        (r.currency !== "USD" || n.rate === 1) &&
        positive(n.usdPerKg) &&
        Math.abs(n.usdPerKg - (r.value * n.rate) / factor) < 1e-8 &&
        (point
          ? n.minimumUsdKg === null && n.maximumUsdKg === null
          : positive(n.minimumUsdKg) &&
            positive(n.maximumUsdKg) &&
            Math.abs(n.minimumUsdKg - (r.record.minimum! * n.rate) / factor) <
              1e-8 &&
            Math.abs(n.maximumUsdKg - (r.record.maximum! * n.rate) / factor) <
              1e-8)
      );
    });
    const guide = preliminaryAnchor(
      rows.map((r) => ({
        metalId,
        profile: `ftj:${r.record.profile}:${r.record.specification.region}:unknown`,
        specification: `${r.record.specification.grade}; ${r.record.specification.form}; рекомендованный диапазон поставщика, объём и условия поставки не установлены`,
        sourceId: "foundry-guidance",
        publisher: r.record.publisher,
        sourceUrl: r.source_url,
        id: r.record_key,
        date: r.period_start,
        price: r.record.normalization.usdPerKg,
        minimum: r.record.normalization.minimumUsdKg,
        maximum: r.record.normalization.maximumUsdKg,
        taxStatus: "unknown",
        massBasis: r.record.specification.massBasis,
        region: r.record.specification.region,
        kind: "published_assessment",
        fx:
          r.currency === "GBP"
            ? {
                from: "GBP",
                date: r.record.normalization.date,
                rate: r.record.normalization.rate,
                sourceUrl: r.record.normalization.sourceUrl,
              }
            : undefined,
      })),
      asOf,
    );
    if (guide) {
      guide.method =
        guide.independentSources > 1
          ? "publisher_balanced_weighted_median"
          : "published_supplier_range_midpoint";
      guide.target =
        "dated_wholesale_supplier_guidance_no_unmeasured_market_adjustment";
      guide.limitations = [
        "Исходный диапазон относится к дате опубликованного справочника; сегодняшнее изменение рынка по одному выпуску не установлено.",
        "Это рекомендованные цены поставщика, не подтверждённая цена сделки; НДС, объём партии и Incoterm не указаны.",
        "Разные чистоты, регионы и килограмм сплава/содержащегося металла не объединяются.",
        "Опубликованный диапазон не является доверительным интервалом ошибки модели. Независимая точность относительно Argus не установлена.",
      ];
      return guide;
    }
  }
  const contracts = (input.contracts ?? []).filter(
    (c) =>
      c.metal_ids.length === 1 &&
      c.metal_ids[0] === metalId &&
      c.currency === "UAH" &&
      c.unit === "UAH/kg" &&
      c.record.specification.taxStatus === "excluded" &&
      positive(c.record.quantityKg) &&
      positive(c.value) &&
      ((positive(c.record.normalization.usdPerKg) &&
        c.record.normalization.fx?.date === c.period_start) ||
        !!c.record.normalization.revaluation),
  );
  const anchors: PriceAnchor[] = contracts
    .map<PriceAnchor | null>((c) => {
      const historicalValid =
        positive(c.record.normalization.usdPerKg) &&
        c.record.normalization.fx?.date === c.period_start;
      const r = c.record.normalization.revaluation,
        current =
          r &&
          r.assumption === "unchanged_native_contract_price_not_a_new_offer" &&
          dateValid(r.date) &&
          r.date <= asOf &&
          dayNumber(asOf) - dayNumber(r.date) <= 4 &&
          positive(r.rate) &&
          safeUrl(r.sourceUrl) &&
          Math.abs(r.usdPerKg - c.value * r.rate) <=
            Math.max(1, c.value * r.rate) * 1e-12
            ? r
            : null;
      if (!current && !historicalValid) return null;
      return {
        metalId,
        profile: [
          "prozorro",
          metalId,
          c.record.specification.description
            .normalize("NFKC")
            .toLowerCase()
            .replace(/[\s.,;]+/g, " ")
            .trim(),
          "product",
          "excluded",
        ].join(":"),
        specification:
          c.record.specification.description +
          "; партия " +
          c.record.quantityKg +
          " кг; чистота и все условия не установлены",
        sourceId: "prozorro",
        publisher: "prozorro",
        sourceUrl: c.source_url,
        id: c.record_key,
        date: c.period_start,
        price: current?.usdPerKg ?? c.record.normalization.usdPerKg!,
        historicalUsdKg: historicalValid
          ? c.record.normalization.usdPerKg!
          : undefined,
        conditionalFx: !!current,
        minimum: null,
        maximum: null,
        taxStatus: "excluded",
        massBasis: "product",
        region: "Украина; условия поставки не уточнены",
        kind: "signed_contract",
        quantityKg: c.record.quantityKg,
        fx: current
          ? { ...current, from: "UAH" }
          : c.record.normalization.fx
            ? { ...c.record.normalization.fx, from: "UAH" }
            : undefined,
      };
    })
    .filter((a): a is PriceAnchor => a !== null);
  const contract = preliminaryAnchor(anchors, asOf);
  if (productCostOnly && contract) {
    if (contract.inputs.some((a) => a.conditionalFx)) {
      contract.method = "last_native_price_current_reference_fx";
      contract.limitations.push(
        "Условный пересчёт при сохранении договорной цены в UAH: изменение USD вызвано справочным курсом, а не новой сделкой или подтверждённым изменением рынка.",
      );
    }
    return contract;
  }
  if (productCostOnly) return null;
  // The actual official Chinese wholesale survey is a price observation, not an import unit value.
  const surveys = (input.surveys ?? []).filter(
    (r) =>
      r.metal_ids.length === 1 &&
      r.metal_ids[0] === metalId &&
      r.period_end <= asOf &&
      dayNumber(asOf) - dayNumber(r.period_end) <= 30,
  );
  const surveyAnchors: PriceAnchor[] = surveys.flatMap((r) => {
    const fx = input.market.fx.filter(
      (f) =>
        f.date === r.period_end &&
        f.from === "CNY" &&
        f.to === "USD" &&
        positive(f.rate),
    );
    if (fx.length !== 1 || !positive(r.value)) return [];
    const latest = input.market.fx
        .filter(
          (f) =>
            f.from === "CNY" &&
            f.to === "USD" &&
            dateValid(f.date) &&
            f.date <= asOf &&
            dayNumber(asOf) - dayNumber(f.date) <= 4 &&
            positive(f.rate) &&
            safeUrl(f.sourceUrl),
        )
        .sort((a, b) => b.date.localeCompare(a.date))[0],
      used = latest ?? fx[0];
    return [
      {
        metalId,
        profile: `nbs:${metalId}:${r.record.specification.grade}:tax_unspecified`,
        specification: `${r.record.specification.grade} · ${r.record.specification.form}; средняя оптовая цена ${r.period_start}–${r.period_end}`,
        sourceId: "nbs-circulation",
        publisher: "nbs-circulation",
        sourceUrl: r.source_url,
        id: r.record_key,
        date: r.period_end,
        price: (r.value * used.rate) / 1000,
        historicalUsdKg: (r.value * fx[0].rate) / 1000,
        conditionalFx: !!latest,
        minimum: null,
        maximum: null,
        taxStatus: "unknown",
        massBasis: "product",
        region: "Китай, 31 провинция",
        kind: "wholesale_period_average",
        fx: {
          from: "CNY",
          date: used.date,
          rate: used.rate,
          sourceUrl: used.sourceUrl,
        },
      },
    ];
  });
  const survey = preliminaryAnchor(surveyAnchors, asOf);
  if (survey) {
    survey.limitations.push(
      "Средняя оптовая цена включает налоги и издержки; ставка НДС не установлена. Курс пересчёта датирован отдельно; сохранение исходной цены в CNY — предварительное допущение, не новая сделка.",
    );
    return survey;
  }
  // Monthly history can support a dated preliminary nowcast; never relabel the old monthly mean as a daily quote.
  const monthly = input.market.monthly
    .filter(
      (r) =>
        r.metal_id === metalId &&
        r.currency === "USD" &&
        ["ton", "tonne", "t"].includes(String(r.unit)),
    )
    .map((r) => ({
      date: String(r.period_start),
      price: Number(r.price) / 1000,
      sourceUrl: String(r.source_url),
      id: String(r.id),
    }));
  if (!monthly.length) return null;
  if (new Set(monthly.map((r) => r.date)).size !== monthly.length) return null;
  const period = asOf.slice(0, 7) + "-01",
    model = selectTimeModel(monthly, period, "month");
  if (!model) return null;
  const last = [...monthly]
      .sort((a, b) => a.date.localeCompare(b.date))
      .slice(-1)[0],
    anchor: PriceAnchor = {
      metalId,
      profile: `world-bank:${metalId}:monthly_average`,
      specification:
        "Модель средней цены текущего месяца на базисе World Bank; не ежедневная физическая котировка",
      sourceId: "world-bank",
      publisher: "world-bank-monthly",
      sourceUrl: last.sourceUrl,
      id: last.id,
      date: last.date,
      price: last.price,
      minimum: null,
      maximum: null,
      taxStatus: "unknown",
      massBasis: "product",
      region: "Мировой справочный базис World Bank",
      kind: "monthly_reference",
    };
  return {
    category: "preliminary",
    price: model.price,
    minimum: model.minimum,
    maximum: model.maximum,
    sourceAsOf: last.date,
    profile: anchor.profile,
    specification: anchor.specification,
    taxStatus: "unknown",
    massBasis: "product",
    region: anchor.region,
    method: model.method,
    independentSources: 1,
    observationCount: monthly.length,
    uncertainty: model.validation.intervalKind,
    limitations: [
      model.limitation,
      "Предварительный прогноз средней цены текущего месяца; ежедневный рынок и физическая премия не наблюдались.",
      "Это собственный прогноз с проверкой на том же горизонте, а не переименованная старая котировка.",
    ],
    inputs: [anchor],
    sourceWeights: [{ publisher: anchor.publisher, weight: 1 }],
    timeModel: model,
    asOf,
    target: "current_month_reference_mean_forecast",
  };
}
