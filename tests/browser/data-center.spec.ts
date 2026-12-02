import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { installOwnerSession, ownerPermissionFixture } from "./auth-fixture";
import {
  parseEurostat,
  eurostatRequest,
  parseBankCanada,
  parseEcb,
} from "../../shared/dataCenter";
import { parseStatcan } from "../../shared/dataCenterStatcan";
const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const dir = "tests/fixtures/data-center/";
const groups = {
  eurostat: parseEurostat(json(dir + "eurostat.json"), eurostatRequest()),
  "bank-canada": parseBankCanada(json(dir + "bank-canada.json")),
  ecb: parseEcb(readFileSync(dir + "ecb.csv", "utf8")),
  statcan: parseStatcan(
    json(dir + "statcan-metadata.json"),
    json(dir + "statcan.json"),
  ),
};
const observations = Object.entries(groups).flatMap(([source, rs]) =>
  rs.map((r, i) => ({
    id: `TEST_ONLY_${source}_${i}`,
    source_id: source,
    record_key: r.recordKey,
    kind: r.kind,
    metal_ids: r.metalIds,
    metric: r.metric,
    value: r.value,
    unit: r.unit,
    currency: r.currency,
    period_start: r.periodStart,
    period_end: r.periodEnd,
    received_at: new Date().toISOString(),
    quality_status: r.quality.status,
    record: r,
    source_url: r.sourceUrl,
  })),
);
const sources = json("research/data-center-candidates.json").map(
  ([id, name, category, url]: string[]) => ({
    id,
    name,
    category,
    home_url: url,
    region: "TEST_ONLY",
    candidate_metals: [],
    rights_status: "unconfirmed",
    license_url: null,
    min_interval_seconds: 86400,
    observations: observations.filter((r) => r.source_id === id).length,
    accepted: observations.filter((r) => r.source_id === id).length,
    quarantined: 0,
    confirmed_trades: 0,
    offers: 0,
    connected: Object.hasOwn(groups, id),
    working: Object.hasOwn(groups, id),
    upstream_success_at: Object.hasOwn(groups, id)
      ? new Date().toISOString()
      : null,
    last_ingested_at: Object.hasOwn(groups, id)
      ? new Date().toISOString()
      : null,
    error_code: null,
    records_seen: 0,
    mode: Object.hasOwn(groups, id) ? "remote" : "research",
    metadata: {
      purpose: "TEST_ONLY fixture for UI, not production connection status",
      qualityEvidence: "TEST_ONLY official fixture validation",
      legalReview: {
        note: "Fixture; no automatic registration or paid access",
      },
    },
  }),
);
const ids = [
  "tungsten",
  "molybdenum",
  "ferromolybdenum",
  "ferrotungsten",
  "tin",
  "zinc",
  "copper",
  "aluminum",
  "chromium",
  "cobalt",
  "zirconium",
  "niobium",
  "tantalum",
];
const coverage = ids.map((id) => ({
  metal_id: id,
  observations: observations.filter((r) => r.metal_ids.includes(id)).length,
  accepted: observations.filter((r) => r.metal_ids.includes(id)).length,
  sources: new Set(
    observations
      .filter((r) => r.metal_ids.includes(id))
      .map((r) => r.source_id),
  ).size,
  trade_statistics: observations.filter(
    (r) => r.metal_ids.includes(id) && /import|export/.test(r.metric),
  ).length,
  production_statistics: observations.filter(
    (r) =>
      r.metal_ids.includes(id) &&
      /production|shipment|inventory/.test(r.metric),
  ).length,
  confirmed_trades: 0,
  commercial_offers: 0,
  latest_period: "2026-09-30",
  stage: "data_collection_only",
  price_publication_enabled: false,
}));
test("owner data center counts saved data instead of adapters, filters actual statistics and keeps desktop/mobile usable", async ({
  page,
}) => {
  await installOwnerSession(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    if (await ownerPermissionFixture(route)) return;
    const u = new URL(route.request().url()),
      path = u.pathname;
    let data: unknown = [];
    if (path.endsWith("/data_center_source_status")) data = sources;
    if (path.endsWith("/data_center_coverage")) data = coverage;
    if (path.endsWith("/data_center_latest")) {
      let rows = [...observations];
      const source = u.searchParams.get("source_id")?.replace(/^eq\./, ""),
        metal = u.searchParams.get("metal_ids")?.match(/\{([^}]+)\}/)?.[1],
        kind = u.searchParams.get("kind")?.replace(/^eq\./, "");
      if (source) rows = rows.filter((r) => r.source_id === source);
      if (metal) rows = rows.filter((r) => r.metal_ids.includes(metal));
      if (kind && !kind.startsWith("in."))
        rows = rows.filter((r) => r.kind === kind);
      data = rows
        .sort((a, b) =>
          String(b.period_end).localeCompare(String(a.period_end)),
        )
        .slice(0, 100);
    }
    return route.fulfill({
      json: data,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
      },
    });
  });
  await page.goto("http://127.0.0.1:5183/#sources");
  const panel = page.getByTestId("data-center-panel");
  await expect(panel).toBeVisible();
  await expect(
    panel.getByText("Исследовано каналов").locator(".."),
  ).toContainText("138");
  await expect(
    panel.getByText("С данными / работают").locator(".."),
  ).toContainText("4 / 4");
  await expect(
    panel.getByText("Подтверждённых сделок", { exact: true }).locator(".."),
  ).toContainText("0");
  await panel
    .getByText("Карта покрытия 13 материалов и достаточность данных")
    .click();
  await expect(panel.locator("tbody tr")).toHaveCount(13);
  await expect(panel).toContainText("Расчёт и публикация заблокированы");
  await panel.getByLabel("Только источники с сохранёнными данными").uncheck();
  const cme = panel.locator("summary").filter({ hasText: "CME Group / COMEX" });
  await expect(cme).toContainText("не подключён");
  await panel.getByLabel("Материал центра").selectOption("niobium");
  await panel.getByLabel("Источник центра").selectOption("eurostat");
  await expect(
    panel
      .getByText("Ниобий · Статистический показатель", { exact: false })
      .first(),
  ).toBeVisible();
  await panel.getByLabel("Материал центра").selectOption("");
  await panel.getByLabel("Тип данных центра").selectOption("fx");
  await panel.getByLabel("Источник центра").selectOption("ecb");
  await expect(
    panel.locator("summary").filter({ hasText: "USD/EUR" }).first(),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});
test("analyst cannot mount private data center or request its API", async ({
  page,
}) => {
  await installOwnerSession(page);
  let privateRequests = 0;
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    const u = route.request().url();
    if (u.includes("data_center_")) privateRequests++;
    if (u.includes("has_smm_owner_access"))
      return route.fulfill({
        json: false,
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    if (u.includes("site_access_role"))
      return route.fulfill({
        json: "analyst",
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    if (await ownerPermissionFixture(route)) return;
    return route.fulfill({
      json: [],
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.goto("http://127.0.0.1:5183/#sources");
  await expect(
    page.getByRole("heading", { name: "Источники данных", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("data-center-panel")).toHaveCount(0);
  expect(privateRequests).toBe(0);
});
