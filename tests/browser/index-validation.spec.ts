import { test, expect } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { unzipSync, strFromU8 } from "fflate";
import { installOwnerSession, ownerPermissionFixture } from "./auth-fixture";
import { runMarketEngine4 } from "../../shared/marketEngine4";
import {
  validateIndexHistory,
  BENCHMARK_COLUMNS,
} from "../../shared/indexValidation";
import { actualAdaptiveInput } from "../helpers/adaptive-input";
const report = runMarketEngine4(
  actualAdaptiveInput(),
  Date.parse("2026-12-03T11:00:00Z"),
);
test("owner previews and attests CSV benchmarks, preserves pricing, sees honest 30/60/90 coverage and downloads a safe workbook on desktop and phone", async ({
  page,
}) => {
  await installOwnerSession(page);
  const errors: string[] = [],
    imports: unknown[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  const validation = validateIndexHistory(
    [],
    [
      {
        id: "TEST_ONLY",
        savedAt: report.generatedAt,
        calculatedOn: report.observedOn,
        revision: report.revision,
        metals: report.metals,
      },
    ],
    report.observedOn,
  );
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    if (await ownerPermissionFixture(route)) return;
    const u = route.request().url(),
      body = route.request().postDataJSON();
    let response: unknown = [];
    if (u.includes("alfa_index_reports")) response = [{ report }];
    if (u.includes("owner-operations")) {
      if (body?.action === "indexValidation") response = validation;
      if (body?.action === "importIndexBenchmarks") {
        imports.push(body);
        response = { imported: 1 };
      }
    }
    await route.fulfill({
      json: response,
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.goto("http://127.0.0.1:5183/#alfa-index");
  const panel = page.getByTestId("index-benchmark-validation");
  await expect(panel).toContainText("Недостаточно сопоставимой истории");
  await expect(panel.locator("tbody tr")).toHaveCount(3);
  await panel
    .getByText("Загрузить приватные эталоны — CSV из Excel или JSON", {
      exact: true,
    })
    .click();
  const row: Record<string, string> = {
    metal_id: "copper",
    observed_on: "2026-12-02",
    series_name: "TEST_ONLY_NOT_A_REAL_PRICE",
    price: "10",
    currency: "USD",
    unit: "kg",
    grade: "TEST_ONLY",
    form: "cathode",
    region: "TEST_ONLY",
    country: "TEST_ONLY",
    delivery: "TEST_ONLY",
    mass_basis: "product",
    tax_status: "unknown",
    source_url: "https://example.test/TEST_ONLY",
    license_reference: "TEST_ONLY_PERMISSION",
  };
  const csv =
    BENCHMARK_COLUMNS.join(";") +
    "\n" +
    BENCHMARK_COLUMNS.map((h) => row[h] ?? "").join(";") +
    "\n";
  await panel.getByLabel("Эталоны ALFA INDEX CSV или JSON").setInputFiles({
    name: "TEST_ONLY.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(csv),
  });
  await expect(panel).toContainText("10.0000");
  const save = panel.getByRole("button", {
    name: "Сохранить эталоны приватно",
  });
  await expect(save).toBeDisabled();
  await panel.getByRole("checkbox").check();
  await save.click();
  await expect(panel).toContainText("Сохранено новых эталонов: 1");
  expect(imports).toHaveLength(1);
  expect(imports[0]).toMatchObject({
    rightsAttested: true,
    records: [{ tax_status: "unknown" }],
  });
  const downloading = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Скачать Excel · 13 металлов" })
    .click();
  const download = await downloading;
  expect(download.suggestedFilename()).toBe(
    `ALFA_INDEX_${report.observedOn}.xlsx`,
  );
  const workbook = unzipSync(
    new Uint8Array(await readFile((await download.path())!)),
  );
  const xml = strFromU8(workbook["xl/worksheets/sheet1.xml"]);
  expect((xml.match(/<row r=/g) ?? []).length).toBe(14);
  expect(xml).not.toContain("<f>");
  expect(xml).toContain("Дата исходных данных");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await expect(panel).toBeVisible();
  await expect(
    page.getByTestId("alfa-index-table").locator("tbody tr"),
  ).toHaveCount(13);
  expect(errors).toEqual([]);
});
