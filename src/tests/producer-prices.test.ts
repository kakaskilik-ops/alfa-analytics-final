import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  producerDocuments,
  producerFacts,
  producerObservations,
  producerEvidenceProfiles,
  producerRightsAllowed,
  backupProducerDocuments,
  priorProducerDocuments,
  type PdfItem,
  type ProducerEvidence,
} from "../../shared/producerPrices";
import { runMarketEngine4 } from "../../shared/marketEngine4";
import { actualAdaptiveInput } from "../../tests/helpers/adaptive-input";
const read = (p: string) =>
  readFileSync("tests/fixtures/producers/" + p, "utf8");
const now = Date.parse("2026-12-03T08:30:00Z"),
  catalog = read("catalog-excerpt.html"),
  items = JSON.parse(read("selected-price-items.json")),
  fx = JSON.parse(read("inr-usd.json"));
const documents = producerDocuments(catalog, now);
const fixture = (metal: string) =>
  items[metal === "zinc" ? "hzl-current" : "vedanta-alu-current"]
    .items as PdfItem[][];
const original = JSON.parse(read("observations.json"));
const evidence = original.map((r: Record<string, unknown>) => ({
  record_key: r.recordKey,
  metal_ids: r.metalIds,
  value: r.value,
  period_start: r.periodStart,
  source_url: r.sourceUrl,
  record: r,
})) as ProducerEvidence[];
describe("real dated producer evidence", () => {
  it("uses only actually linked BALCO circulars as a reserve; preserves original dates and rejects unreviewed host/credentials/future prices", () => {
    const url =
      "https://d2cwogunyrfjf.cloudfront.net/wp-content/uploads/2026/12/PrimaryAL-PriceList-02.12.2026.pdf";
    const docs = backupProducerDocuments(
      `<a href="${url}">Circular</a><a href="${url}">Duplicate</a><a href="https://d2cwogunyrfjf.cloudfront.net/brochure.pdf">Brochure</a>`,
      now,
    );
    expect(docs).toEqual([{ metal: "aluminum", date: "2026-12-02", url }]);
    expect(() =>
      backupProducerDocuments(
        `<a href="${url.replace("cloudfront.net", "attacker.example")}">bad</a>`,
        now,
      ),
    ).toThrow("dc_producer_document_host");
    expect(() =>
      backupProducerDocuments(`<a href="${url}?token=private">bad</a>`, now),
    ).toThrow("dc_producer_document_host");
    expect(() =>
      backupProducerDocuments(
        `<a href="${url.replace("02.12", "04.12")}">future</a>`,
        now,
      ),
    ).toThrow("dc_producer_no_documents");
    const zinc = documents.filter((d) => d.metal === "zinc");
    expect(priorProducerDocuments(zinc, now)).toEqual(zinc);
    expect(
      priorProducerDocuments(
        zinc.map((d) => ({ ...d, url: "https://attacker.example/price" })),
        now,
      ),
    ).toEqual([]);
  });
  it("uses only dated documents already linked by the public catalogue; never enumerates a bucket or calls an internal API", () => {
    expect(documents.map((d) => [d.metal, d.date])).toEqual([
      ["zinc", "2026-12-03"],
      ["zinc", "2026-11-30"],
      ["aluminum", "2026-12-03"],
      ["aluminum", "2026-12-02"],
    ]);
    expect(() =>
      producerDocuments(
        catalog.replace(
          "purchase-order-moglix.s3.ap-south-1.amazonaws.com",
          "attacker.example",
        ),
        now,
      ),
    ).toThrow("dc_producer_document_host");
    expect(() =>
      producerDocuments(catalog.replace("serverApp-state", "untrusted"), now),
    ).toThrow("dc_producer_catalog_schema");
    expect(
      producerRightsAllowed(
        "The User may freely download, copy, display, exhibit, share for non-commercial purposes only; explicitly acknowledge BALCO.",
      ),
    ).toBe(true);
    expect(
      producerRightsAllowed(
        "Non-commercial reading permitted. Reproduction requires permission.",
      ),
    ).toBe(false);
  });
  it("extracts HZL SHG rather than CGG, lead, depot or quantity-discount prices and retains confirmed tax exclusion", () => {
    const doc = documents.find((d) => d.metal === "zinc")!,
      fact = producerFacts(fixture("zinc"), doc)[0];
    expect(fact.value).toBe(386300);
    expect(fact.taxStatus).toBe("excluded");
    const observed = producerObservations(
      [fact],
      doc,
      fx,
      "a".repeat(64),
      now,
    )[0];
    expect(observed.value).toBe(386300);
    expect(observed.normalization).toMatchObject({
      usdPerKg: 4.168563300000001,
      date: "2026-12-03",
      rate: 0.010791,
    });
    expect(observed.provenance).toMatchObject({
      publicRedistribution: false,
      isIndependentValidation: false,
    });
    expect(observed.minimum).toBe(null);
    expect(observed.maximum).toBe(null);
    expect(observed.isPriceInput).toBe(false);
    expect(() =>
      producerFacts(fixture("zinc"), { ...doc, date: "2026-12-02" }),
    ).toThrow("dc_producer_document_date_mismatch");
    expect(() =>
      producerFacts(
        [fixture("zinc")[0].filter((r) => !r.str.includes("HYDRO-1"))],
        doc,
      ),
    ).toThrow("dc_producer_zinc_row");
  });
  it("uses PDF coordinates when the content stream puts all prices after labels, rejecting neighbouring wire rod and alloy prices", () => {
    const doc = documents.find((d) => d.metal === "aluminum")!,
      unordered = fixture("aluminum").map((p) => [...p].reverse());
    const fact = producerFacts(unordered, doc)[0];
    expect(fact.value).toBe(328500);
    expect(fact.taxStatus).toBe("unknown");
    expect(fact.grade).toContain("99.7%");
    const wrongRow = unordered.map((p) => p.filter((i) => i.str !== "328500"));
    expect(() => producerFacts(wrongRow, doc)).toThrow(
      "dc_producer_aluminum_row",
    );
    expect(() =>
      producerObservations([fact], doc, [], "a".repeat(64), now),
    ).toThrow("dc_producer_fx_unavailable");
    expect(() =>
      producerObservations(
        [fact],
        doc,
        [{ ...fx[0], date: "2026-11-27" }],
        "a".repeat(64),
        now,
      ),
    ).toThrow("dc_producer_fx_unavailable");
    expect(() =>
      producerObservations(
        [fact],
        doc,
        [{ ...fx[0], date: "2026-12-04" }],
        "a".repeat(64),
        now,
      ),
    ).toThrow("dc_producer_fx_unavailable");
  });
  it("preserves original-currency changes without mixing exchange rates, region or publisher counts into the selected forecast", () => {
    const profiles = producerEvidenceProfiles(evidence, "zinc", "2026-12-03");
    expect(profiles).toHaveLength(1);
    expect(profiles[0].originalChangePercent).toBeCloseTo(
      (386300 / 382100 - 1) * 100,
      10,
    );
    expect(profiles[0]).toMatchObject({
      previousOn: "2026-11-30",
      independentValidation: false,
      pooledWithSelectedEstimate: false,
      independentSources: 1,
    });
    const input = actualAdaptiveInput();
    input.market.observedOn = "2026-12-03";
    const before = runMarketEngine4(input, now),
      after = runMarketEngine4({ ...input, producerEvidence: evidence }, now);
    expect(after.experimentalMetals).toBe(before.experimentalMetals);
    expect(after.validatedMetals).toBe(0);
    for (let i = 0; i < 13; i++) {
      expect(after.metals[i].usdKg).toBe(before.metals[i].usdKg);
      expect(after.metals[i].independentSources).toBe(
        before.metals[i].independentSources,
      );
    }
    expect(
      after.metals.find((m) => m.metalId === "aluminum")?.producerEvidence[0]
        .usdKg,
    ).toBeCloseTo(3.5448435, 10);
  });
});
