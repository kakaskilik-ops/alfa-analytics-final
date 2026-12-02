/** Statistical factor experiments, never an absolute price inferred from import totals. */
import { hacSlopeTest, type Engine3Input } from "./marketEngine3.ts";
const month = (s: string) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7));
const mean = (a: number[]) => a.reduce((s, n) => s + n, 0) / a.length;
const positive = (v: unknown) =>
  typeof v === "number" && Number.isFinite(v) && v > 0;
function fit(rows: { x: number; y: number }[]) {
  if (rows.length < 36) return null;
  const mx = mean(rows.map((r) => r.x)),
    my = mean(rows.map((r) => r.y)),
    xx = rows.reduce((s, r) => s + (r.x - mx) ** 2, 0);
  if (xx <= Number.EPSILON) return null;
  const slope = rows.reduce((s, r) => s + (r.x - mx) * (r.y - my), 0) / xx;
  return { slope, intercept: my - slope * mx };
}
export function evaluateMarketFactors(input: Engine3Input, metalId: string) {
  const prices = new Map(
    input.monthly
      .filter(
        (r) =>
          r.metal_id === metalId &&
          r.currency === "USD" &&
          r.unit === "ton" &&
          positive(r.price),
      )
      .map((r) => [
        month(String(r.period_start)),
        {
          date: String(r.period_start),
          price: Number(r.price) / 1000,
          url: String(r.source_url),
        },
      ]),
  );
  const groups = new Map<string, typeof input.context>();
  for (const r of input.context) {
    if (
      !Array.isArray(r.metal_ids) ||
      !r.metal_ids.includes(metalId) ||
      r.date_precision !== "month" ||
      ![
        "import_mass",
        "export_mass",
        "production_quantity",
        "shipment_quantity",
        "closing_inventory",
      ].includes(String(r.metric)) ||
      !positive(r.value)
    )
      continue;
    const s =
      (r.record as { specification?: Record<string, unknown> })
        ?.specification ?? {};
    const key = JSON.stringify([
      r.source_id,
      r.metric,
      s.description,
      s.scope,
      r.unit,
    ]);
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups].map(([key, rows]) => {
    const series = new Map(
      rows.map((r) => [
        month(String(r.period_start)),
        { value: Number(r.value), url: String(r.source_url) },
      ]),
    );
    // Conservative four-month information lag matches the newest actual Comext availability.
    // This is a declared availability assumption, not a market-price coefficient or a publication-vintage claim.
    const lag = 4,
      horizon = Math.max(
        1,
        month(input.observedOn) - Math.max(...prices.keys()),
      ),
      pairs = [];
    for (const [m, p] of [...prices].sort((a, b) => a[0] - b[0])) {
      const prev = prices.get(m - 1),
        a = series.get(m - lag),
        b = series.get(m - lag - 1);
      if (prev && a && b)
        pairs.push({
          month: m,
          date: p.date,
          x: Math.log(a.value / b.value),
          y: Math.log(p.price / prev.price),
        });
    }
    const base = {
      feature: key,
      sourceUrl: rows[0].source_url,
      alignedMonths: pairs.length,
      lagMonths: lag,
      appliedToPrice: false,
      coefficient: null as number | null,
      holdoutMape: null as number | null,
      baselineMape: null as number | null,
      adjustedPValue: null as number | null,
    };
    if (!prices.size || pairs.length < 86 || horizon > 3)
      return { ...base, status: "insufficient_paired_price_factor_history" };
    const replay = [];
    for (const p of pairs) {
      const cutoff = p.month - horizon,
        prior = prices.get(cutoff),
        training = pairs.filter((r) => r.month <= cutoff),
        f = fit(training);
      if (!prior || !f) continue;
      let total = 0,
        valid = true;
      for (let m = cutoff + 1; m <= p.month; m++) {
        const a = series.get(m - lag),
          b = series.get(m - lag - 1);
        if (!a || !b) {
          valid = false;
          break;
        }
        total += f.intercept + f.slope * Math.log(a.value / b.value);
      }
      const predicted = prior.price * Math.exp(total),
        actual = prices.get(p.month)!;
      if (valid && positive(predicted))
        replay.push({
          date: p.date,
          month: p.month,
          trainingThrough: prior.date,
          predicted,
          actual: actual.price,
          baseline: prior.price,
          sourceUrl: actual.url,
        });
    }
    if (replay.length < 48)
      return { ...base, status: "insufficient_independent_test_history" };
    const selection = replay.slice(-48, -24),
      test = replay.slice(-24),
      fitRows = pairs.filter((r) => r.month < test[0].month - horizon),
      f = fit(fitRows)!,
      stats = hacSlopeTest(
        fitRows.map((r) => r.x),
        fitRows.map((r) => r.y),
        Math.max(26, groups.size * 13),
      ),
      mape = (k: "predicted" | "baseline") =>
        100 * mean(test.map((r) => Math.abs(r[k] / r.actual - 1))),
      selectionMse = mean(
        selection.map((r) => Math.log(r.predicted / r.actual) ** 2),
      ),
      selectionBaselineMse = mean(
        selection.map((r) => Math.log(r.baseline / r.actual) ** 2),
      ),
      eligible =
        stats?.significantAtFamilyFivePercent === true &&
        selectionMse < selectionBaselineMse;
    return {
      ...base,
      status: eligible
        ? "candidate_needs_independent_product_basis_validation"
        : "predictive_influence_not_confirmed",
      coefficient: f.slope,
      adjustedPValue: stats?.adjustedPValue ?? null,
      holdoutMape: mape("predicted"),
      baselineMape: mape("baseline"),
      selectionMse,
      selectionBaselineMse,
      selectionEnd: selection[selection.length - 1].date,
      holdoutStart: test[0].date,
      holdoutRows: 24,
      replay: test,
      limitations:
        "Проверяется предсказательная связь с месячным ориентиром; не причинность. Текущая ревизия, четырёхмесячный информационный лаг, без архива винтажей. Непроверенные коэффициенты в стоимость не добавляются.",
    };
  });
}
