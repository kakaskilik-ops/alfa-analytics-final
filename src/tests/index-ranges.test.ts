import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { summarizeRange, indexRange } from "../../shared/indexRanges";
import { parseTinRange, TIN_PROFILE } from "../../shared/tinRangeHistory";
import { parseRareRange } from "../../shared/rareMetalPrices";
import { runMarketEngine4 } from "../../shared/marketEngine4";
import { unifiedIndexFixture } from "../../tests/helpers/unified-index";
const read = (s: string) =>
    readFileSync("tests/fixtures/index-ranges/" + s, "utf8"),
  now = Date.parse("2026-12-03T14:50:00Z"),
  hash = "a".repeat(64);
describe("Grounded range enrichment, unchanged own price centers", () => {
  it("fills all thirteen ranges from real saved summaries, surveys, supplier bounds and model errors without changing core values or source counts", () => {
    const { input, report } = unifiedIndexFixture(),
      old = runMarketEngine4({ ...input, rangeSummaries: [] }, now);
    expect(report.metals).toHaveLength(13);
    for (const [i, r] of report.metals.entries()) {
      expect(r.usdKg).toBeGreaterThan(0);
      expect(r.minimum).not.toBeNull();
      expect(r.maximum).not.toBeNull();
      expect(r.minimum!).toBeLessThanOrEqual(r.usdKg!);
      expect(r.maximum!).toBeGreaterThanOrEqual(r.usdKg!);
      for (const k of [
        "usdKg",
        "rubKg",
        "seriesKey",
        "taxStatus",
        "massBasis",
        "independentSources",
        "sourceAsOf",
        "category",
        "benchmark",
      ] as const)
        expect(r[k]).toEqual(old.metals[i][k]);
      expect(r.rangeEvidence).not.toBeNull();
      expect(r.rangeEvidence?.confidenceLevel).toBeNull();
      expect(r.commercialValidated).toBe(false);
    }
    expect(report.metals.find((m) => m.metalId === "tungsten")).toMatchObject({
      minimum: 177.5,
      maximum: 217.5,
      rangeEvidence: { kind: "historical_observed_envelope", observations: 5 },
    });
    expect(report.metals.find((m) => m.metalId === "tin")).toMatchObject({
      minimum: 38.2,
      maximum: 55.1,
      independentSources: 1,
    });
    expect(
      report.metals.find((m) => m.metalId === "ferromolybdenum")?.rangeEvidence
        ?.kind,
    ).toBe("published_range");
  });
  it("parses only cash tin, reconciles the exact 16 November anchor, converts USD/ton correctly, never takes the futures or stock column", () => {
    const s = parseTinRange(
      read("tin-excerpt.html"),
      read("tin-overview.html"),
      { date: "2026-11-16", value: 46.895 },
      hash,
      hash,
      now,
    );
    expect(s).toMatchObject({
      minimum: 38.2,
      maximum: 55.1,
      anchorUsdKg: 46.895,
      profile: TIN_PROFILE,
      count: 5,
    });
    for (const [raw, overview, anchor] of [
      [
        read("tin-excerpt.html").replace(
          "LME Tin Cash-Settlement",
          "LME Nickel Cash-Settlement",
        ),
        read("tin-overview.html"),
        46.895,
      ],
      [
        read("tin-excerpt.html"),
        read("tin-overview.html").replace("US Dollar per ton", "Euro per ton"),
        46.895,
      ],
      [read("tin-excerpt.html"), read("tin-overview.html"), 46.89],
    ] as const)
      expect(() =>
        parseTinRange(
          raw,
          overview,
          { date: "2026-11-16", value: anchor },
          hash,
          hash,
          now,
        ),
      ).toThrow();
  });
  it("rejects same-day anchor mismatch, unknown units, spec changes, stale history, future points and conflicting duplicates", () => {
    const { input, report } = unifiedIndexFixture(),
      row = report.metals.find((m) => m.metalId === "tungsten")!,
      empty = { ...row, minimum: null, maximum: null };
    for (const change of [
      { profile: "oxide" },
      { anchorUsdKg: 188 },
      { unit: "CNY/ton" },
      { massBasis: "contained_w" },
      { taxStatus: "excluded" },
      { asOf: "2026-11-01" },
      { start: "2025-01-01" },
      { minimum: 0 },
      { maximum: 100 },
      { sourceUrl: "https://example.test/" },
    ]) {
      const summaries = input.rangeSummaries!.map((s) =>
        s.metalId === "tungsten" ? { ...s, ...change } : s,
      );
      expect(
        indexRange(
          empty,
          { ...input, rangeSummaries: summaries } as typeof input,
          "2026-12-03",
        ).minimum,
      ).toBeNull();
    }
    const s = input.rangeSummaries![0],
      meta = {
        metalId: s.metalId,
        profile: s.profile,
        sourceId: s.sourceId,
        sourceUrl: s.sourceUrl,
        documentSha256: hash,
        termsSha256: hash,
      };
    for (const points of [
      [{ date: "2026-12-04", value: 187 }],
      [
        { date: "2026-12-01", value: 187 },
        { date: "2026-12-01", value: 188 },
      ],
      [{ date: "2026-12-01", value: 0 }],
      [{ date: "2026-09-01", value: 187 }],
    ])
      expect(() =>
        summarizeRange(
          points,
          { date: "2026-12-01", value: 187 },
          meta,
          "2026-12-03",
        ),
      ).toThrow();
  });
  it("rare range summaries contain descriptive numbers only and require the same validated product chart", () => {
    const raw = readFileSync(
        "tests/fixtures/rare-metals/tungsten.html",
        "utf8",
      ),
      s = parseRareRange(raw, "tungsten", hash, hash, now);
    expect(s.minimum).toBe(187);
    expect(s.maximum).toBe(187);
    expect(s.count).toBe(2);
    expect(s).not.toHaveProperty("prices");
    expect(() =>
      parseRareRange(
        raw.replace("W≥99.9%", "WO3≥99.9%"),
        "tungsten",
        hash,
        hash,
        now,
      ),
    ).toThrow();
  });
  it("NBS uses like-for-like period means and the exact saved currency conversion, never claims an error confidence band or deducts VAT", () => {
    const { report } = unifiedIndexFixture(),
      al = report.metals.find((m) => m.metalId === "aluminum")!;
    expect(al.rangeEvidence?.kind).toBe("historical_observed_envelope");
    expect(al.rangeEvidence?.limitations.join(" ")).toContain(
      "НДС не вычитался",
    );
    expect(al.taxStatus).toBe("unknown");
  });
});
