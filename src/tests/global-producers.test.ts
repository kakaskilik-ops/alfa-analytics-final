import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  FCX_SEC_RELEASE,
  parseFcxQuarterlyRealizations,
} from "../../shared/globalProducerEvidence";

const fixture = readFileSync(
  "tests/fixtures/global-producers/fcx-q3-2026.txt",
  "utf8",
);
const now = Date.parse("2026-12-03T23:00:00Z");
const sha = "ee009c1e8da94b4a44c2daecc28913a25e2f63f2585b9595a64e199ce9d648bc";

describe("public regulatory producer statistics stay separate from physical spot prices", () => {
  it("reconciles independent FCX source values with correct quarter and contained units", () => {
    const rows = parseFcxQuarterlyRealizations(fixture, sha, now);
    expect(rows.map((r) => [r.metalIds[0], r.value, r.unit])).toEqual([
      ["copper", 6.54, "USD/lb contained Cu"],
      ["molybdenum", 32.46, "USD/lb contained Mo"],
    ]);
    expect(rows[1].specification.salesRecoverableLb).toBe(22_000_000);
    expect(rows[0].specification.salesRecoverableLb).toBe(749_000_000);
    for (const row of rows) {
      expect(row.kind).toBe("statistical_indicator");
      expect(row.isPriceInput).toBe(false);
      expect(row.periodStart).toBe("2026-07-01");
      expect(row.periodEnd).toBe("2026-09-30");
      expect(row.sourceUrl).toBe(FCX_SEC_RELEASE);
      expect(row.specification.taxStatus).toBe("unknown");
      expect(row.provenance.admitAsPhysicalPrice).toBe(false);
    }
  });

  it("never promotes the acquisition time to a current quote date", () => {
    const later = parseFcxQuarterlyRealizations(fixture, sha, now + 86_400_000);
    expect(later[1].periodEnd).toBe("2026-09-30");
    expect(later[1].recordKey).toBe("fcx:2026Q3:molybdenum:realized");
    expect(later[1].sourceUpdatedAt).toBeNull();
    expect(later).toEqual(parseFcxQuarterlyRealizations(fixture, sha, now));
  });

  it("fails closed on switched product/units, forecast, date, shifted columns, invalid values and duplicates", () => {
    for (
      const bad of [
        fixture.replace(
          "millions of recoverable pounds",
          "tonnes of pure metal",
        ),
        fixture.replace(
          "Molybdenum (millions of recoverable pounds)",
          "Molybdenum oxide (millions of recoverable pounds)",
        ),
        fixture.replace(/Average realized price/g, "Forecast price"),
        fixture.replace("2026 2025 2026 2025", "2025 2026 2025 2026"),
        fixture.replace("October 27, 2026", "December 4, 2026"),
        fixture.replace("$ 32.46", "$ 0.00"),
        fixture.replace("$ 32.46", "$ 1e9999"),
        fixture.replace(
          "$ 32.46 $ 24.07 $ 28.70 $ 22.22",
          "$ 32.46 $ 24.07 $ 28.70",
        ),
        fixture + fixture,
        "x".repeat(3 * 1024 * 1024 + 1),
      ]
    ) expect(() => parseFcxQuarterlyRealizations(bad, sha, now)).toThrow();
    expect(() => parseFcxQuarterlyRealizations(fixture, "invalid", now))
      .toThrow();
    expect(() =>
      parseFcxQuarterlyRealizations(fixture, sha, Date.parse("2026-10-26"))
    ).toThrow();
  });
});
