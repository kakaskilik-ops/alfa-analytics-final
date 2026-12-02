import { test, expect } from "@playwright/test";
import { readFileSync } from "node:fs";
import { installOwnerSession, ownerPermissionFixture } from "./auth-fixture";
import { runMarketEngine4 } from "../../shared/marketEngine4";
import { actualAdaptiveInput } from "../helpers/adaptive-input";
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
  await expect(panel).toContainText("НДС не подтверждён");
  await expect(panel).toContainText("Горизонт: 2 календарных дней");
  await panel.getByLabel("Материал ALFA INDEX").selectOption("zinc");
  await expect(panel.getByTestId("index-adaptive-valuation")).toContainText(
    "улучшение относительно простого переноса не подтверждено",
  );
  await panel.getByText("Историческая проверка и первоисточники").click();
  await expect(
    panel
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
  await panel.getByLabel("Материал ALFA INDEX").selectOption("ferromolybdenum");
  await expect(panel).toContainText("килограмм сплава или содержащегося Mo");
  await expect(panel.getByTestId("index-research-validation")).toHaveCount(0);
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
test("eleven actual-source private estimates expose sparse uncertainty, exact product forms, net tax and source links on mobile", async ({
  page,
}) => {
  const actual = runMarketEngine4(actualAdaptiveInput(), now);
  await installOwnerSession(page);
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    if (await ownerPermissionFixture(route)) return;
    const u = new URL(route.request().url());
    await route.fulfill({
      json: u.pathname.endsWith("/alfa_index_reports")
        ? [{ report: actual }]
        : [],
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.goto("http://127.0.0.1:5183/#alfa-index");
  const panel = page.getByTestId("alfa-index-owner");
  await expect(panel).toContainText("Рассчитано предварительно: 11/13");
  await panel.getByLabel("Материал ALFA INDEX").selectOption("niobium");
  await expect(panel).toContainText("110,69");
  await expect(panel).toContainText(
    "Численный диапазон неопределённости не установлен",
  );
  await expect(panel.getByTestId("index-adaptive-valuation")).toContainText(
    "Без НДС",
  );
  await expect(
    panel
      .getByTestId("index-adaptive-valuation")
      .getByRole("link", { name: /prozorro/ }),
  ).toHaveAttribute("href", /\/contracts\/f87a47d99f994f388098a5e9d3eccd7c$/);
  await panel.getByLabel("Материал ALFA INDEX").selectOption("tungsten");
  await expect(panel).toContainText("Вольфрамовий лист ВА");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await panel.getByLabel("Материал ALFA INDEX").selectOption("tin");
  await expect(panel).toContainText(
    "Прогноз средней цены месяца, не дневной спот",
  );
  await panel.getByLabel("Материал ALFA INDEX").selectOption("ferrotungsten");
  await expect(panel.getByTestId("index-adaptive-valuation")).toHaveCount(0);
});
