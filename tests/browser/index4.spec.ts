import { test, expect, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { installOwnerSession, ownerPermissionFixture } from "./auth-fixture";
import { runMarketEngine4 } from "../../shared/marketEngine4";
import { actualHybridPoints, hybridNow } from "../helpers/hybrid-input";
import { actualAdaptiveInput } from "../helpers/adaptive-input";
import { METALS } from "../../src/data/metals";
import type { ProducerEvidence } from "../../shared/producerPrices";
async function openMetal(page: Page, id: string) {
  if (await page.getByRole("dialog").count()) {
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  }
  const m = METALS.find((m) => m.id === id)!;
  await page
    .getByTestId("alfa-index-table")
    .getByRole("button", { name: `${m.nameRu} (${m.symbol})`, exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByText("Расширенная методология и проверки", { exact: true })
    .click();
}
const now = Date.parse("2026-12-02T15:00:00Z"),
  report = runMarketEngine4(
    {
      market: {
        observedOn: "2026-12-02",
        observations: [],
        permissions: [],
        fx: [],
        monthly: [],
        context: [],
        coverage: [],
        benchmarks: [],
        inputRevision: "TEST_ONLY",
      },
      daily: JSON.parse(
        readFileSync("tests/fixtures/index4/bcrp-daily.json", "utf8"),
      ),
      history: [],
      calibration: [],
      rubFx: {
        rate: 82.8,
        date: "2026-12-02",
        sourceUrl: "https://api.frankfurter.dev/",
        origin: "TEST_ONLY_FX",
      },
      inputRevision: "TEST_ONLY",
    },
    now,
  );
test("new regional producer evidence retains original amounts, dates and tax basis on desktop and phone without changing market estimates", async ({
  page,
}) => {
  const rows = JSON.parse(
    readFileSync("tests/fixtures/producers/observations.json", "utf8"),
  );
  const producerEvidence = rows.map((r: Record<string, unknown>) => ({
    record_key: r.recordKey,
    metal_ids: r.metalIds,
    value: r.value,
    period_start: r.periodStart,
    source_url: r.sourceUrl,
    record: r,
  })) as ProducerEvidence[];
  const input = actualAdaptiveInput();
  input.market.observedOn = "2026-12-03";
  const current = runMarketEngine4(
    { ...input, producerEvidence },
    Date.parse("2026-12-03T08:30:00Z"),
  );
  await installOwnerSession(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    if (await ownerPermissionFixture(route)) return;
    await route.fulfill({
      json: route.request().url().includes("alfa_index_reports")
        ? [{ report: current }]
        : [],
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.goto("http://127.0.0.1:5183/#alfa-index");
  await openMetal(page, "zinc");
  const panel = page.getByTestId("index-producer-evidence");
  await expect(panel).toContainText("386");
  await expect(panel).toContainText("4,1686");
  await expect(panel).toContainText("Без GST");
  await expect(
    panel.getByRole("link", { name: "Прайс-лист производителя (PDF)" }),
  ).toHaveAttribute("href", /ListPriceCircular%2003\.12\.2026\.PDF/);
  await page.setViewportSize({ width: 390, height: 844 });
  await openMetal(page, "aluminum");
  await expect(panel).toContainText("3,5448");
  await expect(panel).toContainText("Налоговый режим не указан");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});
test("ALFA INDEX navigation, own forecasts/uncertainty/holdout, honest missing prices and mobile layout", async ({
  page,
}) => {
  await installOwnerSession(page);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    if (await ownerPermissionFixture(route)) return;
    const u = new URL(route.request().url());
    await route.fulfill({
      json: u.pathname.endsWith("/alfa_index_reports") ? [{ report }] : [],
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.goto("http://127.0.0.1:5183/#market");
  await page.getByRole("button", { name: /ALFA INDEX/ }).click();
  await expect(page).toHaveURL(/#alfa-index$/);
  await expect(
    page.getByRole("heading", { name: "ALFA INDEX", exact: true }),
  ).toBeVisible();
  const panel = page.getByTestId("alfa-index-owner");
  await expect(
    panel.getByTestId("alfa-index-table").locator("tbody tr"),
  ).toHaveCount(13);
  await expect(panel).toContainText("Рассчитано предварительно: 2/13");
  await expect(panel).toContainText("Подтверждённых коммерческих: 0/13");
  await expect(panel).toContainText("12,177");
  await openMetal(page, "copper");
  await expect(page.getByRole("dialog")).toContainText(
    "Налоговый базис не подтверждён",
  );
  await expect(page.getByRole("dialog")).toContainText(
    "Горизонт: 2 календарных дней",
  );
  await openMetal(page, "zinc");
  await expect(page.getByTestId("index-adaptive-valuation")).toContainText(
    "улучшение относительно простого переноса не подтверждено",
  );
  await page.getByText("Историческая проверка и первоисточники").click();
  await expect(
    page
      .getByTestId("index-adaptive-valuation")
      .locator("table")
      .last()
      .locator("tbody tr"),
  ).toHaveCount(15);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await openMetal(page, "ferromolybdenum");
  await expect(page.getByRole("dialog")).toContainText(
    "килограмм сплава или содержащегося Mo",
  );
  await expect(page.getByTestId("index-research-validation")).toHaveCount(0);
  expect(errors).toEqual([]);
});
test("analyst sees publication status without any private index requests", async ({
  page,
}) => {
  await installOwnerSession(page);
  let privateRequests = 0;
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    const u = route.request().url();
    if (u.includes("alfa_index_")) privateRequests++;
    await route.fulfill({
      json: u.includes("site_access_role")
        ? "analyst"
        : u.includes("has_smm_owner_access")
          ? false
          : [],
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.goto("http://127.0.0.1:5183/#alfa-index");
  await expect(
    page.getByRole("heading", { name: "ALFA INDEX", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Проверенные собственные коммерческие оценки ещё не опубликованы.",
    ),
  ).toBeVisible();
  expect(privateRequests).toBe(0);
});
test("wholesale estimates expose contained-metal bases and separate excluded product costs, automation skips and mobile source links", async ({
  page,
}) => {
  const actual = runMarketEngine4(actualAdaptiveInput(), now);
  await installOwnerSession(page);
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    if (await ownerPermissionFixture(route)) return;
    const u = new URL(route.request().url());
    if (u.pathname.endsWith("/owner-operations"))
      return route.fulfill({
        json: {
          checkedAt: "2026-12-02T18:51:00Z",
          state: {
            enabled: true,
            minIntervalSeconds: 82800,
            lastStartedAt: "2026-12-02T15:27:00Z",
            nextAllowedAt: "2026-12-03T14:27:00Z",
            leaseUntil: null,
          },
          runs: [
            {
              started_at: "2026-12-02T18:50:00Z",
              finished_at: "2026-12-02T18:50:00Z",
              status: "skipped",
              rows_written: 0,
              error_code: "cooldown_disabled_or_running",
            },
          ],
          latestReport: {
            savedAt: "2026-12-02T18:00:00Z",
            calculatedAt: "2026-12-02T18:00:00Z",
            revision: actual.revision,
            calculatedMetals: 7,
          },
        },
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    await route.fulfill({
      json: u.pathname.endsWith("/alfa_index_reports")
        ? [{ report: actual }]
        : [],
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.goto("http://127.0.0.1:5183/#alfa-index");
  const panel = page.getByTestId("alfa-index-owner");
  await expect(panel).toContainText("Рассчитано предварительно: 7/13");
  await expect(panel.getByTestId("index-automation-status")).toContainText(
    "Последний запрос: пропущен",
  );
  await expect(panel.getByTestId("index-automation-status")).toContainText(
    "Пропущенный запрос не считается успешным пересчётом",
  );
  await openMetal(page, "niobium");
  await expect(page.getByRole("dialog")).toContainText("110,69");
  await expect(page.getByTestId("index-product-cost")).toContainText(
    "исключена из оценки оптового рынка",
  );
  await expect(page.getByTestId("index-product-cost")).toContainText("Без НДС");
  await expect(
    page
      .getByTestId("index-product-cost")
      .getByRole("link", { name: /Исходный договор/ }),
  ).toHaveAttribute("href", /\/contracts\/f87a47d99f994f388098a5e9d3eccd7c$/);
  await openMetal(page, "tungsten");
  await expect(page.getByRole("dialog")).toContainText("Вольфрамовий лист ВА");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await openMetal(page, "tin");
  await expect(page.getByTestId("index-adaptive-valuation")).toContainText(
    "46,895",
  );
  await expect(page.getByRole("dialog")).toContainText(
    "рекомендованный диапазон поставщика",
  );
  await openMetal(page, "ferrotungsten");
  await expect(page.getByTestId("index-adaptive-valuation")).toContainText(
    "208,2308",
  );
  await expect(page.getByRole("dialog")).toContainText("кг содержащегося W");
});

test("real IMF cobalt forecast stays private, shows dated model uncertainty and does not replace other quote profiles", async ({
  page,
}) => {
  const input = {
    ...actualAdaptiveInput(),
    relatedMarkets: actualHybridPoints(),
  };
  input.market.observedOn = "2026-12-03";
  const actual = runMarketEngine4(input, hybridNow);
  await installOwnerSession(page);
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    if (await ownerPermissionFixture(route)) return;
    const u = new URL(route.request().url());
    await route.fulfill({
      json: u.pathname.endsWith("/alfa_index_reports")
        ? [{ report: actual }]
        : u.pathname.endsWith("/owner-operations")
          ? {
              state: { enabled: true, minIntervalSeconds: 300 },
              runs: [
                {
                  status: "success",
                  started_at: "2026-12-03T00:00:00Z",
                  finished_at: "2026-12-03T00:00:01Z",
                  rows_written: 1,
                  details: { revision: actual.revision, cached: false },
                },
              ],
              latestReport: { savedAt: actual.generatedAt },
            }
          : [],
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.goto("http://127.0.0.1:5183/#alfa-index");
  const panel = page.getByTestId("alfa-index-owner");
  await expect(panel).toContainText("Рассчитано предварительно: 8/13");
  await openMetal(page, "cobalt");
  await expect(page.getByTestId("index-adaptive-valuation")).toContainText(
    "36,2883",
  );
  await expect(page.getByRole("dialog")).toContainText(
    "Контрольный ретроспективный MAPE: 10.95%",
  );
  await expect(page.getByRole("dialog")).toContainText(
    "Рыночные факторы не применены",
  );
  await expect(page.getByTestId("index-product-cost")).toContainText(
    "исключена из оценки оптового рынка",
  );
  await expect(panel.getByTestId("index-automation-status")).toContainText(
    "Последний запрос: успешно",
  );
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
