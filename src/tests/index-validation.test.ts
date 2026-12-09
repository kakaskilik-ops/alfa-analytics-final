import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { unzipSync, strFromU8 } from "fflate";
import {
  parseIndexBenchmarks,
  validateIndexHistory,
  type SavedBenchmark,
  type ValidationReport,
} from "../../shared/indexValidation";
import {
  parseBenchmarkCsv,
  writeWorkbook,
  indexWorkbookSheets,
} from "../../shared/indexWorkbook";
import { actualAdaptiveInput } from "../../tests/helpers/adaptive-input";
import { runMarketEngine4 } from "../../shared/marketEngine4";
const day = "2026-12-03";
export const rawBenchmark = {
  metal_id: "copper",
  observed_on: day,
  series_name: "TEST_ONLY_SAME_SPEC_NOT_A_REAL_ARGUS_QUOTE",
  price: "10",
  price_min: "9",
  price_max: "11",
  currency: "USD",
  unit: "kg",
  grade: "TEST_ONLY_Cu_99.99",
  form: "cathode",
  region: "TEST_ONLY",
  country: "TEST_ONLY",
  delivery: "TEST_ONLY_FOB",
  payment_terms: "TEST_ONLY_cash",
  lot_min_kg: "1000",
  lot_max_kg: "2000",
  mass_basis: "product",
  tax_status: "excluded",
  source_url: "https://example.test/TEST_ONLY_DOCUMENT",
  license_reference: "TEST_ONLY_PERMISSION",
};
const benchmark = () => parseIndexBenchmarks([rawBenchmark], true, day)[0];
const saved = (): SavedBenchmark => ({
  id: "TEST_ONLY_BENCHMARK",
  importedAt: "2026-12-03T11:00:00Z",
  record: benchmark(),
});
const report = (): ValidationReport => ({
  id: "TEST_ONLY_REPORT",
  savedAt: "2026-12-03T10:00:00Z",
  calculatedOn: day,
  revision: "TEST_ONLY",
  metals: [
    {
      metalId: "copper",
      usdKg: 10.4,
      category: "preliminary",
      sourceAsOf: day,
      comparisonSpec: benchmark().spec,
    },
  ],
});
describe("owner benchmarks are diagnostics, never price inputs", () => {
  it("does not refresh an old quote date by calculating on a new benchmark day", () => {
    const r = report();
    r.metals[0].sourceAsOf = "2026-12-01";
    const pair = validateIndexHistory([saved()], [r], day).pairs[0];
    expect(pair.matched).toBe(false);
    expect(pair.deviationPct).toBeNull();
    expect(pair.reason).toBe(
      "index_source_observation_date_differs_from_benchmark",
    );
  });
  it("keeps date-only observations, converts exact units and requires historically dated FX without assuming VAT", () => {
    expect(benchmark().usdKg).toBe(10);
    expect(benchmark()).not.toHaveProperty("publishedAt");
    expect(
      parseIndexBenchmarks(
        [
          {
            ...rawBenchmark,
            price: "10000",
            price_min: "",
            price_max: "",
            unit: "ton",
          },
        ],
        true,
        day,
      )[0].usdKg,
    ).toBe(10);
    expect(
      parseIndexBenchmarks(
        [
          {
            ...rawBenchmark,
            price: "4.5359237",
            price_min: "",
            price_max: "",
            unit: "lb",
          },
        ],
        true,
        day,
      )[0].usdKg,
    ).toBeCloseTo(10);
    const r = {
      ...rawBenchmark,
      currency: "EUR",
      fx_date: "2026-12-01",
      fx_to_usd: 1.1,
      fx_source_url: "https://example.test/TEST_ONLY_FX",
      tax_status: "unknown",
    };
    expect(parseIndexBenchmarks([r], true, day)[0]).toMatchObject({
      usdKg: 11,
      spec: { taxStatus: "unknown" },
    });
    for (const bad of [
      { ...r, fx_date: "2026-12-04" },
      { ...r, fx_date: "2026-11-28" },
      { ...r, fx_source_url: "https://example.test/?api_key=SECRET" },
      { ...rawBenchmark, observed_on: "2026-12-04" },
      { ...rawBenchmark, mass_basis: "contained_w" },
      { ...rawBenchmark, price_max: 8 },
      { ...rawBenchmark, price: "Infinity" },
    ])
      expect(() => parseIndexBenchmarks([bad], true, day)).toThrow();
    expect(() => parseIndexBenchmarks([rawBenchmark], false, day)).toThrow();
    expect(() =>
      parseIndexBenchmarks(Array(26).fill(rawBenchmark), true, day),
    ).toThrow();
  });
  it("compares only identical full profiles and pre-import frozen reports; dates/ferroalloy bases/tax/unknown physical terms block comparison", () => {
    const r = validateIndexHistory([saved()], [report()], day);
    expect(r.pairs[0].deviationPct).toBeCloseTo(4);
    expect(r.windows.map((w) => w.samples)).toEqual([1, 1, 1]);
    expect(r.windows[0].mape).toBeCloseTo(4);
    expect(r.independentlyVerified).toBe(false);
    expect(r.pricingInputsChanged).toBe(false);
    const original = report();
    for (const changed of [
      null,
      { ...benchmark().spec, taxStatus: "unknown" as const },
      { ...benchmark().spec, delivery: "DIFFERENT" },
      { ...benchmark().spec, lotMinimumKg: null },
      { ...benchmark().spec, massBasis: "contained_mo" as const },
    ]) {
      const input = report();
      input.metals[0].comparisonSpec = changed;
      expect(
        validateIndexHistory([saved()], [input], day).pairs[0].deviationPct,
      ).toBeNull();
    }
    expect(
      validateIndexHistory(
        [saved()],
        [{ ...original, savedAt: "2026-12-03T12:00:00Z" }],
        day,
      ).pairs[0].matched,
    ).toBe(false);
    expect(
      validateIndexHistory(
        [saved()],
        [{ ...original, calculatedOn: "2026-12-02" }],
        day,
      ).pairs[0].matched,
    ).toBe(false);
  });
  it("uses real 30/60/90-day coverage, does not create backdated reports or multiply duplicate labels, rejects conflicting same-profile labels", () => {
    const s = saved(),
      r = report();
    s.record.observedOn = "2026-10-15";
    r.calculatedOn = "2026-10-15";
    r.metals[0].sourceAsOf = "2026-10-15";
    const result = validateIndexHistory(
      [s, { ...s, id: "duplicate" }],
      [r],
      day,
    );
    expect(result.windows.map((w) => w.samples)).toEqual([0, 1, 1]);
    const conflict = {
      ...saved(),
      id: "conflict",
      record: { ...benchmark(), usdKg: 15 },
    };
    expect(
      validateIndexHistory(
        [saved(), { ...saved(), id: "same" }, conflict],
        [report()],
        day,
      ).pairs.every((p) => p.deviationPct === null),
    ).toBe(true);
    expect(
      validateIndexHistory([], [], day).windows.every(
        (w) => w.mape === null && w.savedCalculationDays === 0,
      ),
    ).toBe(true);
  });
  it("reads bounded CSV with quoted delimiters/escaped quotes and rejects truncation/duplicates/oversized imports", () => {
    expect(
      parseBenchmarkCsv(
        '\uFEFFmetal_id;series_name\r\ncopper;"TEST; ""ONLY"""\r\n',
      ),
    ).toEqual([{ metal_id: "copper", series_name: 'TEST; "ONLY"' }]);
    for (const bad of [
      "a,a\nx,y",
      "a;b\nx",
      'a;b\n"not closed;x',
      "a;b\nx;y\u0000",
      "a;b\n" + "x;y\n".repeat(26),
      "a;b\n" + "x".repeat(65536),
    ])
      expect(() => parseBenchmarkCsv(bad)).toThrow();
  });
  it("exports 13 actual engine results, source dates, net-only confirmed prices and safe non-formula cells", () => {
    const r = runMarketEngine4(
      actualAdaptiveInput(),
      Date.parse("2026-12-02T18:00:00Z"),
    );
    const sheets = indexWorkbookSheets(r, {});
    expect(sheets[0].rows).toHaveLength(14);
    for (const row of sheets[0].rows.slice(1)) {
      expect(row[3]).toBeNull();
      expect(row[4]).toBeNull();
    }
    const workbook = writeWorkbook([
      ...sheets,
      {
        name: "Safety",
        rows: [
          ['=HYPERLINK("https://example.test")', "+cmd", "<xml>&", 10, null],
        ],
      },
    ]);
    const files = unzipSync(workbook),
      xml = strFromU8(files["xl/worksheets/sheet5.xml"]);
    expect(xml).not.toContain("<f>");
    expect(xml).toContain('t="inlineStr"');
    expect(xml).toContain("&lt;xml&gt;&amp;");
    expect(strFromU8(files["xl/worksheets/sheet1.xml"])).toContain(
      "Нет сопоставимого эталона",
    );
    const pricing = readFileSync("shared/marketEngine4.ts", "utf8");
    expect(pricing).not.toContain("indexValidation");
  });
});
