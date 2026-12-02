import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { installOwnerSession, ownerPermissionFixture } from "./auth-fixture";
import { runMarketEngine3 } from "../../shared/marketEngine3";
import { parseBcrp, bcrpRequest } from "../../shared/bcrp";
const referenceTime = Date.parse("2026-12-02T14:00:00Z"),
  referenceRows = parseBcrp(
    readFileSync("tests/fixtures/data-center/bcrp.response", "utf8"),
    bcrpRequest(referenceTime),
    referenceTime,
  )
    .map((r) => ({
      metal_id: r.metalIds[0],
      observed_on: r.periodStart,
      usd_per_kg: r.specification.displayUsdPerKg,
      original_value: r.value,
      source_url: r.sourceUrl,
      received_at: new Date(referenceTime).toISOString(),
      source_warning: r.provenance.sourceWarning,
    }))
    .sort((a, b) => b.observed_on!.localeCompare(a.observed_on!));
const report = runMarketEngine3(
  {
    observedOn: "2026-12-02",
    permissions: [],
    observations: [],
    fx: [],
    monthly: JSON.parse(
      readFileSync("tests/fixtures/market3/world-bank-history.json", "utf8"),
    ),
    context: [],
    coverage: [],
    benchmarks: [],
    inputRevision: "TEST_ONLY_REAL_MONTHLY_FIXTURE",
  },
  Date.parse("2026-12-02T13:00:00Z"),
);
test("private index shows all 13 honest adequacy states, real monthly backtests and mobile filters without publishing prices", async ({
  page,
}) => {
  await installOwnerSession(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    if (await ownerPermissionFixture(route)) return;
    const u = new URL(route.request().url());
    await route.fulfill({
      json: u.pathname.endsWith("/market3_reports")
        ? [{ report }]
        : u.pathname.endsWith("/market3_daily_references")
          ? referenceRows
          : [],
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.goto("http://127.0.0.1:5183/#sources");
  const panel = page.getByTestId("experimental-price-index");
  await expect(panel).toBeVisible();
  await expect(panel.locator("tbody").first().locator("tr")).toHaveCount(13);
  await expect(panel).toContainText("Экспериментальные оценки: 0/13");
  await expect(panel).toContainText("Независимо проверенные: 0/13");
  const refs = panel.getByTestId("daily-market-references");
  await expect(refs).toContainText("Наблюдение 2026-11-30");
  await expect(refs).toContainText("НДС неизвестен");
  await expect(refs).toContainText("12,177");
  await expect(refs).toContainText("3,715");
  await expect(refs).toContainText("Диапазон от–до источником не опубликован");
  await expect(refs).toContainText("PHP-уведомление");
  await expect(panel).toContainText("Проверено 24 месяцев");
  await panel.getByText("Все проверочные месяцы и первоисточники").click();
  await expect(panel.locator("table").nth(1).locator("tbody tr")).toHaveCount(
    24,
  );
  await panel
    .getByLabel("Материал лаборатории")
    .selectOption("ferromolybdenum");
  await expect(panel).toContainText(
    "Для этого продукта нет достаточной сопоставимой месячной истории",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});
test("analyst role never requests index reports or data-center private endpoints", async ({
  page,
}) => {
  await installOwnerSession(page);
  let privateRequests = 0;
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    const u = route.request().url();
    if (/market3_|data_center_/.test(u)) privateRequests++;
    await route.fulfill({
      json: u.includes("has_smm_owner_access")
        ? false
        : u.includes("site_access_role")
          ? "analyst"
          : [],
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.goto("http://127.0.0.1:5183/#sources");
  await expect(
    page.getByRole("heading", { name: "Источники данных", exact: true }),
  ).toBeVisible();
  await expect(page.getByTestId("experimental-price-index")).toHaveCount(0);
  expect(privateRequests).toBe(0);
});
