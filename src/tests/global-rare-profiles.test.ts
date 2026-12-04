import { describe, expect, it } from "vitest";
import { GLOBAL_RARE_PROFILES, globalRareObservation, parseGlobalRareFact, verifyGlobalRareCatalog, type GlobalRareMetal } from "../../shared/globalRareProfiles";

const now = Date.parse("2026-12-03T23:00:00Z");
function fixture(metal: GlobalRareMetal, values: number[], dates = ["02.12.2026", "03.12.2026"]) {
  const p = GLOBAL_RARE_PROFILES[metal];
  return `<h1>${p.title}</h1>${p.grade ? `<div class="sub"><strong>Содержание:</strong> ${p.grade}</div>` : ""}<div class="sub"><strong>Индекс металла:</strong> ${p.code}</div><script>var item = ${JSON.stringify({ label: p.chartUnit, labels: dates, data: values })};</script>`;
}
describe("additional Specmetal profiles", () => {
  it("converts verified chromium tonne prices exactly and retains unknown rights/tax context", () => {
    const fact = parseGlobalRareFact(fixture("chromium", [9541, 9545]), "chromium", now);
    expect(fact.value).toBe(9.545);
    expect(fact.originalValue).toBe(9545);
    expect(fact.date).toBe("2026-12-03");
    expect(fact.grade).toBe("Cr≥99%");
    expect(fact.publicRedistribution).toBe(false);
    expect(fact.independenceGroup).toBe("specmetal-undisclosed-upstream");
  });
  it("never infers cobalt grade, physical spot basis or independent LME provenance", () => {
    const fact = parseGlobalRareFact(fixture("cobalt", [33080, 46150], ["23.11.2026", "01.12.2026"]), "cobalt", now);
    expect(fact.value).toBe(46.15);
    expect(fact.grade).toBeNull();
    expect(fact.independenceGroup).toBe("specmetal-undisclosed-upstream");
  });
  it("rejects unit drift, grade drift, duplicate dates, future and invalid values", () => {
    expect(() => parseGlobalRareFact(fixture("chromium", [9541, 9545]).replace("USD за т", "USD за кг"), "chromium", now)).toThrow("unit_or_schema");
    expect(() => parseGlobalRareFact(fixture("chromium", [9541, 9545]).replace("Cr≥99%", "Cr2O3"), "chromium", now)).toThrow("specification_changed");
    expect(() => parseGlobalRareFact(fixture("chromium", [9541, 9545], ["03.12.2026", "03.12.2026"]), "chromium", now)).toThrow("conflict");
    expect(() => parseGlobalRareFact(fixture("chromium", [9541, 9545], ["03.12.2026", "04.12.2026"]), "chromium", now)).toThrow("future");
    expect(() => parseGlobalRareFact(fixture("chromium", [9541, 0]), "chromium", now)).toThrow("price");
  });
  it("requires exact list/detail agreement in original units", () => {
    const fact = parseGlobalRareFact(fixture("chromium", [9541, 9545]), "chromium", now);
    const catalog = `<a href="mirovye-ceny/cena-na-hrom" class="world-prices-item-wrapper"><div class="world-prices-label">Цена на ХРОМ</div><div class="worldprice-x3">9545.00</div><div class="world-last-price-date">03.12.2026</div></a>`;
    expect(() => verifyGlobalRareCatalog(catalog, fact)).not.toThrow();
    expect(() => verifyGlobalRareCatalog(catalog.replace("9545.00", "9.545"), fact)).toThrow("mismatch");
  });
  it("preserves raw units and quarantines uncorroborated cobalt", () => {
    const fact = parseGlobalRareFact(fixture("cobalt", [33080, 46150], ["23.11.2026", "01.12.2026"]), "cobalt", now);
    const row = globalRareObservation(fact, "a".repeat(64), "b".repeat(64), now);
    expect(row.value).toBe(46150);
    expect(row.unit).toBe("USD/t");
    expect(row.quality.status).toBe("quarantined");
    expect(row.isPriceInput).toBe(false);
    expect(row.provenance.normalization).toMatchObject({ value: 46.15, factor: 0.001 });
    expect(row.provenance.lastChangePercent).toBeCloseTo(39.5103, 3);
  });
});
