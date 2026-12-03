import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  RARE_METALS,
  RARE_PUBLISHER,
  RARE_RIGHTS_SCOPE,
  parseRareFact,
  verifyRareCatalog,
  rareObservation,
  admittedRareEvidence,
  type RareMetal,
} from "../../shared/rareMetalPrices";
import { runMarketEngine4 } from "../../shared/marketEngine4";
import { actualAdaptiveInput } from "../../tests/helpers/adaptive-input";
import { actualHybridPoints } from "../../tests/helpers/hybrid-input";
import { indexWorkbookSheets } from "../../shared/indexWorkbook";
import { parseLatestIndexReport, indexValue } from "../services/alfaIndex";
const now = Date.parse("2026-12-03T13:00:00Z"),
  read = (file: string) =>
    readFileSync(`tests/fixtures/rare-metals/${file}`, "utf8"),
  values = {
    tungsten: 187,
    molybdenum: 91.48,
    zirconium: 18.32,
    niobium: 95.62,
    tantalum: 911.02,
  },
  digest = (s: string) => createHash("sha256").update(s).digest("hex"),
  fact = (metal: RareMetal) => parseRareFact(read(metal + ".html"), metal, now),
  record = (metal: RareMetal) => {
    const f = fact(metal);
    return rareObservation(f, digest(JSON.stringify(f)), "a".repeat(64), now);
  };
describe("dated Russian industrial references, never fabricated current wholesale prices", () => {
  it("reconciles all five real numeric excerpts, exact grade, USD/kg and publisher date", () => {
    for (const metal of RARE_METALS) {
      const f = fact(metal);
      verifyRareCatalog(read("catalog.html"), f);
      expect(f.value).toBe(values[metal]);
      expect(f.date).toBe(metal === "tungsten" ? "2026-12-02" : "2026-12-01");
      expect(record(metal).specification.taxStatus).toBe("unknown");
      expect(record(metal).provenance.rightsScope).toBe(RARE_RIGHTS_SCOPE);
    }
  });
  it("rejects switched units, changed purity/form, compound/ferroalloy titles and chart expressions", () => {
    const raw = read("tungsten.html");
    for (const bad of [
      raw.replace("USD за кг", "USD за тонну"),
      raw.replace("W≥99.9%", "WO3≥99.9%"),
      raw.replace(/ВОЛЬФРАМОВЫЙ ШТАБИК/g, "ФЕРРОВОЛЬФРАМ"),
      raw.replace(/TUNG:BR/g, "TUNG:PW"),
      raw.replace("var item = ", "var item = eval("),
      raw + raw,
      "x".repeat(524289),
    ])
      expect(() => parseRareFact(bad, "tungsten", now)).toThrow();
  });
  it("rejects future/invalid dates and missing, nonpositive or conflicting numeric points", () => {
    const raw = read("tantalum.html");
    for (const bad of [
      raw.replace("01.12.2026", "04.12.2026"),
      raw.replace("01.12.2026", "31.11.2026"),
      raw.replace("911.02", "0"),
      raw.replace("911.02", "-1"),
      raw.replace("911.02", "null"),
      raw.replace("911.02", "1e9999"),
      raw.replace("11.11.2026", "01.12.2026"),
    ])
      expect(() => parseRareFact(bad, "tantalum", now)).toThrow();
  });
  it("never falls back to a neighbouring oxide or silently accepts list/chart conflicts", () => {
    const f = fact("molybdenum");
    for (const bad of [
      read("catalog.html").replace("91.48", "36.80"),
      read("catalog.html").replace(
        /mirovye-ceny\/molibden/g,
        "mirovye-ceny/oxide",
      ),
      read("catalog.html").replace("01.12.2026", "04.12.2026"),
    ])
      expect(() => verifyRareCatalog(bad, f)).toThrow();
  });
  it("rechecks age, metadata, citation and private scope at calculation time", () => {
    const r = record("niobium");
    expect(admittedRareEvidence([r], "niobium", "2026-12-03")).toHaveLength(1);
    expect(admittedRareEvidence([r], "niobium", "2026-12-09")).toHaveLength(0);
    expect(admittedRareEvidence([r], "niobium", "2026-11-30")).toHaveLength(0);
    for (const bad of [
      { ...r, currency: "RUB" },
      { ...r, sourceUrl: "https://example.test/quote" },
      { ...r, specification: { ...r.specification, taxStatus: "excluded" } },
      { ...r, provenance: { ...r.provenance, publicRedistribution: true } },
      { ...r, provenance: { ...r.provenance, catalogReconciled: false } },
      { ...r, quality: { status: "quarantined", reasons: ["stale"] } },
    ])
      expect(
        admittedRareEvidence([bad] as (typeof r)[], "niobium", "2026-12-03"),
      ).toHaveLength(0);
  });
  it("adds five preliminary estimates to the eight real fixture estimates, preserving every existing price, history and public flag", () => {
    const input = actualAdaptiveInput();
    input.market.observedOn = "2026-12-03";
    input.relatedMarkets = actualHybridPoints();
    input.rubFx = JSON.parse(
      readFileSync("tests/fixtures/index4/public-fx-2026-12-03.json", "utf8"),
    ).fx;
    const before = runMarketEngine4(input, now);
    input.rareReferences = RARE_METALS.map(record);
    const after = runMarketEngine4(input, now);
    expect(before.experimentalMetals).toBe(8);
    expect(after.experimentalMetals).toBe(13);
    expect(after.validatedMetals).toBe(0);
    expect(after.publicPriceWrites).toBe(false);
    expect(parseLatestIndexReport(after)).toBe(after);
    for (const m of after.metals) {
      const old = before.metals.find((r) => r.metalId === m.metalId)!;
      if (RARE_METALS.includes(m.metalId as RareMetal)) {
        expect(m.usdKg).toBe(values[m.metalId as RareMetal]);
        expect(m.rubKg).toBeCloseTo(m.usdKg! * input.rubFx!.rate, 10);
        expect(indexValue(m, "USD")).toBe(m.usdKg);
        expect(indexValue(m, "RUB")).toBe(m.rubKg);
        expect(m.category).toBe("preliminary");
        expect(m.comparisonSpec).toBeNull();
        expect(m.independentSources).toBe(1);
        expect(m.analytical!.inputs[0].publisher).toBe(RARE_PUBLISHER);
        expect(m.minimum).toBeNull();
        expect(m.maximum).toBeNull();
        expect(m.taxStatus).toBe("unknown");
        expect(m.sourceAsOf).not.toBe(m.calculatedOn);
        expect(m.analytical!.timeModel).toBeNull();
        expect(m.analytical!.method).toBe(
          "dated_published_reference_anchor_no_unmeasured_adjustment",
        );
        expect(m.analytical!.limitations.join(" ")).toContain("НДС");
      } else expect(m).toEqual(old);
      expect(m.commercialValidated).toBe(false);
      expect(m.eligiblePublic).toBe(false);
    }
    const sheet = indexWorkbookSheets(after, {})[0];
    expect(sheet.rows).toHaveLength(14);
    for (const row of sheet.rows.slice(1)) {
      expect(row[3]).toBeNull();
      expect(row[4]).toBeNull();
    }
  });
  it("never invents independence from repeated dates, mirrors or duplicated copies", () => {
    const input = actualAdaptiveInput();
    input.market.observedOn = "2026-12-03";
    const r = record("tungsten");
    input.rareReferences = [r, r, record("niobium")];
    const m = runMarketEngine4(input, now).metals.find(
      (m) => m.metalId === "tungsten",
    )!;
    expect(m.independentSources).toBe(1);
    expect(m.usdKg).toBe(187);
  });
});
