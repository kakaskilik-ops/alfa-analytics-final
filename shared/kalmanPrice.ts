/** Log-price local-level model. Q/R and scale are fitted by innovation likelihood, never to Argus. */
export function kalmanLogLevel(
  values: number[],
  times: number[],
  target: number,
) {
  if (
    values.length < 20 ||
    values.length !== times.length ||
    values.some((v) => !Number.isFinite(v) || v <= 0) ||
    times.some((t, i) => !Number.isFinite(t) || (i > 0 && t <= times[i - 1])) ||
    target < times[times.length - 1]
  )
    throw Error("kalman_invalid_history");
  const y = values.map(Math.log),
    n = y.length - 1;
  if (y.every((v) => v === y[0])) {
    return {
      price: values[0],
      processVariance: 0,
      measurementVariance: 0,
      varianceRatio: null,
      fit: "constant_observed_series_no_physical_accuracy_claim",
    };
  }
  const fit = (mix: number) => {
    const q = mix,
      r = (1 - mix) / 2;
    // Diffuse initial location: after the first observation its conditional covariance is R.
    let state = y[0],
      p = r,
      sse = 0,
      logDet = 0;
    for (let i = 1; i < y.length; i++) {
      const prior = p + q * (times[i] - times[i - 1]),
        s = prior + r,
        e = y[i] - state;
      if (s <= 0) return { score: Infinity, state, p, scale: 0 };
      sse += (e * e) / s;
      logDet += Math.log(s);
      const k = prior / s;
      state += k * e;
      p = (1 - k) * prior;
    }
    const scale = sse / n;
    return {
      score: scale > 0 ? n * Math.log(scale) + logDet : Infinity,
      state,
      p,
      scale,
    };
  };
  // Full admissible Q:R range; coarse bracketing is numerical optimization, not a market coefficient.
  const grid = Array.from({ length: 21 }, (_, i) => ({
    mix: i / 20,
    ...fit(i / 20),
  })).sort((a, b) => a.score - b.score);
  let lo = Math.max(0, grid[0].mix - 0.05),
    hi = Math.min(1, grid[0].mix + 0.05);
  const phi = (Math.sqrt(5) - 1) / 2;
  for (let i = 0; i < 32; i++) {
    const a = hi - phi * (hi - lo),
      b = lo + phi * (hi - lo);
    if (fit(a).score < fit(b).score) hi = b;
    else lo = a;
  }
  const best = [grid[0], { mix: (lo + hi) / 2, ...fit((lo + hi) / 2) }].sort(
    (a, b) => a.score - b.score,
  )[0];
  const price = Math.exp(best.state);
  if (!Number.isFinite(price) || price <= 0) {
    throw Error("kalman_nonfinite_forecast");
  }
  return {
    price,
    processVariance: best.mix * best.scale,
    measurementVariance: ((1 - best.mix) / 2) * best.scale,
    varianceRatio: best.mix,
    fit: "past_innovations_profile_mle",
    forecastLogVariance:
      (best.p + best.mix * (target - times[times.length - 1])) * best.scale,
  };
}
