import path from "node:path";
import { chromium, type Browser } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";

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
        entry: path.resolve("tests/fixtures/accounts-browser.tsx"),
        formats: ["iife"],
        name: "AccountsFixture",
      },
    },
  });
  const outputs = Array.isArray(bundle) ? bundle : [bundle];
  const files = outputs.flatMap((output) => "output" in output ? output.output : []);
  const js = files.find((file) => file.type === "chunk" && file.isEntry);
  const css = files.find((file) => file.type === "asset" && file.fileName.endsWith(".css"));
  if (js?.type !== "chunk" || css?.type !== "asset") throw new Error("Accounts browser fixture failed to bundle");
  script = js.code;
  stylesheet = typeof css.source === "string" ? css.source : Buffer.from(css.source).toString();
  browser = await chromium.launch();
}, 60000);

afterAll(async () => browser?.close());

it.each([
  { mode: "Match Real Balance", label: /^Real balance/, value: "1234.56", width: 1280 },
  { mode: "Direct Adjustment (+/-)", label: /^Adjustment amount/, value: "123.45", width: 390 },
])("keeps focus in the amount field while typing in $mode", async ({ mode, label, value, width }) => {
  const page = await browser.newPage({ viewport: { width, height: 850 } });
  try {
    await page.addInitScript("globalThis.process = { env: { NODE_ENV: 'development' } };");
    await page.route("https://vault.test/**", async (route) => {
      switch (new URL(route.request().url()).pathname) {
        case "/accounts":
          return route.fulfill({
            contentType: "text/html; charset=utf-8",
            body: '<!doctype html><html><head><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script src="/app.js"></script></body></html>',
          });
        case "/app.js":
          return route.fulfill({ contentType: "text/javascript", body: script });
        case "/app.css":
          return route.fulfill({ contentType: "text/css", body: stylesheet });
        default:
          return route.abort();
      }
    });
    const trigger = page.getByRole("button", { name: "Reconcile Cash", exact: true });
    await Promise.race([
      page.waitForEvent("pageerror").then((error) => { throw error; }),
      page.goto("https://vault.test/accounts").then(() => trigger.waitFor({ timeout: 5000 })),
    ]);

    await trigger.click();
    const dialog = page.getByRole("dialog", { name: "Reconcile Cash" });
    await dialog.getByRole("button", { name: mode, exact: true }).click();
    const amount = dialog.getByRole("textbox", { name: label });
    const originalInput = await amount.elementHandle();
    await amount.click();
    await page.keyboard.press("ControlOrMeta+a");

    let typed = "";
    for (const character of value) {
      await page.keyboard.type(character);
      typed += character;
      // Let the modal's focus management finish its animation-frame callback.
      await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
      expect(await amount.evaluate((input, original) => input === original, originalInput)).toBe(true);
      const focus = await page.evaluate(() => ({
        tag: document.activeElement?.tagName,
        label: document.activeElement?.getAttribute("aria-label"),
      }));
      expect(focus).toEqual({ tag: "INPUT", label: null });
      expect(await amount.evaluate((input) => input === document.activeElement)).toBe(true);
      expect(await amount.inputValue()).toBe(typed);
    }

    await page.keyboard.press("Tab");
    expect(await dialog.getByLabel("Adjustment date").evaluate((input) => input === document.activeElement)).toBe(true);
    const submit = dialog.getByRole("button", { name: "Record Adjustment" });
    const close = dialog.getByRole("button", { name: "Close Reconcile Cash", exact: true });
    await submit.focus();
    await page.keyboard.press("Tab");
    expect(await close.evaluate((button) => button === document.activeElement)).toBe(true);
    await page.keyboard.press("Shift+Tab");
    expect(await submit.evaluate((button) => button === document.activeElement)).toBe(true);
    await amount.focus();
    await page.keyboard.press("Escape");
    await dialog.waitFor({ state: "hidden" });
    expect(await trigger.evaluate((button) => button === document.activeElement)).toBe(true);
  } finally {
    await page.close();
  }
});
