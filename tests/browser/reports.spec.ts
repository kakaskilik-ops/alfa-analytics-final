import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { strFromU8, unzipSync } from "fflate";
import { PDFDocument } from "pdf-lib";
import { extractText, getDocumentProxy } from "unpdf";
import { installOwnerSession, ownerPermissionFixture } from "./auth-fixture";
import { unifiedIndexFixture } from "../helpers/unified-index";
import {
  formatIndexPrice,
  type AlfaIndexReport,
} from "../../src/services/alfaIndex";
const { report } = unifiedIndexFixture();
async function setup(
  page: Page,
  state: { report: AlfaIndexReport | null; fail?: boolean; analyst?: boolean },
) {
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
    if (state.analyst && u.pathname.endsWith("/has_smm_owner_access"))
      return route.fulfill({ json: false, headers });
    if (state.analyst && u.pathname.endsWith("/site_access_role"))
      return route.fulfill({ json: "analyst", headers });
    if (await ownerPermissionFixture(route)) return;
    reads.push(u.pathname);
    if (u.pathname.endsWith("/alfa_index_reports"))
      return route.fulfill({
        status: state.fail ? 503 : 200,
        json: state.fail
          ? { message: "TEST_ONLY_UNAVAILABLE" }
          : state.report
            ? u.searchParams.get("select")?.startsWith("calculatedAt:")
              ? [{ calculatedAt: state.report.generatedAt }]
              : [{ report: state.report }]
            : [],
        headers,
      });
    return route.fulfill({ json: [], headers });
  });
  return reads;
}
test("last owner menu section downloads fresh real Excel and a two-page Cyrillic PDF on desktop/mobile, using the same latest prices", async ({
  page,
}) => {
  const state = { report },
    reads = await setup(page, state),
    errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("http://127.0.0.1:5183/#market");
  const nav = page.getByRole("navigation", { name: "Основная навигация" });
  await expect(nav.getByRole("button").last()).toHaveText("Скачать отчёты");
  await nav
    .getByRole("button", { name: "Скачать отчёты", exact: true })
    .click();
  await expect(page).toHaveURL(/#reports$/);
  await expect(
    page.getByRole("heading", { name: "Скачать отчёты", exact: true }),
  ).toBeVisible();
  const excel = page.getByRole("button", {
    name: "Скачать Excel",
    exact: true,
  });
  await expect(excel).toBeEnabled();
  // The saved result changes after the page opened. The download must re-read it, not serialize stale page state.
  state.report = {
    ...report,
    generatedAt: "2026-12-03T18:35:00Z",
    metals: report.metals.map((m, i) =>
      i === 0 ? { ...m, usdKg: null, rubKg: null } : m,
    ),
  };
  const waiting = page.waitForEvent("download");
  await excel.click();
  const download = await waiting;
  expect(download.suggestedFilename()).toMatch(
    /^ALFA_prices_home_metals_\d{4}-\d{2}-\d{2}_\d{6}_MSK\.xlsx$/,
  );
  const workbook = unzipSync(
      new Uint8Array(await readFile((await download.path())!)),
    ),
    main = strFromU8(workbook["xl/worksheets/sheet1.xml"]),
    catalogue = strFromU8(workbook["xl/worksheets/sheet2.xml"]);
  expect(main.match(/<row r=/g) ?? []).toHaveLength(14);
  expect(catalogue.match(/<row r=/g) ?? []).toHaveLength(14);
  expect(main).toContain("Нет данных");
  expect(main).toContain("содержащегося Mo");
  expect(main).toContain("содержащегося W");
  expect(main).not.toContain("<f>");
  expect(strFromU8(workbook["xl/worksheets/sheet5.xml"])).toContain("21:35:00");
  expect(workbook["xl/styles.xml"]).toBeTruthy();
  await expect(page.getByRole("status")).toContainText("Файл Excel готов");
  state.report = report;
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  const waitingPdf = page.waitForEvent("download");
  await page.getByRole("button", { name: "Скачать PDF", exact: true }).click();
  const pdfDownload = await waitingPdf;
  expect(pdfDownload.suggestedFilename()).toMatch(/\.pdf$/);
  const bytes = new Uint8Array(await readFile((await pdfDownload.path())!));
  expect((await PDFDocument.load(bytes)).getPageCount()).toBe(2);
  const doc = await getDocumentProxy(bytes),
    content = await extractText(doc, { mergePages: false });
  expect(content.text).toHaveLength(2);
  for (const text of content.text) {
    expect(text).toContain("Вольфрам");
    expect(text).toContain("Тантал");
    expect(text).toContain(
      formatIndexPrice(
        report.metals.find((m) => m.metalId === "tungsten")!.usdKg,
      ),
    );
    expect(text).toContain("содержащегося Mo");
  }
  await expect(page.getByRole("status")).toContainText("Файл PDF готов");
  expect(reads.every((p) => !p.includes("/functions/"))).toBe(true);
  expect(errors).toEqual([]);
});
test("missing saved result or failed revalidation cannot export stale data; PDF font failure leaves Excel usable", async ({
  page,
}) => {
  const state: { report: AlfaIndexReport | null; fail?: boolean } = {
    report: null,
  };
  await setup(page, state);
  await page.goto("http://127.0.0.1:5183/#reports");
  await expect(
    page.getByText("Сохранённого расчёта пока нет.", { exact: false }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Скачать Excel", exact: true }),
  ).toBeDisabled();
  state.report = report;
  await page
    .getByRole("button", { name: "Проверить обновления", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Скачать Excel", exact: true }),
  ).toBeEnabled();
  state.fail = true;
  const downloads: string[] = [];
  page.on("download", (d) => downloads.push(d.suggestedFilename()));
  await page
    .getByRole("button", { name: "Скачать Excel", exact: true })
    .click();
  await expect(page.getByRole("alert")).toContainText(
    "Не удалось подготовить файл",
  );
  expect(downloads).toEqual([]);
  state.fail = false;
  await page.route("**/fonts/DejaVuSans.ttf", (route) =>
    route.fulfill({ status: 503, body: "TEST_ONLY_FONT_UNAVAILABLE" }),
  );
  await page.getByRole("button", { name: "Скачать PDF", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Если PDF недоступен");
  await expect(
    page.getByRole("button", { name: "Скачать Excel", exact: true }),
  ).toBeEnabled();
  expect(downloads).toEqual([]);
  const wait = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Скачать Excel", exact: true })
    .click();
  await wait;
  expect(downloads).toHaveLength(1);
});
test("non-owner cannot see the download item or request private calculations from the reports route", async ({
  page,
}) => {
  const reads = await setup(page, { report, analyst: true });
  await page.goto("http://127.0.0.1:5183/#reports");
  await expect(
    page.getByText("Отчёты с приватными ценами доступны только владельцу."),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation")
      .getByRole("button", { name: "Скачать отчёты", exact: true }),
  ).toHaveCount(0);
  await expect(
    page.getByRole("button", { name: "Скачать Excel", exact: true }),
  ).toHaveCount(0);
  expect(reads.some((p) => p.includes("alfa_index"))).toBe(false);
});
