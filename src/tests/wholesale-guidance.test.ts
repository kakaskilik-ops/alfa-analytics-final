import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import {
  FOUNDRY_GUIDE_URL,
  parseFoundryGuide,
  type WholesaleGuidance,
} from "../../shared/wholesaleGuidance";
import { kalmanLogLevel } from "../../shared/kalmanPrice";
import { runMarketEngine4 } from "../../shared/marketEngine4";
import { selectTimeModel } from "../../shared/adaptiveIndex";
import { actualAdaptiveInput } from "../../tests/helpers/adaptive-input";
const now = Date.parse("2026-12-02T18:00:00Z"),
  html = readFileSync("tests/fixtures/index4/foundry-guide.html", "utf8"),
  fx = JSON.parse(
    readFileSync("tests/fixtures/index4/foundry-guide-fx.json", "utf8"),
  );
describe("Actual supplier guide: preserve commercial basis, reject fabricated normalization, exclude product costs", () => {
  it("normalizes real contained-Mo/W ranges with the actual dated GBP/USD rate, keeping chromium grades and cash/futures separate", () => {
    const r = parseFoundryGuide(html, fx, now);
    expect(r).toHaveLength(5);
    const mo = r.find((r) => r.metalIds[0] === "ferromolybdenum")!,
      w = r.find((r) => r.metalIds[0] === "ferrotungsten")!,
      sn = r.find((r) => r.metalIds[0] === "tin")!;
    expect(mo.specification.massBasis).toBe("contained_mo");
    expect(w.specification.massBasis).toBe("contained_w");
    expect((mo.normalization as { usdPerKg: number }).usdPerKg).toBeCloseTo(
      ((79 + 81) / 2) * 1.3221,
      10,
    );
    expect((w.normalization as { usdPerKg: number }).usdPerKg).toBeCloseTo(
      ((145 + 170) / 2) * 1.3221,
      10,
    );
    expect((sn.normalization as { usdPerKg: number }).usdPerKg).toBe(46.895);
    expect(sn.minimum).toBeNull();
    expect(sn.maximum).toBeNull();
    expect(r.filter((r) => r.metalIds[0] === "chromium")).toHaveLength(2);
    expect(
      r.every(
        (r) =>
          r.specification.taxStatus === "unknown" &&
          r.kind === "published_assessment" &&
          !r.isPriceInput,
      ),
    ).toBe(true);
  });
  it("fails closed on missing date, malformed ranges, missing FX and a new guide whose quotation-date FX is absent", () => {
    expect(() => parseFoundryGuide(html, [], now)).toThrow(
      "dc_guide_fx_unavailable",
    );
    expect(() =>
      parseFoundryGuide(
        html.replace("16th November", "30th November"),
        fx,
        now,
      ),
    ).toThrow("dc_guide_fx_unavailable");
    expect(() =>
      parseFoundryGuide(html.replace("£79.00", "£90.00"), fx, now),
    ).toThrow("dc_guide_invalid_range");
    expect(() => parseFoundryGuide(html, fx, Date.parse("2027-03-01"))).toThrow(
      "dc_guide_stale",
    );
  });
  it("produces separate preliminary ferroalloy estimates, counts independent comparable publishers, and preserves old small-lot evidence without calling it a world market price", () => {
    const r = runMarketEngine4(actualAdaptiveInput(), now);
    expect(r.experimentalMetals).toBe(7);
    const few = r.metals.find((m) => m.metalId === "ferrotungsten")!,
      cr = r.metals.find((m) => m.metalId === "chromium")!;
    expect(few.massBasis).toBe("contained_w");
    expect(few.usdKg).toBeCloseTo(208.23075, 9);
    expect(few.category).toBe("preliminary");
    expect(few.independentSources).toBe(1);
    expect(cr.independentSources).toBe(1);
    expect(cr.analytical!.inputs).toHaveLength(1);
    expect(cr.analytical!.inputs[0].sourceUrl).toBe(FOUNDRY_GUIDE_URL);
    for (const id of [
      "tungsten",
      "molybdenum",
      "cobalt",
      "zirconium",
      "niobium",
      "tantalum",
    ]) {
      const m = r.metals.find((m) => m.metalId === id)!;
      expect(m.usdKg).toBeNull();
      expect(m.productCost!.price).toBeGreaterThan(0);
      expect(m.admission.productCostExcludedFromMarketPrice).toBe(true);
    }
    expect(
      r.metals.every(
        (m) =>
          !m.commercialValidated &&
          !m.eligiblePublic &&
          m.benchmark.deviationPct === null,
      ),
    ).toBe(true);
  });
  it("rejects a fabricated contained-metal conversion, a substituted product mass basis and ferroniobium used as pure Nb", () => {
    for (const mutate of [
      (r: WholesaleGuidance) => {
        r.record.normalization.usdPerKg /= 0.7;
      },
      (r: WholesaleGuidance) => {
        r.record.specification.massBasis = "product";
      },
      (r: WholesaleGuidance) => {
        r.metal_ids = ["niobium"];
      },
    ]) {
      const i = actualAdaptiveInput();
      i.wholesaleGuidance = i.wholesaleGuidance!.filter(
        (r) => r.metal_ids[0] === "ferrotungsten",
      );
      mutate(i.wholesaleGuidance[0]);
      const r = runMarketEngine4(i, now);
      expect(
        r.metals.find((m) => m.metalId === "ferrotungsten")!.usdKg,
      ).toBeNull();
      expect(r.metals.find((m) => m.metalId === "niobium")!.usdKg).toBeNull();
    }
  });
});
describe("Latent log-price Kalman model and model promotion", () => {
  it("estimates measurement/process variances, respects currency scale invariance and recovers the independently known geometric mean for a noise-only level", () => {
    const values = Array.from({ length: 40 }, (_, i) => (i % 2 ? 12 : 10)),
      times = values.map((_, i) => i),
      a = kalmanLogLevel(values, times, 41),
      b = kalmanLogLevel(
        values.map((v) => v * 100),
        times,
        41,
      );
    expect(a.processVariance).toBeCloseTo(0, 6);
    expect(a.measurementVariance).toBeGreaterThan(0);
    expect(a.price).toBeCloseTo(Math.sqrt(120), 6);
    expect(b.price / a.price).toBeCloseTo(100, 9);
    expect(b.varianceRatio).toBeCloseTo(a.varianceRatio!, 8);
    expect(() =>
      kalmanLogLevel(
        values.map((v, i) => (i === 1 ? NaN : v)),
        times,
        41,
      ),
    ).toThrow("kalman_invalid_history");
  });
  it("uses three chronological blocks when history permits, keeping final test facts out of both selection and acceptance", () => {
    const p = actualAdaptiveInput()
      .daily.filter((r) => r.metal_id === "copper")
      .map((r) => ({
        date: r.observed_on,
        price: r.usd_per_kg,
        sourceUrl: r.source_url,
        id: r.record_key,
      }))
      .sort((a, b) => a.date.localeCompare(b.date));
    const a = selectTimeModel(p, "2026-12-02", "day")!,
      b = selectTimeModel(
        p.map((r) =>
          r.date >= a.validation.holdoutStart
            ? { ...r, price: r.price * 1.1 }
            : r,
        ),
        "2026-12-02",
        "day",
      )!;
    expect(a.validation.acceptanceRows).toBe(15);
    expect(a.validation.calibrationEnd < a.validation.acceptanceStart!).toBe(
      true,
    );
    expect(a.validation.acceptanceEnd! < a.validation.holdoutStart).toBe(true);
    expect(
      a.validation.candidates.some(
        (r) => r.method === "kalman_log_local_level",
      ),
    ).toBe(true);
    expect(b.selectedMethod).toBe(a.selectedMethod);
    expect(b.weights).toEqual(a.weights);
    expect(b.validation.acceptanceCandidateLoss).toBe(
      a.validation.acceptanceCandidateLoss,
    );
    expect(b.replay[0].predicted).toBe(a.replay[0].predicted);
    expect(a.validation.argusAccuracy).toBeNull();
  });
});
