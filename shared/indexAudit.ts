/** Read-only diagnostics. Benchmarks never become pricing inputs or model coefficients. */
import { commercialKey, type CommercialSpec } from "./commercialPrices.ts";
export interface AuditObservation {
  metalId: string;
  usdKg: number | null;
  observedOn: string | null;
  massBasis: string;
  spec: CommercialSpec | null;
  sourceDocumentVerified: boolean;
  rightsConfirmed: boolean;
}
const positive = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v) && v > 0;
const day = (s: string | null): s is string =>
  !!s &&
  /^20\d\d-\d\d-\d\d$/.test(s) &&
  Number.isFinite(Date.parse(s)) &&
  new Date(s).toISOString().slice(0, 10) === s;
function complete(s: CommercialSpec | null) {
  return (
    !!s &&
    [s.grade, s.form, s.region, s.country, s.delivery, s.paymentTerms].every(
      (v) =>
        typeof v === "string" &&
        !!v.trim() &&
        !/unknown|unspecified|не раскрыт|неизвест/i.test(v),
    ) &&
    ["excluded", "not_applicable"].includes(s.taxStatus) &&
    positive(s.lotMinimumKg) &&
    positive(s.lotMaximumKg) &&
    s.lotMaximumKg >= s.lotMinimumKg
  );
}
export function auditComparison(
  index: AuditObservation,
  benchmark: AuditObservation,
) {
  const reasons: string[] = [];
  if (index.metalId !== benchmark.metalId) reasons.push("different_metal");
  if (!positive(index.usdKg) || !positive(benchmark.usdKg))
    reasons.push("missing_positive_price");
  if (!day(index.observedOn) || !day(benchmark.observedOn))
    reasons.push("exact_observation_date_unconfirmed");
  else if (index.observedOn !== benchmark.observedOn)
    reasons.push("different_observation_dates");
  if (index.massBasis !== benchmark.massBasis)
    reasons.push("different_product_or_contained_metal_basis");
  if (
    [index, benchmark].some(
      (r) =>
        r.spec &&
        (r.spec.metalId !== r.metalId || r.spec.massBasis !== r.massBasis),
    )
  )
    reasons.push("observation_specification_identity_mismatch");
  if (!index.sourceDocumentVerified || !benchmark.sourceDocumentVerified)
    reasons.push("primary_document_not_verified");
  if (!index.rightsConfirmed || !benchmark.rightsConfirmed)
    reasons.push("benchmark_use_rights_not_confirmed");
  if (!complete(index.spec) || !complete(benchmark.spec))
    reasons.push("specification_delivery_lot_or_tax_basis_unconfirmed");
  else if (commercialKey(index.spec!) !== commercialKey(benchmark.spec!))
    reasons.push("different_commercial_specifications");
  const comparable = reasons.length === 0;
  const scaleDiagnosticPct =
    positive(index.usdKg) &&
    positive(benchmark.usdKg) &&
    index.metalId === benchmark.metalId &&
    index.massBasis === benchmark.massBasis
      ? 100 * (index.usdKg / benchmark.usdKg - 1)
      : null;
  return {
    comparable,
    reasons,
    deviationPct: comparable ? scaleDiagnosticPct : null,
    scaleDiagnosticPct,
    diagnosticIsAccuracyMeasurement: false as const,
    caveat:
      "Арифметическая диагностика масштаба не является измеренной точностью; при несовпадении дат и коммерческих базисов погрешность не вычисляется.",
  };
}
export function auditFreshness(
  observedOn: string | null,
  calculatedOn: string,
  retrievedAt?: string | null,
) {
  if (!day(calculatedOn)) throw Error("audit_invalid_calculation_day");
  const valid = day(observedOn) && observedOn <= calculatedOn;
  return {
    sourceDate: valid ? observedOn : null,
    calculatedOn,
    retrievedAt: retrievedAt ?? null,
    ageCalendarDays: valid
      ? (Date.parse(calculatedOn) - Date.parse(observedOn)) / 86400000
      : null,
    status: !valid
      ? "missing_or_future_source_date"
      : observedOn === calculatedOn
        ? "observed_on_calculation_day"
        : "dated_input_not_a_new_quote",
    quotationDateWasRefreshed: false as const,
    freshnessAgainstPublisherSchedule:
      "requires_documented_source_schedule" as const,
  };
}
/** Count upstream chains, not mirrors, currencies, VAT views, observations or hostnames. */
export function auditIndependence(
  inputs: { sourceId: string; publisher: string }[],
) {
  const declared = inputs.map((x) => x.publisher?.trim()).filter(Boolean);
  return {
    sourceIds: [...new Set(inputs.map((x) => x.sourceId))],
    declaredChains: [...new Set(declared)],
    chainCount: new Set(declared).size,
    independenceVerified: false as const,
  };
}
