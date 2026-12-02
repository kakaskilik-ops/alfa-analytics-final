import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { bcrpRequest, decodeBcrp, parseBcrp, bcrpDay } from "../../shared/bcrp";
const raw = readFileSync("tests/fixtures/data-center/bcrp.response", "utf8"),
  now = Date.parse("2026-12-02T14:00:00Z"),
  url = bcrpRequest(now);
describe("real BCRP daily references, distinct from physical commercial assessments", () => {
  it("retains the authentic units, Reuters lineage and latest observed day; converts cents/lb exactly", () => {
    const rows = parseBcrp(raw, url, now),
      latest = rows.filter((r) => r.periodStart === "2026-11-30");
    expect(rows).toHaveLength(126);
    expect(bcrpDay("03.Set.26")).toBe("2026-09-03");
    expect(latest).toHaveLength(2);
    expect(latest[0].value).toBe(552.339434422926);
    expect(latest[0].specification.displayUsdPerKg).toBeCloseTo(
      (552.339434422926 * 0.01) / 0.45359237,
      12,
    );
    expect(latest[1].value).toBe(168.509565443441);
    expect(
      rows.every(
        (r) =>
          r.unit === "US_cent/lb" &&
          r.kind === "statistical_indicator" &&
          r.isPriceInput === false &&
          r.specification.vatStatus === "unknown" &&
          r.specification.commercialPriceEligible === false,
      ),
    ).toBe(true);
    expect(
      rows.every(
        (r) =>
          r.specification.independenceGroup === "reuters_london_reference" &&
          r.provenance.rangePublished === false,
      ),
    ).toBe(true);
    expect(
      rows.some((r) => r.periodStart! > "2026-11-30" || r.value === 0),
    ).toBe(false);
  });
  it("archives and flags exactly the known vendor PHP notice, rejects all arbitrary suffixes and malformed JSON", () => {
    const decoded = decodeBcrp(raw);
    expect(decoded.warning).toBe("bcrp_appended_php_notice_1862");
    expect(decodeBcrp(JSON.stringify(decoded.body)).warning).toBeNull();
    for (const bad of [
      raw + "<script>alert(1)</script>",
      raw.replace("Undefined offset: 1", "Database password error"),
      raw.replace("1862</i>", "1863</i>"),
      JSON.stringify(decoded.body) + "unreviewed garbage",
      '{"periods":',
    ])
      expect(() => decodeBcrp(bad)).toThrow();
  });
  it("fails closed on reordered series, unit changes, duplicate dates, future observations and a foreign endpoint", () => {
    const body = () => JSON.parse(JSON.stringify(decodeBcrp(raw).body));
    const units = body();
    units.config.series[0].name = units.config.series[0].name.replace(
      "cUS$",
      "US$",
    );
    const order = body();
    order.config.series.reverse();
    const duplicate = body();
    duplicate.periods.push(duplicate.periods[0]);
    const future = body();
    future.periods[0].name = "02.Dic.26";
    for (const b of [units, order, duplicate, future])
      expect(() => parseBcrp(JSON.stringify(b), url, now - 86400000)).toThrow();
    expect(() =>
      parseBcrp(
        raw,
        url.replace("estadisticas.bcrp.gob.pe", "attacker.example"),
        now,
      ),
    ).toThrow();
    expect(() => bcrpDay("31.Nov.26")).toThrow();
  });
  it("does not create new revisions solely because retrieval day or rolling request window changed", () => {
    const a = parseBcrp(raw, url, now),
      b = parseBcrp(
        raw,
        url.replace("2026-09-03", "2026-09-02"),
        now + 86400000,
      );
    expect(a).toEqual(b);
  });
});
