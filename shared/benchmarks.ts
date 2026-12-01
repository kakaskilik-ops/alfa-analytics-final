export interface BenchmarkObservation {
  materialId: string;
  commercialKey: string;
  region: string;
  currency: string;
  unit: string;
  publishedAt: number;
  price: number;
  licenseReference: string;
  redistributionAllowed: boolean;
}
export function compareBenchmark(
  estimate: {
    materialId: string;
    commercialKey: string;
    region: string;
    currency: string;
    unit: string;
    at: number;
    price: number | null;
  },
  reference: BenchmarkObservation,
): { difference: number; percent: number } | null {
  if (
    !reference.licenseReference.trim() ||
    estimate.price === null ||
    ![estimate.price, reference.price].every(
      (v) => Number.isFinite(v) && v > 0,
    ) ||
    !Number.isFinite(estimate.at) ||
    !Number.isFinite(reference.publishedAt) ||
    new Date(estimate.at).toISOString().slice(0, 10) !==
      new Date(reference.publishedAt).toISOString().slice(0, 10)
  )
    return null;
  if (
    ["materialId", "commercialKey", "region", "currency", "unit"].some(
      (k) =>
        estimate[k as keyof typeof estimate] !==
        reference[k as keyof BenchmarkObservation],
    )
  )
    return null;
  const difference = estimate.price - reference.price;
  return { difference, percent: (difference / reference.price) * 100 };
}

export interface BenchmarkConversion {
  currency: "USD" | "EUR" | "CNY" | "RUB";
  unit: "kg" | "ton" | "lb";
  date: string;
  taxStatus: "included" | "excluded" | "unknown";
  vatRate?: number;
  massBasis: "metal" | "alloy" | "contained_metal";
  contentFraction?: number;
}
/** Explicit verified inputs only; no live FX applied retroactively to a historical benchmark. */
export function normalizeBenchmarkValue(
  price: number,
  from: BenchmarkConversion,
  options: {
    fx?: { date: string; usdPerCurrency: number; sourceUrl: string };
    excludeVat: boolean;
    containedMetal: boolean;
  },
): number | null {
  if (
    !Number.isFinite(price) ||
    price <= 0 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(from.date) ||
    from.taxStatus === "unknown"
  )
    return null;
  let v = price / { kg: 1, ton: 1000, lb: 0.45359237 }[from.unit];
  if (from.currency !== "USD") {
    const fx = options.fx;
    if (
      !fx ||
      fx.date !== from.date ||
      !Number.isFinite(fx.usdPerCurrency) ||
      fx.usdPerCurrency <= 0 ||
      !/^https:\/\//.test(fx.sourceUrl)
    )
      return null;
    v *= fx.usdPerCurrency;
  }
  if (options.excludeVat && from.taxStatus === "included") {
    if (
      from.vatRate === undefined ||
      !Number.isFinite(from.vatRate) ||
      from.vatRate < 0 ||
      from.vatRate > 1
    )
      return null;
    v /= 1 + from.vatRate;
  }
  if (options.containedMetal && from.massBasis === "alloy") {
    if (
      from.contentFraction === undefined ||
      !Number.isFinite(from.contentFraction) ||
      from.contentFraction <= 0 ||
      from.contentFraction > 1
    )
      return null;
    v /= from.contentFraction;
  }
  return Number.isFinite(v) && v > 0 ? v : null;
}
export function benchmarkBias(
  comparisons: { difference: number; percent: number }[],
) {
  if (!comparisons.length) return null;
  return {
    samples: comparisons.length,
    meanDifference:
      comparisons.reduce((s, v) => s + v.difference, 0) / comparisons.length,
    meanPercent:
      comparisons.reduce((s, v) => s + v.percent, 0) / comparisons.length,
    meanAbsolutePercent:
      comparisons.reduce((s, v) => s + Math.abs(v.percent), 0) /
      comparisons.length,
  };
}

/** Licensed owner-only observations; no price fitting, no implicit FX/tax assumptions. */
export function compareImportedBenchmarks(rows: Record<string, unknown>[]) {
  const parsed = rows.map((r) => ({
    provider: String(r.provider),
    materialId: String(r.metal_id),
    commercialKey: String(r.commercial_key),
    region: String(r.region),
    currency: String(r.currency),
    unit: String(r.unit),
    price: Number(r.price),
    publishedAt: Date.parse(String(r.published_at)),
    licenseReference: String(r.license_reference ?? ""),
    redistributionAllowed: false,
  }));
  const comparisons = new Map<
    string,
    {
      materialId: string;
      provider: string;
      currency: string;
      unit: string;
      pairs: { difference: number; percent: number }[];
    }
  >();
  for (const reference of parsed.filter((r) => r.provider === "argus")) {
    for (const row of parsed.filter(
      (r) => r.provider !== "argus" && r.licenseReference.trim(),
    )) {
      const compared = compareBenchmark(
        { ...row, at: row.publishedAt },
        reference,
      );
      if (!compared) continue;
      const key = JSON.stringify([
        row.materialId,
        row.provider,
        row.currency,
        row.unit,
      ]);
      if (!comparisons.has(key))
        comparisons.set(key, {
          materialId: row.materialId,
          provider: row.provider,
          currency: row.currency,
          unit: row.unit,
          pairs: [],
        });
      comparisons.get(key)!.pairs.push(compared);
    }
  }
  return [...comparisons.values()].map(({ pairs, ...rest }) => ({
    ...rest,
    ...benchmarkBias(pairs)!,
  }));
}
