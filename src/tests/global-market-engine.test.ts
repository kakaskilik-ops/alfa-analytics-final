import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { runMarketEngine4, ENGINE4_REVISION } from "../../shared/marketEngine4";
import {
  tinCashObservation,
  CURRENT_TIN_PROFILE,
  CURRENT_TIN_TERMS_HASH,
} from "../../shared/currentMarketReferences";
import {
  GLOBAL_RARE_PROFILES,
  globalRareObservation,
  globalRareProfile,
  parseGlobalRareFact,
  type GlobalRareMetal,
} from "../../shared/globalRareProfiles";
import {
  admittedExtendedRare,
  extendedRareEstimate,
} from "../../shared/globalReferenceAdmission";
import { unifiedIndexFixture } from "../../tests/helpers/unified-index";

const now = Date.parse("2026-12-03T23:00:00Z"),
  rareTerms =
    "d26c51db2c5e1aebfdb4085953a81aef15d329c1a9e158bf073e0ef13127c711",
  hash = "a".repeat(64),
  read = (file: string) =>
    readFileSync("tests/fixtures/index-ranges/" + file, "utf8");

// Test-only minimal schema around observed public numerical facts. No source
// text archive, production database seeds or claimed live integration tests.
function rare(metal: GlobalRareMetal) {
  const p = GLOBAL_RARE_PROFILES[metal],
    chart =
      metal === "chromium"
        ? { labels: ["02.12.2026", "03.12.2026"], data: [9541, 9545] }
        : { labels: ["23.11.2026", "01.12.2026"], data: [33080, 46150] },
    html = `<h1>${p.title}</h1>${p.grade ? `<div class="sub">Содержание: ${p.grade}</div>` : ""}<div class="sub">Индекс металла: ${p.code}</div><script>var item = ${JSON.stringify({ ...chart, label: p.chartUnit })};</script>`;
  return globalRareObservation(
    parseGlobalRareFact(html, metal, now),
    hash,
    rareTerms,
    now,
  );
}
function references() {
  return {
    currentReferences: [
      tinCashObservation(
        read("tin-excerpt.html"),
        read("tin-overview.html"),
        hash,
        CURRENT_TIN_TERMS_HASH,
        now,
      ),
    ],
    extendedRareReferences: [rare("chromium"), rare("cobalt")],
  };
}

describe("Global data refresh through the existing ALFA INDEX kernel", () => {
  it("selects fresh Sn and Cr with exact conversion and profile-specific historical envelopes, preserving every other metal and prior saved results", () => {
    const { input, report: oldReport } = unifiedIndexFixture(),
      oldSnapshot = JSON.stringify(oldReport),
      oldInput = JSON.stringify(input),
      refreshed = runMarketEngine4({ ...input, ...references() }, now),
      tin = refreshed.metals.find((m) => m.metalId === "tin")!,
      chromium = refreshed.metals.find((m) => m.metalId === "chromium")!;
    expect(ENGINE4_REVISION).toBe("2026-12-04.1");
    expect(refreshed).toMatchObject({
      scope: "owner_experimental",
      publicPriceWrites: false,
      validatedMetals: 0,
      argusAccuracy: "not_established",
    });
    expect(tin).toMatchObject({
      usdKg: 41.9,
      seriesKey: CURRENT_TIN_PROFILE,
      sourceAsOf: "2026-12-02",
      minimum: 38.2,
      maximum: 55.1,
      rangeEvidence: {
        kind: "historical_observed_envelope",
        observations: 5,
        confidenceLevel: null,
      },
      sourceFreshness: { ageDays: 1, calculatedDateIsNotQuoteDate: true },
    });
    expect(chromium).toMatchObject({
      usdKg: 9.545,
      seriesKey: globalRareProfile("chromium"),
      sourceAsOf: "2026-12-03",
      minimum: 9.541,
      maximum: 9.545,
      rangeEvidence: {
        kind: "historical_observed_envelope",
        observations: 2,
        confidenceLevel: null,
      },
    });
    for (const row of [tin, chromium]) {
      expect(row).toMatchObject({
        kind: "preliminary_estimate",
        category: "preliminary",
        independentSources: 1,
        commercialValidated: false,
        eligiblePublic: false,
        taxStatus: "unknown",
        massBasis: "product",
        comparisonSpec: null,
        analytical: { independentSources: 1, minimum: null, maximum: null },
      });
      expect(row.rubKg).toBeCloseTo(row.usdKg! * input.rubFx!.rate, 8);
      expect(row.analytical?.sourceWeights).toHaveLength(1);
      expect(row.rangeEvidence?.limitations.join(" ")).toContain(
        "не доверительный интервал",
      );
    }
    for (const row of refreshed.metals.filter(
      (m) => !["tin", "chromium"].includes(m.metalId),
    )) {
      const old = oldReport.metals.find((m) => m.metalId === row.metalId)!;
      for (const k of [
        "usdKg",
        "rubKg",
        "seriesKey",
        "sourceAsOf",
        "independentSources",
        "taxStatus",
        "massBasis",
        "category",
        "minimum",
        "maximum",
      ] as const)
        expect(row[k]).toEqual(old[k]);
    }
    expect(JSON.stringify(oldReport)).toBe(oldSnapshot);
    expect(JSON.stringify(input)).toBe(oldInput);
    expect(oldReport.metals.find((m) => m.metalId === "tin")?.usdKg).toBe(
      46.895,
    );
  });

  it("keeps anomalous cobalt quarantined and producer accounting context outside price-source counts", () => {
    const { input, report: oldReport } = unifiedIndexFixture(),
      refs = references(),
      cobalt = refs.extendedRareReferences[1],
      producerContext = {
        ...refs.extendedRareReferences[0],
        kind: "statistical_indicator" as const,
        metric: "producer_realized_unit_revenue",
        value: 1000000,
        provenance: {
          rightsScope: "owner_private_regulatory_numerical_statistics",
          admitAsPhysicalPrice: false,
        },
      },
      report = runMarketEngine4(
        { ...input, ...refs, globalProducerEvidence: [producerContext] },
        now,
      ),
      cr = report.metals.find((m) => m.metalId === "chromium")!,
      co = report.metals.find((m) => m.metalId === "cobalt")!;
    expect(cobalt.quality.status).toBe("quarantined");
    expect(cobalt.provenance.lastChangePercent).toBeCloseTo(39.5103, 3);
    expect(
      admittedExtendedRare(
        [{ ...cobalt, quality: { status: "accepted", reasons: [] } }],
        "cobalt",
        "2026-12-03",
      ),
    ).toHaveLength(0);
    expect(co.usdKg).toBe(
      oldReport.metals.find((m) => m.metalId === "cobalt")?.usdKg,
    );
    expect(co.seriesKey).not.toContain("LME Cobalt");
    expect(cr.usdKg).toBe(9.545);
    expect(cr.independentSources).toBe(1);
    expect(cr.globalProducerEvidence).toHaveLength(1);
  });

  it("rejects Cr unit/specification/lineage/permission/date mutations and conflicting revisions before selection", () => {
    const cr = rare("chromium");
    for (const bad of [
      { ...cr, unit: "USD/kg" },
      { ...cr, kind: "contract_award" as const },
      { ...cr, specification: { ...cr.specification, grade: "Cr2O3" } },
      { ...cr, specification: { ...cr.specification, taxStatus: "excluded" } },
      { ...cr, periodStart: "2026-11-20", periodEnd: "2026-11-20" },
      { ...cr, periodStart: "2026-12-04", periodEnd: "2026-12-04" },
      { ...cr, provenance: { ...cr.provenance, publicRedistribution: true } },
      {
        ...cr,
        provenance: {
          ...cr.provenance,
          independenceGroup: "another_publisher",
        },
      },
      { ...cr, provenance: { ...cr.provenance, termsSha256: "b".repeat(64) } },
    ])
      expect(
        admittedExtendedRare([bad], "chromium", "2026-12-03"),
      ).toHaveLength(0);
    const normalization = cr.provenance.normalization as Record<
        string,
        unknown
      >,
      corrected = {
        ...cr,
        value: 9546,
        provenance: {
          ...cr.provenance,
          normalization: {
            ...normalization,
            originalValue: 9546,
            value: 9.546,
          },
        },
      };
    expect(
      admittedExtendedRare([cr, corrected], "chromium", "2026-12-03"),
    ).toHaveLength(0);
    expect(
      admittedExtendedRare([cr, cr], "chromium", "2026-12-03"),
    ).toHaveLength(1);
    expect(
      extendedRareEstimate(
        [
          {
            ...cr,
            range: {
              ...(cr.range as Record<string, unknown>),
              documentSha256: "b".repeat(64),
            },
          },
        ],
        "chromium",
        "2026-12-03",
      )?.currentRange,
    ).toBeUndefined();
  });
});
