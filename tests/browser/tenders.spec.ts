import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { installOwnerSession } from "./auth-fixture";
import { parseProzorro } from "../../shared/prozorro";

const snapshot = JSON.parse(readFileSync("work/monitor/test-public.json", "utf8"));
const copper = parseProzorro(JSON.parse(readFileSync("tests/fixtures/market3/prozorro-copper.json", "utf8"))).map((r, i) => ({
  id: `TEST_ONLY_CENTER_${i}`, source_id: "prozorro", record_key: r.recordKey, kind: r.kind, metal_ids: r.metalIds, metric: r.metric,
  value: r.value, unit: r.unit, currency: r.currency, period_start: r.periodStart, period_end: r.periodEnd,
  received_at: "2026-12-03T00:00:00Z", quality_status: r.quality.status, record: r, source_url: r.sourceUrl,
}));
async function setup(page: Page, role: "owner" | "analyst" = "owner", centerUnavailable = false) {
  await installOwnerSession(page);
  const requests: { table: string; method: string }[] = [];
  await page.route("http://127.0.0.1:54321/**", async route => {
    const url = new URL(route.request().url()), table = url.pathname.split("/").pop() || "";
    const headers = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "GET,POST,OPTIONS" };
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers });
    if (table === "has_smm_owner_access") return route.fulfill({ json: role === "owner", headers });
    if (table === "site_access_role") return route.fulfill({ json: role, headers });
    requests.push({ table, method: route.request().method() });
    if (table === "data_center_latest") return route.fulfill({ status: centerUnavailable ? 403 : 200, json: centerUnavailable ? { message: "TEST_ONLY_RLS_DENIED" } : role === "owner" ? copper : [], headers });
    return route.fulfill({ json: snapshot[table] || [], headers });
  });
  return requests;
}
test("tenders show official records, distinct budget/award stages, filters, source documents and CSV on desktop/mobile", async ({ page }) => {
  const reads = await setup(page), errors: string[] = [];
  page.on("pageerror", e => errors.push(e.message));
  await page.goto("http://127.0.0.1:5183/#tenders");
  await expect(page.getByRole("heading", { name: "Тендеры", exact: true })).toBeVisible();
  await expect(page.getByText("Записей: 19", { exact: false })).toBeVisible();
  await expect(page.getByLabel("Металл тендера").locator("option")).toHaveCount(14);
  await page.getByLabel("Страна тендера").selectOption("Украина");
  await expect(page.getByText("Записей: 3", { exact: false })).toBeVisible();
  await page.getByLabel("Этап тендера").selectOption("tender_estimate");
  await expect(page.getByText("Начальный бюджет / НМЦК: 375", { exact: false })).toBeVisible();
  await page.getByText("Документ и условия", { exact: true }).click();
  await expect(page.getByText("Не подтверждена отдельной товарной позицией", { exact: true })).toBeVisible();
  await expect(page.getByText("500 KGM", { exact: true })).toBeVisible();
  const exportPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Скачать CSV", exact: true }).click();
  const download = await exportPromise;
  expect(download.suggestedFilename()).toMatch(/^alfa-tenders-\d{4}-\d{2}-\d{2}\.csv$/);
  const content = await readFile((await download.path())!, "utf8");
  expect(content).toContain("375000"); expect(content).toContain("https://prozorro.gov.ua/tender/UA-2026-08-12-010669-a");
  await page.getByLabel("Направление тендера").selectOption("sale");
  await expect(page.getByText("По выбранным условиям опубликованных записей нет.", { exact: false })).toBeVisible();
  await page.getByLabel("Направление тендера").selectOption("purchase");
  await page.getByLabel("Этап тендера").selectOption("contract_award");
  await expect(page.getByText("Присуждение контракта: 344", { exact: false })).toHaveCount(2);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole("heading", { name: "Тендеры", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  expect(reads.filter(r => ["data_center_latest", "monitor_events", "monitor_publications"].includes(r.table)).every(r => r.method === "GET")).toBe(true);
  expect(errors).toEqual([]);
});
test("a non-owner session sees public moderated monitor records and no private center rows", async ({ page }) => {
  await setup(page, "analyst");
  await page.goto("http://127.0.0.1:5183/#tenders");
  await expect(page.getByText("Записей: 16", { exact: false })).toBeVisible();
  await expect(page.getByRole("link", { name: "14710000-1 Залізо, свинець, цинк, олово та мідь (Мідь червона катодна М1, М2)", exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Страна тендера").locator("option[value='Украина']")).toHaveCount(0);
});
test("RLS denial leaves public monitor available and does not fabricate private entries", async ({ page }) => {
  await setup(page, "analyst", true);
  await page.goto("http://127.0.0.1:5183/#tenders");
  await expect(page.getByText("Записей: 16", { exact: false })).toBeVisible();
  await expect(page.getByText("Архив центра данных недоступен для текущей сессии.", { exact: true })).toBeVisible();
});
test("an unauthenticated visitor stays behind the existing key gate", async ({ page }) => {
  const dataReads: string[] = [];
  await page.route("http://127.0.0.1:54321/**", async route => {
    dataReads.push(new URL(route.request().url()).pathname);
    await route.fulfill({ json: [], headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
  });
  await page.goto("http://127.0.0.1:5183/#tenders");
  await expect(page.getByRole("heading", { name: "Тендеры", exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Ключ доступа", { exact: true })).toBeVisible();
  expect(dataReads.filter(p => /monitor_events|data_center_latest/.test(p))).toEqual([]);
});
