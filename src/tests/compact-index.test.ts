import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  parseLatestIndexReport,
  indexValue,
  formatIndexPrice,
} from "../services/alfaIndex";
import { compactIndexReports } from "../../tests/helpers/compact-index";
const { latest } = compactIndexReports();
describe("home reads saved ALFA INDEX values without a valuation or historical price fallback", () => {
  it("accepts one complete saved 13-metal report and uses its exact RUB/USD values, including contained-metal prices", () => {
    expect(parseLatestIndexReport(latest)).toBe(latest);
    for (const m of latest.metals) {
      expect(indexValue(m, "USD")).toBe(m.usdKg);
      expect(indexValue(m, "RUB")).toBe(m.rubKg);
      if (m.usdKg === null)
        expect(formatIndexPrice(indexValue(m, "USD"))).toBe("Нет данных");
    }
    expect(latest.experimentalMetals).toBe(8);
    expect(
      latest.metals.find((m) => m.metalId === "ferrotungsten")?.massBasis,
    ).toBe("contained_w");
    expect(indexValue(undefined, "USD")).toBeNull();
    expect(formatIndexPrice(0)).toBe("Нет данных");
  });
  it("rejects malformed, duplicate, nonfinite, zero and mixed historical snapshots instead of displaying invented or fallback prices", () => {
    for (const bad of [
      null,
      {},
      { ...latest, scope: "public" },
      { ...latest, metals: latest.metals.slice(1) },
      {
        ...latest,
        metals: latest.metals.map((m, i) => (i === 1 ? latest.metals[0] : m)),
      },
      {
        ...latest,
        metals: latest.metals.map((m, i) =>
          i === 0 ? { ...m, usdKg: Infinity } : m,
        ),
      },
      {
        ...latest,
        metals: latest.metals.map((m, i) => (i === 0 ? { ...m, usdKg: 0 } : m)),
      },
      {
        ...latest,
        metals: latest.metals.map((m, i) =>
          i === 0 ? { ...m, usdKg: null, rubKg: 100 } : m,
        ),
      },
      { ...latest, generatedAt: "not-a-date" },
    ])
      expect(parseLatestIndexReport(bad)).toBeNull();
  });
  it("keeps the approved homepage, authentication, existing migrations and reviewed pricing invariants", () => {
    const lock = JSON.parse(
      readFileSync("research/compact-home-invariants.json", "utf8"),
    );
    for (const [file, expected] of Object.entries(lock.sha256))
      expect(
        createHash("sha256").update(readFileSync(file)).digest("hex"),
        file,
      ).toBe(expected);
    const home = readFileSync("src/pages/MarketPage.tsx", "utf8");
    expect(home).not.toContain("fetchPrimaryPrices");
    expect(home).not.toContain("QuotesTable");
    expect(home).not.toContain("private_market_references");
  });
});
