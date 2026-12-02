import { describe, expect, it } from "vitest";
import {
  runFreeMarketEngine,
  type FreeMarketInput,
} from "../../shared/freeMarketEngine";
import type {
  CommercialObservation,
  CommercialSpec,
  PriceRights,
} from "../../shared/commercialPrices";

// TEST_ONLY arithmetic records, not genuine market quotations or production seed data.
const now = Date.parse("2026-12-01T12:00:00Z");
const spec: CommercialSpec = {
  metalId: "copper",
  grade: "TEST_ONLY",
  form: "cathode",
  region: "Азия",
  country: "TEST_ONLY",
  delivery: "TEST_ONLY_EXW",
  massBasis: "product",
  taxStatus: "excluded",
  paymentTerms: "TEST_ONLY_CASH",
  lotMinimumKg: 1000,
  lotMaximumKg: 5000,
};
function evidence(id: string): CommercialObservation {
  return {
    marketBasis: "physical",
    id,
    sourceId: id,
    publisherId: id,
    seriesId: "TEST_ONLY",
    sourceUrl: `https://example.test/${id}`,
    verifiedBy: "TEST_ONLY",
    specificationConfirmed: true,
    spec,
    product: "metal",
    kind: "published_assessment",
    minimum: 9,
    maximum: 11,
    mean: 10,
    currency: "USD",
    unit: "kg",
    observedOn: "2026-12-01",
    observedAt: "2026-12-01T08:00:00Z",
    publishedAt: "2026-12-01T08:01:00Z",
    receivedAt: "2026-12-01T08:02:00Z",
    validUntil: "2026-12-02T08:00:00Z",
    publicationIntervalHours: 24,
    representation: "original",
  };
}
function registry(ids = ["a", "b", "c"]): PriceRights[] {
  return ids.map((id) => ({
    sourceId: id,
    publisherId: id,
    accessCost: "free",
    evidenceUrl: "https://example.test/TEST_ONLY_PERMISSION",
    automatedCollection: true,
    privateDisplay: true,
    publicDisplay: false,
    derivedAssessments: true,
    validUntil: "2027-01-01T00:00:00Z",
  }));
}
function input(changes: Partial<FreeMarketInput> = {}): FreeMarketInput {
  return {
    observedOn: "2026-12-01",
    audience: "private",
    specifications: [spec],
    observations: ["a", "b", "c"].map(evidence),
    fx: [],
    ...changes,
  };
}
describe("zero-cost executable market engine", () => {
  it("returns all 13 materials and never fills unavailable prices", () => {
    const result = runFreeMarketEngine(
      input({ specifications: [], observations: [] }),
      [],
      now,
    );
    expect(result.metals).toHaveLength(13);
    expect(result.calculatedMetalCount).toBe(0);
    expect(
      result.metals.every(
        (m) => m.status === "specification_required" && !m.series.length,
      ),
    ).toBe(true);
    expect(result.budget).toEqual({
      allowedCost: 0,
      currency: "USD",
      networkRequests: 0,
    });
    expect(result.priceStreamConnected).toBe(false);
  });
  it("calculates only the evidenced specification without generating other metals or claiming benchmark accuracy", () => {
    const result = runFreeMarketEngine(input(), registry(), now);
    expect(result.calculatedMetalCount).toBe(1);
    expect(
      result.metals.find((m) => m.metalId === "copper")?.series[0],
    ).toMatchObject({
      status: "calculated_assessment",
      confidence: "provisional_unvalidated",
      independentSources: 3,
    });
    expect(
      result.metals.find((m) => m.metalId === "copper")?.series[0].price,
    ).toBeCloseTo(10, 10);
    expect(result.benchmarkAccuracy).toBe("not_established");
  });
  it("requires a separate unambiguous trusted source registry", () => {
    expect(runFreeMarketEngine(input(), [], now).calculatedMetalCount).toBe(0);
    expect(() =>
      runFreeMarketEngine(input(), [...registry(), ...registry()], now),
    ).toThrow("ambiguous_source_registry");
  });
  it("does not fall back to paid inputs when free observations are insufficient", () => {
    const permissions = registry();
    permissions[0].accessCost = "paid";
    const result = runFreeMarketEngine(input(), permissions, now);
    expect(result.calculatedMetalCount).toBe(0);
    expect(
      result.metals.find((m) => m.metalId === "copper")?.series[0],
    ).toMatchObject({
      price: null,
      excluded: [{ id: "a", reason: "free_source_required" }],
    });
  });
  it("keeps private data from producing a public assessment", () => {
    expect(
      runFreeMarketEngine(input({ audience: "public" }), registry(), now)
        .calculatedMetalCount,
    ).toBe(0);
  });
  it("does not replace unknown taxes with an assumed tax rate", () => {
    const result = runFreeMarketEngine(
      input({ specifications: [{ ...spec, taxStatus: "unknown" }] }),
      registry(),
      now,
    );
    expect(
      result.metals.find((m) => m.metalId === "copper")?.series[0],
    ).toMatchObject({
      price: null,
      status: "invalid_specification",
    });
  });
  it("rejects malformed, oversized, duplicate or future input envelopes", () => {
    for (const changes of [
      { observedOn: "2026-02-30" },
      { observedOn: "2026-12-02" },
      { audience: "other" as "private" },
      { observations: Array(5001).fill(evidence("a")) },
    ])
      expect(() =>
        runFreeMarketEngine(input(changes), registry(), now),
      ).toThrow("invalid_engine_input");
    expect(() =>
      runFreeMarketEngine(
        input({ specifications: [spec, spec] }),
        registry(),
        now,
      ),
    ).toThrow("duplicate_engine_specification");
  });
  it("retains the evidence numbers and transformations needed to reproduce a result", () => {
    const result = runFreeMarketEngine(input(), registry(), now);
    const series = result.metals.find((m) => m.metalId === "copper")!.series[0];
    if (series.status !== "calculated_assessment")
      throw Error("TEST_ONLY_EXPECTED_CALCULATION");
    expect(
      series.inputs.every(
        (r) =>
          r.original.mean === 10 &&
          r.normalized.mean === 10 &&
          r.transformations.includes("mass_unit_to_kg"),
      ),
    ).toBe(true);
    expect(
      series.inputs.reduce((sum, r) => sum + r.normalized.mean * r.weight, 0),
    ).toBeCloseTo(series.price);
  });
});
