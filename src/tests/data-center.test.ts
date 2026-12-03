import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  parseEurostat,
  eurostatRequest,
  parseBankCanada,
  parseEcb,
  parseCenterCsv,
  normalizeMass,
  convertDatedCurrency,
  parseTenderRelease,
  validateCenterObservation,
} from "../../shared/dataCenter";
import { statcanRequests, parseStatcan } from "../../shared/dataCenterStatcan";
const root = "tests/fixtures/data-center/",
  json = (name: string) => JSON.parse(readFileSync(root + name, "utf8"));
const now = Date.parse("2026-12-02T12:00:00Z");
describe("ALFA DATA CENTER actual official datasets, never production price seeds", () => {
  it("preserves protected catalogue/auth surfaces and the owner-authorized homepage presentation", () => {
    const lock = JSON.parse(
      readFileSync("research/data-center-price-surface-lock.json", "utf8"),
    );
    for (const [path, hash] of Object.entries(lock.sha256))
      expect(
        createHash("sha256").update(readFileSync(path)).digest("hex"),
      ).toBe(hash);
  });
  it("decodes 920 real sparse Eurostat observations across all 13 materials with verified niobium code and separate value/mass/flow", () => {
    const rows = parseEurostat(
      json("eurostat.json"),
      eurostatRequest(now),
      now,
    );
    expect(rows).toHaveLength(920);
    expect(new Set(rows.flatMap((r) => r.metalIds)).size).toBe(13);
    expect(
      rows.find((r) => r.metalIds.includes("niobium"))?.specification
        .commodityCode,
    ).toBe("81129240");
    const cu = rows.find(
      (r) =>
        r.metalIds.includes("copper") &&
        r.metric === "import_value" &&
        r.periodStart === "2026-01-01",
    )!;
    expect(cu.value).toBe(362970795);
    expect(cu.unit).toBe("EUR");
    expect(cu.provenance.upstreamGroup).toBe("customs:DE");
    expect(rows.some((r) => r.periodStart === "2026-10-01")).toBe(false); // Missing values are not manufactured zeros.
    expect(
      rows.every(
        (r) => r.kind === "statistical_indicator" && r.isPriceInput === false,
      ),
    ).toBe(true);
    const few = rows.find((r) => r.metalIds.includes("ferrotungsten"))!;
    expect(few.specification.scope).toBe("mixed_customs_group");
    const mass = rows.find((r) => r.metric === "import_mass")!;
    expect(mass.normalization).toMatchObject({
      valueKg: mass.value! * 100,
      originalUnit: "100kg",
    });
  });
  it("rejects a wrong customs product, wrong reporting country or corrupted numeric value", () => {
    const b = json("eurostat.json");
    b.dimension.product.category.label["81129240"] =
      "Unwrought germanium; germanium powders";
    expect(() => parseEurostat(b, eurostatRequest(now), now)).toThrow(
      "dc_eurostat_product_or_unit_changed",
    );
    const c = json("eurostat.json");
    c.dimension.reporter.category.index = { CH: 0 };
    expect(() => parseEurostat(c, eurostatRequest(now), now)).toThrow();
    const d = json("eurostat.json");
    d.value[Object.keys(d.value)[0]] = -1;
    expect(() => parseEurostat(d, eurostatRequest(now), now)).toThrow();
  });
  it("retains 90 Canadian and 35 ECB official daily averages without inventing metals or quote times", () => {
    const boc = parseBankCanada(json("bank-canada.json"), undefined, now),
      ecb = parseEcb(readFileSync(root + "ecb.csv", "utf8"), undefined, now);
    expect(boc).toHaveLength(90);
    expect(ecb).toHaveLength(35);
    expect(boc.find((r) => r.recordKey === "FXUSDCAD:2026-12-01")?.value).toBe(
      1.4265,
    );
    expect(
      boc.every(
        (r) =>
          r.metalIds.length === 0 &&
          r.sourceUpdatedAt === null &&
          r.kind === "reference_fx",
      ),
    ).toBe(true);
    expect(ecb[0].value).toBe(1.1195);
    expect(ecb[0].unit).toBe("USD/EUR");
    const bad = json("bank-canada.json");
    bad.seriesDetail.FXUSDCAD.label = "CAD/USD";
    expect(() => parseBankCanada(bad, undefined, now)).toThrow();
  });
  it("uses metadata coordinate positions and preserves 156 unsuppressed StatCan observations without confusing inventories and production", () => {
    const meta = json("statcan-metadata.json"),
      data = json("statcan.json"),
      requests = statcanRequests(meta),
      rows = parseStatcan(meta, data, now);
    expect(requests).toHaveLength(24);
    expect(requests.some((r) => r.coordinate === "1.11.1.0.0.0.0.0.0.0")).toBe(
      true,
    );
    expect(rows).toHaveLength(156);
    expect(rows.some((r) => r.metalIds.includes("zinc"))).toBe(false); // Confidential, not zero.
    const cu = rows.find(
      (r) =>
        r.metalIds.includes("copper") &&
        r.metric === "production_quantity" &&
        r.periodStart === "2026-09-01",
    )!;
    expect(cu.value).toBe(23196272);
    expect(cu.unit).toBe("kg");
    expect(cu.sourceUpdatedAt).toBe(null);
    expect(
      rows.find((r) => r.metalIds.includes("niobium"))?.specification.scope,
    ).toMatch(/concentrate|recoverable/);
    const b = structuredClone(data);
    b.find(
      (r: { status: string }) => r.status === "SUCCESS",
    ).object.vectorDataPoint[0].scalarFactorCode = 3;
    expect(() => parseStatcan(meta, b, now)).toThrow(
      "dc_statcan_unit_or_value",
    );
    const changed = structuredClone(meta);
    changed[0].object.dimension
      .find(
        (d: { dimensionNameEn: string }) => d.dimensionNameEn === "Products",
      )
      .member.find(
        (m: { memberId: number }) => m.memberId === 11,
      ).memberUomCode = 214;
    expect(() => statcanRequests(changed)).toThrow("dc_statcan_unit_changed");
  });
  it("normalizes only documented physical masses and exact dated FX; never lots or assumed VAT", () => {
    expect(normalizeMass(2, "tonne")?.valueKg).toBe(2000);
    expect(normalizeMass(1, "lb")?.valueKg).toBe(0.45359237);
    expect(normalizeMass(10, "lots")).toBe(null);
    expect(normalizeMass(NaN, "kg")).toBe(null);
    const rates = [
      {
        base: "EUR",
        quote: "USD",
        date: "2026-11-20",
        rate: 1.1,
        url: "https://example.test/TEST_ONLY_FX",
      },
    ];
    expect(
      convertDatedCurrency(100, "EUR", "USD", "2026-11-20", rates)?.value,
    ).toBeCloseTo(110);
    expect(convertDatedCurrency(100, "EUR", "USD", "2026-11-21", rates)).toBe(
      null,
    );
    expect(
      convertDatedCurrency(100, "EUR", "USD", "2026-11-20", [
        ...rates,
        { ...rates[0], rate: 1.2 },
      ]),
    ).toBe(null);
  });
  it("parses quoted CSV correctly and refuses broken quoting or field counts", () => {
    expect(parseCenterCsv('a,b\r\n"x,y","z"\r\n')[0]).toEqual({
      a: "x,y",
      b: "z",
    });
    expect(() => parseCenterCsv('a,b\n"oops,2')).toThrow();
    expect(() => parseCenterCsv("a,b\n1,2,3")).toThrow();
  });
  it("separates tender budgets, awards and actually signed contracts and rejects equipment/lab lots", () => {
    // Synthetic transition fixture only, not a received transaction or production seed.
    const r = {
      id: "TEST_ONLY",
      ocid: "TEST_ONLY_PROCESS",
      date: "2026-11-20T12:00:00Z",
      tender: {
        title: "Purchase of copper cathodes",
        status: "active",
        value: { amount: 100, currency: "USD" },
        items: [{ quantity: 10, unit: { id: "KGM" } }],
      },
    };
    const url = "https://www.find-tender.service.gov.uk/Notice/TEST_ONLY";
    const initial = parseTenderRelease(r, url, now)[0];
    expect(initial.kind).toBe("tender_estimate");
    expect(initial.unitPrice).toBe(null);
    expect(initial.allocatedToMetal).toBe(false);
    const c = {
      ...r,
      contracts: [
        { id: "C", status: "active", value: { amount: 90, currency: "USD" } },
      ],
    };
    expect(parseTenderRelease(c, url, now)[0].kind).toBe("contract_award");
    expect(
      parseTenderRelease(
        { ...r, contracts: [{ ...c.contracts[0], dateSigned: "2026-11-20" }] },
        url,
        now,
      )[0].kind,
    ).toBe("signed_contract");
    expect(
      parseTenderRelease(
        {
          ...r,
          tender: { ...r.tender, title: "Aluminium rescue boat equipment" },
        },
        url,
        now,
      ),
    ).toEqual([]);
    expect(
      parseTenderRelease(
        {
          ...r,
          tender: { ...r.tender, title: "Copper powder laboratory sample" },
        },
        url,
        now,
      ),
    ).toEqual([]);
    expect(() =>
      validateCenterObservation({ ...initial, kind: "executed_trade" }, now),
    ).toThrow("dc_unverified_trade");
  });
});
