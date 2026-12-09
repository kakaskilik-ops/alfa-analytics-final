import { describe, it, expect } from "vitest";
import {
  auditComparison,
  auditFreshness,
  auditIndependence,
  type AuditObservation,
} from "../../shared/indexAudit";
const row = (): AuditObservation => ({
  metalId: "copper",
  usdKg: 10,
  observedOn: "2026-12-08",
  massBasis: "product",
  sourceDocumentVerified: true,
  rightsConfirmed: true,
  spec: {
    metalId: "copper",
    grade: "TEST_ONLY",
    form: "cathode",
    region: "TEST_ONLY",
    country: "TEST_ONLY",
    delivery: "TEST_ONLY_FOB",
    paymentTerms: "TEST_ONLY_cash",
    lotMinimumKg: 1000,
    lotMaximumKg: 2000,
    taxStatus: "excluded",
    massBasis: "product",
  },
});
describe("private read-only pricing audit", () => {
  it("compares only identical documented commercial profiles and dates", () => {
    const b = { ...row(), usdKg: 10.5 };
    expect(auditComparison(b, row())).toMatchObject({
      comparable: true,
      deviationPct: 5.000000000000004,
    });
    const d = auditComparison({ ...b, observedOn: "2026-12-07" }, row());
    expect(d.deviationPct).toBeNull();
    expect(d.scaleDiagnosticPct).toBeCloseTo(5);
    expect(d.reasons).toContain("different_observation_dates");
  });
  it("does not treat unknown or already-excluded tax as a verified gross basis", () => {
    const a = row();
    a.spec!.taxStatus = "unknown";
    expect(auditComparison(a, row()).comparable).toBe(false);
    expect(a.usdKg).toBe(10);
  });
  it("refuses an alloy/product to contained-element comparison without explicit normalization", () => {
    const r = auditComparison(
      { ...row(), metalId: "ferromolybdenum" },
      { ...row(), metalId: "ferromolybdenum", massBasis: "contained_mo" },
    );
    expect(r.deviationPct).toBeNull();
    expect(r.scaleDiagnosticPct).toBeNull();
  });
  it("keeps controls without primary documents or permissions out of accuracy measurements", () => {
    for (const patch of [
      { sourceDocumentVerified: false },
      { rightsConfirmed: false },
      { observedOn: null },
      { spec: null },
    ])
      expect(auditComparison(row(), { ...row(), ...patch }).comparable).toBe(
        false,
      );
    expect(
      auditComparison({ ...row(), usdKg: null }, row()).scaleDiagnosticPct,
    ).toBeNull();
  });
  it("rejects a matching pair of specifications mislabeled as another metal or mass basis", () => {
    for (const patch of [
      { metalId: "tungsten" },
      { massBasis: "contained_w" },
    ]) {
      const a = { ...row(), ...patch };
      const result = auditComparison(a, a);
      expect(result.deviationPct).toBeNull();
      expect(result.reasons).toContain(
        "observation_specification_identity_mismatch",
      );
    }
  });
  it("retains old source dates despite a new calculation or retrieval timestamp", () => {
    expect(
      auditFreshness("2026-11-16", "2026-12-09", "2026-12-09T12:00Z"),
    ).toMatchObject({
      sourceDate: "2026-11-16",
      ageCalendarDays: 23,
      quotationDateWasRefreshed: false,
    });
    expect(auditFreshness("2026-12-10", "2026-12-09").sourceDate).toBeNull();
  });
  it("collapses mirrored source/FX/VAT representations into their declared upstream chain", () => {
    expect(
      auditIndependence([
        { sourceId: "mirror-a", publisher: "chain" },
        { sourceId: "mirror-b", publisher: "chain" },
      ]),
    ).toMatchObject({ chainCount: 1, independenceVerified: false });
  });
});
