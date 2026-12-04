import { test, expect, type Page } from "@playwright/test";
import { installOwnerSession } from "./auth-fixture";

async function setup(page: Page, role = "owner") {
  await installOwnerSession(page);
  await page.route("http://127.0.0.1:54321/**", async route => {
    const path = new URL(route.request().url()).pathname;
    const data = path.endsWith("/site_access_role") ? role : path.endsWith("/has_smm_owner_access") ? role === "owner" : [];
    await route.fulfill({ json: data, headers: { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*" } });
  });
}
test("owner can reorder any tab, including reports, persist after reload and reset on mobile", async ({ page }) => {
  await setup(page);
  await page.goto("http://127.0.0.1:5183/#market");
  const nav = page.getByRole("navigation", { name: "Основная навигация" });
  await expect(nav.getByRole("button")).toHaveCount(11);
  await page.getByRole("button", { name: "Порядок вкладок", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "Порядок вкладок" });
  await dialog.getByRole("button", { name: "Поднять: ALFA INDEX", exact: true }).click();
  await dialog.getByRole("button", { name: "Поднять: ALFA INDEX", exact: true }).click();
  await expect(nav.getByRole("button").first()).toContainText("ALFA INDEX");
  await expect(dialog.getByRole("button", { name: "Поднять: ALFA INDEX", exact: true })).toBeDisabled();
  await dialog.getByRole("button", { name: "Поднять: Скачать отчёты", exact: true }).click();
  await dialog.getByRole("button", { name: "Готово", exact: true }).click();
  await page.reload();
  await expect(nav.getByRole("button").first()).toContainText("ALFA INDEX");
  await expect(nav.getByRole("button").nth(9)).toContainText("Скачать отчёты");
  await expect(nav.getByRole("button").last()).toContainText("SMM");
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Порядок вкладок", exact: true }).click();
  expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
  await dialog.getByRole("button", { name: "Вернуть исходный порядок" }).click();
  await dialog.getByRole("button", { name: "Готово", exact: true }).click();
  await page.reload();
  await expect(nav.getByRole("button").first()).toHaveText("Главная");
  await expect(nav.getByRole("button").last()).toHaveText("Скачать отчёты");
});

test("stored order cannot reveal private tabs or unknown entries to an analyst", async ({ page }) => {
  await setup(page, "analyst");
  await page.addInitScript(() => localStorage.setItem("alfa-navigation-order-v1", JSON.stringify(["smm", "reports", "monitor", "monitor", "not-a-tab"])));
  await page.goto("http://127.0.0.1:5183/#market");
  const nav = page.getByRole("navigation", { name: "Основная навигация" });
  await expect(nav.getByRole("button")).toHaveCount(9);
  await expect(nav.getByRole("button").first()).toHaveText("Монитор рынка");
  await page.getByRole("button", { name: "Порядок вкладок", exact: true }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("button", { name: /Поднять:.*SMM/ })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Поднять: Скачать отчёты" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
});
