import { test, expect, type Page } from "@playwright/test";
import { installOwnerSession, ownerPermissionFixture } from "./auth-fixture";
import { compactIndexReports } from "../helpers/compact-index";
import { METALS } from "../../src/data/metals";
import {
  formatIndexPrice,
  indexValue,
  type AlfaIndexReport,
} from "../../src/services/alfaIndex";
const { latest, previous } = compactIndexReports();
async function setup(
  page: Page,
  state: {
    report: AlfaIndexReport;
    fail?: boolean;
    analyst?: boolean;
    fullReads?: number;
  },
  reads: string[],
) {
  await installOwnerSession(page);
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    const req = route.request(),
      u = new URL(req.url()),
      headers = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
      };
    if (req.method() === "OPTIONS")
      return route.fulfill({ status: 204, headers });
    if (u.pathname.endsWith("/site_access_role"))
      return route.fulfill({
        json: state.analyst ? "analyst" : "owner",
        headers,
      });
    if (u.pathname.endsWith("/has_smm_owner_access") && state.analyst)
      return route.fulfill({ json: false, headers });
    if (await ownerPermissionFixture(route)) return;
    reads.push(u.pathname);
    if (u.pathname.endsWith("/alfa_index_reports")) {
      expect(u.searchParams.get("order")).toBe("generated_at.desc");
      expect(u.searchParams.get("limit")).toBe("1");
      const metadata = u.searchParams
        .get("select")
        ?.startsWith("calculatedAt:");
      if (!metadata) state.fullReads = (state.fullReads ?? 0) + 1;
      return route.fulfill({
        status: state.fail ? 503 : 200,
        json: state.fail
          ? { message: "TEST_ONLY_UNAVAILABLE" }
          : metadata
            ? [{ calculatedAt: state.report.generatedAt }]
            : [{ report: state.report }],
        headers,
      });
    }
    if (u.pathname.endsWith("/owner-operations"))
      return route.fulfill({
        json: { runs: [], windows: [], pairs: [] },
        headers,
      });
    return route.fulfill({ json: [], headers });
  });
}
test("1920×1080 home shows exactly 13 compact name/price rows on one screen; RUB/USD matches ALFA INDEX and details retain provenance", async ({
  page,
}) => {
  const reads: string[] = [],
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await setup(page, { report: latest }, reads);
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.goto("http://127.0.0.1:5183/#market");
  const panel = page.getByTestId("compact-index-prices"),
    rows = panel.locator("li");
  await expect(rows).toHaveCount(13);
  const copper = panel.locator(
    '[data-metal-id="copper"] [data-testid="index-price"]',
  );
  await expect(copper).toHaveText(
    formatIndexPrice(latest.metals.find((m) => m.metalId === "copper")!.usdKg),
  );
  for (let i = 0; i < METALS.length; i++) {
    const row = rows.nth(i),
      metal = METALS[i],
      calculated = latest.metals.find((m) => m.metalId === metal.id)!;
    await expect(row.locator("button > span")).toHaveCount(2);
    await expect(row.locator("button > span").nth(0)).toHaveText(metal.nameRu);
    await expect(row.locator("button > span").nth(1)).toHaveText(
      formatIndexPrice(indexValue(calculated, "USD")),
    );
    await expect(row.locator("svg,select,a,[title],[role=status]")).toHaveCount(
      0,
    );
    const box = (await row.boundingBox())!;
    expect(box.height).toBeGreaterThanOrEqual(40);
    expect(box.height).toBeLessThanOrEqual(45);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.y + box.height).toBeLessThanOrEqual(1080);
  }
  await expect(page.getByLabel(/^Ценовой ориентир:/)).toHaveCount(0);
  await expect(
    page.getByLabel("Валюта и единица", { exact: true }),
  ).toHaveCount(0);
  await panel.getByRole("button", { name: "RUB", exact: true }).click();
  for (const m of latest.metals)
    await expect(
      panel.locator(
        `[data-metal-id="${m.metalId}"] [data-testid="index-price"]`,
      ),
    ).toHaveText(formatIndexPrice(indexValue(m, "RUB"), "RUB"));
  await panel
    .getByRole("button", {
      name: "Открыть карточку: Ферровольфрам",
      exact: true,
    })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toContainText("кг содержащегося W");
  await expect(dialog).toContainText("Налоговый базис не подтверждён");
  await expect(dialog).toContainText("Предварительная оценка");
  await expect(dialog).toContainText("2026-11-16");
  await expect(
    dialog.getByRole("link", { name: /william-rowland|asmet|ftj/ }),
  ).not.toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(
    panel.getByRole("button", {
      name: "Открыть карточку: Ферровольфрам",
      exact: true,
    }),
  ).toBeFocused();
  await page.getByRole("button", { name: /^ALFA INDEX/ }).click();
  const table = page.getByTestId("alfa-index-table");
  await expect(table.locator("tbody tr")).toHaveCount(13);
  for (const m of latest.metals.filter((m) => m.usdKg !== null)) {
    const info = table.getByRole("row").filter({
      has: page.getByRole("button", {
        name: `${METALS.find((x) => x.id === m.metalId)!.nameRu} (${m.symbol})`,
        exact: true,
      }),
    });
    await expect(info.locator("td").nth(1)).toHaveText(
      formatIndexPrice(m.usdKg),
    );
    await expect(info.locator("td").nth(3)).toHaveText(
      formatIndexPrice(m.rubKg, "RUB"),
    );
  }
  await page.getByRole("button", { name: "Главная", exact: true }).click();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rows).toHaveCount(13);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await panel
    .getByRole("button", { name: "Открыть карточку: Медь", exact: true })
    .click();
  await expect(dialog).toContainText("Спецификация");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await dialog
    .getByRole("button", { name: "Закрыть карточку", exact: true })
    .click();
  expect(errors).toEqual([]);
  expect(reads.some((p) => p.endsWith("/private_market_references"))).toBe(
    false,
  );
});
test("a new saved calculation replaces home prices automatically; failure never falls back to SMM and focus retries the same source", async ({
  page,
}) => {
  const reads: string[] = [],
    state = { report: previous, fail: false, fullReads: 0 };
  await setup(page, state, reads);
  await page.clock.install();
  await page.goto("http://127.0.0.1:5183/#market");
  const panel = page.getByTestId("compact-index-prices"),
    copper = panel.locator(
      '[data-metal-id="copper"] [data-testid="index-price"]',
    );
  await expect(copper).toHaveText(
    formatIndexPrice(
      previous.metals.find((m) => m.metalId === "copper")!.usdKg,
    ),
  );
  expect(state.fullReads).toBe(1);
  await page.clock.fastForward(31000);
  await expect
    .poll(() => reads.filter((p) => p.endsWith("/alfa_index_reports")).length)
    .toBeGreaterThanOrEqual(2);
  expect(state.fullReads).toBe(1);
  state.report = latest;
  await page.clock.fastForward(31000);
  await expect(copper).toHaveText(
    formatIndexPrice(latest.metals.find((m) => m.metalId === "copper")!.usdKg),
  );
  await panel
    .getByRole("button", { name: "Открыть карточку: Медь", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toContainText("03.12.2026");
  expect(state.fullReads).toBe(2);
  await page.keyboard.press("Escape");
  state.fail = true;
  await page.clock.fastForward(31000);
  await expect(panel.getByText("Нет данных", { exact: true })).toHaveCount(13);
  state.fail = false;
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await expect(copper).toHaveText(
    formatIndexPrice(latest.metals.find((m) => m.metalId === "copper")!.usdKg),
  );
  expect(
    reads.filter((p) => p.endsWith("/alfa_index_reports")).length,
  ).toBeGreaterThanOrEqual(4);
  expect(reads.some((p) => p.includes("private_market_references"))).toBe(
    false,
  );
});
test("an analyst cannot request owner-only index data or inherit private prices", async ({
  page,
}) => {
  const reads: string[] = [];
  await setup(page, { report: latest, analyst: true }, reads);
  await page.goto("http://127.0.0.1:5183/#market");
  const panel = page.getByTestId("compact-index-prices");
  await expect(panel.getByText("Нет данных", { exact: true })).toHaveCount(13);
  expect(reads.filter((p) => p.endsWith("/alfa_index_reports"))).toEqual([]);
});
