import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { indexRange, summarizeRange } from "../../shared/indexRanges";
import { unifiedIndexFixture } from "../../tests/helpers/unified-index";
import {
  parseTinCashHistory,
  parseTinRange,
} from "../../shared/tinRangeHistory";
import {
  tinCashObservation,
  currentReferenceEstimate,
  admittedCurrentReferences,
  CURRENT_TIN_PROFILE,
  CURRENT_TIN_TERMS_HASH,
  type CurrentMarketReference,
} from "../../shared/currentMarketReferences";
const read = (s: string) =>
    readFileSync(`tests/fixtures/index-ranges/${s}`, "utf8"),
  html = read("tin-excerpt.html"),
  overview = read("tin-overview.html"),
  now = Date.parse("2026-12-03T19:00:00Z"),
  hash = "a".repeat(64);
const observed = () =>
  tinCashObservation(html, overview, hash, CURRENT_TIN_TERMS_HASH, now);
describe("Current private Westmetall/LME cash reference, distinct from physical spot and futures", () => {
  it("extracts the latest real cash fact with exact original USD/ton, a separately normalized USD/kg reference and bounded historical summary", () => {
    const parsed = parseTinCashHistory(html, overview, now),
      r = observed();
    expect(parsed.latest).toEqual({
      date: "2026-12-02",
      value: 41.9,
      originalValue: 41900,
    });
    expect(parsed.points).toHaveLength(5);
    expect(r).toMatchObject({
      sourceId: "westmetall-cash",
      kind: "statistical_indicator",
      metric: "dated_cash_reference",
      value: 41900,
      unit: "USD/ton",
      currency: "USD",
      periodStart: "2026-12-02",
      periodEnd: "2026-12-02",
      isPriceInput: false,
      quality: { status: "accepted" },
      specification: {
        profile: CURRENT_TIN_PROFILE,
        grade: "not_disclosed",
        taxStatus: "unknown",
        marketBasis: "exchange_cash",
      },
      range: {
        minimum: 38.2,
        maximum: 55.1,
        count: 5,
        anchorDate: "2026-12-02",
        anchorUsdKg: 41.9,
        profile: CURRENT_TIN_PROFILE,
      },
    });
    expect(r.provenance.publicRedistribution).toBe(false);
    expect(r).not.toHaveProperty("points");
  });
  it("retains the old FTJ-anchor range API and does not silently reprice the old historical row", () => {
    const r = parseTinRange(
      html,
      overview,
      { date: "2026-11-16", value: 46.895 },
      hash,
      CURRENT_TIN_TERMS_HASH,
      now,
    );
    expect(r.anchorUsdKg).toBe(46.895);
    expect(r.profile).toBe(
      "ftj:sn-cash:UK supplier; delivery destination not stated:unknown",
    );
  });
  it("rejects switched columns, false units, impossible or future dates, conflicting duplicates and overview mismatches", () => {
    const firstRow = /<tr>\s*<td >02\. December 2026<\/td>[\s\S]*?<\/tr>/.exec(
      html,
    )![0];
    for (const [h, o] of [
      [
        html.replace(
          "<th>LME Tin Cash-Settlement</th><th>LME Tin 3-month</th>",
          "<th>LME Tin 3-month</th><th>LME Tin Cash-Settlement</th>",
        ),
        overview,
      ],
      [html, overview.replace("US Dollar per ton", "CNY per ton")],
      [html.replace("02. December 2026", "31. November 2026"), overview],
      [html.replace("02. December 2026", "04. December 2026"), overview],
      [
        html.replace(
          "</tbody>",
          firstRow.replace(/41,900\.00/g, "41,901.00") + "</tbody>",
        ),
        overview,
      ],
      [html, overview.replace(/41,900\.00/g, "41,901.00")],
      [html.replace("41,050.00", "0.00"), overview],
    ])
      expect(() => parseTinCashHistory(h, o, now)).toThrow();
    expect(() =>
      tinCashObservation(html, overview, hash, "b".repeat(64), now),
    ).toThrow("current_reference_provenance");
  });
  it("deduplicates repeated identical source dates, never treating duplicates as independent observations", () => {
    const firstRow = /<tr>\s*<td >02\. December 2026<\/td>[\s\S]*?<\/tr>/.exec(
        html,
      )![0],
      dup = html.replace("</tbody>", firstRow + "</tbody>");
    expect(parseTinCashHistory(dup, overview, now).points).toHaveLength(5);
    expect(
      tinCashObservation(dup, overview, hash, CURRENT_TIN_TERMS_HASH, now).range
        .count,
    ).toBe(5);
  });
  it("returns only one fresh preliminary cash basis without invented premiums, VAT deductions, confidence intervals or independent-source inflation", () => {
    const r = observed(),
      e = currentReferenceEstimate([r, r], "tin", "2026-12-03")!;
    expect(e).toMatchObject({
      price: 41.9,
      minimum: null,
      maximum: null,
      category: "preliminary",
      method: "last_available_exchange_cash_reference",
      sourceAsOf: "2026-12-02",
      independentSources: 1,
      observationCount: 1,
      taxStatus: "unknown",
      massBasis: "product",
      timeModel: null,
      currentRange: { minimum: 38.2, maximum: 55.1 },
    });
    expect(e.inputs[0].price).toBe(r.value / 1000);
    expect(e.limitations.join(" ")).toContain(
      "Точность относительно Argus не установлена",
    );
    expect(currentReferenceEstimate([r], "tungsten", "2026-12-03")).toBeNull();
    expect(currentReferenceEstimate([r], "tin", "2026-12-10")).toBeNull();
  });
  it("revalidates unit/basis/lineage/permission/normalization/range at calculation time and rejects conflicting revisions", () => {
    const r = observed(),
      mutations = [
        { ...r, sourceId: "other" },
        { ...r, unit: "USD/lb" },
        { ...r, kind: "exchange_trade" },
        { ...r, metric: "three_month_futures" },
        { ...r, metalIds: ["tin", "copper"] },
        {
          ...r,
          specification: { ...r.specification, massBasis: "contained_w" },
        },
        { ...r, specification: { ...r.specification, taxStatus: "excluded" } },
        { ...r, specification: { ...r.specification, profile: "SMM" } },
        {
          ...r,
          provenance: {
            ...r.provenance,
            independenceGroup: "independent_producer",
          },
        },
        { ...r, provenance: { ...r.provenance, publicRedistribution: true } },
        {
          ...r,
          provenance: {
            ...r.provenance,
            normalization: {
              method: "multiply_lb",
              factor: 0.45359237,
              usdPerKg: 41.9,
            },
          },
        },
        { ...r, range: { ...r.range, anchorDate: "2026-12-01" } },
        { ...r, range: { ...r.range, minimum: 42 } },
        { ...r, range: { ...r.range, unit: "USD/ton" } },
        { ...r, sourceUrl: "https://example.test/tin" },
      ];
    for (const bad of mutations)
      expect(
        currentReferenceEstimate(
          [bad as CurrentMarketReference],
          "tin",
          "2026-12-03",
        ),
      ).toBeNull();
    const corrected = {
      ...r,
      value: 42000,
      range: { ...r.range, anchorUsdKg: 42 },
      provenance: {
        ...r.provenance,
        normalization: {
          method: "metric_tonne_to_kg",
          factor: 0.001,
          usdPerKg: 42,
        },
      },
    };
    expect(
      admittedCurrentReferences([r, corrected], "tin", "2026-12-03"),
    ).toHaveLength(0);
  });
  it("enriches the new cash profile using its own observed history without relabeling historical variability as model confidence", () => {
    const { input } = unifiedIndexFixture(),
      r = observed(),
      estimate = currentReferenceEstimate([r], "tin", "2026-12-03")!,
      row = {
        metalId: "tin",
        usdKg: estimate.price,
        minimum: null,
        maximum: null,
        sourceAsOf: estimate.sourceAsOf,
        seriesKey: estimate.profile,
        taxStatus: estimate.taxStatus,
        massBasis: estimate.massBasis,
        analytical: estimate,
      };
    const result = indexRange(
      row,
      { ...input, rangeSummaries: [] },
      "2026-12-03",
    );
    expect(result).toMatchObject({
      minimum: 38.2,
      maximum: 55.1,
      rangeEvidence: {
        kind: "historical_observed_envelope",
        observations: 5,
        confidenceLevel: null,
      },
    });
    expect(result.rangeEvidence?.limitations.join(" ")).toContain(
      "не доверительный интервал",
    );
    expect(estimate.independentSources).toBe(1);
    expect(estimate.minimum).toBeNull();
    expect(
      indexRange(row, { ...input, rangeSummaries: [] }, "2026-12-04").minimum,
    ).toBe(38.2);
    for (const change of [
      {
        profile:
          "ftj:sn-cash:UK supplier; delivery destination not stated:unknown",
      },
      { termsSha256: "b".repeat(64) },
      { anchorUsdKg: 41.901 },
      { unit: "USD/ton" },
      { minimumDate: "2026-01-01" },
      { sourceUrl: "https://example.test/tin" },
    ]) {
      const bad = {
        ...row,
        analytical: { ...estimate, currentRange: { ...r.range, ...change } },
      };
      expect(
        indexRange(
          bad as typeof row,
          { ...input, rangeSummaries: [] },
          "2026-12-03",
        ).minimum,
      ).toBeNull();
    }
  });
  it("admits only the reviewed chromium product history and keeps it distinct from cobalt, tax adjustments and model error", () => {
    const { input } = unifiedIndexFixture(),
      profile =
        "specmetal-references:CR:USD_kg:product:tax_unknown:region_undisclosed",
      summary = summarizeRange(
        [
          { date: "2026-12-02", value: 9.541 },
          { date: "2026-12-03", value: 9.545 },
        ],
        { date: "2026-12-03", value: 9.545 },
        {
          metalId: "chromium",
          sourceId: "specmetal-references-extended",
          profile,
          sourceUrl: "https://specmetal.ru/mirovye-ceny/cena-na-hrom",
          documentSha256: hash,
          termsSha256:
            "d26c51db2c5e1aebfdb4085953a81aef15d329c1a9e158bf073e0ef13127c711",
        },
        "2026-12-03",
      ),
      row = {
        metalId: "chromium",
        usdKg: 9.545,
        minimum: null,
        maximum: null,
        sourceAsOf: "2026-12-03",
        seriesKey: profile,
        taxStatus: "unknown",
        massBasis: "product",
        analytical: {
          method: "dated_published_reference_anchor_no_unmeasured_adjustment",
          inputs: [],
          currentRange: summary,
        },
      };
    expect(
      indexRange(row, { ...input, rangeSummaries: [] }, "2026-12-03"),
    ).toMatchObject({
      minimum: 9.541,
      maximum: 9.545,
      rangeEvidence: {
        kind: "historical_observed_envelope",
        observations: 2,
        confidenceLevel: null,
      },
    });
    for (const change of [
      { profile: "specmetal-references:CR:oxide" },
      { sourceUrl: "https://specmetal.ru/mirovye-ceny/lme-kobalt" },
      { termsSha256: "b".repeat(64) },
      { taxStatus: "excluded" },
      { end: "2026-12-04" },
    ]) {
      const bad = {
        ...row,
        analytical: {
          ...row.analytical,
          currentRange: { ...summary, ...change },
        },
      };
      expect(
        indexRange(
          bad as typeof row,
          { ...input, rangeSummaries: [] },
          "2026-12-03",
        ).minimum,
      ).toBeNull();
    }
  });
});
