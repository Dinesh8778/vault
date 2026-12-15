import path from "node:path";
import { chromium, type Browser } from "playwright";
import { build } from "vite";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ledger, overview, settlementOverview } from "./fixtures/ledger-display-data";

let browser: Browser;
let script: string;
let stylesheet: string;

it.each(["/transactions", "/transactions/split"])("shows structured split breakdown after reload on %s", async (pathname) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  page.setDefaultTimeout(5000);
  await page.route("https://vault.test/**", async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: script });
    if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: stylesheet });
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script>globalThis.process={env:{NODE_ENV:"development"}}</script><script src="/app.js"></script></body></html>' });
  });
  try {
    for (let attempt = 0; attempt < 2; attempt++) {
      await page.goto(`https://vault.test${pathname}?settlementCase=split`);
      await page.getByText("Friend", { exact: true }).filter({ visible: true }).first().waitFor().catch(async () => {
        await page.getByText("Shared with: Friend", { exact: true }).filter({ visible: true }).first().waitFor();
      });
      const text = await page.locator("body").innerText();
      expect(text).toContain("₹240.00"); expect(text).toContain("₹120.00"); expect(text).toContain("SHARED");
      if (pathname === "/transactions") {
        const row = page.locator("table tbody tr").first();
        expect(await row.innerText()).toContain("My share: ₹120.00");
        expect(await row.innerText()).not.toMatch(/\bPERSONAL\b/);
        expect(await row.innerText()).toContain("Paid by: Me");
        expect(text).toContain("₹185.00");
      }
    }
  } finally { await page.close(); }
}, 20000);
beforeAll(async () => {
  const bundle = await build({
    configFile: false, logLevel: "error", resolve: { alias: { "@": path.resolve("src") } },
    define: { "process.env": JSON.stringify({ NODE_ENV: "development" }) },
    build: { write: false, lib: { entry: path.resolve("tests/fixtures/ledger-display-browser.tsx"), formats: ["iife"], name: "LedgerDisplayFixture" } },
  });
  const files = (Array.isArray(bundle) ? bundle : [bundle]).flatMap((output) => "output" in output ? output.output : []);
  const js = files.find((file) => file.type === "chunk" && file.isEntry);
  const css = files.find((file) => file.type === "asset" && file.fileName.endsWith(".css"));
  if (js?.type !== "chunk" || css?.type !== "asset") throw new Error("Could not build display fixture");
  script = js.code;
  stylesheet = typeof css.source === "string" ? css.source : Buffer.from(css.source).toString();
  browser = await chromium.launch();
}, 60000);
afterAll(async () => browser?.close(), 20000);

it.each(["/", "/transactions"])("renders December data, survives reload, and separates loading/empty/errors for %s", async (pathname) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  let responseMode: "error" | "empty" | "ready" | "malformed" = "error";
  const requested: string[] = [];
  await page.route("https://vault.test/**", async (route) => {
    const url = new URL(route.request().url());
    expect(route.request().method()).toBe("GET");
    if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: script });
    if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: stylesheet });
    if (url.pathname.startsWith("/api/")) {
      requested.push(url.searchParams.get("month") ?? "");
      await new Promise((resolve) => setTimeout(resolve, 150));
      if (responseMode === "error") return route.fulfill({ status: 500, json: { error: { message: "Query failed" } } });
      if (responseMode === "malformed") return route.fulfill({ json: { data: [] } });
      const month = url.searchParams.get("month")!;
      return route.fulfill({ json: pathname === "/" ? {
        ...overview, month, ...(responseMode === "empty" ? {
          recentTransactions: [], dailySpendSeries: [], monthSummary: { ...overview.monthSummary, expensePaise: 0, transactionCount: 0 },
        } : {}),
      } : responseMode === "empty" ? {
        ...ledger, transactions: [], totals: { ...ledger.totals, totalExpensePaise: 0, transactionCount: 0 },
        typeCounts: { all: 0, income: 0, expense: 0, transfer: 0 },
      } : ledger });
    }
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script>globalThis.process={env:{NODE_ENV:"development"}}</script><script src="/app.js"></script></body></html>' });
  });
  try {
    page.setDefaultTimeout(5000);
    await page.goto("https://vault.test" + pathname);
    await page.getByText("JP", { exact: true }).filter({ visible: true }).first().waitFor();
    expect(await page.locator("body").innerText()).toContain("₹305.00");
    expect(await page.locator("body").innerText()).toContain("₹65.00");
    expect(await page.locator("body").innerText()).toContain("₹240.00");
    if (pathname === "/") expect(await page.locator("body").innerText()).toContain("Across 3 active accounts");
    else {
      const rows = await page.locator("table tbody tr").allTextContents();
      expect(rows).toHaveLength(2);
      expect(rows.join(" ")).toMatch(/12 Dec|13 Dec/);
    }
    await page.reload();
    await page.getByText("JP", { exact: true }).filter({ visible: true }).first().waitFor();
    expect(await page.locator("body").innerText()).toContain("₹305.00");
    const monthInput = pathname === "/" ? page.getByLabel("Filter by month").first() : page.getByLabel("Month filter");
    await monthInput.fill("2027-01");
    await page.getByRole("status", { name: pathname === "/" ? "Loading Overview" : "Loading Transactions" }).waitFor();
    await page.getByRole("alert").waitFor();
    expect(await page.getByRole("alert").innerText()).toContain("January 2027");
    expect(await page.locator("body").innerText()).not.toContain("₹0.00");
    responseMode = "malformed";
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByRole("status", { name: pathname === "/" ? "Loading Overview" : "Loading Transactions" }).waitFor();
    await page.getByRole("alert").waitFor();
    responseMode = "empty";
    await page.getByRole("button", { name: "Retry", exact: true }).click();
    await page.getByText(pathname === "/" ? /No entries in Jan 2027 yet/ : "No transactions match these filters").filter({ visible: true }).first().waitFor();
    expect(await page.getByRole("alert").count()).toBe(0);
    responseMode = "ready";
    const monthAgain = pathname === "/" ? page.getByLabel("Filter by month").first() : page.getByLabel("Month filter");
    await monthAgain.fill("2026-12");
    await page.getByText("JP", { exact: true }).filter({ visible: true }).first().waitFor();
    expect(await page.locator("body").innerText()).toContain("₹305.00");
    expect(requested).toEqual(["2027-01", "2027-01", "2027-01", "2026-12"]);
    expect(errors).toEqual([]);
  } finally { await page.close(); }
}, 30000);

it.each([
  { scenario: "harish", width: 1280 }, { scenario: "harish", width: 390 },
  { scenario: "payable", width: 1280 }, { scenario: "both", width: 1280 },
  { scenario: "empty", width: 1280 },
])("shows accurate settlement state for $scenario at $width px", async ({ scenario, width }) => {
  const page = await browser.newPage({ viewport: { width, height: 900 } });
  page.setDefaultTimeout(5000);
  const data = settlementOverview(scenario);
  await page.route("https://vault.test/**", async (route) => {
    expect(route.request().method()).toBe("GET");
    const url = new URL(route.request().url());
    if (url.pathname === "/app.js") return route.fulfill({ contentType: "text/javascript; charset=utf-8", body: script });
    if (url.pathname === "/app.css") return route.fulfill({ contentType: "text/css", body: stylesheet });
    if (url.pathname === "/api/overview") return route.fulfill({ json: { ...data, month: url.searchParams.get("month") } });
    return route.fulfill({ contentType: "text/html; charset=utf-8", body: '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/app.css"></head><body><div id="root"></div><script>globalThis.process={env:{NODE_ENV:"development"}}</script><script src="/app.js"></script></body></html>' });
  });
  try {
    await page.goto(`https://vault.test/?settlementCase=${scenario}`);
    const visible = (text: string | RegExp) => page.getByText(text, { exact: true }).filter({ visible: true });
    await visible(scenario === "payable" ? "You owe" : scenario === "empty" ? "Settled" : "Money to collect").first().waitFor();
    if (scenario === "empty") {
      expect(await visible("All shared expenses are settled.").count()).toBe(1);
      expect(await visible("SETTLED").count()).toBeGreaterThan(0);
    } else {
      expect(await visible("All shared expenses are settled.").count()).toBe(0);
      expect(await visible("SETTLED").count()).toBe(0);
      expect(await page.locator("body").innerText()).toContain("₹120.00");
      await visible(scenario === "payable" ? "OUTSTANDING" : "1 person · PENDING").first().waitFor();
      if (scenario !== "payable" && width === 1280) expect(await visible("Harish").count()).toBe(1);
      if (scenario === "both" || scenario === "payable") expect(await visible("You owe ₹120.00").count()).toBe(1);
      if (scenario === "harish") {
        await page.getByLabel("Filter by month").filter({ visible: true }).fill("2027-01");
        await page.getByLabel("Filter by month").filter({ visible: true }).waitFor();
        await visible("1 person · PENDING").first().waitFor();
        expect(await page.locator("body").innerText()).toContain("₹120.00");
        await page.getByLabel("Filter by month").filter({ visible: true }).fill("2026-12");
        await visible("1 person · PENDING").first().waitFor();
      }
    }
  } finally { await page.close(); }
}, 15000);
