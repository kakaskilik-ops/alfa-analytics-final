import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  assessPrivateSeries,
  backtestMonthly,
  laggedRelationships,
  runMarketEngine3,
  compareBenchmarks,
  type HistoricalPoint,
} from "../../shared/marketEngine3";
import { parseProzorro, prozorroMaterial } from "../../shared/prozorro";
import type {
  CommercialObservation,
  PriceRights,
  CommercialSpec,
} from "../../shared/commercialPrices";
const now = Date.parse("2026-12-01T12:00:00Z");
// TEST_ONLY arithmetic fixtures. Not imported by collectors and never inserted into production.
const spec: CommercialSpec = {
  metalId: "tungsten",
  grade: "TEST_ONLY_99.9",
  form: "ingot",
  region: "Азия",
  country: "TEST_ONLY",
  delivery: "EXW TEST_ONLY",
  massBasis: "product",
  taxStatus: "excluded",
  paymentTerms: "cash TEST_ONLY",
  lotMinimumKg: 1,
  lotMaximumKg: 10000,
};
const row = (
  id: string,
  v: number,
  change: Partial<CommercialObservation> = {},
): CommercialObservation => ({
  marketBasis: "physical",
  id,
  sourceId: id,
  publisherId: id,
  seriesId: "TEST_ONLY",
  sourceUrl: "https://example.test/price/" + id,
  verifiedBy: "TEST_ONLY",
  specificationConfirmed: true,
  spec: { ...spec },
  product: "metal",
  kind: "published_assessment",
  minimum: v,
  maximum: v,
  mean: v,
  currency: "USD",
  unit: "kg",
  observedOn: "2026-12-01",
  observedAt: "2026-12-01T08:00:00Z",
  publishedAt: "2026-12-01T08:01:00Z",
  receivedAt: "2026-12-01T08:02:00Z",
  validUntil: "2026-12-02T08:00:00Z",
  publicationIntervalHours: 24,
  representation: "original",
  ...change,
});
const rights = (
  id: string,
  change: Partial<PriceRights> = {},
): PriceRights => ({
  sourceId: id,
  publisherId: id,
  accessCost: "free",
  evidenceUrl: "https://example.test/rights",
  automatedCollection: true,
  privateDisplay: true,
  publicDisplay: false,
  derivedAssessments: true,
  validUntil: "2027-01-01",
  ...change,
});
const input = () => ({
  observedOn: "2026-12-01",
  permissions: [],
  observations: [],
  fx: [],
  monthly: [],
  context: [],
  coverage: [],
  benchmarks: [],
  inputRevision: "TEST_ONLY",
});
const prices = (n = 120): HistoricalPoint[] =>
  Array.from({ length: n }, (_, i) => ({
    id: "TEST_ONLY_" + i,
    period: new Date(Date.UTC(2015 + Math.floor(i / 12), i % 12, 1))
      .toISOString()
      .slice(0, 10),
    value: 100 + i + Math.sin(i) * 2,
    sourceUrl: "https://example.test/monthly",
  }));
describe("ALFA ME3 private safeguards and auditable arithmetic", () => {
  it("never obtains an experimental price from statistical or tender context alone; prepares all 13 products", () => {
    const r = runMarketEngine3(
      {
        ...input(),
        context: [{ kind: "tender_event", value: 100000 }],
        benchmarks: [{ metal_id: "tungsten", minimum: 180, maximum: 200 }],
      },
      now,
    );
    expect(r.metals).toHaveLength(13);
    expect(r.experimentalMetals).toBe(0);
    expect(r.validatedMetals).toBe(0);
    expect(r.publicPriceWrites).toBe(false);
    expect(r.metals.every((m) => m.experimentalPrice === null)).toBe(true);
  });
  it("uses a median with no guessed source-quality or time-decay coefficient", () => {
    const rs = [row("a", 100), row("b", 102), row("c", 104)],
      r = assessPrivateSeries(
        rs,
        rs.map((x) => rights(x.id)),
        [],
        "tungsten",
        now,
      ).series[0];
    expect(r.price).toBe(102);
    expect(r.minimum).toBe(100);
    expect(r.maximum).toBe(104);
    expect(r.uncertainty?.confidenceLevel).toBe(null);
    expect(r.uncertainty?.effectiveObservations).toBe(3);
  });
  it("deduplicates publishers, dates and specifications rather than manufacturing independence", () => {
    const rs = [
      row("a", 100),
      row("b", 102, { publisherId: "a" }),
      row("c", 104),
    ];
    const r = assessPrivateSeries(
      rs,
      [rights("a"), rights("b", { publisherId: "a" }), rights("c")],
      [],
      "tungsten",
      now,
    );
    expect(r.series[0].price).toBeNull();
    expect(r.series[0].independentObservations).toBe(2);
  });
  it("rejects unknown VAT, missing legal rights and ambiguous dated FX", () => {
    const r = assessPrivateSeries(
      [row("a", 100, { spec: { ...spec, taxStatus: "unknown" } })],
      [rights("a")],
      [],
      "tungsten",
      now,
    );
    expect(r.excluded[0].reason).toBe("verified_original_vat_required");
    expect(
      assessPrivateSeries(
        [row("a", 100)],
        [rights("a", { derivedAssessments: false })],
        [],
        "tungsten",
        now,
      ).series,
    ).toHaveLength(0);
  });
  it("computes a volume-weighted pure-metal price only from actual independent trades", () => {
    const rs = [row("a", 100), row("b", 102), row("c", 104)].map((r, i) => ({
      ...r,
      spec: { ...spec, metalId: "molybdenum" },
      kind: "verified_trade" as const,
      counterpartyVerified: true,
      tradeEvidenceUrl: "https://example.test/trades/" + r.id,
      lotKg: [10, 20, 30][i],
    }));
    const r = assessPrivateSeries(
      rs,
      rs.map((r) => rights(r.id)),
      [],
      "molybdenum",
      now,
    ).series[0];
    expect(r.price).toBeCloseTo((100 * 10 + 102 * 20 + 104 * 30) / 60);
    expect(r.estimator).toBe("confirmed_trade_vwap");
  });
  it("flags conflicting same-publisher quotations and outliers instead of silently adjusting them", () => {
    const rs = [row("a", 100), row("b", 100), row("c", 100), row("d", 300)];
    expect(
      assessPrivateSeries(
        rs,
        rs.map((r) => rights(r.id)),
        [],
        "tungsten",
        now,
      ).series[0].status,
    ).toBe("review_required");
  });
  it("rolls every historical forecast forward using only earlier months and never extrapolates gaps", () => {
    const a = prices(),
      r = backtestMonthly(a, "2026-12-01");
    expect(r.status).toBe("tested_monthly_benchmark");
    expect(r.holdoutMonths).toBe(24);
    expect(r.tests?.every((t) => t.trainingThrough < t.period)).toBe(true);
    const changed = a.map((p, i) =>
        i === a.length - 1 ? { ...p, value: p.value * 10 } : p,
      ),
      c = backtestMonthly(changed, "2026-12-01");
    expect(c.tests?.map((t) => t.predicted)).toEqual(
      r.tests?.map((t) => t.predicted),
    );
    expect(backtestMonthly(a.slice(0, 60), "2026-12-01").status).toBe(
      "insufficient_history",
    );
    expect(
      backtestMonthly(
        a.filter((_, i) => i !== 90),
        "2026-12-01",
      ).status,
    ).toBe("insufficient_history");
  });
  it("does not claim significance or create correlations from 12-month production samples", () => {
    const a = prices(),
      r = laggedRelationships(
        a,
        [
          {
            key: "TEST_ONLY_PRODUCTION",
            scope: "refined",
            points: a.slice(-12),
          },
        ],
        "2026-12-01",
      );
    expect(r[0].confirmed).toBe(false);
    expect(r[0].coefficient).toBeNull();
  });
  it("requires documented permission, exact date/specification and tax for any Argus comparison", () => {
    const rs = [row("a", 100), row("b", 102), row("c", 104)],
      series = assessPrivateSeries(
        rs,
        rs.map((r) => rights(r.id)),
        [],
        "tungsten",
        now,
      ).series;
    const b = {
      id: "TEST_ONLY",
      verification: "document_verified",
      privateUseAllowed: true,
      derivedComparisonAllowed: true,
      publisher: "Argus",
      currency: "USD",
      unit: "kg",
      observedOn: "2026-12-01",
      specification: spec,
      minimum: 100,
      maximum: 102,
      sourceUrl: "https://example.test/dated-benchmark",
      rightsEvidenceUrl: "https://example.test/permission",
    };
    expect(compareBenchmarks(series, [b]).deviationPct).toBeCloseTo(
      (102 / 101 - 1) * 100,
    );
    expect(
      compareBenchmarks(series, [{ ...b, observedOn: "2026-11-05" }]).matched,
    ).toBe(0);
    expect(
      compareBenchmarks(series, [{ ...b, privateUseAllowed: false }]).matched,
    ).toBe(0);
    expect(
      compareBenchmarks(series, [
        { ...b, specification: { ...spec, massBasis: "contained_w" } },
      ]).matched,
    ).toBe(0);
  });
});
describe("real Prozorro contract and disclosure scope", () => {
  const raw = JSON.parse(
      readFileSync("tests/fixtures/market3/prozorro-copper.json", "utf8"),
    ),
    rs = parseProzorro(raw, Date.parse("2026-12-02T14:00:00Z"));
  it("retains the real budget 375000 UAH and award/contract 344750 UAH without VAT", () => {
    expect(rs).toHaveLength(3);
    expect(rs.map((r) => r.value)).toEqual([375000, 344750, 344750]);
    expect(
      rs.every(
        (r) => r.currency === "UAH" && r.specification.taxStatus === "excluded",
      ),
    ).toBe(true);
  });
  it("does not inherit the 500 kg tender quantity into award or contract price", () => {
    expect(rs[0].quantityKg).toBe(500);
    expect(
      rs.slice(1).every((r) => r.quantity === null && r.unitPrice === null),
    ).toBe(true);
    expect(
      rs.every(
        (r) => r.isPriceInput === false && r.deliveryConfirmed === false,
      ),
    ).toBe(true);
  });
  it("classifies item descriptions rather than the multi-metal CPV heading", () => {
    expect(rs.every((r) => r.metalIds.join(",") === "copper")).toBe(true);
    expect(
      prozorroMaterial("Олово (II) хлористе, лабораторний реактив"),
    ).toEqual([]);
    expect(prozorroMaterial("Феромолібден FeMo60")).toEqual([
      "ferromolybdenum",
    ]);
  });
});

it("keeps certified alloy mass, contained metal mass and already-contained price bases separate", () => {
  for (const [metalId, element] of [
    ["ferromolybdenum", "Mo"],
    ["ferrotungsten", "W"],
  ] as const) {
    const rows = [0.6, 0.65, 0.7].map((fraction, i) => ({
      ...row(String(i), fraction * 100),
      spec: { ...spec, metalId, grade: "TEST_ONLY_ALLOY_60_70" },
      product: "ferroalloy" as const,
      kind: "verified_trade" as const,
      counterpartyVerified: true,
      tradeEvidenceUrl: "https://example.test/TEST_ONLY_TRADE/" + i,
      lotKg: 10 * (i + 1),
      quantityMassBasis: "product",
      certifiedContent: {
        element,
        fraction,
        evidenceUrl: "https://example.test/TEST_ONLY_ASSAY/" + i,
      },
    }));
    const grants = rows.map((r) => rights(r.id));
    const result = assessPrivateSeries(rows, grants, [], metalId, now)
      .series[0];
    expect(result.status, result.reason).toBe("experimental_assessment");
    expect(result.price).toBeCloseTo(100);
    expect(result.spec.massBasis).toBe(
      element === "Mo" ? "contained_mo" : "contained_w",
    );
    expect(
      assessPrivateSeries(
        rows.map((r) => ({ ...r, quantityMassBasis: undefined })),
        grants,
        [],
        metalId,
        now,
      ).series[0].price,
    ).toBeNull();
    expect(
      assessPrivateSeries(
        rows.map((r) => ({ ...r, certifiedContent: undefined })),
        grants,
        [],
        metalId,
        now,
      ).series,
    ).toHaveLength(0);
  }
});

it("matches 96 held-out historical results to the real 716-point source fixture without treating them as current commercial prices", () => {
  const monthly = JSON.parse(
    readFileSync("tests/fixtures/market3/world-bank-history.json", "utf8"),
  );
  const report = runMarketEngine3(
    { ...input(), monthly },
    Date.parse("2026-12-02T13:00:00Z"),
  );
  const tested = report.metals.filter(
    (m) => m.history.status === "tested_monthly_benchmark",
  );
  expect(monthly).toHaveLength(716);
  expect(tested).toHaveLength(4);
  expect(tested.reduce((n, m) => n + (m.history.tests?.length ?? 0), 0)).toBe(
    96,
  );
  expect(
    tested.find((m) => m.metalId === "copper")?.history.mapePct,
  ).toBeCloseTo(3.3201177683, 8);
  expect(
    tested.every((m) =>
      m.history.tests?.every((t) => {
        const source = monthly.find((r: { id: string }) => r.id === t.sourceId);
        return (
          source &&
          t.actual === source.price / 1000 &&
          source.source_url === t.sourceUrl
        );
      }),
    ),
  ).toBe(true);
  expect(report.experimentalMetals).toBe(0);
});
