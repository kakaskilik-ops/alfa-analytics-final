import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  parseNbsSurvey,
  discoverNbsArticles,
  NBS_BOOTSTRAP,
  nbsSurveyContext,
} from "../../shared/nbsMarketSurvey";
import { evaluateMarketModels } from "../../shared/marketEngineModels";
import {
  parseSurveyReferences,
  selectPrimaryPrices,
} from "../services/displayedPrices";
const html = readFileSync("tests/fixtures/prices/nbs-nov2026.html", "utf8");
const now = Date.parse("2026-12-02T10:00:00Z");
const rows = () => parseNbsSurvey(html, NBS_BOOTSTRAP[0], now);
// Test-only FX arithmetic, not a production seed or independently verified currency quote.
const fx = [
  {
    base_currency: "CNY",
    quote_currency: "USD",
    rate: 0.125,
    rate_date: "2026-11-20T00:00:00Z",
    source_url: "https://example.test/TEST_ONLY_FX",
  },
];
describe("official NBS ten-day wholesale price statistics", () => {
  it("matches actual published values, specifications, period and publication timezone", () => {
    const r = rows();
    expect(r.map((x) => [x.metal_id, x.value, x.unit])).toEqual([
      ["copper", 107780.7, "CNY/ton"],
      ["aluminum", 22800, "CNY/ton"],
      ["zinc", 25034.3, "CNY/ton"],
    ]);
    expect(r[0].details).toMatchObject({
      grade: "1#; Cu+Ag ≥99,95%",
      periodStart: "2026-11-11",
      periodEnd: "2026-11-20",
      publishedAt: "2026-11-24T01:30:00.000Z",
      taxStatus: "unknown",
      vatRate: null,
      commercialPrice: false,
      priceInput: false,
    });
  });
  it("tolerates identical desktop/mobile copies but refuses conflicting numeric copies", () => {
    expect(parseNbsSurvey(html + html, NBS_BOOTSTRAP[0], now)).toHaveLength(3);
    expect(() =>
      parseNbsSurvey(
        html + html.replace("107780.7", "107781.7"),
        NBS_BOOTSTRAP[0],
        now,
      ),
    ).toThrow("nbs_conflicting_copies");
  });
  it.each([
    (s: string) => s.split("A00").join("A01"),
    (s: string) => s.split("107780.7").join("0"),
    (s: string) => s.split("25034.3").join("99999"),
    (s: string) => s.split("≥99.95%").join("≥99.9%"),
    (s: string) => s.split("11月中旬").join("13月中旬"),
    (s: string) => s.split("2026/11/24 09:30").join("2026/11/31 09:30"),
    (s: string) => s.split("2026/11/24 09:30").join("2026/12/03 09:30"),
  ])("fails closed on corrupted grade/value/period/method metadata", (mutate) =>
    expect(() => parseNbsSurvey(mutate(html), NBS_BOOTSTRAP[0], now)).toThrow(),
  );
  it("discovers and canonicalizes actual publisher aliases without following arbitrary endpoints", () => {
    const index =
      '<a href="./202611/t20261123_1965935.html">2026年11月中旬流通领域重要生产资料市场价格变动情况</a><a href="https://evil.test/sj/zxfb/202611/t20261123_1965935.html">流通领域重要生产资料市场价格</a>';
    expect(discoverNbsArticles(index)).toEqual([NBS_BOOTSTRAP[0]]);
    expect(() => parseNbsSurvey(html, "https://evil.test/nbs", now)).toThrow(
      "nbs_invalid_source",
    );
  });
  it("requires exact dated and unambiguous FX; does not invent a VAT-exclusive view or source range", () => {
    const c = nbsSurveyContext(rows(), fx);
    expect(c[0].convertedUsdKg).toBeCloseTo((107780.7 * 0.125) / 1000, 12);
    expect(c[0].taxStatus).toBe("unknown");
    expect(c[0].vatRate).toBe(null);
    expect(nbsSurveyContext(rows(), [])[0].convertedUsdKg).toBe(null);
    expect(
      nbsSurveyContext(rows(), [{ ...fx[0], rate_date: "2026-11-19" }])[0]
        .convertedUsdKg,
    ).toBe(null);
    expect(
      nbsSurveyContext(rows(), [...fx, { ...fx[0], rate: 0.126 }])[0]
        .convertedUsdKg,
    ).toBe(null);
  });
  it("retains the data as separate reference observations on both price surfaces without increasing commercial coverage", () => {
    const report = evaluateMarketModels(
      { permissions: [], observations: [], context: { signals: rows(), fx } },
      now,
    );
    expect(report.calculatedMetalCount).toBe(0);
    const prices = parseSurveyReferences(report, now);
    expect(prices).toHaveLength(3);
    expect(prices[0]).toMatchObject({
      category: "survey_reference",
      taxStatus: "unknown",
      originalUnit: "CNY/т",
      observedOn: "2026-11-20",
      marketRegion: "Asia",
      sourceName: "NBS China",
    });
    expect(prices[0].minimumPerKg).toBeUndefined();
    expect(prices[0].maximumPerKg).toBeUndefined();
    const owner = {
      ...prices[0],
      category: "owner_reference" as const,
      observationId: "TEST_ONLY_OWNER",
    };
    const selected = selectPrimaryPrices([owner, ...prices]);
    expect(selected.find((p) => p.metalId === owner.metalId)?.category).toBe(
      "owner_reference",
    );
    expect(
      selected.find((p) => p.metalId === owner.metalId)?.alternatives?.[0]
        .sourceName,
    ).toBe("NBS China");
    expect(selectPrimaryPrices(prices, "Europe")).toEqual([]);
  });
});
