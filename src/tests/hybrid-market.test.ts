import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  parseImfMarkets,
  IMF_REQUEST,
  checkedRelatedPoints,
} from "../../shared/imfMarkets";
import {
  hybridMonthlyModel,
  predictiveLossTest,
  productionCostRoute,
} from "../../shared/hybridMarketModel";
import { runMarketEngine4 } from "../../shared/marketEngine4";
import {
  actualHybridPoints,
  hybridNow,
} from "../../tests/helpers/hybrid-input";
import { actualAdaptiveInput } from "../../tests/helpers/adaptive-input";
const raw = readFileSync("tests/fixtures/hybrid/imf-pcps.csv", "utf8"),
  points = actualHybridPoints();
describe("real IMF observations, unit checks and tested economic relationships", () => {
  it("preserves actual original prices/periods/scales and marks oxide, nickel and energy as factors instead of pure-metal prices", () => {
    const r = parseImfMarkets(raw, IMF_REQUEST, hybridNow);
    expect(r.length).toBe(2625);
    expect(
      r.every(
        (x) => x.isPriceInput === false && x.kind === "statistical_indicator",
      ),
    ).toBe(true);
    const co = r.find((x) => x.recordKey === "PCOBA:2026-10-01")!;
    expect(co.value).toBe(36288.27272727273);
    expect(co.unit).toBe("USD/ton");
    expect(co.periodEnd).toBe("2026-10-31");
    expect(co.quality.reasons.join(" ")).toContain("conflicts");
    expect(
      r
        .filter((x) => x.specification.code === "PLMMODY")
        .every((x) => x.specification.role === "related_material_only"),
    ).toBe(true);
    expect(
      r
        .filter((x) => x.specification.code === "POILAPSP")
        .every(
          (x) =>
            x.unit === "USD/barrel" &&
            x.specification.role === "related_market_only",
        ),
    ).toBe(true);
  });
  it("rejects index substitution, wrong scale/version, incomplete future months, duplicate periods and arbitrary endpoints", () => {
    for (const s of [
      raw.replace(",USD,M,", ",INDEX,M,"),
      raw.replace(",0,,,,", ",3,,,,"),
      raw.split("PCPS(9.0.0)").join("PCPS(10.0.0)"),
      raw + "\n" + raw.split("\n")[1],
      raw.replace("2026-M10", "2027-M10"),
    ])
      expect(() => parseImfMarkets(s, IMF_REQUEST, hybridNow)).toThrow();
    expect(() =>
      parseImfMarkets(raw, "https://example.test/data", hybridNow),
    ).toThrow();
    expect(
      checkedRelatedPoints(
        points.map((p) => ({
          ...p,
          sourceUrl: "https://example.test/private",
        })),
      ),
    ).toHaveLength(0);
  });
  it("runs real ten-candidate chronological comparison, checks prediction errors independently, and declines an unconfirmed factor adjustment", () => {
    const r = hybridMonthlyModel(points, "cobalt", "2026-12-03")!;
    expect(r.validation.candidates).toHaveLength(10);
    expect(r.validation.acceptanceEnd < r.validation.holdoutStart).toBe(true);
    expect(r.method).toBe("persistence");
    expect(r.validation.accepted).toBe(false);
    expect(r.factorsApplied).toBe(false);
    expect(r.price).toBeCloseTo(36288.27272727273 / 1000, 10);
    const independent =
      (100 *
        r.replay.reduce(
          (s, p) => s + Math.abs(p.predicted / p.actual - 1),
          0,
        )) /
      r.replay.length;
    expect(r.validation.holdoutMape).toBeCloseTo(independent, 10);
    expect(r.replay.every((p) => p.trainingThrough < p.date)).toBe(true);
    expect(r.minimum < r.price && r.maximum > r.price).toBe(true);
    expect(r.validation.argusAccuracy).toBeNull();
  }, 15000);
  it("changing the untouched final segment cannot select a method or change its first earlier forecast", () => {
    const a = hybridMonthlyModel(points, "cobalt", "2026-12-03")!;
    const changed = points.map((p) =>
      p.code === "PCOBA" && p.date >= a.validation.holdoutStart
        ? { ...p, value: p.value * 10 }
        : p,
    );
    const b = hybridMonthlyModel(changed, "cobalt", "2026-12-03")!;
    expect(b.validation.proposedMethod).toBe(a.validation.proposedMethod);
    expect(b.validation.predictiveLossTest).toEqual(
      a.validation.predictiveLossTest,
    );
    expect(b.replay[0].predicted).toBeCloseTo(a.replay[0].predicted, 10);
  }, 15000);
  it("uses the same physical unit scale without guessed coefficients or a supplied price target", () => {
    const a = hybridMonthlyModel(points, "cobalt", "2026-12-03")!;
    const b = hybridMonthlyModel(
      points.map((p) => ({ ...p, value: p.value * 10 })),
      "cobalt",
      "2026-12-03",
    )!;
    expect(b.method).toBe(a.method);
    expect(b.price / a.price).toBeCloseTo(10, 9);
    expect(b.minimum / a.minimum).toBeCloseTo(10, 8);
  }, 15000);
  it("adds only a private cobalt reference estimate, keeps small-lot evidence separate, and never derives pure Mo or other absent metals from oxides", () => {
    const input = { ...actualAdaptiveInput(), relatedMarkets: points };
    input.market.observedOn = "2026-12-03";
    const r = runMarketEngine4(input, hybridNow),
      co = r.metals.find((m) => m.metalId === "cobalt")!;
    expect(r.experimentalMetals).toBe(8);
    expect(co.usdKg).toBeCloseTo(36.28827272727273, 10);
    expect(co.productCost).not.toBeNull();
    expect(co.category).toBe("preliminary");
    expect(co.analytical?.hybridModel).toBeDefined();
    for (const metal of [
      "tungsten",
      "molybdenum",
      "zirconium",
      "niobium",
      "tantalum",
    ]) {
      expect(hybridMonthlyModel(points, metal, "2026-12-03")).toBeNull();
      expect(r.metals.find((m) => m.metalId === metal)!.usdKg).toBeNull();
    }
    expect(r.validatedMetals).toBe(0);
    expect(r.publicPriceWrites).toBe(false);
    expect(co.eligiblePublic).toBe(false);
  }, 15000);
  it("distinguishes a documented material balance from a market-price claim and never divides a contained-metal feed price by assay twice", () => {
    const base = {
      feedUsdKg: 10,
      metalFraction: 0.5,
      recovery: 0.8,
      energyKwhKg: 5,
      energyUsdKwh: 0.1,
      otherUsdKg: 2,
      feedMassBasis: "product" as const,
      evidence: {
        feed: "https://example.test/feed",
        assay: "https://example.test/assay",
        process: "https://example.test/process",
        energy: "https://example.test/energy",
      },
    };
    expect(productionCostRoute(base)).toMatchObject({
      productionCostUsdKg: 27.5,
      marketPrice: null,
    });
    expect(
      productionCostRoute({ ...base, feedMassBasis: "contained_metal" })
        .productionCostUsdKg,
    ).toBe(15);
    expect(() => productionCostRoute({ ...base, recovery: 0 })).toThrow();
    expect(() =>
      productionCostRoute({
        ...base,
        evidence: { ...base.evidence, process: "" },
      }),
    ).toThrow();
  });
  it("does not treat a losing factor forecast or inadequate history as statistically established influence", () => {
    expect(
      predictiveLossTest(
        Array.from({ length: 24 }, (_, i) => -0.1 - i / 1000),
        2,
      )!.pValue,
    ).toBeGreaterThan(0.9);
    expect(predictiveLossTest([0.1], 2)).toBeNull();
    expect(
      hybridMonthlyModel(points.slice(0, 20), "cobalt", "2026-12-03"),
    ).toBeNull();
  });
});
