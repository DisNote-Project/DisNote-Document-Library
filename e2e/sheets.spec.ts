import { test, expect } from "./fixtures.js";

test.beforeEach(async ({ page }) => { await page.goto("/sheets"); await page.getByRole("combobox").first().selectOption("en"); await expect(page.getByRole("grid")).toBeVisible(); });

test("spreadsheet edits recalculate, save and survive reload", async ({ page }) => {
  const cell = page.getByRole("gridcell", { name: "B2: 120", exact: true }); await cell.dblclick();
  await cell.getByRole("textbox").fill("500"); await cell.getByRole("textbox").press("Enter");
  await expect(page.getByRole("gridcell", { name: "B4: 750", exact: true })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Saved"); await page.reload();
  await expect(page.getByRole("gridcell", { name: "B2: 500", exact: true })).toBeVisible(); await expect(page.getByRole("gridcell", { name: "B4: 750", exact: true })).toBeVisible();
});

test("range fill translates formulas and undo restores a whole range", async ({ page }) => {
  const address = page.getByRole("textbox", { name: "Cell address", exact: true }); await address.fill("C2"); await address.press("Enter");
  const formula = page.getByRole("textbox", { name: "Value or formula", exact: true }); await formula.fill("=B2*2"); await formula.press("Enter");
  await expect(page.getByRole("gridcell", { name: "C2: 240", exact: true })).toBeVisible();
  await address.fill("C2:C3"); await address.press("Enter"); await page.getByRole("button", { name: "Fill down", exact: true }).first().click();
  await expect(page.getByRole("gridcell", { name: "C3: 500", exact: true })).toBeVisible(); await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.getByRole("gridcell", { name: /^C3:\s*$/u })).toBeVisible();
});

test("two pages reconcile durable workbook revisions and new sheet names", async ({ page, context }) => {
  const second = await context.newPage(); await second.goto("/sheets"); await expect(second.getByRole("grid")).toBeVisible();
  const cell = page.getByRole("gridcell", { name: "B2: 120", exact: true }); await cell.dblclick(); await cell.getByRole("textbox").fill("700"); await cell.getByRole("textbox").press("Enter");
  await expect(second.getByRole("gridcell", { name: "B2: 700", exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Add sheet", exact: true }).click(); await expect(page.getByRole("status")).toHaveText("Saved");
  await expect(second.getByRole("navigation", { name: "Trang tính", exact: true }).getByRole("button", { name: "Sheet 2", exact: true })).toBeVisible(); await second.close();
});

test("mobile sheet viewport stays contained and switches language", async ({ page }, testInfo) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.getByRole("combobox").first().selectOption("vi"); await expect(page.getByRole("button", { name: "Thêm trang tính", exact: true })).toBeVisible();
  expect(await page.getByRole("gridcell").count()).toBeLessThan(1000);
  await page.screenshot({ path: testInfo.outputPath("spreadsheet.png"), fullPage: true });
});

test("conditional formatting, chart projection and server-backed history restore work together", async ({ page }) => {
  const address = page.getByRole("textbox", { name: "Cell address", exact: true }); await address.fill("A2:B3"); await address.press("Enter");
  await page.getByRole("button", { name: "Chart", exact: true }).click(); await expect(page.getByRole("img", { name: "Chart", exact: true })).toBeVisible();
  await page.getByText("Conditional formatting", { exact: true }).click();
  const conditional = page.locator("details").filter({ has: page.locator("summary").filter({ hasText: /^Conditional formatting$/u }) });
  await conditional.getByRole("textbox").fill(">100"); await conditional.getByRole("button", { name: "Apply", exact: true }).click();
  await expect(page.getByRole("gridcell", { name: "B2: 120", exact: true })).toHaveCSS("background-color", "rgb(255, 240, 189)"); await expect(page.getByRole("status")).toHaveText("Saved");
  await page.getByText("Version history", { exact: true }).click();
  const history = page.locator("details").filter({ has: page.locator("summary").filter({ hasText: /^Version history$/u }) });
  await expect(history.getByRole("button", { name: "Restore version", exact: true }).last()).toBeEnabled(); await history.getByRole("button", { name: "Restore version", exact: true }).last().click();
  await expect(page.getByRole("status")).toHaveText("Saved");
  await expect(page.getByRole("gridcell", { name: "B2: 120", exact: true })).not.toHaveCSS("background-color", "rgb(255, 240, 189)");
});

test("native clipboard paste applies a block and recalculates formulas", async ({ page }) => {
  await page.getByRole("gridcell", { name: /^D1:\s*$/u }).click();
  await page.evaluate(() => navigator.clipboard.writeText("10\t20\n=SUM(D1:E1)\t40")); await page.keyboard.press("Control+V");
  await expect(page.getByRole("gridcell", { name: "D2: 30", exact: true })).toBeVisible(); await expect(page.getByRole("gridcell", { name: "E2: 40", exact: true })).toBeVisible();
  await expect(page.getByRole("status")).toHaveText("Saved");
});

test("editing during a remote update retains the local value and exposes a conflict", async ({ page, context }) => {
  const second = await context.newPage(); await second.goto("/sheets"); await second.getByRole("combobox").first().selectOption("en");
  const local = page.getByRole("gridcell", { name: "B2: 120", exact: true }), remote = second.getByRole("gridcell", { name: "B2: 120", exact: true });
  await remote.dblclick(); await remote.getByRole("textbox").fill("900");
  await local.dblclick(); await local.getByRole("textbox").fill("700"); await local.getByRole("textbox").press("Enter");
  await expect(page.getByRole("status")).toHaveText("Saved"); await expect(remote.getByRole("textbox")).toHaveValue("900");
  await remote.getByRole("textbox").press("Enter");
  await expect(second.getByRole("alert")).toContainText("Conflicting edits"); await expect(second.getByRole("gridcell", { name: "B2: 900", exact: true })).toBeVisible();
  await second.getByRole("button", { name: "Load server version", exact: true }).click(); await expect(second.getByRole("gridcell", { name: "B2: 700", exact: true })).toBeVisible(); await second.close();
});
