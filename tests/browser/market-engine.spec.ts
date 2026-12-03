import { test, expect } from "@playwright/test";
import { evaluateMarketModels } from "../../shared/marketEngineModels";
import { installOwnerSession, ownerPermissionFixture } from "./auth-fixture";

test("owner sees hourly engine diagnostics without fabricated prices; catalogue and mobile remain usable", async ({
  page,
}) => {
  await installOwnerSession(page);
  const report = evaluateMarketModels({
    permissions: [],
    observations: [],
    context: {},
  });
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    if (await ownerPermissionFixture(route)) return;
    return route.fulfill({
      json: route.request().url().includes("/market_engine_reports")
        ? [{ report, generated_at: report.generatedAt }]
        : [],
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
      },
    });
  });
  await page.goto("http://127.0.0.1:5183/#alfa-index");
  const status = page.getByTestId("market-engine-status");
  await expect(status).toContainText("расчётные оценки: 0/13");
  await status.locator("summary").click();
  await expect(status).toContainText(
    "Неподтверждённые котировки не публикуются",
  );
  await expect(
    status.getByText("Недостаточно коммерческих свидетельств", {
      exact: false,
    }),
  ).toHaveCount(13);
  await page.getByRole("button", { name: "Металлы", exact: true }).click();
  await expect(
    page.getByRole("button", { name: /Открыть карточку:/ }),
  ).toHaveCount(13);
  await expect(page.getByTestId("market-engine-status")).toHaveCount(0);
  await expect(
    page.getByTestId("index-card-price").filter({ hasText: "Нет данных" }),
  ).toHaveCount(13);
  await page.getByRole("button", { name: /^ALFA INDEX/ }).click();
  await expect(page.getByTestId("market-engine-status")).toContainText("0/13");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByTestId("market-engine-status").locator("summary").click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});
