import { describe, expect, it } from "vitest";
import {
  assessCommercialSources,
  prepareCommercialPrice,
  type CommercialObservation,
  type CommercialSpec,
  type DatedFx,
  type PriceRights,
} from "../../shared/commercialPrices";

// TEST_ONLY: invented arithmetic fixtures. Never imported by collectors or inserted into Supabase.
const now = Date.parse("2026-12-01T12:00:00Z");
const options = { now, audience: "private" as const };
const spec: CommercialSpec = {
  metalId: "tungsten",
  grade: "TEST_ONLY_W_GRADE",
  form: "bar",
  region: "Азия",
  country: "TEST_ONLY_COUNTRY",
  delivery: "TEST_ONLY_EXW",
  massBasis: "product",
  taxStatus: "excluded",
  paymentTerms: "TEST_ONLY_CASH",
  lotMinimumKg: 1000,
  lotMaximumKg: 5000,
};
const row = (
  id = "a",
  changes: Partial<CommercialObservation> = {},
): CommercialObservation => ({
  marketBasis: "physical",
  id,
  sourceId: id,
  publisherId: id,
  seriesId: "TEST_ONLY_SERIES",
  sourceUrl: `https://example.test/price/${id}`,
  verifiedBy: "TEST_ONLY_REVIEWER",
  specificationConfirmed: true,
  spec: { ...spec },
  product: "metal",
  kind: "published_assessment",
  minimum: 148,
  maximum: 152,
  mean: 150,
  currency: "USD",
  unit: "kg",
  observedOn: "2026-12-01",
  observedAt: "2026-12-01T08:00:00Z",
  publishedAt: "2026-12-01T08:05:00Z",
  receivedAt: "2026-12-01T08:10:00Z",
  validUntil: "2026-12-02T08:00:00Z",
  publicationIntervalHours: 24,
  representation: "original",
  ...changes,
});
const grant = (id = "a", changes: Partial<PriceRights> = {}): PriceRights => ({
  accessCost: "free",
  sourceId: id,
  publisherId: id,
  evidenceUrl: "https://example.test/TEST_ONLY_PERMISSION",
  automatedCollection: true,
  privateDisplay: true,
  publicDisplay: false,
  derivedAssessments: true,
  validUntil: "2027-01-01T00:00:00Z",
  ...changes,
});
const fx: DatedFx = {
  date: "2026-12-01",
  from: "CNY",
  to: "USD",
  rate: 0.125,
  sourceUrl: "https://example.test/TEST_ONLY_FX",
};
const assess = (
  rows = [row("a"), row("b"), row("c")],
  rights = [grant("a"), grant("b"), grant("c")],
) =>
  assessCommercialSources(rows, rights, spec, {
    ...options,
    observedOn: "2026-12-01",
  });

describe("commercial quotation preparation", () => {
  it.each(["paid", "unknown", undefined] as const)(
    "zero budget rejects %s access even with other permissions",
    (cost) => {
      expect(() =>
        prepareCommercialPrice(
          row(),
          { ...grant(), accessCost: cost } as PriceRights,
          options,
        ),
      ).toThrow("free_source_required");
    },
  );
  it.each([
    { automatedCollection: false },
    { privateDisplay: false },
    { validUntil: "2026-12-01T11:59:59Z" },
    { sourceId: "other" },
    { publisherId: "forged-independent-publisher" },
    { evidenceUrl: "http://example.test/rights" },
  ])("rejects missing or mismatched permissions: %o", (changes) => {
    expect(() =>
      prepareCommercialPrice(row(), grant("a", changes), options),
    ).toThrow("price_permission_missing");
  });
  it("does not extend private-display permission to the public site", () => {
    expect(() =>
      prepareCommercialPrice(row(), grant(), { now, audience: "public" }),
    ).toThrow("price_permission_missing");
    expect(
      prepareCommercialPrice(row(), grant("a", { publicDisplay: true }), {
        now,
        audience: "public",
      }).mean,
    ).toBe(150);
  });
  it.each([
    { kind: "monthly_statistic" as const },
    { kind: "supplier_indication" as const },
    { product: "oxide" as const },
    { product: "scrap" as const },
    { product: "concentrate" as const },
    { specificationConfirmed: false },
    { unit: "unknown" as "kg" },
    { spec: { ...spec, taxStatus: "ex-VAT-maybe" as "excluded" } },
  ])("rejects ineligible source records: %o", (changes) => {
    expect(() =>
      prepareCommercialPrice(row("a", changes), grant(), options),
    ).toThrow();
  });
  it("uses observation freshness, not a crawler's new download timestamp", () => {
    const old = row("a", {
      observedOn: "2026-11-05",
      observedAt: "2026-11-05T08:00:00Z",
      publishedAt: "2026-11-05T08:05:00Z",
      receivedAt: "2026-12-01T11:59:00Z",
    });
    expect(() => prepareCommercialPrice(old, grant(), options)).toThrow(
      "stale_or_invalid_commercial_date",
    );
    expect(() =>
      prepareCommercialPrice(
        row("a", { validUntil: "2026-12-01T11:00:00Z" }),
        grant(),
        options,
      ),
    ).toThrow();
  });
  it("distinguishes a still-effective monthly commercial assessment from monthly statistics", () => {
    const monthly = row("a", {
      observedOn: "2026-11-05",
      observedAt: "2026-11-05T08:00:00Z",
      publishedAt: "2026-11-05T08:05:00Z",
      receivedAt: "2026-12-01T11:00:00Z",
      validUntil: "2026-12-05T08:00:00Z",
      publicationIntervalHours: 30 * 24,
      scheduleEvidenceUrl:
        "https://example.test/TEST_ONLY_PUBLICATION_CALENDAR",
    });
    expect(prepareCommercialPrice(monthly, grant(), options).observedOn).toBe(
      "2026-11-05",
    );
    expect(() =>
      prepareCommercialPrice(
        { ...monthly, scheduleEvidenceUrl: undefined },
        grant(),
        options,
      ),
    ).toThrow("stale_or_invalid_commercial_date");
    expect(() =>
      prepareCommercialPrice(
        { ...monthly, kind: "monthly_statistic" },
        grant(),
        options,
      ),
    ).toThrow();
  });
  it("rejects impossible dates, future observations and publication before observation", () => {
    for (const changes of [
      { observedOn: "2026-02-30" },
      {
        observedAt: "2026-12-01T13:00:00Z",
        publishedAt: "2026-12-01T13:05:00Z",
      },
      { publishedAt: "2026-12-01T07:00:00Z" },
      {
        publishedAt: "2026-12-01T12:03:00Z",
        receivedAt: "2026-12-01T12:04:00Z",
      },
      { receivedAt: "2026-12-01T07:00:00Z" },
    ])
      expect(() =>
        prepareCommercialPrice(row("a", changes), grant(), options),
      ).toThrow();
  });
  it("preserves the source's local quotation date across UTC midnight", () => {
    const r = row("a", {
      observedAt: "2026-12-01T01:00:00+08:00",
      publishedAt: "2026-12-01T01:05:00+08:00",
      validUntil: "2026-12-02T01:00:00+08:00",
    });
    expect(prepareCommercialPrice(r, grant(), options).observedOn).toBe(
      "2026-12-01",
    );
  });
  it("keeps missing price ranges missing rather than inventing low/high", () => {
    const prepared = prepareCommercialPrice(
      row("a", { minimum: null, maximum: null }),
      grant(),
      options,
    );
    expect(prepared).toMatchObject({ minimum: null, maximum: null, mean: 150 });
    expect(
      prepareCommercialPrice(row("a", { mean: null }), grant(), options)
        .transformations,
    ).toContain("published_range_midpoint");
  });
  it.each([
    { minimum: 155, maximum: 152 },
    { minimum: null },
    { mean: Infinity },
    { mean: 153 },
    { mean: -1 },
    { minimum: null, maximum: null, mean: null },
  ])("rejects contradictory ranges: %o", (changes) => {
    expect(() =>
      prepareCommercialPrice(row("a", changes), grant(), options),
    ).toThrow("invalid_commercial_range");
  });
  it("uses dated, sourced FX and exact tonne conversion", () => {
    const input = row("a", {
      minimum: 1184000,
      maximum: 1216000,
      mean: 1200000,
      currency: "CNY",
      unit: "ton",
    });
    expect(
      prepareCommercialPrice(input, grant(), { ...options, fx }),
    ).toMatchObject({ minimum: 148, maximum: 152, mean: 150 });
    for (const badFx of [
      undefined,
      { ...fx, date: "2026-11-30" },
      { ...fx, rate: 0 },
      { ...fx, from: "EUR" as const },
    ])
      expect(() =>
        prepareCommercialPrice(input, grant(), { ...options, fx: badFx }),
      ).toThrow("dated_fx_required");
  });
  it("distinguishes avoirdupois lb from troy ounce", () => {
    for (const [unit, mass] of [
      ["lb", 0.45359237],
      ["ozt", 0.0311034768],
    ] as const) {
      const prepared = prepareCommercialPrice(
        row("a", { unit, minimum: null, maximum: null, mean: 150 * mass }),
        grant(),
        options,
      );
      expect(prepared.mean).toBeCloseTo(150, 10);
    }
  });
  it("removes VAT only from a documented original gross price", () => {
    const input = row("a", {
      minimum: null,
      maximum: null,
      mean: 169.5,
      spec: { ...spec, taxStatus: "included" },
      vatRate: 0.13,
      vatEvidenceUrl: "https://example.test/TEST_ONLY_VAT",
    });
    const prepared = prepareCommercialPrice(input, grant(), {
      ...options,
      excludeVat: true,
    });
    expect(prepared.mean).toBeCloseTo(150);
    expect(prepared.spec.taxStatus).toBe("excluded");
    for (const changes of [
      { vatEvidenceUrl: undefined },
      { spec: { ...spec, taxStatus: "unknown" as const } },
      { representation: "publisher_export_conversion" as const },
    ])
      expect(() =>
        prepareCommercialPrice({ ...input, ...changes }, grant(), {
          ...options,
          excludeVat: true,
        }),
      ).toThrow("verified_original_vat_required");
    expect(
      prepareCommercialPrice(row(), grant(), { ...options, excludeVat: true })
        .mean,
    ).toBe(150);
  });
  it("keeps FeW contained W separate and requires an exact certified assay for conversion", () => {
    const input = row("a", {
      product: "ferroalloy",
      spec: {
        ...spec,
        metalId: "ferrotungsten",
        grade: "TEST_ONLY_W_MIN_75",
        massBasis: "contained_w",
      },
    });
    expect(prepareCommercialPrice(input, grant(), options).spec.massBasis).toBe(
      "contained_w",
    );
    expect(() =>
      prepareCommercialPrice(input, grant(), {
        ...options,
        massBasis: "product",
      }),
    ).toThrow("exact_certified_assay_required");
    const certified = {
      ...input,
      certifiedContent: {
        element: "W" as const,
        fraction: 0.76,
        evidenceUrl: "https://example.test/TEST_ONLY_ASSAY",
      },
    };
    expect(
      prepareCommercialPrice(certified, grant(), {
        ...options,
        massBasis: "product",
      }).mean,
    ).toBeCloseTo(114);
    expect(() =>
      prepareCommercialPrice(certified, grant(), {
        ...options,
        massBasis: "contained_mo",
      }),
    ).toThrow();
  });
  it("does not infer FeMo exact assay from a 60–65% grade description", () => {
    const input = row("a", {
      product: "ferroalloy",
      spec: {
        ...spec,
        metalId: "ferromolybdenum",
        grade: "TEST_ONLY_MO_60_65",
      },
    });
    expect(() =>
      prepareCommercialPrice(input, grant(), {
        ...options,
        massBasis: "contained_mo",
      }),
    ).toThrow("exact_certified_assay_required");
  });
  it("never deducts VAT or divides assay again from an already-net contained-Mo quote", () => {
    const input = row("a", {
      product: "ferroalloy",
      spec: {
        ...spec,
        metalId: "ferromolybdenum",
        massBasis: "contained_mo",
      },
      certifiedContent: {
        element: "Mo",
        fraction: 0.6,
        evidenceUrl: "https://example.test/TEST_ONLY_ASSAY",
      },
      vatRate: 0.13,
      vatEvidenceUrl: "https://example.test/TEST_ONLY_VAT",
    });
    const prepared = prepareCommercialPrice(input, grant(), {
      ...options,
      excludeVat: true,
      massBasis: "contained_mo",
    });
    expect(prepared.mean).toBe(150);
    expect(prepared.minimum).toBe(148);
    expect(prepared.maximum).toBe(152);
    expect(prepared.spec.massBasis).toBe("contained_mo");
    expect(prepared.spec.taxStatus).toBe("excluded");
  });
  it("requires documented bilateral verification and a compatible lot for a trade", () => {
    const input = row("a", { kind: "verified_trade", lotKg: 2000 });
    expect(() => prepareCommercialPrice(input, grant(), options)).toThrow(
      "unverified_trade",
    );
    expect(
      prepareCommercialPrice(
        {
          ...input,
          counterpartyVerified: true,
          tradeEvidenceUrl: "https://example.test/TEST_ONLY_TRADE",
        },
        grant(),
        options,
      ).mean,
    ).toBe(150);
  });
  it("rejects expired or incomplete firm offers", () => {
    expect(() =>
      prepareCommercialPrice(
        row("a", { kind: "firm_offer" }),
        grant(),
        options,
      ),
    ).toThrow("unverified_firm_terms");
    expect(() =>
      prepareCommercialPrice(
        row("a", {
          kind: "firm_offer",
          lotKg: 2000,
          firmUntil: "2026-12-01T11:00:00Z",
        }),
        grant(),
        options,
      ),
    ).toThrow("unverified_firm_terms");
  });
});

describe("ALFA-MA-2 experimental assessment", () => {
  it("requires three independently permitted comparable sources", () => {
    expect(assess([], []).status).toBe("insufficient_evidence");
    expect(assess([row("a"), row("b")]).status).toBe("insufficient_evidence");
    expect(
      assess(undefined, [
        grant("a"),
        grant("b"),
        grant("c", { derivedAssessments: false }),
      ]).price,
    ).toBeNull();
  });
  it("does not treat mirrored views or forged publisher IDs as independent", () => {
    const copies = ["a", "b", "c"].map((id) =>
      row(id, { publisherId: "same" }),
    );
    const rights = ["a", "b", "c"].map((id) =>
      grant(id, { publisherId: "same" }),
    );
    expect(assess(copies, rights).independentSources).toBe(1);
    expect(assess([row("a"), row("b"), row("c")], rights).price).toBeNull();
  });
  it.each([
    "grade",
    "form",
    "region",
    "country",
    "delivery",
    "paymentTerms",
  ] as const)("keeps %s distinct", (field) => {
    const input = [
      row("a"),
      row("b"),
      row("c", { spec: { ...spec, [field]: "different" } }),
    ];
    expect(assess(input).price).toBeNull();
  });
  it("refuses an assessment with unknown payment, lot size or tax", () => {
    for (const changes of [
      { paymentTerms: null },
      { lotMinimumKg: null },
      { taxStatus: "unknown" as const },
    ])
      expect(() =>
        assessCommercialSources(
          [],
          [],
          { ...spec, ...changes },
          { ...options, observedOn: "2026-12-01" },
        ),
      ).toThrow("incomplete_assessment_specification");
  });
  it("selects the newest source observation independently of input order or crawl time", () => {
    const old = row("a-old", {
      sourceId: "a",
      publisherId: "a",
      mean: 149,
      observedAt: "2026-12-01T07:00:00Z",
      publishedAt: "2026-12-01T07:05:00Z",
      receivedAt: "2026-12-01T11:59:00Z",
      validUntil: "2026-12-02T07:00:00Z",
    });
    const input = [old, row("a"), row("b"), row("c")];
    expect(assess(input).price).toBe(150);
    expect(assess([...input].reverse()).price).toBe(150);
    expect(assess(input).excluded).toContainEqual({
      id: "a-old",
      reason: "same_upstream_publisher",
    });
  });
  it("requires review of conflicting views at the same actual observation instant", () => {
    const conflict = row("a-view", {
      sourceId: "a",
      publisherId: "a",
      mean: 151,
      observedAt: "2026-12-01T16:00:00+08:00",
    });
    expect(assess([row("a"), conflict, row("b"), row("c")]).status).toBe(
      "review_required",
    );
  });
  it("weights actual quotation age, with no Argus anchor or download-time boost", () => {
    const older = row("a", {
      mean: 148,
      observedAt: "2026-12-01T00:00:00Z",
      validUntil: "2026-12-02T00:00:00Z",
    });
    const input = [older, row("b", { mean: 152 }), row("c", { mean: 152 })];
    const expected =
      (148 / 1.5 + (2 * 152) / (1 + 4 / 24)) / (1 / 1.5 + 2 / (1 + 4 / 24));
    expect(assess(input).price).toBeCloseTo(expected, 10);
    expect(
      assess([
        { ...older, receivedAt: "2026-12-01T11:59:00Z" },
        ...input.slice(1),
      ]).price,
    ).toBeCloseTo(expected, 10);
  });
  it("sends outliers and wide dispersion to review instead of tuning the mean", () => {
    const extreme = row("c", { minimum: 1000, maximum: 1100, mean: 1050 });
    expect(assess([row("a"), row("b"), extreme]).status).toBe(
      "review_required",
    );
  });
  it("keeps one-sided bids and crossed bid/offer markets under review", () => {
    const firm = { lotKg: 2000, firmUntil: "2026-12-01T20:00:00Z" };
    expect(
      assess([row("a", { ...firm, kind: "firm_bid" }), row("b"), row("c")])
        .status,
    ).toBe("review_required");
    expect(
      assess([
        row("a", { ...firm, kind: "firm_bid", mean: 152 }),
        row("b", { ...firm, kind: "firm_offer", mean: 148 }),
        row("c"),
      ]).status,
    ).toBe("review_required");
    expect(
      assess([
        row("a", {
          ...firm,
          kind: "firm_bid",
          minimum: 140,
          maximum: 155,
          mean: 145,
        }),
        row("b", {
          ...firm,
          kind: "firm_offer",
          minimum: 140,
          maximum: 155,
          mean: 146,
        }),
        row("c"),
      ]),
    ).toMatchObject({
      status: "review_required",
      reason: "assessment_outside_firm_market",
      price: null,
    });
  });
  it("reports only observed envelopes and explicitly unestablished benchmark accuracy", () => {
    expect(assess()).toMatchObject({
      status: "calculated_assessment",
      price: 150,
      minimum: 148,
      maximum: 152,
      independentSources: 3,
      accuracyAgainstArgus: "not_established",
    });
    const result = assess([
      row("a", { minimum: null, maximum: null }),
      row("b"),
      row("c"),
    ]);
    expect(result.minimum).toBeNull();
    expect(result.maximum).toBeNull();
    const report = assess();
    expect(report.inputs?.[0]).toMatchObject({
      original: { mean: 150, unit: "kg" },
      normalized: { mean: 150, unit: "kg" },
      transformations: ["mass_unit_to_kg"],
    });
  });
});
