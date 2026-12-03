/** Direct-horizon forecasts with an explicit information cutoff. No supplied benchmark enters fitting. */
import { quantile } from "./marketEngine3.ts";
import { kalmanLogLevel } from "./kalmanPrice.ts";
import { checkedRelatedPoints, type RelatedMarketPoint } from "./imfMarkets.ts";
const mean = (a: number[]) => a.reduce((s, n) => s + n, 0) / a.length;
const month = (s: string) =>
  Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7)) - 1;
const name = (m: number) =>
  `${Math.floor(m / 12)}-${String((m % 12) + 1).padStart(2, "0")}-01`;
const finite = (x: number) => Number.isFinite(x);
type Row = {
  at: number;
  origin: number;
  x: number[];
  y: number;
  anchor: number;
  actual: number;
};
type Coefficients = {
  intercept: number;
  beta: number[];
  means: number[];
  scales: number[];
  lambda: number;
  noiseVariance: number;
};
const METHODS = [
  "persistence",
  "mean_log_drift",
  "median_log_drift",
  "kalman_log_local_level",
  "direct_ols",
  "bayesian_ridge",
  "huber_ridge",
  "bayesian_latent_state",
  "adaptive_bayesian_regression",
] as const;
type Method = (typeof METHODS)[number];

/** Cholesky solve/determinant for a symmetric positive definite system; singular fits are rejected. */
function solve(a: number[][], b: number[]) {
  const n = b.length,
    l = Array.from({ length: n }, () => Array(n).fill(0) as number[]);
  for (let i = 0; i < n; i++)
    for (let j = 0; j <= i; j++) {
      let s = a[i][j];
      for (let k = 0; k < j; k++) s -= l[i][k] * l[j][k];
      if (i === j) {
        if (!(s > 1e-12) || !finite(s)) return null;
        l[i][j] = Math.sqrt(s);
      } else l[i][j] = s / l[j][j];
    }
  const v = Array(n).fill(0) as number[],
    x = Array(n).fill(0) as number[];
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let j = 0; j < i; j++) s -= l[i][j] * v[j];
    v[i] = s / l[i][i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = v[i];
    for (let j = i + 1; j < n; j++) s -= l[j][i] * x[j];
    x[i] = s / l[i][i];
  }
  return { x, logdet: 2 * l.reduce((s, r, i) => s + Math.log(r[i]), 0) };
}
function coefficients(
  rows: Row[],
  robust = false,
  ols = false,
): Coefficients | null {
  if (rows.length < 36) return null;
  const p = rows[0].x.length,
    n = rows.length,
    means = Array.from({ length: p }, (_, j) => mean(rows.map((r) => r.x[j]))),
    scales = means.map((m, j) =>
      Math.sqrt(mean(rows.map((r) => (r.x[j] - m) ** 2))),
    );
  if (scales.some((s) => !(s > 1e-12))) return null;
  const ymean = mean(rows.map((r) => r.y)),
    x = rows.map((r) => r.x.map((v, j) => (v - means[j]) / scales[j])),
    y = rows.map((r) => r.y - ymean),
    gram = Array.from({ length: p }, (_, i) =>
      Array.from({ length: p }, (_, j) =>
        x.reduce((s, r) => s + r[i] * r[j], 0),
      ),
    ),
    rhs = Array.from({ length: p }, (_, j) =>
      x.reduce((s, r, i) => s + r[j] * y[i], 0),
    ),
    yy = y.reduce((s, v) => s + v * v, 0);
  const fit = (logLambda: number) => {
    const lambda = ols ? 0 : n * Math.exp(logLambda),
      m = gram.map((r, i) => r.map((v, j) => v + (i === j ? lambda : 0))),
      f = solve(m, rhs);
    if (!f) return null;
    const sum = Math.max(0, yy - f.x.reduce((s, b, j) => s + b * rhs[j], 0)),
      noise = sum / (n - 1),
      score =
        noise > 0
          ? (n - 1) * Math.log(noise) +
            (ols ? 0 : f.logdet - p * Math.log(lambda))
          : Infinity;
    return { beta: f.x, lambda, noise, score };
  };
  // This is a dimensionless numerical search over regularisation strength, not a commodity-specific coefficient.
  const grid = (
    ols
      ? [{ t: 0, f: fit(0) }]
      : Array.from({ length: 33 }, (_, i) => ({
          t: i - 16,
          f: fit(i - 16),
        }))
  )
    .filter((r) => r.f && finite(r.f.score))
    .sort((a, b) => a.f!.score - b.f!.score);
  if (!grid.length) return null;
  let lo = grid[0].t - 1,
    hi = grid[0].t + 1;
  for (let i = 0; i < 24 && !ols; i++) {
    const a = hi - (hi - lo) * 0.6180339887498949,
      b = lo + (hi - lo) * 0.6180339887498949;
    if ((fit(a)?.score ?? Infinity) < (fit(b)?.score ?? Infinity)) hi = b;
    else lo = a;
  }
  const chosen = [grid[0].f!, fit((lo + hi) / 2)]
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .sort((a, b) => a.score - b.score)[0];
  let beta = chosen.beta,
    intercept = ymean;
  if (robust) {
    // Huber's standard 95%-normal-efficiency tuning constant; weights depend on past residuals only.
    for (let it = 0; it < 25; it++) {
      const e = rows.map(
          (r, i) =>
            r.y - intercept - x[i].reduce((s, v, j) => s + v * beta[j], 0),
        ),
        med = quantile(e, 0.5)!,
        mad =
          1.482602218505602 *
          quantile(
            e.map((v) => Math.abs(v - med)),
            0.5,
          )!;
      if (!(mad > 1e-12)) break;
      const w = e.map((v) =>
          Math.min(1, (1.345 * mad) / Math.max(Math.abs(v), Number.EPSILON)),
        ),
        sum = w.reduce((s, v) => s + v, 0),
        mx = Array.from(
          { length: p },
          (_, j) => x.reduce((s, r, i) => s + w[i] * r[j], 0) / sum,
        ),
        my = rows.reduce((s, r, i) => s + w[i] * r.y, 0) / sum,
        a = Array.from({ length: p }, (_, j) =>
          Array.from(
            { length: p },
            (_, k) =>
              x.reduce(
                (s, r, i) => s + w[i] * (r[j] - mx[j]) * (r[k] - mx[k]),
                0,
              ) + (j === k ? chosen.lambda : 0),
          ),
        ),
        b = Array.from({ length: p }, (_, j) =>
          x.reduce(
            (s, r, i) => s + w[i] * (r[j] - mx[j]) * (rows[i].y - my),
            0,
          ),
        ),
        f = solve(a, b);
      if (!f) return null;
      const next = my - f.x.reduce((s, v, j) => s + v * mx[j], 0),
        change =
          Math.abs(next - intercept) +
          f.x.reduce((s, v, j) => s + Math.abs(v - beta[j]), 0);
      beta = f.x;
      intercept = next;
      if (change < 1e-9) break;
    }
  }
  return {
    intercept,
    beta,
    means,
    scales,
    lambda: chosen.lambda,
    noiseVariance: chosen.noise,
  };
}
const predict = (f: Coefficients, x: number[]) =>
  f.intercept +
  x.reduce((s, v, j) => s + ((v - f.means[j]) / f.scales[j]) * f.beta[j], 0);

/** Time-varying Bayesian regression: covariance discount is fitted by past innovation likelihood. */
function adaptiveRegression(rows: Row[], x: number[]) {
  if (rows.length < 48) return null;
  const initial = rows.slice(0, 36),
    f = coefficients(initial, false, true);
  if (!f) return null;
  const vector = (v: number[]) => [
      1,
      ...v.map((z, j) => (z - f.means[j]) / f.scales[j]),
    ],
    d = x.length + 1,
    design = initial.map((r) => vector(r.x)),
    gram = Array.from({ length: d }, (_, j) =>
      Array.from({ length: d }, (_, k) =>
        design.reduce((s, r) => s + r[j] * r[k], 0),
      ),
    ),
    inverse = Array.from(
      { length: d },
      (_, j) =>
        solve(
          gram,
          Array.from({ length: d }, (_, k) => (j === k ? 1 : 0)),
        )?.x,
    );
  if (inverse.some((r) => !r)) return null;
  const fit = (delta: number) => {
    let b = [f.intercept, ...f.beta],
      p = inverse.map((r) => [...r!]),
      sse = 0,
      det = 0;
    for (const r of rows.slice(36)) {
      const z = vector(r.x),
        prior = p.map((row) => row.map((v) => v / delta)),
        v = prior.map((row) => row.reduce((s, a, j) => s + a * z[j], 0)),
        variance = 1 + z.reduce((s, a, j) => s + a * v[j], 0),
        error = r.y - z.reduce((s, a, j) => s + a * b[j], 0);
      if (!(variance > 0) || !finite(variance)) return null;
      sse += (error * error) / variance;
      det += Math.log(variance);
      b = b.map((a, j) => a + (v[j] * error) / variance);
      p = prior.map((row, j) =>
        row.map((a, k) => a - (v[j] * v[k]) / variance),
      );
      if (p.some((row, j) => row[j] < -1e-8 || row.some((v) => !finite(v))))
        return null;
    }
    const n = rows.length - 36,
      noise = sse / n,
      score = noise > 0 ? n * Math.log(noise) + det : Infinity,
      forecast = vector(x).reduce((s, a, j) => s + a * b[j], 0);
    return finite(score) && finite(forecast)
      ? { delta, score, forecast, noiseVariance: noise, coefficients: b }
      : null;
  };
  const grid = Array.from({ length: 25 }, (_, i) => (i + 1) / 25)
    .map(fit)
    .filter((r): r is NonNullable<typeof r> => r !== null)
    .sort((a, b) => a.score - b.score);
  if (!grid.length) return null;
  // Marginal-likelihood grid search over the admissible discount range; no market/benchmark weights.
  return grid[0];
}

/** One-sided HAC forecast-loss comparison for the selected candidate, tested on a separate segment. Not causality. */
export function predictiveLossTest(d: number[], horizon: number) {
  if (d.length < 12 || d.some((x) => !finite(x))) return null;
  const mu = mean(d),
    n = d.length,
    e = d.map((v) => v - mu);
  let variance = mean(e.map((v) => v * v));
  for (let lag = 1; lag < Math.min(horizon, n); lag++)
    variance +=
      (2 *
        (1 - lag / horizon) *
        e.slice(lag).reduce((s, v, i) => s + v * e[i], 0)) /
      n;
  if (!(variance > 0))
    return { meanImprovement: mu, pValue: mu > 0 ? 0 : 1, statistic: null };
  const z = mu / Math.sqrt(variance / n),
    a = Math.abs(z),
    t = 1 / (1 + 0.2316419 * a),
    density = Math.exp((-a * a) / 2) / Math.sqrt(2 * Math.PI),
    tail =
      density *
      t *
      (0.31938153 +
        t *
          (-0.356563782 +
            t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return {
    meanImprovement: mu,
    pValue: z >= 0 ? tail : 1 - tail,
    statistic: z,
  };
}
const PROFILES: Record<string, { target: string; factors: string[] }> = {
  cobalt: { target: "PCOBA", factors: ["PCOPP", "PNICK", "POILAPSP"] },
  chromium: { target: "PCHROM", factors: ["PNICK", "PCOPP", "POILAPSP"] },
  copper: { target: "PCOPP", factors: ["PALUM", "PZINC", "POILAPSP"] },
  aluminum: { target: "PALUM", factors: ["PCOPP", "PZINC", "POILAPSP"] },
  tin: { target: "PTIN", factors: ["PCOPP", "PNICK", "POILAPSP"] },
  zinc: { target: "PZINC", factors: ["PCOPP", "PALUM", "POILAPSP"] },
};
export function hybridMonthlyModel(
  source: RelatedMarketPoint[],
  metalId: string,
  asOf: string,
) {
  const profile = PROFILES[metalId];
  if (!profile) return null;
  const data = checkedRelatedPoints(source).filter((r) => r.date <= asOf),
    series = new Map<string, Map<number, RelatedMarketPoint>>();
  for (const r of data) {
    const s = series.get(r.code) ?? new Map<number, RelatedMarketPoint>(),
      m = month(r.date);
    if (s.has(m)) throw Error("hybrid_duplicate_series_month");
    s.set(m, r);
    series.set(r.code, s);
  }
  const target = series.get(profile.target);
  if (!target || target.size < 108) return null;
  const dates = [...target.keys()].sort((a, b) => a - b),
    last = dates[dates.length - 1],
    now = month(asOf),
    horizon = now - last;
  // Four-plus month old inputs are not silently advertised as fresh market observations.
  if (horizon < 1 || horizon > 6) return null;
  const feature = (origin: number) => {
      const keys = [profile.target, ...profile.factors],
        v = keys.map((key) => {
          const s = series.get(key),
            a = s?.get(origin)?.value,
            b = s?.get(origin - 1)?.value;
          return a && b ? Math.log(a / b) : NaN;
        });
      return v.every(finite) ? v : null;
    },
    rows: Row[] = dates.flatMap((at) => {
      const origin = at - horizon,
        a = target.get(origin),
        b = target.get(at),
        x = feature(origin);
      return a && b && x
        ? [
            {
              at,
              origin,
              x,
              y: Math.log(b.value / a.value),
              anchor: a.value,
              actual: b.value,
            },
          ]
        : [];
    });
  const forecast = (at: number) => {
    const origin = at - horizon,
      history = dates.filter((d) => d <= origin).map((d) => target.get(d)!),
      training = rows.filter((r) => r.at <= origin),
      x = feature(origin),
      anchor = target.get(origin)?.value;
    if (history.length < 36 || training.length < 36 || !x || !anchor)
      return null;
    const returns = history
        .slice(1)
        .map(
          (r, i) =>
            Math.log(r.value / history[i].value) /
            (month(r.date) - month(history[i].date)),
        ),
      bayes = coefficients(training),
      robust = coefficients(training, true),
      ols = coefficients(training, false, true),
      adaptive = adaptiveRegression(training, x),
      logLevel = Math.log(
        kalmanLogLevel(
          history.map((r) => r.value),
          history.map((r) => month(r.date)),
          at,
        ).price / anchor,
      ),
      result: Record<Method, number> = {
        persistence: 0,
        mean_log_drift: mean(returns) * horizon,
        median_log_drift: quantile(returns, 0.5)! * horizon,
        kalman_log_local_level: logLevel,
        direct_ols: ols ? predict(ols, x) : NaN,
        bayesian_ridge: bayes ? predict(bayes, x) : NaN,
        huber_ridge: robust ? predict(robust, x) : NaN,
        bayesian_latent_state: NaN,
        adaptive_bayesian_regression: adaptive?.forecast ?? NaN,
      };
    if (bayes) {
      const residual = training.map((r) => Math.exp(r.y - predict(bayes, r.x))),
        times = training.map((r) => r.at),
        latent = kalmanLogLevel(residual, times, at);
      result.bayesian_latent_state = predict(bayes, x) + Math.log(latent.price);
    }
    if (!Object.values(result).every(finite)) return null;
    return {
      at,
      origin,
      anchor,
      actual: target.get(at)?.value ?? null,
      values: result,
      coefficients: {
        bayesian_ridge: bayes!,
        huber_ridge: robust!,
        direct_ols: ols!,
        adaptive_bayesian_regression: adaptive!,
      },
    };
  };
  const replay = dates
      .slice(-72)
      .map(forecast)
      .filter(
        (r): r is NonNullable<typeof r> => r !== null && r.actual !== null,
      ),
    size = 24;
  if (replay.length < size * 3) return null;
  const selection = replay.slice(-size * 3, -size * 2),
    acceptance = replay.slice(-size * 2, -size),
    test = replay.slice(-size),
    loss = (r: (typeof replay)[number], method: Method) => {
      const actual = Math.log(r.actual! / r.anchor);
      return (r.values[method] - actual) ** 2;
    },
    candidates = METHODS.map((method) => ({
      method,
      selectionMse: mean(selection.map((r) => loss(r, method))),
    })),
    best = [...candidates].sort(
      (a, b) =>
        a.selectionMse - b.selectionMse ||
        METHODS.indexOf(a.method) - METHODS.indexOf(b.method),
    )[0],
    raw = candidates.map((c) => (c.selectionMse > 0 ? 1 / c.selectionMse : 0)),
    zero = candidates.filter((c) => c.selectionMse === 0),
    sum = raw.reduce((s, v) => s + v, 0),
    weights = candidates.map((c, i) =>
      zero.length ? (c.selectionMse === 0 ? 1 / zero.length : 0) : raw[i] / sum,
    ),
    blend = (v: Record<Method, number>) =>
      METHODS.reduce((s, m, i) => s + weights[i] * v[m], 0),
    ensembleMse = mean(
      selection.map(
        (r) => (blend(r.values) - Math.log(r.actual! / r.anchor)) ** 2,
      ),
    ),
    proposed =
      ensembleMse < best.selectionMse
        ? "inverse_validation_error_ensemble"
        : best.method,
    proposedValue = (r: (typeof replay)[number]) =>
      proposed === "inverse_validation_error_ensemble"
        ? blend(r.values)
        : r.values[proposed],
    acceptanceTest = predictiveLossTest(
      acceptance.map(
        (r) =>
          loss(r, "persistence") -
          (proposedValue(r) - Math.log(r.actual! / r.anchor)) ** 2,
      ),
      horizon,
    ),
    accepted =
      proposed === "persistence" ||
      (acceptanceTest !== null &&
        acceptanceTest.meanImprovement > 0 &&
        acceptanceTest.pValue < 0.05),
    selected = accepted ? proposed : "persistence",
    get = (r: (typeof replay)[number]) =>
      selected === "inverse_validation_error_ensemble"
        ? blend(r.values)
        : r.values[selected],
    current = forecast(now);
  if (!current) return null;
  const logChange = get(current),
    price = (current.anchor * Math.exp(logChange)) / 1000;
  if (!(price > 0) || !finite(price)) return null;
  const envelope = quantile(
      selection.map((r) => Math.abs(get(r) - Math.log(r.actual! / r.anchor))),
      0.9,
    )!,
    errors = test.map(
      (r) => 100 * Math.abs((Math.exp(get(r)) * r.anchor) / r.actual! - 1),
    ),
    baseline = test.map((r) => 100 * Math.abs(r.anchor / r.actual! - 1)),
    lastPoint = target.get(last)!;
  return {
    targetCode: profile.target,
    factorCodes: profile.factors,
    price,
    minimum: price * Math.exp(-envelope),
    maximum: price * Math.exp(envelope),
    lastObservedUsdKg: lastPoint.value / 1000,
    sourceRows: target.size,
    sourceAsOf: lastPoint.date,
    targetMonth: name(now),
    horizonMonths: horizon,
    method: selected,
    factorsApplied:
      accepted &&
      [
        "direct_ols",
        "bayesian_ridge",
        "huber_ridge",
        "bayesian_latent_state",
        "adaptive_bayesian_regression",
        "inverse_validation_error_ensemble",
      ].includes(selected),
    coefficients: current.coefficients,
    ensembleWeights: Object.fromEntries(METHODS.map((m, i) => [m, weights[i]])),
    validation: {
      selectionEnd: name(selection[selection.length - 1].at),
      acceptanceStart: name(acceptance[0].at),
      acceptanceEnd: name(acceptance[acceptance.length - 1].at),
      holdoutStart: name(test[0].at),
      holdoutEnd: name(test[test.length - 1].at),
      selectionRows: size,
      acceptanceRows: size,
      holdoutRows: size,
      proposedMethod: proposed,
      accepted,
      predictiveLossTest: acceptanceTest,
      holdoutMape: mean(errors),
      baselineMape: mean(baseline),
      intervalCoverage: mean(
        test.map((r) =>
          Math.abs(get(r) - Math.log(r.actual! / r.anchor)) <= envelope ? 1 : 0,
        ),
      ),
      intervalKind:
        "empirical_selection_error_envelope_not_confidence_interval",
      argusAccuracy: null,
      retrospectiveCurrentVintage: true,
      candidates: [
        ...candidates.map((c) => ({
          ...c,
          holdoutMape:
            100 *
            mean(
              test.map((r) =>
                Math.abs(
                  (r.anchor * Math.exp(r.values[c.method])) / r.actual! - 1,
                ),
              ),
            ),
        })),
        {
          method: "inverse_validation_error_ensemble",
          selectionMse: ensembleMse,
          holdoutMape:
            100 *
            mean(
              test.map((r) =>
                Math.abs(
                  (r.anchor * Math.exp(blend(r.values))) / r.actual! - 1,
                ),
              ),
            ),
        },
      ],
    },
    replay: test.map((r) => ({
      date: name(r.at),
      trainingThrough: name(r.origin),
      actual: r.actual! / 1000,
      predicted: (r.anchor * Math.exp(get(r))) / 1000,
    })),
    limitations: [
      "Прогноз среднего за текущий месяц, не ежедневная физическая котировка.",
      "Параметры, масштабы и веса оценены по предыдущим наблюдениям. Последний контрольный блок не выбирает метод.",
      "Текущая ревизия исторических данных без архива винтажей; это ретроспективный replay, не новая слепая проверка.",
      "Налоговый и коммерческий базис не подтверждены; точность относительно Argus не установлена.",
      ...(accepted
        ? []
        : [
            "Кандидат не подтвердил улучшение на отдельном допуске; сохранён статистический baseline.",
          ]),
    ],
  };
}

/** Cost conversion is not a market premium. Missing yield/energy/assay evidence leaves the route unresolved. */
export function productionCostRoute(input: {
  feedUsdKg: number;
  metalFraction: number;
  recovery: number;
  energyKwhKg: number;
  energyUsdKwh: number;
  otherUsdKg: number;
  feedMassBasis: "product" | "contained_metal";
  evidence: { feed: string; assay: string; process: string; energy: string };
}) {
  if (
    Object.values(input.evidence).some((u) => !/^https:\/\//.test(u)) ||
    ![
      input.feedUsdKg,
      input.metalFraction,
      input.recovery,
      input.energyKwhKg,
      input.energyUsdKwh,
      input.otherUsdKg,
    ].every(finite) ||
    input.feedUsdKg <= 0 ||
    input.metalFraction <= 0 ||
    input.metalFraction > 1 ||
    input.recovery <= 0 ||
    input.recovery > 1 ||
    input.energyKwhKg < 0 ||
    input.energyUsdKwh < 0 ||
    input.otherUsdKg < 0
  )
    throw Error("hybrid_unverified_cost_route");
  return {
    productionCostUsdKg:
      input.feedUsdKg /
        ((input.feedMassBasis === "contained_metal" ? 1 : input.metalFraction) *
          input.recovery) +
      input.energyKwhKg * input.energyUsdKwh +
      input.otherUsdKg,
    marketPrice: null,
    reason: "recovery_cost_is_not_an_identified_market_price_or_margin",
  };
}
