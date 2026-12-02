/** ALFA-ME-3: private experimental assessments. No price anchors, paid AI or public writes. */
import { MARKET_MODELS } from "./marketEngineModels.ts";
import {
  commercialKey,
  prepareCommercialPrice,
  type CommercialObservation,
  type PriceRights,
  type DatedFx,
  type PreparedCommercialPrice,
} from "./commercialPrices.ts";
export const ENGINE3_VERSION = "ALFA-ME-3.0" as const;
export const ENGINE3_REVISION = "2026-12-02.1" as const;
export type Row = Record<string, unknown>;
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / a.length;
export function quantile(a: number[], q: number) {
  if (!a.length || q < 0 || q > 1 || a.some((x) => !Number.isFinite(x)))
    return null;
  const s = [...a].sort((x, y) => x - y),
    p = (s.length - 1) * q,
    i = Math.floor(p);
  return s[i] + (s[Math.ceil(p)] - s[i]) * (p - i);
}
const safeReason = (e: unknown) =>
  e instanceof Error && /^[a-z_]+$/.test(e.message)
    ? e.message
    : "invalid_evidence";
export const MODEL3_RULES = {
  tungsten: {
    method: "W-OTC-ROBUST",
    estimator: "median",
    basis: "product",
    variables: [
      "industrial_ingot_and_powder_separate",
      "physical_trade_or_firm_quotes",
      "nbs_context_only",
    ],
  },
  molybdenum: {
    method: "MO-PHYSICAL-VWAP",
    estimator: "vwap",
    basis: "product",
    variables: [
      "pure_metal_not_oxide",
      "confirmed_trade_mass",
      "processing_spread_requires_evidence",
    ],
  },
  ferromolybdenum: {
    method: "FEMO-CONTAINED-MO",
    estimator: "vwap",
    basis: "contained_mo",
    variables: [
      "certified_mo_assay_or_explicit_kg_mo",
      "grade_and_impurities",
      "delivery_and_payment",
    ],
  },
  ferrotungsten: {
    method: "FEW-CONTAINED-W",
    estimator: "vwap",
    basis: "contained_w",
    variables: [
      "certified_w_assay_or_explicit_kg_w",
      "not_fesiw",
      "grade_and_impurities",
    ],
  },
  tin: {
    method: "SN-CASH-PHYSICAL",
    estimator: "median",
    basis: "product",
    variables: [
      "refined_grade_and_brand",
      "observed_physical_cash_and_premium",
      "futures_separate",
    ],
  },
  zinc: {
    method: "ZN-SHG-PHYSICAL",
    estimator: "median",
    basis: "product",
    variables: [
      "shg_grade_separate",
      "dated_warehouse_and_premium",
      "inventory_context",
    ],
  },
  copper: {
    method: "CU-CATHODE-PHYSICAL",
    estimator: "vwap",
    basis: "product",
    variables: [
      "cathode_grade_and_brand",
      "physical_premium_observed",
      "trade_and_stock_lagged_context",
    ],
  },
  aluminum: {
    method: "AL-PRIMARY-DUTY",
    estimator: "median",
    basis: "product",
    variables: [
      "primary_non_alloyed_grade",
      "duty_and_delivery_basis",
      "observed_premium_not_guessed",
    ],
  },
  chromium: {
    method: "CR-PURITY-ROBUST",
    estimator: "median",
    basis: "product",
    variables: ["pure_cr_not_fecr", "process_and_impurities", "industrial_lot"],
  },
  cobalt: {
    method: "CO-REFINED-BRACKET",
    estimator: "bidask",
    basis: "product",
    variables: [
      "refined_brand_and_form",
      "physical_firm_two_way_quotes",
      "chemicals_excluded",
    ],
  },
  zirconium: {
    method: "ZR-HF-SEGMENTED",
    estimator: "median",
    basis: "product",
    variables: [
      "sponge_ingot_or_rod",
      "hf_and_purity_grade",
      "nuclear_qualification_separate",
    ],
  },
  niobium: {
    method: "NB-METAL-SPARSE",
    estimator: "median",
    basis: "product",
    variables: [
      "pure_nb_not_fenb",
      "industrial_form_and_purity",
      "independent_producer_and_buyer",
    ],
  },
  tantalum: {
    method: "TA-GRADE-SPARSE",
    estimator: "median",
    basis: "product",
    variables: [
      "ingot_rod_powder_separate",
      "purity_and_oxygen_grade",
      "not_tantalite_or_ta2o5",
    ],
  },
} as const;
export function assessPrivateSeries(
  rows: CommercialObservation[],
  rights: PriceRights[],
  fx: DatedFx[],
  metalId: keyof typeof MODEL3_RULES,
  now: number,
) {
  const rule = MODEL3_RULES[metalId],
    groups = new Map<string, PreparedCommercialPrice[]>(),
    excluded: { id: string; reason: string }[] = [];
  for (const row of rows.filter((r) => r?.spec?.metalId === metalId))
    try {
      const permission = rights.find((p) => p.sourceId === row.sourceId);
      if (!permission?.derivedAssessments)
        throw Error("derivation_permission_missing");
      const candidates = fx.filter(
        (f) =>
          f.from === row.currency &&
          f.to === "USD" &&
          f.date === row.observedOn,
      );
      if (row.currency !== "USD" && candidates.length !== 1)
        throw Error("unambiguous_dated_fx_required");
      const prepared = prepareCommercialPrice(row, permission, {
        now,
        audience: "private",
        excludeVat: true,
        massBasis: rule.basis,
        fx: candidates[0],
      });
      if (
        !prepared.spec.paymentTerms ||
        prepared.spec.lotMinimumKg === null ||
        prepared.spec.lotMaximumKg === null
      )
        throw Error("firm_commercial_terms_missing");
      const key = commercialKey(prepared.spec) + ":" + prepared.observedOn;
      groups.set(key, [...(groups.get(key) ?? []), prepared]);
    } catch (e) {
      excluded.push({ id: row?.id ?? "invalid", reason: safeReason(e) });
    }
  const series = [...groups].map(([key, all]) => {
    const publishers = new Map<string, PreparedCommercialPrice[]>();
    for (const r of all)
      publishers.set(r.observation.publisherId, [
        ...(publishers.get(r.observation.publisherId) ?? []),
        r,
      ]);
    const selected: PreparedCommercialPrice[] = [];
    let conflict = false;
    for (const [, rs] of [...publishers].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      rs.sort(
        (a, b) =>
          b.observation.observedAt.localeCompare(a.observation.observedAt) ||
          a.observation.id.localeCompare(b.observation.id),
      );
      const x = rs[0];
      if (
        rs.some(
          (r) =>
            r.observation.observedAt === x.observation.observedAt &&
            (r.mean !== x.mean ||
              r.minimum !== x.minimum ||
              r.maximum !== x.maximum),
        )
      )
        conflict = true;
      selected.push(x);
    }
    const inputs = selected.map((r) => ({
      id: r.observation.id,
      sourceId: r.observation.sourceId,
      publisherId: r.observation.publisherId,
      kind: r.observation.kind,
      value: r.mean,
      minimum: r.minimum,
      maximum: r.maximum,
      url: r.observation.sourceUrl,
      observedOn: r.observedOn,
      transformations: r.transformations,
    }));
    const base = {
      key,
      spec: selected[0].spec,
      observedOn: selected[0].observedOn,
      independentObservations: selected.length,
      inputs,
      minimum: null as number | null,
      maximum: null as number | null,
      price: null as number | null,
      uncertainty: null as null | {
        kind: string;
        relativeWidth: number;
        effectiveObservations: number;
        confidenceLevel: null;
      },
      estimator: "none",
      status: "insufficient_evidence",
      reason: "three_independent_comparable_observations_required",
    };
    if (conflict)
      return {
        ...base,
        status: "review_required",
        reason: "conflicting_publisher_views",
      };
    if (selected.length < 3) return base;
    // One upstream publisher is one input. No guessed source-quality or time-decay weights.
    const bids = selected.filter((r) => r.observation.kind === "firm_bid"),
      asks = selected.filter((r) => r.observation.kind === "firm_offer");
    const values = selected.map((r) => r.mean),
      q1 = quantile(values, 0.25)!,
      q3 = quantile(values, 0.75)!,
      iqr = q3 - q1;
    // Machine-rounding tolerance after unit/assay division; never a market-price correction.
    const roundoff = 32 * Number.EPSILON * Math.max(1, ...values.map(Math.abs));
    if (
      values.some(
        (v) => v < q1 - 1.5 * iqr - roundoff || v > q3 + 1.5 * iqr + roundoff,
      )
    )
      return {
        ...base,
        status: "review_required",
        reason: "tukey_outlier_requires_review",
      };
    if (
      bids.length > 0 !== asks.length > 0 ||
      (bids.length &&
        Math.max(...bids.map((r) => r.mean)) >
          Math.min(...asks.map((r) => r.mean)))
    )
      return {
        ...base,
        status: "review_required",
        reason: "incomplete_or_crossed_firm_market",
      };
    let price: number, estimator: string, weights: number[];
    // Trades are never combined with unmatched quote volumes. VWAP only from three independent actual trades.
    const trades = selected.filter(
      (r) => r.observation.kind === "verified_trade",
    );
    if (rule.estimator === "vwap" && trades.length === selected.length) {
      if (
        new Set(trades.map((r) => r.observation.tradeEvidenceUrl)).size !==
        trades.length
      )
        return {
          ...base,
          status: "review_required",
          reason: "same_transaction_reported_by_multiple_publishers",
        };
      weights = trades.map((r) => {
        const qty = r.observation.lotKg!;
        const assay = r.observation.certifiedContent?.fraction;
        if (
          rule.basis !== "product" &&
          r.observation.spec.massBasis === "product"
        ) {
          if (
            (
              r.observation as CommercialObservation & {
                quantityMassBasis?: string;
              }
            ).quantityMassBasis !== "product"
          )
            return NaN;
          return qty * assay!;
        }
        if (
          rule.basis !== "product" &&
          (
            r.observation as CommercialObservation & {
              quantityMassBasis?: string;
            }
          ).quantityMassBasis !== rule.basis
        )
          return NaN;
        return qty;
      });
      if (weights.some((w) => !Number.isFinite(w) || w <= 0))
        return {
          ...base,
          status: "review_required",
          reason: "certified_trade_mass_required",
        };
      price =
        selected.reduce((s, r, i) => s + r.mean * weights[i], 0) /
        weights.reduce((a, b) => a + b, 0);
      estimator = "confirmed_trade_vwap";
    } else if (bids.length && asks.length) {
      const bid = Math.max(...bids.map((r) => r.mean)),
        ask = Math.min(...asks.map((r) => r.mean));
      price = (bid + ask) / 2;
      weights = values.map(() => 1);
      estimator = "firm_bid_ask_midpoint";
    } else {
      price = quantile(values, 0.5)!;
      weights = values.map(() => 1);
      estimator = "independent_source_median";
    }
    if (
      bids.length &&
      (price < Math.max(...bids.map((r) => r.mean)) ||
        price > Math.min(...asks.map((r) => r.mean)))
    )
      return {
        ...base,
        status: "review_required",
        reason: "estimate_outside_firm_market",
      };
    const minimum = Math.min(...selected.map((r) => r.minimum ?? r.mean)),
      maximum = Math.max(...selected.map((r) => r.maximum ?? r.mean));
    return {
      ...base,
      status: "experimental_assessment",
      reason: "not_validated_against_independent_commercial_benchmarks",
      price,
      minimum,
      maximum,
      estimator,
      uncertainty: {
        kind: "observed_input_envelope_not_confidence_interval",
        relativeWidth: (maximum - minimum) / price,
        effectiveObservations:
          weights.reduce((a, b) => a + b, 0) ** 2 /
          weights.reduce((a, b) => a + b * b, 0),
        confidenceLevel: null,
      },
    };
  });
  return { series, excluded };
}
export interface HistoricalPoint {
  period: string;
  value: number;
  sourceUrl: string;
  id: string;
  receivedAt?: string;
}
const monthNumber = (s: string) =>
  /^\d{4}-(0[1-9]|1[0-2])-01$/.test(s)
    ? Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7))
    : NaN;
function regression(x: number[], y: number[]) {
  const mx = mean(x),
    my = mean(y),
    xx = x.reduce((s, v) => s + (v - mx) ** 2, 0);
  if (!(xx > 1e-14)) return null;
  const slope = x.reduce((s, v, i) => s + (v - mx) * (y[i] - my), 0) / xx;
  return { intercept: my - slope * mx, slope };
}
/** Newey-West/Bartlett covariance for an intercept+slope model; normal approximation is explicit. */
export function hacSlopeTest(x: number[], y: number[], familyTests = 13) {
  const fit = regression(x, y);
  if (!fit || x.length < 36 || x.length !== y.length) return null;
  const n = x.length,
    mx = mean(x),
    xx = x.reduce((s, v) => s + (v - mx) ** 2, 0),
    z = x.map((v, i) => (v - mx) * (y[i] - fit.intercept - fit.slope * v));
  let meat = z.reduce((s, v) => s + v * v, 0);
  const lag = 3;
  for (let l = 1; l <= lag; l++)
    meat +=
      2 * (1 - l / (lag + 1)) * z.slice(l).reduce((s, v, i) => s + v * z[i], 0);
  const se = Math.sqrt((Math.max(0, meat) * n) / (n - 2)) / xx;
  if (!(se > 0)) return null;
  const t = Math.abs(fit.slope / se),
    a = 1 / (1 + 0.2316419 * t),
    density = Math.exp((-t * t) / 2) / Math.sqrt(2 * Math.PI),
    tail =
      density *
      (0.31938153 * a -
        0.356563782 * a ** 2 +
        1.781477937 * a ** 3 -
        1.821255978 * a ** 4 +
        1.330274429 * a ** 5),
    p = Math.max(0, Math.min(1, 2 * tail));
  return {
    standardError: se,
    statistic: fit.slope / se,
    pValueApprox: p,
    adjustedPValue: Math.min(1, p * familyTests),
    familyTests,
    lagMonths: lag,
    significantAtFamilyFivePercent: p * familyTests < 0.05,
    method:
      "Newey-West 3 lags; asymptotic normal p; Bonferroni family correction",
    scope:
      "monthly_reference_association_only_not_causation_or_commercial_accuracy",
  };
}
/** Predetermined AR(1) of monthly LOG RETURNS. A monthly benchmark diagnostic, never a current commercial price. */
export function backtestMonthly(points: HistoricalPoint[], asOf: string) {
  const unique = new Map<string, HistoricalPoint[]>();
  for (const p of points) {
    if (
      !Number.isFinite(p.value) ||
      p.value <= 0 ||
      !Number.isFinite(monthNumber(p.period)) ||
      p.period >= asOf.slice(0, 7) + "-01"
    )
      continue;
    unique.set(p.period, [...(unique.get(p.period) ?? []), p]);
  }
  const conflicts = [...unique]
    .filter(([, v]) => new Set(v.map((p) => p.value)).size > 1)
    .map(([k]) => k);
  if (conflicts.length)
    return {
      status: "review_required",
      reason: "conflicting_monthly_reference_revisions",
      conflicts,
    };
  const a = [...unique.values()]
    .map((v) => v[0])
    .sort((a, b) => a.period.localeCompare(b.period))
    .slice(-180);
  // No interpolation across a missing month. Use only the most recent contiguous monthly run.
  let start = a.length - 1;
  while (
    start > 0 &&
    monthNumber(a[start].period) - monthNumber(a[start - 1].period) === 1
  )
    start--;
  const clean = a.slice(Math.max(0, start));
  if (clean.length < 86)
    return {
      status: "insufficient_history",
      points: clean.length,
      required: 86,
      reason: "need_60_training_returns_and_24_rolling_holdout_months",
    };
  const returns = clean
      .slice(1)
      .map((p, i) => Math.log(p.value / clean[i].value)),
    tests = [];
  for (let t = returns.length - 24; t < returns.length; t++) {
    const x = returns.slice(0, t - 1),
      y = returns.slice(1, t),
      fit = regression(x, y);
    if (!fit) return { status: "insufficient_variation", points: clean.length };
    const predictedReturn = fit.intercept + fit.slope * returns[t - 1],
      prev = clean[t].value,
      actual = clean[t + 1];
    tests.push({
      period: actual.period,
      actual: actual.value,
      predicted: prev * Math.exp(predictedReturn),
      naive: prev,
      trainingThrough: clean[t].period,
      trainingPoints: y.length,
      sourceUrl: actual.sourceUrl,
      sourceId: actual.id,
    });
  }
  const fit = regression(returns.slice(0, -1), returns.slice(1))!;
  const modelMse = mean(tests.map((t) => (t.predicted - t.actual) ** 2)),
    naiveMse = mean(tests.map((t) => (t.naive - t.actual) ** 2));
  return {
    status: "tested_monthly_benchmark",
    target: "historical_world_bank_monthly_reference_not_commercial_spot",
    method: "expanding_window_ar1_log_returns",
    coefficients: fit,
    coefficientTest: hacSlopeTest(returns.slice(0, -1), returns.slice(1)),
    trainingPoints: returns.length - 1,
    holdoutMonths: tests.length,
    mapePct: mean(tests.map((t) => Math.abs(t.predicted / t.actual - 1))) * 100,
    naiveMapePct:
      mean(tests.map((t) => Math.abs(t.naive / t.actual - 1))) * 100,
    rmse: Math.sqrt(modelMse),
    naiveRmse: Math.sqrt(naiveMse),
    skillVsNaive: naiveMse > 0 ? 1 - modelMse / naiveMse : null,
    significance: "monthly_association_test_separate_from_predictive_accuracy",
    causalClaim: false,
    asOf,
    publicationVintageLimitation:
      "Historical revisions were retrieved later; this is rolling chronological pseudo-out-of-sample, not a vintage-clean real-time investment backtest",
    tests,
  };
}
export function laggedRelationships(
  price: HistoricalPoint[],
  features: { key: string; points: HistoricalPoint[]; scope: string }[],
  asOf: string,
) {
  const p = new Map(
    price
      .filter((p) => p.period < asOf.slice(0, 7) + "-01" && p.value > 0)
      .map((p) => [monthNumber(p.period), p]),
  );
  return features.map((f) => {
    const x = new Map(
      f.points
        .filter((p) => p.value > 0)
        .map((p) => [monthNumber(p.period), p]),
    );
    const pairs: { month: string; x: number; y: number }[] = [];
    for (const [m, v] of p) {
      const prev = p.get(m - 1),
        f1 = x.get(m - 1),
        f2 = x.get(m - 2);
      if (prev && f1 && f2)
        pairs.push({
          month: v.period,
          x: Math.log(f1.value / f2.value),
          y: Math.log(v.value / prev.value),
        });
    }
    if (pairs.length < 36)
      return {
        feature: f.key,
        scope: f.scope,
        status: "insufficient_aligned_history",
        alignedMonths: pairs.length,
        required: 36,
        coefficient: null,
        confirmed: false,
      };
    const xs = pairs.map((p) => p.x),
      ys = pairs.map((p) => p.y),
      fit = regression(xs, ys),
      mx = mean(xs),
      my = mean(ys),
      xx = xs.reduce((s, v) => s + (v - mx) ** 2, 0),
      yy = ys.reduce((s, v) => s + (v - my) ** 2, 0);
    return {
      feature: f.key,
      scope: f.scope,
      status: "exploratory_relationship",
      alignedMonths: pairs.length,
      coefficient: fit?.slope ?? null,
      correlation:
        xx > 0 && yy > 0
          ? xs.reduce((s, v, i) => s + (v - mx) * (ys[i] - my), 0) /
            Math.sqrt(xx * yy)
          : null,
      confirmed: false,
      reason:
        "correlation_is_not_causation_or_out_of_sample_commercial_validation",
      lagMonths: 1,
    };
  });
}
export interface Engine3Input {
  observedOn: string;
  permissions: PriceRights[];
  observations: CommercialObservation[];
  fx: DatedFx[];
  monthly: Row[];
  context: Row[];
  coverage: Row[];
  benchmarks: Row[];
  inputRevision: string;
}
export function runMarketEngine3(input: Engine3Input, now = Date.now()) {
  if (
    !Number.isFinite(now) ||
    !/^\d{4}-\d{2}-\d{2}$/.test(input.observedOn) ||
    input.observedOn >
      new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" }).format(
        new Date(now),
      ) ||
    input.monthly.length > 10000 ||
    input.observations.length > 5000 ||
    input.context.length > 10000
  )
    throw Error("invalid_engine3_input");
  const metals = MARKET_MODELS.map((m) => {
    const id = m.metalId as keyof typeof MODEL3_RULES,
      eligible = input.observations.filter((r) => r?.spec?.metalId === id);
    const prices: HistoricalPoint[] = input.monthly
      .filter(
        (r) => r.metal_id === id && r.currency === "USD" && r.unit === "ton",
      )
      .map((r) => ({
        period: String(r.period_start),
        value: Number(r.price) / 1000,
        sourceUrl: String(r.source_url),
        id: String(r.id),
      }));
    const features = new Map<
      string,
      { key: string; scope: string; points: HistoricalPoint[] }
    >();
    for (const r of input.context.filter(
      (r) =>
        Array.isArray(r.metal_ids) &&
        r.metal_ids.includes(id) &&
        [
          "import_mass",
          "export_mass",
          "production_quantity",
          "shipment_quantity",
          "closing_inventory",
        ].includes(String(r.metric)) &&
        r.date_precision === "month",
    )) {
      const record = r.record as Row | undefined,
        spec = (record?.specification ?? {}) as Row;
      const key = JSON.stringify([
        r.source_id,
        r.metric,
        spec.description,
        spec.scope,
        r.unit,
      ]);
      let f = features.get(key);
      if (!f) {
        f = {
          key: [
            r.source_id,
            r.metric,
            spec.description ?? spec.scope ?? "",
          ].join(":"),
          scope: String(spec.scope ?? "source_product_definition"),
          points: [],
        };
        features.set(key, f);
      }
      f.points.push({
        period: String(r.period_start),
        value: Number(r.value),
        sourceUrl: String(r.source_url),
        id: String(r.id),
      });
    }
    const result = assessPrivateSeries(
        eligible,
        input.permissions,
        input.fx,
        id,
        now,
      ),
      experimental = result.series.filter(
        (s) => s.status === "experimental_assessment",
      );
    const benchmarks = input.benchmarks.filter(
      (b) => (b.metal_id ?? b.metalId) === id,
    );
    const comparison = compareBenchmarks(result.series, benchmarks);
    return {
      metalId: id,
      symbol: m.symbol,
      method: MODEL3_RULES[id],
      material: m.material,
      exclude: m.exclude,
      coverage: input.coverage.find((r) => r.metal_id === id) ?? null,
      receivedCommercial: eligible.length,
      series: result.series,
      excluded: result.excluded,
      experimentalPrice:
        experimental.length === 1 ? experimental[0].price : null,
      status: experimental.length
        ? "experimental_not_benchmark_validated"
        : "insufficient_commercial_evidence",
      missing: [
        "No same-date, same-specification, independently licensed commercial benchmark validation",
        ...(!experimental.length
          ? [
              "Three independent comparable live physical observations with verified tax, unit, delivery and payment terms",
            ]
          : []),
      ],
      history: backtestMonthly(prices, input.observedOn),
      relationships: laggedRelationships(
        prices,
        [...features.values()],
        input.observedOn,
      ),
      benchmark: comparison,
    };
  });
  return {
    method: ENGINE3_VERSION,
    modelRevision: ENGINE3_REVISION,
    scope: "owner_experimental",
    publicPriceWrites: false,
    budgetUsd: 0,
    generatedAt: new Date(now).toISOString(),
    observedOn: input.observedOn,
    inputRevision: input.inputRevision,
    experimentalMetals: metals.filter((m) => m.experimentalPrice !== null)
      .length,
    validatedMetals: 0,
    benchmarkAccuracy: "not_established",
    metals,
  };
}

/** Only dated, document-verified and explicitly licensed structured benchmarks can validate a series. */
export function compareBenchmarks(
  series: ReturnType<typeof assessPrivateSeries>["series"],
  benchmarks: Row[],
) {
  const matches: {
    seriesKey: string;
    benchmarkId: string;
    deviationPct: number;
    rangeOverlap: boolean;
    sourceUrl: string;
  }[] = [];
  for (const b of benchmarks) {
    if (
      b.verification !== "document_verified" ||
      b.privateUseAllowed !== true ||
      b.derivedComparisonAllowed !== true ||
      b.publisher !== "Argus" ||
      b.currency !== "USD" ||
      b.unit !== "kg" ||
      typeof b.sourceUrl !== "string" ||
      !b.sourceUrl.startsWith("https://") ||
      typeof b.rightsEvidenceUrl !== "string" ||
      !b.rightsEvidenceUrl.startsWith("https://")
    )
      continue;
    try {
      const spec = b.specification as Parameters<typeof commercialKey>[0];
      if (!spec || !["excluded", "not_applicable"].includes(spec.taxStatus))
        continue;
      const low = Number(b.minimum),
        high = Number(b.maximum),
        point =
          b.point === null || b.point === undefined
            ? (low + high) / 2
            : Number(b.point);
      if (
        ![low, high, point].every((v) => Number.isFinite(v) && v > 0) ||
        low > high ||
        point < low ||
        point > high
      )
        continue;
      for (const s of series)
        if (
          s.status === "experimental_assessment" &&
          s.price !== null &&
          s.observedOn === b.observedOn &&
          commercialKey(s.spec) === commercialKey(spec)
        )
          matches.push({
            seriesKey: s.key,
            benchmarkId: String(b.id),
            deviationPct: (s.price / point - 1) * 100,
            rangeOverlap:
              s.minimum !== null &&
              s.maximum !== null &&
              s.maximum >= low &&
              s.minimum <= high,
            sourceUrl: b.sourceUrl,
          });
    } catch {
      /* Missing canonical specification cannot establish equivalence. */
    }
  }
  return {
    availableReferences: benchmarks.length,
    matched: matches.length,
    deviationPct: matches.length === 1 ? matches[0].deviationPct : null,
    matches,
    status: matches.length
      ? "matched_dated_specification"
      : "comparable_argus_benchmark_missing_or_unverified",
    accuracyClaim: matches.length
      ? "single_comparison_not_independent_historical_validation"
      : "not_established",
  };
}
