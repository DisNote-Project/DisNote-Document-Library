import { test } from "node:test";
import assert from "node:assert/strict";
import { strFromU8, unzipSync, zipSync } from "fflate";
import { evaluateFormula } from "../src/formula.js";
import { exportXlsx, importXlsx } from "../src/import-export.js";
import { createSampleWorkbook } from "../src/samples.js";

test("advanced deterministic formulas cover statistics, finance-style math, text and dates", () => {
  const workbook = createSampleWorkbook("advanced", "en"), sheet = workbook.activeSheetId;
  const value = (formula: string) => evaluateFormula(workbook, sheet, formula);
  assert.deepEqual(value("=SUMSQ(1,2,3)"), { value: 14 });
  assert.deepEqual(value("=COMBIN(10,3)"), { value: 120 });
  assert.deepEqual(value("=GCD(18,24,30)"), { value: 6 });
  assert.deepEqual(value("=LCM(4,6,10)"), { value: 60 });
  assert.deepEqual(value("=LARGE({1,2,3},1)").error, "#PARSE!");
  assert.deepEqual(value("=LARGE(Revenue,2)"), { value: 1600 });
  assert.deepEqual(value("=PERCENTILE.INC(Revenue,0.5)"), { value: 1587.5 });
  assert.deepEqual(value("=QUARTILE.INC(Revenue,1)"), { value: 1293.75 });
  assert.deepEqual(value('=FIND("Note","DisNote")'), { value: 4 });
  assert.deepEqual(value('=SEARCH("note","DisNote")'), { value: 4 });
  assert.deepEqual(value('=REPLACE("abcdef",2,3,"X")'), { value: "aXef" });
  assert.deepEqual(value('=EXACT("A","a")'), { value: false });
  assert.deepEqual(value("=DAY(EOMONTH(DATE(2024,1,15),1))"), { value: 29 });
  assert.deepEqual(value("=DAY(EDATE(DATE(2024,1,31),1))"), { value: 29 });
  assert.deepEqual(value("=WEEKDAY(DATE(2024,1,1),2)"), { value: 1 });
});

test("XLSM import/export preserves opaque VBA bytes without executing them", () => {
  const workbook = createSampleWorkbook("macro", "en"), macro = { vbaProject: new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]), signature: new Uint8Array([7, 8, 9]) };
  const exported = exportXlsx(workbook, { macro });
  assert.equal(exported.macroEnabled, true);
  const archive = unzipSync(exported.bytes);
  assert.deepEqual(archive["xl/vbaProject.bin"], macro.vbaProject);
  assert.match(strFromU8(archive["[Content_Types].xml"]!), /macroEnabled/u);
  const imported = importXlsx(exported.bytes);
  assert.deepEqual(imported.macro?.vbaProject, macro.vbaProject);
  assert.deepEqual(imported.macro?.signature, macro.signature);
  assert.equal(imported.diagnostics.some(item => item.code === "xlsx-macro-preserved-not-executed"), true);
});

test("semantic import recovers supported native chart and pivot definitions", () => {
  const exported = exportXlsx(createSampleWorkbook("analyses", "en")), files = unzipSync(exported.bytes);
  delete files["customXml/disnote-workbook.xml"];
  const imported = importXlsx(zipSync(files));
  const analyses = imported.workbook.sheets.flatMap(sheet => sheet.analyses ?? []);
  assert.equal(analyses.some(item => item.kind === "chart" && item.chartType === "bar"), true);
  assert.equal(analyses.some(item => item.kind === "pivot" && item.columnColumn !== undefined), true);
  assert.equal(imported.diagnostics.some(item => item.code === "xlsx-chart-imported"), true);
  assert.equal(imported.diagnostics.some(item => item.code === "xlsx-pivot-imported"), true);
});
