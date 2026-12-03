import { test, expect, type Page } from "@playwright/test";
import { installOwnerSession, ownerPermissionFixture } from "./auth-fixture";
import { unifiedIndexFixture } from "../helpers/unified-index";
import { METALS } from "../../src/data/metals";
import { formatIndexPrice, indexValue } from "../../src/services/alfaIndex";
const { report } = unifiedIndexFixture();
async function setup(page: Page, fail = false) {
  await installOwnerSession(page);
  const reads: string[] = [];
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    const u = new URL(route.request().url()),
      headers = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
      };
    if (route.request().method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    if (await ownerPermissionFixture(route)) return;
    reads.push(u.pathname);
    if (u.pathname.endsWith("/alfa_index_reports"))
      return route.fulfill({
        status: fail ? 503 : 200,
        json: fail
          ? { message: "TEST_ONLY_FAILURE" }
          : u.searchParams.get("select")?.startsWith("calculatedAt:")
            ? [{ calculatedAt: report.generatedAt }]
            : [{ report }],
        headers,
      });
    if (u.pathname.endsWith("/alfa_index_history")) {
      const id = u.searchParams.get("metal_id")?.slice(3),
        m = report.metals.find((m) => m.metalId === id)!;
      expect(u.searchParams.get("series_key")).toBe("eq." + m.seriesKey);
      return route.fulfill({
        json: [
          {
            metal_id: id,
            calculated_on: report.observedOn,
            generated_at: report.generatedAt,
            series_key: m.seriesKey,
            kind: m.kind,
            usd_kg: m.usdKg,
            low_usd_kg: m.minimum,
            high_usd_kg: m.maximum,
            rub_kg: m.rubKg,
            model_version: report.revision,
          },
        ],
        headers,
      });
    }
    return route.fulfill({
      json: u.pathname.endsWith("/owner-operations")
        ? { runs: [], windows: [], pairs: [] }
        : [],
      headers,
    });
  });
  return reads;
}
test("all 13 compact catalogue cards use the exact saved ALFA INDEX values, four columns at 1920, favorite/currency/detail/history work and six-column index agrees", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const reads = await setup(page);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("http://127.0.0.1:5183/#metals");
  const cards = page.getByTestId("index-metal-card");
  await expect(cards).toHaveCount(13);
  for (const metal of METALS) {
    const card = cards.filter({
        has: page.getByRole("button", {
          name: "Открыть карточку: " + metal.nameRu,
          exact: true,
        }),
      }),
      row = report.metals.find((m) => m.metalId === metal.id)!;
    await expect(card).toContainText(metal.nameRu);
    await expect(card).toContainText(metal.symbol);
    await expect(card.getByTestId("index-card-price")).toHaveText(
      formatIndexPrice(row.usdKg),
    );
    await expect(card.locator("button")).toHaveCount(2);
    await expect(card.locator("a,select,[role=status]")).toHaveCount(0);
    await expect(card).not.toContainText(
      /НДС|Предваритель|источник|SMM|спецификац/i,
    );
    const box = (await card.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(110);
    expect(box.height).toBeLessThanOrEqual(130);
  }
  // Measure the whole grid in one frame; the page's common entrance animation can move it between awaited measurements.
  const sorted = await cards.evaluateAll((els) =>
    els
      .map((el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y };
      })
      .sort((a, b) => a.y - b.y || a.x - b.x),
  );
  expect(sorted.filter((b) => Math.abs(b.y - sorted[0].y) < 1)).toHaveLength(4);
  await expect(
    page.getByLabel("Регион ориентиров", { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByLabel("Валюта и единица", { exact: true }),
  ).toHaveCount(0);
  await page
    .getByRole("group", { name: "Валюта каталога" })
    .getByRole("button", { name: "RUB", exact: true })
    .click();
  for (const m of report.metals)
    await expect(
      page
        .locator(
          `[data-testid="index-metal-card"][data-metal-id="${m.metalId}"]`,
        )
        .getByTestId("index-card-price"),
    ).toHaveText(formatIndexPrice(indexValue(m, "RUB"), "RUB"));
  await page
    .getByRole("button", {
      name: "Добавить в избранное: Вольфрам",
      exact: true,
    })
    .click();
  await page
    .getByRole("button", { name: "Избранное (1)", exact: true })
    .click();
  await expect(cards).toHaveCount(1);
  await page.reload();
  await expect(
    page.getByRole("button", {
      name: "Убрать из избранного: Вольфрам",
      exact: true,
    }),
  ).toHaveAttribute("aria-pressed", "true");
  await page
    .getByRole("button", { name: "Открыть карточку: Вольфрам", exact: true })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("Исторический наблюдаемый коридор");
  await expect(dialog).toContainText("177,5");
  await expect(dialog).toContainText("217,5");
  await expect(dialog).toContainText("W≥99.9%");
  await expect(dialog).toContainText("Налоговый базис не подтверждён");
  await expect(dialog.getByTestId("index-detail-history")).toContainText(
    "Сохранённых расчётов с ценой: 1",
  );
  await page.keyboard.press("Escape");
  await page.goto("http://127.0.0.1:5183/#alfa-index");
  const table = page.getByTestId("alfa-index-table");
  await expect(table.locator("th")).toHaveText([
    "Металл",
    "Цена USD/кг",
    "Расчётный диапазон",
    "Цена RUB/кг",
    "Количество независимых источников",
    "Дата исходных данных",
  ]);
  await expect(table.locator("tbody tr")).toHaveCount(13);
  for (const m of report.metals) {
    const row = table.locator("tbody tr").filter({
      has: page.getByRole("button", {
        name: `${METALS.find((x) => x.id === m.metalId)!.nameRu} (${m.symbol})`,
        exact: true,
      }),
    });
    await expect(row.locator("td")).toHaveCount(6);
    await expect(row.locator("td").nth(1)).toHaveText(
      formatIndexPrice(m.usdKg),
    );
    await expect(row.locator("td").nth(2)).toHaveText(
      formatIndexPrice(m.minimum) + " — " + formatIndexPrice(m.maximum),
    );
    await expect(row.locator("td").nth(3)).toHaveText(
      formatIndexPrice(m.rubKg, "RUB"),
    );
  }
  await expect(table).not.toContainText(/НДС|Предваритель|Налоги и база/);
  await table.getByRole("button", { name: "Тантал (Ta)", exact: true }).click();
  await expect(dialog).toContainText("Ta≥99.95%");
  await page.keyboard.press("Escape");
  await page.goto("http://127.0.0.1:5183/#market");
  const home = page.getByTestId("compact-index-prices");
  for (const m of report.metals)
    await expect(
      home.locator(
        `[data-metal-id="${m.metalId}"] [data-testid="index-price"]`,
      ),
    ).toHaveText(formatIndexPrice(m.usdKg));
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://127.0.0.1:5183/#metals");
  await expect(page.getByTestId("index-metal-card")).toHaveCount(13);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("button", {
      name: "Открыть карточку: Ферромолибден",
      exact: true,
    })
    .click();
  await expect(dialog).toContainText("кг содержащегося Mo");
  await expect(dialog.getByTestId("index-range-method")).toContainText(
    "Опубликованный диапазон источника",
  );
  expect(
    await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await page.keyboard.press("Escape");
  expect(
    reads.some((p) =>
      /private_market_references|supplier_price_observations|private_smm/.test(
        p,
      ),
    ),
  ).toBe(false);
  expect(errors).toEqual([]);
});
test("mobile catalogue/detail/index avoid viewport overflow and failed index never falls back to historical SMM or buyer prices", async ({
  page,
}) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setup(page, true);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("http://127.0.0.1:5183/#metals");
  await expect(page.getByTestId("index-card-price")).toHaveCount(13);
  await expect(
    page.getByTestId("index-card-price").filter({ hasText: "Нет данных" }),
  ).toHaveCount(13);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page
    .getByRole("button", {
      name: "Открыть карточку: Ферровольфрам",
      exact: true,
    })
    .click();
  await expect(page.getByRole("dialog")).toContainText("Нет данных");
  await expect(page.getByRole("dialog")).toContainText("Налоговый базис");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.keyboard.press("Escape");
  expect(errors).toEqual([]);
});
