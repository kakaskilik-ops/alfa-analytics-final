import { test, expect } from "@playwright/test";
import { evaluateMarketModels } from "../../shared/marketEngineModels";
import { installOwnerSession, ownerPermissionFixture } from "./auth-fixture";
import { readFileSync } from "node:fs";
import { parseNbsSurvey, NBS_BOOTSTRAP } from "../../shared/nbsMarketSurvey";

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
  await page.goto("http://127.0.0.1:5183/#market");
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

test("published NBS observations match lower quotations and catalogue; period, original unit and unknown VAT remain visible on mobile", async ({
  page,
}) => {
  await installOwnerSession(page);
  const rows = parseNbsSurvey(
    readFileSync("tests/fixtures/prices/nbs-nov2026.html", "utf8"),
    NBS_BOOTSTRAP[0],
  );
  const report = evaluateMarketModels({
    permissions: [],
    observations: [],
    context: {
      signals: rows,
      fx: [
        {
          base_currency: "CNY",
          quote_currency: "USD",
          rate_date: "2026-11-20T00:00:00Z",
          rate: 0.125,
          source_url: "https://example.test/TEST_ONLY_FX",
        },
      ],
    },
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
  await page.goto("http://127.0.0.1:5183/#market");
  const texts = new Map<string, string>();
  for (const id of ["copper", "aluminum", "zinc"]) {
    const price = page.getByLabel("Ценовой ориентир: " + id, { exact: true });
    await expect(price).toContainText("NBS China");
    await expect(price).toContainText("2026-11-11 — 2026-11-20");
    await expect(price).toContainText("цена без НДС не подтверждена");
    await expect(price).toContainText("CNY/т");
    texts.set(id, (await price.textContent())!);
  }
  await expect(
    page.getByRole("heading", { name: "Цены на металлы", exact: true }),
  ).toHaveCount(0);
  await page.getByRole("button", { name: "Металлы", exact: true }).click();
  for (const [id, text] of texts)
    await expect(
      page.getByLabel("Ценовой ориентир: " + id, { exact: true }),
    ).toHaveText(text);
  await page.setViewportSize({ width: 390, height: 844 });
  const status = page.getByTestId("market-engine-status");
  await status.locator("summary").click();
  await expect(status).toContainText("107");
  await expect(status).toContainText("Cu+Ag");
  await expect(status).toContainText("0/13");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});
