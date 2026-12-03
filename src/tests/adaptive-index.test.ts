import { actualAdaptiveInput } from "../../tests/helpers/adaptive-input";
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  aggregateAnchors,
  preliminaryAnchor,
  type PriceAnchor,
  selectTimeModel,
} from "../../shared/adaptiveIndex";
import { runMarketEngine4 } from "../../shared/marketEngine4";
import { parseContract } from "../../shared/prozorroContracts";
import { eurostatRequest, parseEurostat } from "../../shared/dataCenter";
import { evaluateMarketFactors } from "../../shared/marketFactors";
const json = (name: string) =>
  JSON.parse(readFileSync(`tests/fixtures/${name}`, "utf8"));
const now = Date.parse("2026-12-02T17:40:00Z");
const anchor = (publisher: string, price: number): PriceAnchor => ({
  metalId: "tungsten",
  profile: "TEST_ONLY_SAME_SPEC",
  specification: "TEST_ONLY",
  sourceId: publisher,
  publisher,
  sourceUrl: "https://example.test/TEST_ONLY",
  id: publisher,
  date: "2026-12-01",
  price,
  minimum: null,
  maximum: null,
  taxStatus: "excluded",
  massBasis: "product",
  region: "TEST_ONLY",
  kind: "commercial_offer",
});
describe("adaptive private valuations without a three-trade admission gate", () => {
  it("keeps seven source-backed wholesale/reference estimates and preserves excluded product costs separately", () => {
    const r = runMarketEngine4(actualAdaptiveInput(), now);
    expect(r.experimentalMetals).toBe(7);
    expect(r.analyticalMetals).toBe(2);
    expect(r.preliminaryMetals).toBe(5);
    expect(r.validatedMetals).toBe(0);
    const metal = (id: string) => r.metals.find((m) => m.metalId === id)!;
    expect(metal("niobium").usdKg).toBeNull();
    expect(metal("niobium").productCost!.price).toBeCloseTo(
      5000 * 0.022138,
      10,
    );
    expect(metal("tungsten").productCost!.price).toBeCloseTo(
      15480 * 0.022138,
      9,
    );
    expect(metal("tungsten").productCost!.specification).toContain("лист ВА");
    expect(metal("chromium").productCost!.specification).toContain("Порошок");
    expect(metal("molybdenum").productCost!.price).toBeCloseTo(99.621, 10);
    expect(metal("aluminum").taxStatus).toBe("unknown");
    for (const id of ["ferromolybdenum", "ferrotungsten"]) {
      expect(metal(id).usdKg).toBeGreaterThan(0);
    }
    expect(
      r.metals.every((m) => !m.eligiblePublic && !m.commercialValidated),
    ).toBe(true);
    expect(metal("niobium").productCost!.minimum).toBeNull();
    expect(metal("niobium").productCost!.maximum).toBeNull();
    expect(metal("niobium").productCost!.uncertainty).toBe(
      "unidentifiable_from_sparse_prices",
    );
  });
  it("one actual price can support a private estimate; absence of an interval does not become zero uncertainty", () => {
    const r = preliminaryAnchor([anchor("one", 100)], "2026-12-02")!;
    expect(r.price).toBe(100);
    expect(r.minimum).toBeNull();
    expect(r.category).toBe("preliminary");
    expect(r.independentSources).toBe(1);
    expect(preliminaryAnchor([anchor("one", 100)], "2026-11-30")).toBeNull();
    expect(preliminaryAnchor([anchor("one", 100)], "2027-04-02")).toBeNull();
  });
  it("balances upstream publishers, keeps observed ranges distinct from confidence and rejects incompatible specifications", () => {
    const rows = [
        anchor("a", 100),
        anchor("b", 101),
        anchor("c", 102),
        anchor("d", 1000),
      ],
      r = aggregateAnchors(rows)!;
    expect(r.price).toBe(101);
    expect(r.anomalous).toEqual(["d"]);
    expect(
      aggregateAnchors([...rows, anchor("a", 100)])!.independentSources,
    ).toBe(3);
    expect(r.maximum).toBe(102);
    expect(r.excluded).toContainEqual({
      id: "d",
      publisher: "d",
      date: "2026-12-01",
      weight: 0,
      reason: "tukey_iqr_outlier",
    });
    expect(() =>
      aggregateAnchors([...rows, { ...anchor("a", 999), id: "conflict" }]),
    ).toThrow("adaptive_conflicting_publisher");
    expect(() =>
      aggregateAnchors([
        ...rows,
        { ...anchor("x", 100), profile: "OTHER_SPEC" },
      ]),
    ).toThrow("adaptive_incomparable_anchor");
    const e = aggregateAnchors([anchor("a", 100), anchor("b", 120)], {
      a: Array(15).fill(0.01),
      b: Array(15).fill(0.04),
    })!;
    expect(e.weights.map((w) => w.weight)).toEqual([0.8, 0.2]);
    expect(e.price).toBe(100);
  });
  it("freezes algorithm selection before the holdout; mutating a future fact cannot change its own earlier prediction", () => {
    const pts = actualAdaptiveInput()
        .daily.filter((r) => r.metal_id === "copper")
        .map((r) => ({
          date: r.observed_on,
          price: r.usd_per_kg,
          sourceUrl: r.source_url,
          id: r.record_key,
        }))
        .sort((a, b) => a.date.localeCompare(b.date)),
      a = selectTimeModel(pts, "2026-12-02", "day")!;
    const b = selectTimeModel(
      pts.map((r, i) =>
        i === pts.length - 1 ? { ...r, price: r.price * 1.1 } : r,
      ),
      "2026-12-02",
      "day",
    )!;
    expect(b.weights).toEqual(a.weights);
    expect(b.selectedMethod).toBe(a.selectedMethod);
    expect(b.replay.slice(0, -1)).toEqual(a.replay.slice(0, -1));
    expect(b.replay[b.replay.length - 1].predicted).toBe(
      a.replay[a.replay.length - 1].predicted,
    );
    expect(a.horizon).toBe(2);
    expect(a.validation.calibrationEnd < a.validation.holdoutStart).toBe(true);
    expect(
      a.replay.every(
        (p) => Date.parse(p.date) - Date.parse(p.trainingEnd) >= 2 * 86400000,
      ),
    ).toBe(true);
    for (const p of a.replay) {
      expect(p.actual).toBe(pts.find((r) => r.date === p.date)!.price);
    }
  });
  it("uses the actual two-month horizon for tin, compares every candidate and never pretends that the monthly forecast is a daily quote", () => {
    const i = actualAdaptiveInput();
    i.wholesaleGuidance = [];
    const r = runMarketEngine4(i, now),
      sn = r.metals.find((m) => m.metalId === "tin")!.analytical!;
    expect(sn.target).toBe("current_month_reference_mean_forecast");
    expect(sn.timeModel!.horizon).toBe(2);
    expect(sn.timeModel!.validation.holdoutRows).toBe(24);
    expect(sn.timeModel!.validation.candidates).toHaveLength(6);
    expect(sn.timeModel!.replay.every((p) => p.trainingEnd < p.date)).toBe(
      true,
    );
    expect(sn.timeModel!.validation.argusAccuracy).toBeNull();
  });
  it("does not turn imports, stock quantities, owner benchmark anchors or missing dated FX into prices", () => {
    const i = actualAdaptiveInput();
    i.wholesaleGuidance = [];
    i.contracts = i.contracts!.map((c) => ({
      ...c,
      record: {
        ...c.record,
        normalization: {
          ...c.record.normalization,
          usdPerKg: null,
          fx: null,
          revaluation: null,
        },
      },
    }));
    const r = runMarketEngine4(i, now);
    expect(r.metals.find((m) => m.metalId === "niobium")!.usdKg).toBeNull();
    expect(
      r.metals.find((m) => m.metalId === "ferromolybdenum")!.usdKg,
    ).toBeNull();
  });
});
it("tests actual ten-year trade factors against prices without turning customs unit values or insignificant correlations into adjustments", () => {
  const i = actualAdaptiveInput(),
    records = parseEurostat(
      json("index4/eurostat-history.json"),
      eurostatRequest(now),
      now,
    );
  expect(records).toHaveLength(4976);
  i.market.context = records
    .filter((r) => r.metric === "import_mass" || r.metric === "export_mass")
    .map((r) => ({
      id: r.recordKey,
      metal_ids: r.metalIds,
      source_id: "eurostat",
      metric: r.metric,
      value: r.value,
      unit: r.unit,
      date_precision: r.datePrecision,
      period_start: r.periodStart,
      source_url: r.sourceUrl,
      record: r,
    }));
  const studies = evaluateMarketFactors(i.market, "copper");
  expect(studies).toHaveLength(2);
  expect(
    studies.every(
      (s) =>
        s.alignedMonths === 113 && !s.appliedToPrice && s.adjustedPValue === 1,
    ),
  ).toBe(true);
  const detailed = studies.find((s) => "replay" in s)!;
  if ("replay" in detailed) {
    expect(detailed.replay!.every((r) => r.trainingThrough < r.date)).toBe(
      true,
    );
  }
  const a = runMarketEngine4(i, now),
    b = runMarketEngine4({ ...i, market: { ...i.market, context: [] } }, now);
  expect(a.metals.map((m) => m.usdKg)).toEqual(b.metals.map((m) => m.usdKg));
});
it("keeps full-payment reports separate from physical execution and rejects cancelled/part-paid contracts and contradictory source arithmetic", () => {
  const closed = json("index4/adaptive-contracts.json")[0],
    fx = json("index4/adaptive-contract-fx.json");
  const row = parseContract(closed, fx, now)[0];
  expect(row).toBeDefined();
  expect(row.deliveryConfirmed).toBe(false);
  const partial = structuredClone(closed);
  partial.data.amountPaid.amountNet /= 2;
  expect(parseContract(partial, fx, now)).toEqual([]);
  const cancelled = structuredClone(closed);
  cancelled.data.terminationDetails = "TEST_ONLY_CANCELLED";
  expect(parseContract(cancelled, fx, now)).toEqual([]);
  expect(() =>
    parseContract(json("index4/contract-net-conflict.json"), fx, now),
  ).toThrow("dc_contract_amount_mismatch");
});
it("keeps historical conversion intact and treats current FX only as an explicit conditional revaluation, rejecting stale or altered projections", () => {
  const i = actualAdaptiveInput(),
    mo = i.contracts!.find((c) => c.value === 4500)!;
  expect(mo.record.normalization.usdPerKg).toBeCloseTo(99.513, 10);
  expect(mo.record.normalization.revaluation!.usdPerKg).toBeCloseTo(99.621, 10);
  let r = runMarketEngine4(i, now).metals.find(
    (m) => m.metalId === "molybdenum",
  )!;
  expect(r.productCost!.inputs[0].historicalUsdKg).toBeCloseTo(99.513, 10);
  expect(r.productCost!.inputs[0].conditionalFx).toBe(true);
  mo.record.normalization.revaluation!.date = "2026-12-03";
  r = runMarketEngine4(i, now).metals.find((m) => m.metalId === "molybdenum")!;
  expect(r.productCost!.price).toBeCloseTo(99.513, 10);
  mo.record.normalization.revaluation!.date = "2026-12-02";
  mo.record.normalization.usdPerKg = null;
  mo.record.normalization.fx = null;
  r = runMarketEngine4(i, now).metals.find((m) => m.metalId === "molybdenum")!;
  expect(r.productCost!.price).toBeCloseTo(99.621, 10);
  expect(r.productCost!.inputs[0].historicalUsdKg).toBeUndefined();
});
it("keeps Eurostat semantic observations stable across overlapping query windows and dataset-only timestamp updates", () => {
  const body = json("data-center/eurostat.json"),
    url = eurostatRequest(now),
    a = parseEurostat(body, url, now);
  const changed = structuredClone(body);
  changed.updated = "2026-12-02T16:00:00Z";
  const next = new URL(url);
  next.searchParams.set("sinceTimePeriod", "2025-01");
  const b = parseEurostat(changed, next.href, now);
  expect(b).toEqual(a);
  expect(
    a.every(
      (r) =>
        new URL(r.sourceUrl).searchParams.get("sinceTimePeriod") ===
        r.periodStart!.slice(0, 7),
    ),
  ).toBe(true);
});
