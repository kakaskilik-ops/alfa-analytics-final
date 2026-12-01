import { test, expect } from "@playwright/test";
import { installOwnerSession, ownerPermissionFixture } from "./auth-fixture";
test("production module graph loads before login; every page, refresh and mobile route work without post-login chunk fetches", async ({
  page,
}) => {
  await installOwnerSession(page);
  let modules = 0;
  const errors: string[] = [];
  page.on("request", (r) => {
    if (/\/assets\/.*\.js/.test(r.url())) modules++;
  });
  page.on("pageerror", (e) => errors.push(e.message));
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    if (await ownerPermissionFixture(route)) return;
    await route.fulfill({
      json: [],
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
      },
    });
  });
  await page.goto("http://127.0.0.1:5184/#market");
  await expect(
    page.getByRole("heading", { name: "Обзор рынка", exact: true }),
  ).toBeVisible();
  const initial = modules;
  for (const name of [
    "Металлы",
    "Аналитика",
    "Новости",
    "Монитор рынка",
    "Источники",
    "ИИ-аналитик",
    "SMM · личный кабинет",
    "Главная",
  ]) {
    await page.getByRole("button", { name, exact: true }).click();
    await page.waitForTimeout(80);
  }
  expect(modules).toBe(initial);
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Обзор рынка", exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole("button", { name: "Металлы", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Металлы", exact: true }),
  ).toBeVisible();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  expect(errors).toEqual([]);
});
test("missing production entry recovers once with cached HTML and retains the owner session", async ({
  page,
}) => {
  await installOwnerSession(page);
  let blocked = false,
    visits = 0;
  page.on("request", (r) => {
    if (r.isNavigationRequest() && r.url().includes("5184")) visits++;
  });
  await page.route("**/assets/index-*.js", async (route) => {
    if (!blocked) {
      blocked = true;
      await route.abort("connectionclosed");
    } else await route.continue();
  });
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    if (await ownerPermissionFixture(route)) return;
    await route.fulfill({
      json: [],
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.goto("http://127.0.0.1:5184/#metals").catch(() => {});
  await expect(
    page.getByRole("heading", { name: "Металлы", exact: true }),
  ).toBeVisible({ timeout: 20000 });
  expect(visits).toBe(2);
  expect(
    await page.evaluate(() =>
      Boolean(sessionStorage.getItem("alfa-owner-auth-v1")),
    ),
  ).toBe(true);
});
test("analyst can read public pages but cannot open private SMM or owner operations", async ({
  page,
}) => {
  await installOwnerSession(page);
  await page.route("http://127.0.0.1:54321/**", async (route) => {
    const url = route.request().url();
    if (url.includes("has_smm_owner_access"))
      return route.fulfill({
        json: false,
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    if (url.includes("site_access_role"))
      return route.fulfill({
        json: "analyst",
        headers: { "Access-Control-Allow-Origin": "*" },
      });
    if (await ownerPermissionFixture(route)) return;
    await route.fulfill({
      json: [],
      headers: { "Access-Control-Allow-Origin": "*" },
    });
  });
  await page.goto("http://127.0.0.1:5184/#metals");
  await expect(
    page.getByRole("heading", { name: "Металлы", exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "SMM · личный кабинет", exact: true }),
  ).toHaveCount(0);
  await page.goto("http://127.0.0.1:5184/#smm");
  await expect(
    page.getByText("Приватные данные доступны только владельцу.", {
      exact: true,
    }),
  ).toBeVisible();
  await expect(page.getByLabel("Импорт SMM JSON")).toHaveCount(0);
});
