import { describe, expect, it } from "vitest";
import {
  evaluateMarketModels,
  marketContextFor,
} from "../../shared/marketEngineModels";
import { parseCftcCopper, parseGoldHg } from "../../shared/freeMarketSignals";
import type {
  CommercialObservation,
  PriceRights,
} from "../../shared/commercialPrices";
import {
  parseEnginePrices,
  selectPrimaryPrices,
} from "../services/displayedPrices";

// TEST_ONLY arithmetic fixtures. Never imported into production or offered as market evidence.
const now = Date.parse("2026-12-02T10:00:00Z");
const ids = ["a", "b", "c"];
const rights: PriceRights[] = ids.map((id) => ({
  sourceId: id,
  publisherId: id,
  accessCost: "free",
  automatedCollection: true,
  privateDisplay: true,
  publicDisplay: false,
  derivedAssessments: true,
  evidenceUrl: "https://example.test/TEST_ONLY_RIGHTS",
  validUntil: "2027-01-01T00:00:00Z",
}));
function rows(): CommercialObservation[] {
  return ids.map((id, i) => ({
    id,
    sourceId: id,
    publisherId: id,
    seriesId: "TEST_ONLY",
    marketBasis: "physical",
    sourceUrl: `https://example.test/${id}`,
    verifiedBy: "TEST_ONLY",
    specificationConfirmed: true,
    spec: {
      metalId: "copper",
      grade: "TEST_ONLY_CATHODE",
      form: "cathode",
      region: "Азия",
      country: "TEST_ONLY",
      delivery: "TEST_ONLY_EXW",
      massBasis: "product",
      taxStatus: "excluded",
      paymentTerms: "TEST_ONLY_CASH",
      lotMinimumKg: 500,
      lotMaximumKg: 5000,
    },
    product: "metal",
    kind: "verified_trade",
    minimum: null,
    maximum: null,
    mean: [9, 10, 11][i],
    currency: "USD",
    unit: "kg",
    observedOn: "2026-12-02",
    observedAt: "2026-12-02T08:00:00Z",
    publishedAt: "2026-12-02T08:01:00Z",
    receivedAt: "2026-12-02T08:02:00Z",
    validUntil: "2026-12-03T08:00:00Z",
    publicationIntervalHours: 24,
    representation: "original",
    lotKg: [1000, 1500, 2000][i],
    counterpartyVerified: true,
    tradeEvidenceUrl: `https://example.test/trades/${id}`,
  }));
}
const evaluate = (observations = rows(), context = {}) =>
  evaluateMarketModels({ permissions: rights, observations, context }, now);
const copper = (report = evaluate()) =>
  report.metals.find((m) => m.metalId === "copper")!;

describe("ALFA-MA-2 production models", () => {
  it("calculates transaction VWAP with a reproducible volume trace and observed range", () => {
    const report = evaluate(),
      a = copper(report).assessments[0];
    expect(report.metals).toHaveLength(13);
    expect(report.calculatedMetalCount).toBe(1);
    expect(a.calculation).toBe("verified_transaction_vwap");
    expect(a.price).toBeCloseTo((9 * 1000 + 10 * 1500 + 11 * 2000) / 4500, 12);
    expect(a.minimum).toBe(9);
    expect(a.maximum).toBe(11);
    expect(a.rangeMethod).toBe("observed_transaction_envelope");
    expect(a.inputs.map((i) => i.weight)).toEqual([
      1000 / 4500,
      1500 / 4500,
      2000 / 4500,
    ]);
    expect(a.transactionVolume.map((v) => v.basisKg)).toEqual([
      1000, 1500, 2000,
    ]);
    expect(a.uncertainty.sampleStdUsdKg).toBe(1);
    expect(report.accuracyAgainstArgus).toBe("not_established");
    expect(report.priceGoalComplete).toBe(false);
  });
  it("keeps units of contained W and physical alloy volume distinct using certified assays", () => {
    const input: CommercialObservation[] = rows().map((r, i) => ({
      ...r,
      product: "ferroalloy" as const,
      spec: {
        ...r.spec,
        metalId: "ferrotungsten",
        massBasis: "contained_w" as const,
      },
      certifiedContent: {
        element: "W" as const,
        fraction: [0.74, 0.75, 0.76][i],
        evidenceUrl: "https://example.test/TEST_ONLY_ASSAY",
      },
    }));
    const report = evaluate(input),
      a = report.metals.find((m) => m.metalId === "ferrotungsten")!
        .assessments[0];
    expect(a.price).toBeCloseTo(
      (9 * 740 + 10 * 1125 + 11 * 1520) / (740 + 1125 + 1520),
      12,
    );
    expect(a.transactionVolume[0]).toEqual({
      id: "a",
      productKg: 1000,
      basisKg: 740,
    });
    expect(a.spec.massBasis).toBe("contained_w");
    delete input[0].certifiedContent;
    expect(evaluate(input).calculatedMetalCount).toBe(0);
  });
  it.each(["futures", "statistical"] as const)(
    "never promotes three %s observations into physical prices",
    (marketBasis) => {
      const report = evaluate(rows().map((r) => ({ ...r, marketBasis })));
      expect(report.calculatedMetalCount).toBe(0);
      expect(copper(report).diagnostics[0]).toMatchObject({
        status: "insufficient_evidence",
      });
    },
  );
  it("rejects one contributor dominating volume rather than reporting false consensus", () => {
    const input = rows();
    input[0].lotKg = 5000;
    expect(copper(evaluate(input)).diagnostics[0]).toMatchObject({
      reason: "trade_volume_concentration_review",
    });
  });
  it("does not mix different delivery terms or grades to reach three sources", () => {
    const input = rows();
    input[1].spec.delivery = "TEST_ONLY_FOB";
    expect(evaluate(input).calculatedMetalCount).toBe(0);
    input[1].spec = { ...input[0].spec, grade: "TEST_ONLY_OTHER" };
    expect(evaluate(input).calculatedMetalCount).toBe(0);
  });
  it("uses dated FX and retains the actual exchange-rate source", () => {
    const input = rows().map((r) => ({
      ...r,
      currency: "CNY" as const,
      mean: r.mean! * 8,
    }));
    const context = {
      fx: [
        {
          base_currency: "CNY",
          quote_currency: "USD",
          rate: 0.125,
          rate_date: "2026-12-02T00:00:00+00:00",
          source_url: "https://example.test/TEST_ONLY_FX",
        },
      ],
    };
    const a = copper(evaluate(input, context)).assessments[0];
    expect(a.price).toBeCloseTo(copper().assessments[0].price, 12);
    expect(a.inputs[0].fx?.sourceUrl).toBe("https://example.test/TEST_ONLY_FX");
    expect(
      evaluate(input, { fx: [{ ...context.fx[0], rate_date: "2026-12-01" }] })
        .calculatedMetalCount,
    ).toBe(0);
  });
  it("keeps trade statistics, monthly revisions and futures signals strictly outside commercial calculations", () => {
    const context = {
      monthly: [
        {
          metal_id: "copper",
          source_id: "wb",
          specification: "TEST_ONLY",
          currency: "USD",
          unit: "ton",
          region: "world",
          period_start: "2026-11-01",
          price: 10000,
          retrieved_at: "2026-11-02",
        },
        {
          metal_id: "copper",
          source_id: "wb",
          specification: "TEST_ONLY",
          currency: "USD",
          unit: "ton",
          region: "world",
          period_start: "2026-11-01",
          price: 11000,
          retrieved_at: "2026-11-03",
        },
        {
          metal_id: "copper",
          source_id: "wb",
          specification: "TEST_ONLY",
          currency: "USD",
          unit: "ton",
          region: "world",
          period_start: "2026-10-01",
          price: 10000,
          retrieved_at: "2026-11-01",
        },
      ],
      trade: [
        {
          metal_id: "copper",
          source_id: "un",
          metric: "export_value",
          country_code: "A",
          commodity_code: "TEST_ONLY_HS",
          unit: "USD",
          period_year: 2025,
          value: 120,
        },
        {
          metal_id: "copper",
          source_id: "un",
          metric: "export_value",
          country_code: "A",
          commodity_code: "TEST_ONLY_HS",
          unit: "USD",
          period_year: 2024,
          value: 100,
        },
        {
          metal_id: "copper",
          source_id: "un",
          metric: "import_value",
          country_code: "A",
          commodity_code: "TEST_ONLY_HS",
          unit: "USD",
          period_year: 2025,
          value: 9999,
        },
      ],
      signals: [{ metal_id: "copper", value: 293181, unit: "contracts" }],
    };
    const c = marketContextFor("copper", context);
    expect(c.monthly[0]).toMatchObject({
      latest: 11000,
      previous: 10000,
      observations: 2,
      mean: 10500,
      priceInput: false,
    });
    expect(c.monthly[0].changePct).toBeCloseTo(10);
    expect(c.trade).toHaveLength(2);
    expect(
      c.trade.find((r) => r.type === "export_value")?.changePct,
    ).toBeCloseTo(20);
    const r = evaluate([], context);
    expect(r.calculatedMetalCount).toBe(0);
    expect(copper(r).context.signals).toHaveLength(1);
  });
});

describe("free feeds preserve meaning and reject malformed observations", () => {
  const cftc = {
    cftc_contract_market_code: "085692",
    market_and_exchange_names: "COPPER- #1 - COMMODITY EXCHANGE INC.",
    report_date_as_yyyy_mm_dd: "2026-11-24T00:00:00.000",
    open_interest_all: "293181",
    m_money_positions_long_all: "47460",
    m_money_positions_short_all: "23879",
  };
  it("reads actual CFTC field names as positions in contracts, never price or physical purchases", () => {
    expect(parseCftcCopper([cftc], now)[0]).toMatchObject({
      value: 293181,
      unit: "contracts",
      details: {
        managedMoneyNet: 23581,
        commercialPrice: false,
        physicalPurchases: false,
      },
    });
  });
  it.each([
    { open_interest_all: null },
    { m_money_positions_short_all: "" },
    { m_money_positions_long_all: "999999" },
    { report_date_as_yyyy_mm_dd: "2026-11-31" },
    { report_date_as_yyyy_mm_dd: "2026-12-03" },
    { cftc_contract_market_code: "wrong" },
  ])("rejects CFTC invalid input %o", (patch) =>
    expect(() => parseCftcCopper([{ ...cftc, ...patch }], now)).toThrow(),
  );
  it("keeps Gold HG native units unconfirmed and its retrieval timestamp distinct from a trade", () => {
    const [r] = parseGoldHg(
      {
        symbol: "HG",
        currency: "USD",
        price: 5.608821,
        updatedAt: "2026-12-02T09:10:17Z",
      },
      now,
    );
    expect(r).toMatchObject({
      unit: "USD/native_unit_unconfirmed",
      observed_at: null,
      details: { commercialPrice: false },
    });
    expect(() =>
      parseGoldHg(
        {
          symbol: "HG",
          currency: "USD",
          price: 0,
          updatedAt: "2026-12-02T09:10:17Z",
        },
        now,
      ),
    ).toThrow();
  });
});

describe("only current reproducible assessments appear alongside preserved prices", () => {
  it("displays USD/kg net VAT and source links with explicit calculated status", () => {
    const prices = parseEnginePrices(evaluate(), now);
    expect(prices).toHaveLength(1);
    expect(prices[0]).toMatchObject({
      category: "assessment",
      massBasis: "metal",
      taxStatus: "excluded",
      stale: false,
    });
    expect(prices[0].assessmentSources).toHaveLength(3);
    expect(
      selectPrimaryPrices([
        ...prices,
        { ...prices[0], category: "owner_reference", pricePerKg: 5 },
      ])[0].category,
    ).toBe("assessment");
  });
  it.each(["expired", "old_report", "unknown_tax", "mirror", "nan_date"])(
    "does not display %s calculated prices",
    (bad) => {
      const report = evaluate(),
        a = copper(report).assessments[0];
      if (bad === "expired") a.validUntil = "2026-12-02T09:00:00Z";
      if (bad === "old_report") report.generatedAt = "2026-12-01T09:00:00Z";
      if (bad === "unknown_tax") a.spec.taxStatus = "unknown";
      if (bad === "mirror") a.inputs[1].publisherId = a.inputs[0].publisherId;
      if (bad === "nan_date") a.validUntil = "invalid";
      expect(parseEnginePrices(report, now)).toEqual([]);
    },
  );
});
