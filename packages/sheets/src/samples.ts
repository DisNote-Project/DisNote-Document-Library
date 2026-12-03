import { createWorkbook, createWorksheet } from "./workbook.js";
import { applyWorkbookCommands } from "./commands.js";
import { pasteRange } from "./clipboard.js";
import type { SpreadsheetWorkbook } from "./model.js";

const CONTENT = {
  en: { title: "DisNote business workbook", sales: "Sales", budget: "Budget", formulas: "Formulas", headers: "Product\tRegion\tQuantity\tUnit price\tRevenue", total: "Total revenue", budgetHeaders: "Category\tPlanned\tActual\tRemaining", formulaHeaders: "Metric\tValue", chart: "Revenue by product", pivot: "Region and product", payment: "Monthly loan payment", average: "Average sale", north: "North", south: "South" },
  vi: { title: "Bảng tính kinh doanh DisNote", sales: "Doanh thu", budget: "Ngân sách", formulas: "Công thức", headers: "Sản phẩm\tKhu vực\tSố lượng\tĐơn giá\tDoanh thu", total: "Tổng doanh thu", budgetHeaders: "Hạng mục\tDự kiến\tThực tế\tCòn lại", formulaHeaders: "Chỉ số\tGiá trị", chart: "Doanh thu theo sản phẩm", pivot: "Khu vực và sản phẩm", payment: "Khoản trả vay mỗi tháng", average: "Doanh thu trung bình", north: "Miền Bắc", south: "Miền Nam" },
} as const;

export function createSampleWorkbook(id: string, locale: "vi" | "en" = "vi"): SpreadsheetWorkbook {
  const copy = CONTENT[locale];
  let workbook = createWorkbook({ id, title: copy.title, locale, sheets: [createWorksheet({ id: "sales", name: copy.sales, rowCount: 200, columnCount: 16 }), createWorksheet({ id: "budget", name: copy.budget, rowCount: 100, columnCount: 12 }), createWorksheet({ id: "formulas", name: copy.formulas, rowCount: 100, columnCount: 12 })] });
  workbook = applyWorkbookCommands(workbook, [
    pasteRange("sales", "A1", `${copy.headers}\nAlpha\t${copy.north}\t10\t120\t=C2*D2\nBeta\t${copy.south}\t20\t80\t=C3*D3\nGamma\t${copy.north}\t8\t200\t=C4*D4\nAlpha\t${copy.south}\t15\t150\t=C5*D5\nBeta\t${copy.north}\t12\t90\t=C6*D6\nGamma\t${copy.south}\t9\t175\t=C7*D7`),
    pasteRange("budget", "A1", `${copy.budgetHeaders}\nMarketing\t5000\t4500\t=B2-C2\nEngineering\t15000\t13500\t=B3-C3\nOperations\t8000\t8200\t=B4-C4`),
    pasteRange("formulas", "A1", `${copy.formulaHeaders}\n${copy.payment}\t=PMT(0.01,12,10000)\n${copy.average}\t=AVERAGE(Revenue)\n${copy.total}\t=SUM(Revenue)`),
    { kind: "style", sheetId: "sales", range: { start: "A1", end: "E1" }, style: { bold: true, fillColor: "#17665C", textColor: "#FFFFFF" } },
    { kind: "style", sheetId: "budget", range: { start: "A1", end: "D1" }, style: { bold: true, fillColor: "#17665C", textColor: "#FFFFFF" } },
    { kind: "freeze", sheetId: "sales", rows: 1, columns: 1 },
    { kind: "dimension", sheetId: "sales", axis: "column", index: 1, size: 180 },
  ]);
  workbook.namedRanges = [{ name: "Revenue", sheetId: "sales", range: { start: "E2", end: "E7" } }, { name: "Quantities", sheetId: "sales", range: { start: "C2", end: "C7" } }];
  const sales = workbook.sheets[0]!;
  sales.cells.D9 = { value: copy.total, style: { bold: true } }; sales.cells.E9 = { formula: "=SUM(Revenue)", style: { bold: true, numberFormat: "#,##0.00" } };
  sales.validations = [{ id: "positive-quantities", kind: "number", range: { start: "C2", end: "C7" }, minimum: 0 }, { id: "regions", kind: "list", range: { start: "B2", end: "B7" }, values: [copy.north, copy.south] }];
  sales.conditionalFormats = [{ range: { start: "E2", end: "E7" }, criterion: ">1500", style: { fillColor: "#E1F3EA", bold: true } }];
  sales.analyses = [{ id: "revenue-chart", title: copy.chart, kind: "chart", chartType: "bar", range: { start: "A1", end: "E7" }, rowColumn: 1, valueColumn: 5, aggregate: "sum", header: true }, { id: "region-pivot", title: copy.pivot, kind: "pivot", range: { start: "A1", end: "E7" }, rowColumn: 2, columnColumn: 1, valueColumn: 5, aggregate: "sum", header: true }];
  return workbook;
}
