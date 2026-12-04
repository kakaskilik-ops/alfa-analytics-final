import { describe, expect, it } from "vitest";
import { centerTender, filterTenders, monitorTender } from "@/services/tenders";
import type { CenterRow } from "@/services/dataCenter";
import type { MonitorRow } from "@/services/monitor";

const row = { id: "test", source_id: "prozorro", record_key: "fixture", kind: "signed_contract", metal_ids: ["tungsten"], value: 100000, currency: "UAH", unit: null, period_start: "2026-12-01", period_end: "2026-12-01", source_url: "https://prozorro.gov.ua/tender/test", quality_status: "accepted", record: { metalIds: ["tungsten"], region: "Украина; юрисдикция реестра", title: "Поставка вольфрама", specification: { taxStatus: "included" }, quantity: 100, quantityUnit: "KGM", unitPrice: null, allocatedToMetal: false, includesServices: null } } as unknown as CenterRow;
describe("tender disclosure", () => {
  it("keeps contract total distinct from metal unit price", () => {
    const t = centerTender(row)!;
    expect(t.amount).toBe(100000); expect(t.unitPrice).toBeNull();
    expect(t.amountBasis).toContain("не цена металла"); expect(t.stageLabel).toBe("Подписанный контракт");
    expect(t.countryBasis).toBe("registry"); expect(t.direction).toBe("purchase");
  });
  it("does not inherit tender quantity into award or infer direction", () => {
    const t = centerTender({ ...row, kind: "contract_award", record: { ...row.record, quantity: null, quantityUnit: null } })!;
    expect(t.quantity).toBeNull(); expect(t.unitPrice).toBeNull(); expect(t.direction).toBe("purchase");
  });
  it("separates initial budget, award and signed contract and excludes price series", () => {
    expect(centerTender({ ...row, kind: "tender_estimate" })!.stageLabel).toContain("НМЦК");
    expect(centerTender({ ...row, kind: "contract_award" })!.stageLabel).toBe("Присуждение контракта");
    expect(centerTender({ ...row, kind: "published_assessment" })).toBeNull();
    expect(centerTender({ ...row, source_url: "javascript:alert(1)" })).toBeNull();
  });
  it("filters actual records by metal country stage direction and search", () => {
    const t = centerTender(row)!; const f = { metal: "tungsten", country: "Украина", stage: "signed_contract", direction: "purchase", search: "вольфрам" };
    expect(filterTenders([t], f)).toHaveLength(1);
    expect(filterTenders([t], { ...f, metal: "tantalum" })).toHaveLength(0);
    expect(filterTenders([t], { ...f, direction: "sale" })).toHaveLength(0);
  });
  it("keeps direction unknown for an unclassified registry without explicit evidence", () => {
    expect(centerTender({ ...row, source_id: "unclassified" })!.direction).toBe("unknown");
    expect(centerTender({ ...row, source_id: "auction", record: { ...row.record, direction: "sale" } })!.direction).toBe("sale");
  });
  it("does not expose monitor unit price unless allocated/comparable/no-services", () => {
    const event = { id: "m", sourceId: "ted", data: { title: "Copper", metalIds: ["copper"], sourceUrl: "https://ted.europa.eu/test", stage: "award", amount: "1000", currency: "EUR", priceKind: "award", singleMaterialLine: true, includesServices: null, comparable: true, pricePerKg: "10", reviewReasons: [], country: "FR", countryBasis: "buyer" } } as unknown as MonitorRow;
    expect(monitorTender(event)!.unitPrice).toBeNull();
    expect(monitorTender({ ...event, data: { ...event.data, includesServices: false } })!.unitPrice).toBe(10);
  });
});
