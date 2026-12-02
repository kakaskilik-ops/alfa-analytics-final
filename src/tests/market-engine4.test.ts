import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  researchForecast,
  runMarketEngine4,
  indexChanges,
  sourceReliability,
  ENGINE4_REVISION,
  type Engine4Input,
  type SourceCalibration,
  type IndexHistory,
} from "../../shared/marketEngine4";
const daily = JSON.parse(
  readFileSync("tests/fixtures/index4/bcrp-daily.json", "utf8"),
) as Engine4Input["daily"];
const now = Date.parse("2026-12-02T15:00:00Z");
const input = (): Engine4Input => ({
  market: {
    observedOn: "2026-12-02",
    observations: [],
    permissions: [],
    fx: [],
    monthly: [],
    context: [],
    coverage: [],
    benchmarks: [],
    inputRevision: "TEST_ONLY",
  },
  daily,
  history: [],
  calibration: [],
  rubFx: {
    rate: 82.8,
    date: "2026-12-02",
    sourceUrl: "https://api.frankfurter.dev/",
    origin: "TEST_ONLY_PUBLIC_REFERENCE_RATE",
  },
  inputRevision: "TEST_ONLY",
});
describe("ALFA INDEX 4 actual history, independent chronological tests and strictly private research prices", () => {
  it("calculates two reproducible own forecasts from 126 real observations, with honest physical-price and uncertainty limits", () => {
    const r = runMarketEngine4(input(), now);
    expect(r.metals).toHaveLength(13);
    expect(r.experimentalMetals).toBe(2);
    expect(r.commercialExperimentalMetals).toBe(0);
    expect(r.validatedMetals).toBe(0);
    expect(r.publicPriceWrites).toBe(false);
    const cu = r.metals.find((m) => m.metalId === "copper")!,
      zn = r.metals.find((m) => m.metalId === "zinc")!;
    expect(cu.usdKg).toBeCloseTo(12.177000120679411, 10);
    expect(zn.usdKg).toBeCloseTo(3.7149999997451677, 10);
    expect(cu.rubKg).toBeCloseTo(cu.usdKg! * 82.8, 10);
    expect(cu.research!.sourceRows).toBe(63);
    expect(cu.independentSources).toBe(1);
    expect(cu.research!.validation.holdoutMape).toBeCloseTo(
      1.486666618962503,
      9,
    );
    expect(cu.research!.validation.betterThanNaive).toBe(true);
    expect(zn.research!.validation.betterThanNaive).toBe(false);
    expect(zn.research!.validation.drift).toBe(
      "holdout_error_exceeds_calibration",
    );
    expect(cu.research!.interval.confidenceLevel).toBeNull();
    expect(cu.minimum!).toBeLessThan(cu.usdKg!);
    expect(cu.maximum!).toBeGreaterThan(cu.usdKg!);
    expect(
      r.metals.every(
        (m) =>
          !m.eligiblePublic &&
          !m.commercialValidated &&
          m.benchmark.deviationPct === null,
      ),
    ).toBe(true);
  });
  it("never leaks future test outcomes into past forecasts or the previously fitted ensemble weights", () => {
    const cu = daily.filter((x) => x.metal_id === "copper"),
      a = researchForecast(cu, "2026-12-02")!;
    const last = a.replay[a.replay.length - 1]!.date,
      mutated = cu.map((r) =>
        r.observed_on === last ? { ...r, usd_per_kg: r.usd_per_kg * 1.1 } : r,
      ),
      b = researchForecast(mutated, "2026-12-02")!;
    expect(b.model.weights).toEqual(a.model.weights);
    expect(b.replay.slice(0, -1)).toEqual(a.replay.slice(0, -1));
    expect(b.replay[b.replay.length - 1]!.predicted).toBe(
      a.replay[a.replay.length - 1]!.predicted,
    );
    expect(a.replay.every((r) => r.trainingEnd < r.date)).toBe(true);
    expect(a.validation.calibrationEnd < a.validation.holdoutStart).toBe(true);
  });
  it("fails closed on altered lineage, duplicate days and future dates; does not price stale or short series", () => {
    const cu = daily.filter((x) => x.metal_id === "copper");
    expect(researchForecast(cu.slice(0, 59), "2026-12-02")).toBeNull();
    expect(researchForecast(cu, "2026-12-05")).toBeNull();
    expect(() => researchForecast([...cu, cu[0]], "2026-12-02")).toThrow();
    expect(() =>
      researchForecast(
        [{ ...cu[0], source_url: "https://attacker.example/" }, ...cu.slice(1)],
        "2026-12-02",
      ),
    ).toThrow();
    expect(() => researchForecast(cu, "2026-11-29")).toThrow();
    const i = input();
    i.rubFx!.date = "2026-11-20";
    const r = runMarketEngine4(i, now);
    expect(r.metals.every((m) => m.rubKg === null)).toBe(true);
  });
  it("compares saved own calculations at exact dates and model/specification only, never raw-source history", () => {
    const h: IndexHistory = {
      metal_id: "copper",
      calculated_on: "2026-12-01",
      generated_at: "2026-12-01T18:50:00Z",
      series_key: "TEST_ONLY",
      kind: "reference_forecast",
      usd_kg: 10,
      low_usd_kg: 9,
      high_usd_kg: 11,
      rub_kg: null,
      model_version: ENGINE4_REVISION,
    };
    const c = indexChanges(
      11,
      "TEST_ONLY",
      "copper",
      "reference_forecast",
      "2026-12-02",
      [h],
    );
    expect(c[0].percent).toBeCloseTo(10, 10);
    expect(c[0].absolute).toBe(1);
    expect(c[1].percent).toBeNull();
    expect(c[2].percent).toBeNull();
    expect(
      indexChanges(
        11,
        "OTHER_SPEC",
        "copper",
        "reference_forecast",
        "2026-12-02",
        [h],
      )[0].percent,
    ).toBeNull();
    expect(
      indexChanges(
        11,
        "TEST_ONLY",
        "copper",
        "commercial_assessment",
        "2026-12-02",
        [h],
      )[0].percent,
    ).toBeNull();
  });
});
describe("adaptive publisher weights need a genuine paired commercial calibration corpus", () => {
  const records = (): SourceCalibration[] =>
    ["a", "b", "c"].flatMap((p, j) =>
      Array.from({ length: 45 }, (_, i) => ({
        sourceId: "TEST_ONLY_" + p,
        currency: "USD",
        unit: "kg",
        publisherId: p,
        labelPublisherId: "INDEPENDENT_TEST_TRADE",
        commercialKey: "TEST_ONLY_IDENTICAL_SPEC",
        date: new Date(Date.UTC(2026, 8, 1 + i)).toISOString().slice(0, 10),
        estimate: (100 + i) * (1 + (j + 1) / 100),
        actual: 100 + i,
        labelKind: "executed_physical_price",
        verification: "document_verified",
        derivationAllowed: true,
        evidenceUrl: "https://example.test/TEST_ONLY_EVIDENCE",
      })),
    );
  it("fits inverse squared relative errors on the same past dates, keeps fifteen later labels unseen and never trains on Argus", () => {
    const r = sourceReliability(
      records(),
      "TEST_ONLY_IDENTICAL_SPEC",
      "2026-12-02",
    );
    expect(r.weights).not.toBeNull();
    expect(r.weights!.a).toBeCloseTo(36 / 49, 10);
    expect(r.weights!.b).toBeCloseTo(9 / 49, 10);
    expect(r.weights!.c).toBeCloseTo(4 / 49, 10);
    expect(
      r.models.every(
        (m) =>
          m.training === 30 &&
          m.holdout === 15 &&
          m.trainingEnd < m.holdoutStart,
      ),
    ).toBe(true);
    const altered = records().map((r) =>
      r.date > "2026-09-30" ? { ...r, actual: r.actual * 2 } : r,
    );
    expect(
      sourceReliability(altered, "TEST_ONLY_IDENTICAL_SPEC", "2026-12-02")
        .weights,
    ).toEqual(r.weights);
    expect(
      sourceReliability(
        records().map((r) => ({ ...r, labelKind: "Argus" })),
        "TEST_ONLY_IDENTICAL_SPEC",
        "2026-12-02",
      ).weights,
    ).toBeNull();
  });
  it("does not fabricate weights from missing rights, self-labels, different specs or insufficient common history", () => {
    for (const rs of [
      [],
      records().map((r) => ({ ...r, derivationAllowed: false })),
      records().map((r) => ({ ...r, labelPublisherId: r.publisherId })),
      records().filter((r) => r.date < "2026-10-01"),
    ])
      expect(
        sourceReliability(rs, "TEST_ONLY_IDENTICAL_SPEC", "2026-12-02").weights,
      ).toBeNull();
    expect(
      sourceReliability(records(), "OTHER_SPEC", "2026-12-02").weights,
    ).toBeNull();
    expect(() =>
      sourceReliability(
        [...records(), records()[0]],
        "TEST_ONLY_IDENTICAL_SPEC",
        "2026-12-02",
      ),
    ).toThrow("index4_conflicting_calibration");
  });
});
