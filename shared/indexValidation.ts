/** Validation labels are kept outside the pricing input and calibration datasets. */
import { commercialKey, type CommercialSpec } from "./commercialPrices.ts";
import { isMetal } from "../supabase/functions/_shared/universe.ts";
export const BENCHMARK_COLUMNS = [
  "metal_id",
  "observed_on",
  "series_name",
  "price",
  "price_min",
  "price_max",
  "currency",
  "unit",
  "grade",
  "form",
  "region",
  "country",
  "delivery",
  "payment_terms",
  "lot_min_kg",
  "lot_max_kg",
  "mass_basis",
  "tax_status",
  "source_url",
  "license_reference",
  "fx_date",
  "fx_to_usd",
  "fx_source_url",
] as const;
export interface IndexBenchmark {
  provider: "argus";
  metalId: string;
  observedOn: string;
  seriesName: string;
  minimum: number | null;
  maximum: number | null;
  price: number;
  currency: string;
  unit: string;
  usdKg: number;
  sourceUrl: string;
  licenseReference: string;
  rightsAttested: true;
  verification: "owner_attested_not_independently_verified";
  spec: CommercialSpec;
  fx: { date: string; rate: number; sourceUrl: string } | null;
}
export interface SavedBenchmark {
  id: string;
  importedAt: string;
  record: IndexBenchmark;
}
export interface ValidationReport {
  id: string;
  savedAt: string;
  calculatedOn: string;
  revision: string;
  metals: {
    metalId: string;
    usdKg: number | null;
    category: string;
    sourceAsOf: string | null;
    comparisonSpec?: CommercialSpec | null;
  }[];
}
export const isDay = (v: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(v) &&
  Number.isFinite(Date.parse(v)) &&
  new Date(v).toISOString().slice(0, 10) === v;
const positive = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;
const days = (v: string) => Date.parse(v) / 86400000;
const url = (v: string) => {
  try {
    const u = new URL(v);
    return (
      u.protocol === "https:" &&
      !u.username &&
      !u.password &&
      ![...u.searchParams.keys()].some((k) =>
        /key|token|secret|signature|password/i.test(k),
      )
    );
  } catch {
    return false;
  }
};
const text = (v: unknown, max = 500) => {
  if (
    typeof v !== "string" ||
    !v.trim() ||
    v.length > max ||
    [...v].some((c) => c.charCodeAt(0) < 32)
  )
    throw Error("index_benchmark_text");
  return v.trim();
};
const number = (v: unknown, optional = false): number | null => {
  if (optional && (v === "" || v === null || v === undefined)) return null;
  if (typeof v !== "string" && typeof v !== "number")
    throw Error("index_benchmark_number");
  const raw = typeof v === "string" ? v.trim().replace(",", ".") : v;
  const n =
    typeof raw === "number"
      ? raw
      : /^\d+(?:\.\d+)?$/.test(raw)
        ? Number(raw)
        : NaN;
  if (!positive(n)) throw Error("index_benchmark_number");
  return n;
};
/** Date-only observations remain dates. No fabricated publication hour or tax exclusion. */
export function parseIndexBenchmarks(
  input: unknown,
  attested: boolean,
  asOf: string,
): IndexBenchmark[] {
  if (
    !attested ||
    !isDay(asOf) ||
    !Array.isArray(input) ||
    !input.length ||
    input.length > 25
  )
    throw Error("index_benchmark_batch");
  return input.map((raw) => {
    if (!raw || typeof raw !== "object" || Array.isArray(raw))
      throw Error("index_benchmark_row");
    const r = raw as Record<string, unknown>,
      metalId = text(r.metal_id),
      observedOn = text(r.observed_on);
    if (!isMetal(metalId) || !isDay(observedOn) || observedOn > asOf)
      throw Error("index_benchmark_date_or_metal");
    const minimum = number(r.price_min, true),
      maximum = number(r.price_max, true),
      explicit = number(r.price, true);
    if (
      (minimum === null) !== (maximum === null) ||
      (minimum !== null && maximum! < minimum) ||
      (explicit === null && minimum === null)
    )
      throw Error("index_benchmark_range");
    const price = explicit ?? (minimum! + maximum!) / 2;
    if (minimum !== null && (price < minimum || price > maximum!))
      throw Error("index_benchmark_midpoint");
    const currency = text(r.currency),
      unit = text(r.unit);
    if (
      !["USD", "EUR", "CNY", "RUB"].includes(currency) ||
      !["kg", "ton", "lb"].includes(unit)
    )
      throw Error("index_benchmark_units");
    const taxStatus = text(r.tax_status),
      massBasis = text(r.mass_basis);
    if (
      !["excluded", "included", "not_applicable", "unknown"].includes(
        taxStatus,
      ) ||
      !["product", "contained_mo", "contained_w"].includes(massBasis) ||
      (massBasis === "contained_mo" && metalId !== "ferromolybdenum") ||
      (massBasis === "contained_w" && metalId !== "ferrotungsten")
    )
      throw Error("index_benchmark_basis");
    const lotMinimumKg = number(r.lot_min_kg, true),
      lotMaximumKg = number(r.lot_max_kg, true);
    if (
      lotMaximumKg !== null &&
      (lotMinimumKg === null || lotMaximumKg < lotMinimumKg)
    )
      throw Error("index_benchmark_lot");
    const sourceUrl = text(r.source_url, 1500);
    if (!url(sourceUrl)) throw Error("index_benchmark_source");
    let fx: IndexBenchmark["fx"] = null;
    if (currency !== "USD") {
      const date = text(r.fx_date),
        rate = number(r.fx_to_usd)!,
        sourceUrl = text(r.fx_source_url, 1500);
      if (
        !isDay(date) ||
        date > observedOn ||
        days(observedOn) - days(date) > 4 ||
        !url(sourceUrl)
      )
        throw Error("index_benchmark_dated_fx");
      fx = { date, rate, sourceUrl };
    }
    const usdKg =
      (price * (fx?.rate ?? 1)) /
      (unit === "ton" ? 1000 : unit === "lb" ? 0.45359237 : 1);
    if (!positive(usdKg)) throw Error("index_benchmark_conversion");
    return {
      provider: "argus",
      metalId,
      observedOn,
      seriesName: text(r.series_name),
      minimum,
      maximum,
      price,
      currency,
      unit,
      usdKg,
      sourceUrl,
      licenseReference: text(r.license_reference, 1000),
      rightsAttested: true,
      verification: "owner_attested_not_independently_verified",
      spec: {
        metalId,
        grade: text(r.grade),
        form: text(r.form),
        region: text(r.region),
        country: text(r.country),
        delivery: text(r.delivery),
        paymentTerms: r.payment_terms ? text(r.payment_terms) : null,
        lotMinimumKg,
        lotMaximumKg,
        massBasis: massBasis as CommercialSpec["massBasis"],
        taxStatus: taxStatus as CommercialSpec["taxStatus"],
      },
      fx,
    };
  });
}
function complete(s?: CommercialSpec | null) {
  return (
    !!s &&
    [s.grade, s.form, s.region, s.country, s.delivery, s.paymentTerms].every(
      (v) =>
        typeof v === "string" &&
        !!v.trim() &&
        !/^(?:unknown|unspecified|неизвестно)$/i.test(v),
    ) &&
    positive(s.lotMinimumKg) &&
    positive(s.lotMaximumKg) &&
    s.lotMaximumKg >= s.lotMinimumKg &&
    ["excluded", "not_applicable"].includes(s.taxStatus)
  );
}
/** Use frozen reports only. Benchmarks cannot change model coefficients or create historical forecasts. */
export function validateIndexHistory(
  benchmarks: SavedBenchmark[],
  reports: ValidationReport[],
  asOf: string,
) {
  if (!isDay(asOf)) throw Error("index_validation_date");
  const pairs = benchmarks.map((saved) => {
    const b = saved.record,
      base = {
        benchmarkId: saved.id,
        metalId: b.metalId,
        observedOn: b.observedOn,
        seriesName: b.seriesName,
        benchmarkUsdKg: b.usdKg,
        benchmarkSource: b.sourceUrl,
        verification: b.verification,
      };
    const candidates = reports
      .filter(
        (r) =>
          r.calculatedOn === b.observedOn &&
          Number.isFinite(Date.parse(r.savedAt)) &&
          Date.parse(r.savedAt) < Date.parse(saved.importedAt) &&
          r.metals.some((m) => m.metalId === b.metalId),
      )
      .sort((a, z) => z.savedAt.localeCompare(a.savedAt));
    const r = candidates[0],
      m = r?.metals.find((m) => m.metalId === b.metalId);
    let reason: string | null = null;
    if (!r || !m)
      reason = "no_frozen_report_before_benchmark_import_on_same_date";
    else if (!positive(m.usdKg)) reason = "no_calculated_price";
    else if (m.sourceAsOf !== b.observedOn)
      reason = "index_source_observation_date_differs_from_benchmark";
    else if (!complete(b.spec))
      reason = "incomplete_benchmark_specification_or_tax_basis";
    else if (!complete(m.comparisonSpec))
      reason = "index_physical_specification_or_tax_basis_unconfirmed";
    else if (commercialKey(b.spec) !== commercialKey(m.comparisonSpec!))
      reason = "different_grade_form_region_delivery_lot_payment_or_mass_basis";
    const matched = reason === null;
    return {
      ...base,
      matched,
      reason,
      reportId: r?.id ?? null,
      revision: r?.revision ?? null,
      indexUsdKg: m?.usdKg ?? null,
      sourceAsOf: m?.sourceAsOf ?? null,
      deviationPct: matched ? 100 * (m!.usdKg! / b.usdKg - 1) : null,
      differenceUsdKg: matched ? m!.usdKg! - b.usdKg : null,
    };
  });
  // One metal/profile/date label contributes once: multiple Argus series/import revisions do not multiply evidence.
  const unique = new Map<string, (typeof pairs)[number]>();
  for (const p of pairs.filter((p) => p.matched)) {
    const spec = benchmarks.find((b) => b.id === p.benchmarkId)!.record.spec;
    const k = `${p.metalId}|${p.observedOn}|${commercialKey(spec)}`;
    const previous = unique.get(k);
    if (previous && previous.benchmarkUsdKg !== p.benchmarkUsdKg) {
      p.matched = false;
      p.reason = "conflicting_benchmarks_for_same_profile_date";
      p.deviationPct = null;
      p.differenceUsdKg = null;
      previous.matched = false;
      previous.reason = p.reason;
      previous.deviationPct = null;
      previous.differenceUsdKg = null;
    } else if (!previous) unique.set(k, p);
  }
  const matched = [...unique.values()].filter((p) => p.matched);
  for (const p of pairs) {
    const b = benchmarks.find((b) => b.id === p.benchmarkId)!.record;
    const k = `${p.metalId}|${p.observedOn}|${commercialKey(b.spec)}`;
    if (
      unique.get(k)?.reason === "conflicting_benchmarks_for_same_profile_date"
    ) {
      p.matched = false;
      p.reason = "conflicting_benchmarks_for_same_profile_date";
      p.deviationPct = null;
      p.differenceUsdKg = null;
    }
  }
  const windows = [30, 60, 90].map((daysInWindow) => {
    const selected = matched.filter(
      (p) =>
        days(p.observedOn) <= days(asOf) &&
        days(asOf) - days(p.observedOn) < daysInWindow,
    );
    const reportDays = [
      ...new Set(
        reports
          .filter(
            (r) =>
              days(r.calculatedOn) <= days(asOf) &&
              days(asOf) - days(r.calculatedOn) < daysInWindow,
          )
          .map((r) => r.calculatedOn),
      ),
    ];
    return {
      days: daysInWindow,
      savedCalculationDays: reportDays.length,
      samples: selected.length,
      matchedDays: new Set(selected.map((p) => p.observedOn)).size,
      mape: selected.length
        ? selected.reduce((s, p) => s + Math.abs(p.deviationPct!), 0) /
          selected.length
        : null,
      biasPct: selected.length
        ? selected.reduce((s, p) => s + p.deviationPct!, 0) / selected.length
        : null,
      maeUsdKg: selected.length
        ? selected.reduce((s, p) => s + Math.abs(p.differenceUsdKg!), 0) /
          selected.length
        : null,
      status: selected.length
        ? "matched_owner_labels_descriptive_only"
        : "insufficient_comparable_history",
    };
  });
  return {
    asOf,
    benchmarks: benchmarks.length,
    pairs,
    windows,
    independentlyVerified: false,
    accuracyClaim:
      "not_established_owner_import_is_not_independent_document_verification",
    pricingInputsChanged: false,
  };
}
export type IndexValidation = ReturnType<typeof validateIndexHistory>;
