import path from "node:path";
import { chromium, type Browser } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { responsesAfterFoodDeletion } from "./fixtures/settlement-browser";

let browser: Browser;
let script: string;
let stylesheet: string;

beforeAll(async () => {
  const bundle = await build({
    configFile: false,
    logLevel: "error",
    resolve: { alias: { "@": path.resolve("src") } },
    define: { "process.env": JSON.stringify({ NODE_ENV: "development" }) },
    build: {
      write: false,
      lib: {
        entry: path.resolve("tests/fixtures/settlement-browser.tsx"),
        formats: ["iife"],
        name: "SettlementFixture",
      },
    },
  });
  const outputs = Array.isArray(bundle) ? bundle : [bundle];
  const files = outputs.flatMap((output) => "output" in output ? output.output : []);
  const css = files.find((file) => file.type === "asset" && file.fileName.endsWith(".css"));
  const js = files.find((file) => file.type === "chunk" && file.isEntry);
  if (!js || js.type !== "chunk" || !css || css.type !== "asset") {
    throw new Error("Settlement browser fixture failed to bundle");
  }
  script = js.code;
  stylesheet = typeof css.source === "string" ? css.source : Buffer.from(css.source).toString();
  browser = await chromium.launch();
}, 60000);

afterAll(async () => browser?.close());

const records = [
  { label: /Delete Food obligation/, confirm: "Delete obligation", path: "/api/settlements/shares/food-share" },
  { label: /Delete Washing Machine obligation/, confirm: "Delete obligation", blocked: /Washer payment/ },
  { label: /Delete Groceries obligation/, confirm: "Delete obligation", blocked: /Grocery payment/ },
  { label: /Delete Train tickets obligation/, confirm: "Delete obligation", path: "/api/settlements/shares/train-share" },
  { label: /Delete settlement for JP, Washer cash/, confirm: "Delete settlement", path: "/api/settlements/shared-one" },
  { label: /Delete settlement for JP, Washer payment/, confirm: "Delete settlement", path: "/api/settlements/shared-two" },
  { label: /Delete advance for JP, Bus advance/, confirm: "Delete advance", blocked: /active repayments/ },
  { label: /Delete advance for JP, Lunch advance/, confirm: "Delete advance", blocked: /active repayments/ },
  { label: /Delete advance repayment for JP, Bus UPI payment/, confirm: "Delete repayment", path: "/api/advances/repayments/bus-upi" },
  { label: /Delete advance repayment for JP, Bus cash payment/, confirm: "Delete repayment", path: "/api/advances/repayments/bus-cash" },
  { label: /Delete advance repayment for JP, Lunch repayment/, confirm: "Delete repayment", path: "/api/advances/repayments/lunch-repayment", personHistory: true },
  { label: /Delete settlement for JP, Grocery payment/, confirm: "Delete settlement", path: "/api/settlements/grocery-payment", personHistory: true },
];

it.each([
  { screen: "/settlements", width: 1280, theme: "dark" },
  { screen: "/settlements", width: 390, theme: "light" },
  { screen: "/settlements/jp", width: 1280, theme: "light" },
  { screen: "/settlements/jp", width: 390, theme: "dark" },
])("shows per-record Delete controls and confirmation on $screen at $width px in $theme mode", async ({ screen, width, theme }) => {
  const page = await browser.newPage({ viewport: { width, height: 850 } });
  const deleteRequests: string[] = [];
  const refreshRequests: string[] = [];
  let finishFoodDeletion = () => {};
  const waitForFoodDeletion = new Promise<void>((resolve) => { finishFoodDeletion = resolve; });
  try {
    await page.addInitScript("globalThis.process = { env: { NODE_ENV: 'development' } };");
    await page.route("https://vault.test/**", async (route) => {
      const pathname = new URL(route.request().url()).pathname;
      if (pathname === screen) {
        return route.fulfill({ contentType: "text/html; charset=utf-8", body: `<!doctype html><html class="${theme}"><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>` });
      }
      if (pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: stylesheet });
      if (pathname === "/app.js") return route.fulfill({ contentType: "text/javascript", body: script });
      if (route.request().method() === "DELETE") {
        deleteRequests.push(pathname);
        if (pathname === "/api/settlements/shares/food-share") {
          await waitForFoodDeletion;
          return route.fulfill({ json: { deleted: true } });
        }
        return route.fulfill({ status: 500, json: { error: { message: "Test deletion failure" } } });
      }
      if (Object.hasOwn(responsesAfterFoodDeletion, pathname)) {
        refreshRequests.push(pathname);
        return route.fulfill({ json: responsesAfterFoodDeletion[pathname as keyof typeof responsesAfterFoodDeletion] });
      }
      return route.abort();
    });
    await Promise.race([
      page.waitForEvent("pageerror").then((error) => { throw error; }),
      page.goto(`https://vault.test${screen}`).then(() => (
        page.getByRole("button", { name: records[0].label }).waitFor({ timeout: 5000 })
      )),
    ]);

    if (screen === "/settlements") {
      const owed = page.getByRole("region", { name: "You are owed", exact: true });
      const owe = page.getByRole("region", { name: "You owe", exact: true });
      const history = page.getByRole("region", { name: "Completed Settlements" });
      for (const label of ["Food", "Washing Machine", "Bus advance"]) {
        expect(await owed.getByText(label, { exact: true }).isVisible()).toBe(true);
        expect(await history.getByText(label, { exact: true }).count()).toBe(0);
      }
      expect(await owe.getByText("Train tickets", { exact: true }).isVisible()).toBe(true);
      expect(await history.getByText("Train tickets", { exact: true }).count()).toBe(0);
      for (const label of ["Groceries", "Museum tickets", "Cinema tickets", "Lunch advance"]) {
        expect(await history.getByText(label, { exact: true }).isVisible()).toBe(true);
        expect(await page.getByText(label, { exact: true }).count()).toBe(1);
      }
      expect(await history.getByRole("link", { name: "Asha", exact: true }).isVisible()).toBe(true);
      expect(await owe.getByRole("link", { name: "Asha", exact: true }).count()).toBe(0);
      expect(await history.getByText("Settled", { exact: true }).count()).toBe(4);
      expect(await history.getByText("Remaining ₹0.00", { exact: true }).count()).toBe(4);
      const completedRows = history.locator(":scope > div > div");
      const lunch = completedRows.filter({ hasText: "Lunch advance" });
      const groceries = completedRows.filter({ hasText: "Groceries" });
      expect(await lunch.getByText("Original ₹200.00 · Total repaid ₹200.00", { exact: true }).isVisible()).toBe(true);
      expect(await lunch.getByText("Repayment account Bank (UPI)").isVisible()).toBe(true);
      expect(await groceries.getByText("Original ₹60.00 · Total repaid ₹60.00", { exact: true }).isVisible()).toBe(true);
      expect(await groceries.getByText("Repayment account Bank", { exact: true }).isVisible()).toBe(true);
      for (const row of [lunch, groceries]) {
        expect(await row.getByText("Completed 12 Dec 2026").isVisible()).toBe(true);
        expect(await row.getByRole("button", { name: /^Delete/ }).count()).toBe(1);
      }
      for (const label of ["Lunch repayment", "Grocery payment", "Recent Advance Repayments", "Recent Settlement Payments"]) {
        expect(await page.getByText(new RegExp(label, "i")).count()).toBe(0);
      }
      const nestedPayments = owed.getByRole("list", { name: "Repayments" });
      expect(await nestedPayments.filter({ hasText: /Bus UPI payment.*Bus cash payment/s }).count()).toBe(1);
      expect(await nestedPayments.filter({ hasText: /Washer cash.*Washer payment/s }).count()).toBe(1);
      expect(await nestedPayments.getByText(/₹30\.00 allocated.*Washer cash/).count()).toBe(1);
      expect(await nestedPayments.getByText(/₹10\.00 allocated.*Washer cash/).count()).toBe(1);
      expect(await page.getByRole("button", { name: /Delete settlement for JP, Washer cash/ }).count()).toBe(1);
      expect(await page.getByText(/Bus UPI payment|Bus cash payment|Washer payment/).count()).toBe(3);
      const historyTop = (await history.boundingBox())!.y;
      for (const card of [owed, owe]) {
        const box = (await card.boundingBox())!;
        expect(box.y + box.height).toBeLessThanOrEqual(historyTop);
      }
      expect(await page.getByRole("tablist", { name: "Settlement view" }).count()).toBe(0);
    }

    for (const record of records.slice(1)) {
      const button = page.getByRole("button", { name: record.label });
      if (record.personHistory && screen === "/settlements") {
        expect(await button.count()).toBe(0);
        continue;
      }
      await button.waitFor();
      expect(await button.textContent()).toContain("Delete");
      await button.scrollIntoViewIfNeeded();
      const box = await button.boundingBox();
      expect(box?.height).toBeGreaterThanOrEqual(44);
      expect(box?.x).toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width).toBeLessThanOrEqual(width);
      await button.click();

      const dialog = page.getByRole("dialog", { name: "Confirm record deletion" });
      await dialog.waitFor();
      for (const field of ["Person", "Record type", "Amount", "Date", "Account affected"]) {
        expect(await dialog.getByText(field, { exact: true }).isVisible()).toBe(true);
      }
      const confirm = dialog.getByRole("button", { name: record.confirm });
      if (record.blocked) {
        expect(await confirm.isDisabled()).toBe(true);
        expect(await dialog.getByRole("alert").textContent()).toMatch(record.blocked);
      } else {
        expect(await confirm.isEnabled()).toBe(true);
        if (record.path?.endsWith("shared-one")) {
          expect(await dialog.getByText(/Subtracts.*40.*restores.*40/).isVisible()).toBe(true);
        }
        const before = deleteRequests.length;
        await confirm.click();
        await dialog.getByText("Test deletion failure").waitFor();
        expect(deleteRequests.slice(before)).toEqual([record.path]);
      }
      await dialog.getByRole("button", { name: "Cancel" }).click();
      await dialog.waitFor({ state: "hidden" });
    }

    const food = page.getByRole("button", { name: records[0].label });
    await food.click();
    const dialog = page.getByRole("dialog", { name: "Confirm record deletion" });
    expect(await dialog.getByText("Food", { exact: true }).isVisible()).toBe(true);
    expect(await dialog.getByText(/Reduces the pending balance.*300/).isVisible()).toBe(true);
    await dialog.getByRole("button", { name: records[0].confirm }).click();
    const pending = dialog.getByRole("button", { name: /Deleting/ });
    await pending.waitFor();
    expect(await pending.isDisabled()).toBe(true);
    finishFoodDeletion();
    await page.getByRole("status").filter({ hasText: "Deleted shared expense obligation" }).waitFor();
    expect(deleteRequests.at(-1)).toBe(records[0].path);
    expect(refreshRequests.sort()).toEqual(screen.endsWith("/jp")
      ? ["/api/settlements/people/jp"]
      : ["/api/advances", "/api/settlements"]);
    await food.waitFor({ state: "detached" });
    expect(await page.getByRole("button", { name: records[1].label }).isVisible()).toBe(true);
  } finally {
    finishFoodDeletion();
    await page.close();
  }
}, 45000);
