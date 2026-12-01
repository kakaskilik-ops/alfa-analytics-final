import { it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { nextCronTime } from "../../shared/schedule";
import {
  normalizeBenchmarkValue,
  compareBenchmark,
  benchmarkBias,
  compareImportedBenchmarks,
} from "../../shared/benchmarks";
import { parseBenchmarkImport } from "../../shared/benchmarkImport";
import { adaptGovUkNews, parseFeed, classifyNews } from "../../shared/news";
import { monitorRequest, nextTedCursor } from "../../shared/monitorSources";
const script = readFileSync(
  new URL("../../public/bootstrap.js", import.meta.url),
  "utf8",
);
function browser(storageFails = false, online = true) {
  const handlers = new Map<string, (e: unknown) => void>(),
    storage = new Map([["alfa-owner-auth-v1", "TEST_OWNER_SESSION"]]),
    reloads: string[] = [];
  class Script {
    src = "https://alfammetal.ru/assets/old-a.js";
  }
  const context = {
    window: {
      addEventListener: (name: string, fn: (e: unknown) => void) =>
        handlers.set(name, fn),
    },
    navigator: { onLine: online },
    location: {
      origin: "https://alfammetal.ru",
      href: "https://alfammetal.ru/?x=1#metals",
      replace: (url: string) => reloads.push(url),
    },
    sessionStorage: {
      getItem: (k: string) => {
        if (storageFails) throw Error("disabled");
        return storage.get(k) ?? null;
      },
      setItem: (k: string, v: string) => storage.set(k, v),
    },
    Date: { now: () => 1900000000000 },
    URL,
    HTMLScriptElement: Script,
  };
  runInNewContext(script, context);
  return { handlers, storage, reloads, Script };
}
it("recovers once from a missing module, preserves route and Auth, never loops", () => {
  const b = browser();
  const event = { preventDefault: () => {} };
  b.handlers.get("vite:preloadError")!(event);
  b.handlers.get("vite:preloadError")!(event);
  expect(b.reloads).toHaveLength(1);
  expect(b.reloads[0]).toContain("#metals");
  expect(b.storage.get("alfa-owner-auth-v1")).toBe("TEST_OWNER_SESSION");
});
it("does not reload for API errors, offline mode, missing storage or third party beacon errors", () => {
  for (const b of [browser(true), browser(false, false)]) {
    b.handlers.get("vite:preloadError")!({ preventDefault: () => {} });
    expect(b.reloads).toHaveLength(0);
  }
  const b = browser();
  b.handlers.get("unhandledrejection")!({ reason: Error("Failed to fetch") });
  const third = new b.Script();
  third.src = "https://static.cloudflareinsights.com/beacon.min.js";
  b.handlers.get("error")!({ target: third });
  expect(b.reloads).toHaveLength(0);
});
it("rejects unknown schedules and calculates daily/weekly triggers in UTC", () => {
  const now = Date.parse("2026-12-01T06:25:00Z");
  expect(nextCronTime("30 6 * * *", now)).toBe(
    Date.parse("2026-12-01T06:30:00Z"),
  );
  expect(nextCronTime("30 7 * * 1", now)).toBe(
    Date.parse("2026-12-07T07:30:00Z"),
  );
  expect(nextCronTime("invalid", now)).toBeNull();
});
it("normalizes only explicit FX, tax and content with exact date", () => {
  const spec = {
    currency: "EUR" as const,
    unit: "ton" as const,
    date: "2026-01-01",
    taxStatus: "included" as const,
    vatRate: 0.2,
    massBasis: "alloy" as const,
    contentFraction: 0.5,
  };
  expect(
    normalizeBenchmarkValue(1200, spec, {
      excludeVat: true,
      containedMetal: true,
    }),
  ).toBeNull();
  expect(
    normalizeBenchmarkValue(1200, spec, {
      fx: {
        date: "2026-01-01",
        usdPerCurrency: 2,
        sourceUrl: "https://example.test/fx",
      },
      excludeVat: true,
      containedMetal: true,
    }),
  ).toBeCloseTo(4);
  expect(
    normalizeBenchmarkValue(
      1200,
      { ...spec, vatRate: undefined },
      {
        fx: {
          date: "2026-01-01",
          usdPerCurrency: 2,
          sourceUrl: "https://example.test/fx",
        },
        excludeVat: true,
        containedMetal: true,
      },
    ),
  ).toBeNull();
});
it("requires the same benchmark day, not merely two timestamps within 24 hours", () => {
  const base = {
    materialId: "copper",
    commercialKey: "TEST",
    region: "Europe",
    currency: "USD",
    unit: "kg",
    price: 10,
  };
  const r = {
    ...base,
    publishedAt: Date.parse("2026-01-01T23:59:00Z"),
    licenseReference: "TEST permission",
    redistributionAllowed: false,
  };
  expect(
    compareBenchmark({ ...base, at: Date.parse("2026-01-02T00:01:00Z") }, r),
  ).toBeNull();
  expect(benchmarkBias([])).toBeNull();
  expect(
    benchmarkBias([
      { difference: 1, percent: 10 },
      { difference: -1, percent: -10 },
    ])?.meanAbsolutePercent,
  ).toBe(10);
});
it("benchmark import requires rights and all commercial characteristics, never public redistribution", () => {
  const row = {
    provider: "argus",
    metal_id: "copper",
    price: 10,
    observed_on: "2026-01-01",
    currency: "USD",
    unit: "kg",
    region: "Европа",
    grade: "TEST",
    form: "cathode",
    purity: "TEST",
    mass_basis: "metal",
    tax_status: "excluded",
    delivery_basis: "TEST",
    country: "TEST",
    license_reference: "TEST_ONLY_PERMISSION",
    rights_attested: true,
  };
  expect(parseBenchmarkImport([row])[0].redistribution_allowed).toBe(false);
  expect(() =>
    parseBenchmarkImport([{ ...row, rights_attested: false }]),
  ).toThrow();
  expect(() =>
    parseBenchmarkImport([{ ...row, tax_status: "unknown" }]),
  ).toThrow();
  expect(() =>
    parseBenchmarkImport([{ ...row, observed_on: "2026-02-31" }]),
  ).toThrow();
});
it("owner comparisons use only same-day/spec/unit/currency licensed observations without fitting", () => {
  const r = {
    provider: "argus",
    metal_id: "copper",
    commercial_key: "TEST_ONLY_SPEC",
    region: "Европа",
    currency: "USD",
    unit: "kg",
    price: 10,
    published_at: "2026-01-01T12:00:00Z",
    license_reference: "TEST_ONLY_PERMISSION",
  };
  const rows = compareImportedBenchmarks([
    r,
    { ...r, provider: "smm", price: 11 },
    { ...r, provider: "fastmarkets", price: 100, currency: "CNY" },
    {
      ...r,
      provider: "other",
      price: 100,
      published_at: "2026-01-02T00:00:00Z",
    },
  ]);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    provider: "smm",
    samples: 1,
    meanDifference: 1,
    meanPercent: 10,
  });
});
it("TED continues beyond the old artificial page 250 and partitions at the official 15000-record window", () => {
  const payload = {
    notices: Array.from({ length: 20 }, () => ({
      "publication-date": "2025-01-02",
    })),
    totalNoticeCount: 20000,
  };
  expect(nextTedCursor(payload, { page: 251 })).toEqual({ page: 252 });
  expect(nextTedCursor(payload, { page: 750 })).toEqual({
    page: 1,
    before: "2025-01-02",
  });
  const req = monitorRequest("ted", { page: 1, before: "2025-01-02" });
  expect(req.body?.query).toContain("AND publication-date <= 20250102");
  expect(
    nextTedCursor(
      { notices: [], totalNoticeCount: 0 },
      { page: 1, before: "2025-01-02" },
    ),
  ).toEqual({ page: 1 });
  expect(() =>
    nextTedCursor(payload, { page: 750, before: "2025-01-02" }),
  ).toThrow("single_day_window_overflow");
});
it("official government JSON adapter keeps original dates and filters unrelated documents", () => {
  const feed = adaptGovUkNews(
    JSON.stringify({
      results: [
        {
          format: "news_story",
          link: "/government/news/test-only",
          title: "Critical minerals supply policy TEST_ONLY",
          description: "TEST_ONLY",
          public_timestamp: "2026-01-01T00:00:00Z",
        },
        {
          format: "document_collection",
          link: "/government/collections/test",
          title: "not an event",
        },
      ],
    }),
  );
  const items = parseFeed(feed, "json");
  expect(items).toHaveLength(1);
  expect(items[0].publishedAt).toBe("2026-01-01T00:00:00.000Z");
  expect(classifyNews(items[0].title, items[0].excerpt)?.metalIds).toEqual([]);
});
