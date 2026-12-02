/** Price preparation only. A successful calculation does not establish accuracy against Argus. */
import { isMetal, isRegion } from "../supabase/functions/_shared/universe.ts";

export const COMMERCIAL_METHOD = "ALFA-MA-2";
export type MassBasis = "product" | "contained_mo" | "contained_w";
export interface CommercialSpec {
  metalId: string;
  grade: string;
  form: string;
  region: string;
  country: string;
  delivery: string;
  massBasis: MassBasis;
  taxStatus: "included" | "excluded" | "not_applicable" | "unknown";
  /** Required for a multi-source assessment; unknown terms prohibit aggregation. */
  paymentTerms: string | null;
  lotMinimumKg: number | null;
  lotMaximumKg: number | null;
}
export interface PriceRights {
  /** Trusted registry metadata, not a checkbox received from an untrusted price submission. */
  sourceId: string;
  /** Analyst-confirmed upstream independence group; mirrors must share this ID. */
  publisherId: string;
  /** Zero-budget policy: payment, billing activation and unknown access costs are excluded. */
  accessCost: "free" | "paid" | "unknown";
  evidenceUrl: string;
  automatedCollection: boolean;
  privateDisplay: boolean;
  publicDisplay: boolean;
  derivedAssessments: boolean;
  validUntil: string;
}
export interface CommercialObservation {
  marketBasis: "physical" | "futures" | "statistical";
  id: string;
  sourceId: string;
  /** Mirrors, VAT views, currencies and regional copies retain the upstream publisher ID. */
  publisherId: string;
  seriesId: string;
  sourceUrl: string;
  verifiedBy: string;
  specificationConfirmed: boolean;
  spec: CommercialSpec;
  product: "metal" | "ferroalloy" | "oxide" | "concentrate" | "scrap";
  kind:
    | "published_assessment"
    | "verified_trade"
    | "firm_bid"
    | "firm_offer"
    | "supplier_indication"
    | "monthly_statistic";
  minimum: number | null;
  maximum: number | null;
  mean: number | null;
  currency: "USD" | "EUR" | "CNY" | "RUB";
  unit: "kg" | "ton" | "lb" | "ozt";
  observedOn: string;
  /** Actual quotation timestamp with the source's UTC offset, not a crawler timestamp. */
  observedAt: string;
  publishedAt: string;
  receivedAt: string;
  /** Derived from the publisher's documented schedule, including its non-publication days. */
  validUntil: string;
  publicationIntervalHours: number;
  /** Required for a commercial assessment published less frequently than weekly. */
  scheduleEvidenceUrl?: string;
  vatRate?: number;
  vatEvidenceUrl?: string;
  representation: "original" | "publisher_export_conversion";
  /** Exact certified assay only. A minimum specification (e.g. W >= 75%) is not an assay. */
  certifiedContent?: {
    element: "Mo" | "W";
    fraction: number;
    evidenceUrl: string;
  };
  firmUntil?: string;
  lotKg?: number;
  counterpartyVerified?: boolean;
  tradeEvidenceUrl?: string;
}
export interface DatedFx {
  date: string;
  from: CommercialObservation["currency"];
  to: "USD" | "RUB";
  rate: number;
  sourceUrl: string;
}
function https(value: string) {
  try {
    const u = new URL(value);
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
}
function day(value: string) {
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    Number.isFinite(Date.parse(value)) &&
    new Date(value).toISOString().slice(0, 10) === value
  );
}
function timestamp(value: string) {
  return (
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00))$/.test(
      value,
    ) &&
    Number.isFinite(Date.parse(value)) &&
    day(value.slice(0, 10))
  );
}
function completeSpec(spec: CommercialSpec) {
  return (
    spec &&
    isMetal(spec.metalId) &&
    isRegion(spec.region) &&
    [spec.grade, spec.form, spec.country, spec.delivery].every(
      (v) => typeof v === "string" && !!v.trim(),
    ) &&
    ["product", "contained_mo", "contained_w"].includes(spec.massBasis) &&
    ["included", "excluded", "not_applicable", "unknown"].includes(
      spec.taxStatus,
    ) &&
    (spec.paymentTerms === null ||
      (typeof spec.paymentTerms === "string" && !!spec.paymentTerms.trim())) &&
    ((spec.lotMinimumKg === null && spec.lotMaximumKg === null) ||
      (Number.isFinite(spec.lotMinimumKg) &&
        Number.isFinite(spec.lotMaximumKg) &&
        spec.lotMinimumKg! > 0 &&
        spec.lotMaximumKg! >= spec.lotMinimumKg!))
  );
}
export function commercialKey(spec: CommercialSpec) {
  return JSON.stringify([
    spec.metalId,
    spec.grade,
    spec.form,
    spec.region,
    spec.country,
    spec.delivery,
    spec.massBasis,
    spec.taxStatus,
    spec.paymentTerms,
    spec.lotMinimumKg,
    spec.lotMaximumKg,
  ]);
}
export interface PreparedCommercialPrice {
  observation: CommercialObservation;
  spec: CommercialSpec;
  minimum: number | null;
  maximum: number | null;
  mean: number;
  currency: "USD";
  unit: "kg";
  observedOn: string;
  fx: DatedFx | null;
  transformations: string[];
}
/** Fail closed: no scraping, missing permission, guessed VAT, oxide proxy or implicit assay. */
export function prepareCommercialPrice(
  row: CommercialObservation,
  rights: PriceRights,
  options: {
    now: number;
    audience: "private" | "public";
    excludeVat?: boolean;
    massBasis?: MassBasis;
    fx?: DatedFx;
  },
): PreparedCommercialPrice {
  if (rights?.accessCost !== "free") throw Error("free_source_required");
  if (row?.marketBasis !== "physical")
    throw Error("not_physical_market_evidence");
  if (
    !row ||
    !rights ||
    rights.sourceId !== row.sourceId ||
    rights.publisherId !== row.publisherId ||
    !https(rights.evidenceUrl) ||
    rights.automatedCollection !== true ||
    (options.audience === "private"
      ? rights.privateDisplay !== true
      : options.audience === "public"
        ? rights.publicDisplay !== true
        : true) ||
    !(Date.parse(rights.validUntil) > options.now)
  )
    throw Error("price_permission_missing");
  const s = row.spec;
  if (
    ![
      row.id,
      row.sourceId,
      row.publisherId,
      row.seriesId,
      row.verifiedBy,
    ].every((v) => typeof v === "string" && !!v.trim()) ||
    !https(row.sourceUrl) ||
    row.specificationConfirmed !== true ||
    !completeSpec(s) ||
    !["USD", "EUR", "CNY", "RUB"].includes(row.currency) ||
    !["kg", "ton", "lb", "ozt"].includes(row.unit) ||
    !["original", "publisher_export_conversion"].includes(row.representation)
  )
    throw Error("commercial_specification_unverified");
  const alloy = ["ferromolybdenum", "ferrotungsten"].includes(s.metalId);
  if (
    row.product !== (alloy ? "ferroalloy" : "metal") ||
    (s.massBasis === "contained_mo" && s.metalId !== "ferromolybdenum") ||
    (s.massBasis === "contained_w" && s.metalId !== "ferrotungsten")
  )
    throw Error("incomparable_product");
  if (
    !day(row.observedOn) ||
    !timestamp(row.observedAt) ||
    !timestamp(row.publishedAt) ||
    row.observedOn !== row.observedAt.slice(0, 10) ||
    Date.parse(row.observedAt) > options.now ||
    Date.parse(row.publishedAt) > options.now ||
    Date.parse(row.observedAt) > Date.parse(row.publishedAt) ||
    !timestamp(row.receivedAt) ||
    Date.parse(row.receivedAt) > options.now + 300000 ||
    Date.parse(row.receivedAt) < Date.parse(row.publishedAt) ||
    !timestamp(row.validUntil) ||
    !(Date.parse(row.validUntil) > options.now) ||
    Date.parse(row.validUntil) <= Date.parse(row.observedAt) ||
    !Number.isFinite(row.publicationIntervalHours) ||
    !(
      row.publicationIntervalHours >= 1 &&
      row.publicationIntervalHours <= 24 * 35
    ) ||
    (row.publicationIntervalHours > 24 * 7 &&
      (row.kind !== "published_assessment" ||
        !https(row.scheduleEvidenceUrl ?? ""))) ||
    Date.parse(row.validUntil) - Date.parse(row.observedAt) >
      row.publicationIntervalHours * 3600000
  )
    throw Error("stale_or_invalid_commercial_date");
  if (
    !(
      [
        "published_assessment",
        "verified_trade",
        "firm_bid",
        "firm_offer",
      ] as string[]
    ).includes(row.kind)
  )
    throw Error("not_a_commercial_market_observation");
  if (
    row.kind === "verified_trade" &&
    (row.counterpartyVerified !== true ||
      !https(row.tradeEvidenceUrl ?? "") ||
      !Number.isFinite(row.lotKg) ||
      row.lotKg! < (s.lotMinimumKg ?? Infinity) ||
      row.lotKg! > (s.lotMaximumKg ?? -Infinity))
  )
    throw Error("unverified_trade");
  if (
    ["firm_bid", "firm_offer"].includes(row.kind) &&
    (!(Date.parse(row.firmUntil ?? "") > options.now) ||
      !Number.isFinite(row.lotKg) ||
      row.lotKg! < (s.lotMinimumKg ?? Infinity) ||
      row.lotKg! > (s.lotMaximumKg ?? -Infinity))
  )
    throw Error("unverified_firm_terms");
  const finite = (v: number | null) =>
    v === null || (Number.isFinite(v) && v > 0);
  if (
    ![row.minimum, row.maximum, row.mean].every(finite) ||
    (row.minimum === null) !== (row.maximum === null) ||
    (row.minimum === null && row.mean === null) ||
    (row.minimum !== null &&
      (row.minimum > row.maximum! ||
        (row.mean !== null &&
          (row.mean < row.minimum || row.mean > row.maximum!))))
  )
    throw Error("invalid_commercial_range");
  let factor =
    1 /
    ({ kg: 1, ton: 1000, lb: 0.45359237, ozt: 0.0311034768 }[row.unit] ?? NaN);
  const transformations: string[] = ["mass_unit_to_kg"];
  let fx: DatedFx | null = null;
  if (row.currency !== "USD") {
    fx = options.fx ?? null;
    if (
      !fx ||
      fx.from !== row.currency ||
      fx.to !== "USD" ||
      fx.date !== row.observedOn ||
      !https(fx.sourceUrl) ||
      !Number.isFinite(fx.rate) ||
      fx.rate <= 0
    )
      throw Error("dated_fx_required");
    factor *= fx.rate;
    transformations.push("dated_fx_to_usd");
  }
  const spec = { ...s };
  if (
    options.excludeVat &&
    s.taxStatus !== "excluded" &&
    s.taxStatus !== "not_applicable"
  ) {
    if (
      s.taxStatus !== "included" ||
      row.representation !== "original" ||
      !https(row.vatEvidenceUrl ?? "") ||
      !Number.isFinite(row.vatRate) ||
      row.vatRate! < 0 ||
      row.vatRate! > 1
    )
      throw Error("verified_original_vat_required");
    factor /= 1 + row.vatRate!;
    spec.taxStatus = "excluded";
    transformations.push("explicit_vat_removal");
  }
  const target = options.massBasis ?? s.massBasis;
  if (!["product", "contained_mo", "contained_w"].includes(target))
    throw Error("invalid_mass_basis");
  if (target !== s.massBasis) {
    const assay = row.certifiedContent;
    const element =
      s.metalId === "ferromolybdenum"
        ? "Mo"
        : s.metalId === "ferrotungsten"
          ? "W"
          : null;
    if (
      !element ||
      !assay ||
      assay.element !== element ||
      !https(assay.evidenceUrl) ||
      !Number.isFinite(assay.fraction) ||
      assay.fraction <= 0 ||
      assay.fraction > 1 ||
      ![s.massBasis, target].includes("product") ||
      ![s.massBasis, target].includes(
        element === "Mo" ? "contained_mo" : "contained_w",
      )
    )
      throw Error("exact_certified_assay_required");
    factor *= target === "product" ? assay.fraction : 1 / assay.fraction;
    spec.massBasis = target;
    transformations.push("certified_contained_metal_conversion");
  }
  if (!Number.isFinite(factor) || factor <= 0)
    throw Error("invalid_conversion");
  const mean = (row.mean ?? (row.minimum! + row.maximum!) / 2) * factor;
  const minimum = row.minimum === null ? null : row.minimum * factor;
  const maximum = row.maximum === null ? null : row.maximum * factor;
  if (
    ![mean, minimum, maximum].every(
      (v) => v === null || (Number.isFinite(v) && v > 0),
    )
  )
    throw Error("invalid_conversion");
  if (row.mean === null) transformations.push("published_range_midpoint");
  return {
    observation: row,
    spec,
    minimum,
    maximum,
    mean,
    currency: "USD",
    unit: "kg",
    observedOn: row.observedOn,
    fx,
    transformations,
  };
}

/** An explicit experimental assessment, never silently promoted to an agency quotation. */
export function assessCommercialSources(
  rows: CommercialObservation[],
  rights: PriceRights[],
  spec: CommercialSpec,
  options: {
    now: number;
    audience: "private" | "public";
    observedOn: string;
    fx?: DatedFx[];
  },
) {
  if (
    !completeSpec(spec) ||
    !day(options.observedOn) ||
    spec.taxStatus === "unknown" ||
    typeof spec.paymentTerms !== "string" ||
    !spec.paymentTerms.trim() ||
    !Number.isFinite(spec.lotMinimumKg) ||
    !Number.isFinite(spec.lotMaximumKg) ||
    !(spec.lotMinimumKg! > 0) ||
    spec.lotMaximumKg! < spec.lotMinimumKg!
  )
    throw Error("incomplete_assessment_specification");
  const excluded: { id: string; reason: string }[] = [];
  const grouped = new Map<string, PreparedCommercialPrice[]>();
  for (const e of rows) {
    try {
      const permission = rights.find((r) => r.sourceId === e.sourceId);
      if (permission?.derivedAssessments !== true)
        throw Error("derivation_permission_missing");
      // Recompute from the original evidence; never trust submitted normalised numbers.
      const row = prepareCommercialPrice(e, permission, {
        ...options,
        excludeVat: spec.taxStatus === "excluded",
        massBasis: spec.massBasis,
        fx: options.fx?.find(
          (f) =>
            f.from === e.currency && f.to === "USD" && f.date === e.observedOn,
        ),
      });
      if (
        row.observedOn !== options.observedOn ||
        commercialKey(row.spec) !== commercialKey(spec)
      )
        throw Error("incomparable_observation");
      grouped.set(e.publisherId, [...(grouped.get(e.publisherId) ?? []), row]);
    } catch (error) {
      excluded.push({
        id: e?.id ?? "invalid",
        reason: error instanceof Error ? error.message : "invalid_evidence",
      });
    }
  }
  const included: PreparedCommercialPrice[] = [];
  for (const [, group] of [...grouped.entries()].sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    group.sort(
      (a, b) =>
        Date.parse(b.observation.observedAt) -
          Date.parse(a.observation.observedAt) ||
        a.observation.id.localeCompare(b.observation.id),
    );
    const newest = group[0];
    if (
      group.some(
        (r) =>
          Date.parse(r.observation.observedAt) ===
            Date.parse(newest.observation.observedAt) &&
          (r.mean !== newest.mean ||
            r.minimum !== newest.minimum ||
            r.maximum !== newest.maximum),
      )
    )
      return {
        method: COMMERCIAL_METHOD,
        status: "review_required" as const,
        price: null,
        reviewIds: group.map((r) => r.observation.id),
        reason: "conflicting_publisher_views",
        excluded,
      };
    included.push(newest);
    excluded.push(
      ...group.slice(1).map((r) => ({
        id: r.observation.id,
        reason: "same_upstream_publisher",
      })),
    );
  }
  if (included.length < 3)
    return {
      method: COMMERCIAL_METHOD,
      status: "insufficient_evidence" as const,
      price: null,
      independentSources: included.length,
      excluded,
    };
  const values = included.map((r) => r.mean).sort((a, b) => a - b);
  // Tukey fences are diagnostic. Outliers go to review, never disappear to improve Argus agreement.
  const percentile = (q: number) => {
    const p = (values.length - 1) * q,
      lo = Math.floor(p);
    return values[lo] + (values[Math.ceil(p)] - values[lo]) * (p - lo);
  };
  const q1 = percentile(0.25),
    q3 = percentile(0.75),
    iqr = q3 - q1;
  const flagged = included.filter(
    (r) => r.mean < q1 - 1.5 * iqr || r.mean > q3 + 1.5 * iqr,
  );
  const bids = included.filter((r) => r.observation.kind === "firm_bid"),
    offers = included.filter((r) => r.observation.kind === "firm_offer");
  // Wide dispersion is a conservative review threshold, not an accuracy target or a price adjustment.
  if (
    flagged.length ||
    values[values.length - 1] / values[0] > 1.25 ||
    !!bids.length !== !!offers.length ||
    (bids.length &&
      Math.max(...bids.map((r) => r.mean)) >
        Math.min(...offers.map((r) => r.mean)))
  )
    return {
      method: COMMERCIAL_METHOD,
      status: "review_required" as const,
      price: null,
      reviewIds: flagged.map((r) => r.observation.id),
      excluded,
    };
  // Age is measured in each publisher's publication cycles. No Argus anchor enters the weights.
  const weighted = included.map((r) => ({
    row: r,
    weight:
      1 /
      (1 +
        Math.max(0, options.now - Date.parse(r.observation.observedAt)) /
          (r.observation.publicationIntervalHours * 3600000)),
  }));
  const weight = weighted.reduce((sum, r) => sum + r.weight, 0);
  const price =
    weighted.reduce((sum, r) => sum + r.row.mean * r.weight, 0) / weight;
  if (
    (bids.length && price < Math.max(...bids.map((r) => r.mean))) ||
    (offers.length && price > Math.min(...offers.map((r) => r.mean)))
  )
    return {
      method: COMMERCIAL_METHOD,
      status: "review_required" as const,
      price: null,
      reason: "assessment_outside_firm_market",
      excluded,
    };
  return {
    method: COMMERCIAL_METHOD,
    status: "calculated_assessment" as const,
    price,
    // Missing publisher ranges stay missing. A point is never fabricated into a range.
    minimum: included.every((r) => r.minimum !== null)
      ? Math.min(...included.map((r) => r.minimum!))
      : null,
    maximum: included.every((r) => r.maximum !== null)
      ? Math.max(...included.map((r) => r.maximum!))
      : null,
    observedOn: options.observedOn,
    spec,
    currency: "USD" as const,
    unit: "kg" as const,
    independentSources: included.length,
    inputs: weighted.map((r) => ({
      id: r.row.observation.id,
      sourceId: r.row.observation.sourceId,
      publisherId: r.row.observation.publisherId,
      url: r.row.observation.sourceUrl,
      weight: r.weight / weight,
      observedAt: r.row.observation.observedAt,
      kind: r.row.observation.kind,
      original: {
        minimum: r.row.observation.minimum,
        maximum: r.row.observation.maximum,
        mean: r.row.observation.mean,
        currency: r.row.observation.currency,
        unit: r.row.observation.unit,
        massBasis: r.row.observation.spec.massBasis,
        taxStatus: r.row.observation.spec.taxStatus,
      },
      normalized: {
        minimum: r.row.minimum,
        maximum: r.row.maximum,
        mean: r.row.mean,
        currency: r.row.currency,
        unit: r.row.unit,
        massBasis: r.row.spec.massBasis,
        taxStatus: r.row.spec.taxStatus,
      },
      fx: r.row.fx,
      transformations: r.row.transformations,
    })),
    accuracyAgainstArgus: "not_established" as const,
    confidence: "provisional_unvalidated" as const,
    rangeMethod: "observed_source_envelope" as const,
    excluded,
  };
}
