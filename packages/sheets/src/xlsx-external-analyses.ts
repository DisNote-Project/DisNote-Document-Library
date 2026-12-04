import { strFromU8 } from "fflate";
import { normalizeCellAddress, parseCellAddress } from "./address.js";
import { SHEET_FEATURE_LIMITS } from "./constants.js";
import type { SavedSheetAnalysis, SpreadsheetDiagnostic, Worksheet } from "./model.js";
import { decodeXml } from "./xlsx-features.js";

type Files = Readonly<Record<string, Uint8Array>>;

/** Import the supported subset of external native charts and pivot definitions. */
export function importExternalAnalyses(files: Files, workbookXml: string, workbookRelationshipsXml: string, sheets: Worksheet[], diagnostics: SpreadsheetDiagnostic[]): void {
  let imported = 0;
  for (const path of Object.keys(files).filter(path => /^xl\/charts\/chart[0-9]+\.xml$/u.test(path)).sort()) {
    if (imported >= SHEET_FEATURE_LIMITS.MAX_ANALYSES) break;
    const analysis = parseChart(path, strFromU8(files[path]!), sheets);
    if (!analysis) { diagnostics.push({ code: "xlsx-chart-unsupported", message: `Chart ${path} uses an unsupported series or reference layout and was not imported.` }); continue; }
    analysis.sheet.analyses = [...(analysis.sheet.analyses ?? []), analysis.value]; imported += 1;
    diagnostics.push({ code: "xlsx-chart-imported", message: `Chart ${path} was imported as a DisNote saved analysis.`, sheetId: analysis.sheet.id });
  }
  const cachePaths = pivotCachePaths(workbookXml, workbookRelationshipsXml);
  for (const path of Object.keys(files).filter(path => /^xl\/pivotTables\/pivotTable[0-9]+\.xml$/u.test(path)).sort()) {
    if (imported >= SHEET_FEATURE_LIMITS.MAX_ANALYSES) break;
    const tableXml = strFromU8(files[path]!), cacheId = attribute(/<pivotTableDefinition\b([^>]*)>/u.exec(tableXml)?.[1] ?? "", "cacheId"), cachePath = cacheId ? cachePaths.get(cacheId) : undefined, cacheBytes = cachePath ? files[cachePath] : undefined;
    const analysis = cacheBytes ? parsePivot(path, tableXml, strFromU8(cacheBytes), sheets) : null;
    if (!analysis) { diagnostics.push({ code: "xlsx-pivot-unsupported", message: `Pivot ${path} uses an unsupported cache or field layout and was not imported.` }); continue; }
    analysis.sheet.analyses = [...(analysis.sheet.analyses ?? []), analysis.value]; imported += 1;
    diagnostics.push({ code: "xlsx-pivot-imported", message: `Pivot ${path} was imported as a DisNote saved analysis.`, sheetId: analysis.sheet.id });
  }
}

function parseChart(path: string, xml: string, sheets: Worksheet[]): { sheet: Worksheet; value: SavedSheetAnalysis } | null {
  const chartType = /<c:pieChart\b/u.test(xml) ? "pie" : /<c:lineChart\b/u.test(xml) ? "line" : /<c:barChart\b/u.test(xml) ? "bar" : null;
  const categoryFormula = /<c:cat>[\s\S]*?<c:f>([\s\S]*?)<\/c:f>/u.exec(xml)?.[1], valueFormula = /<c:val>[\s\S]*?<c:f>([\s\S]*?)<\/c:f>/u.exec(xml)?.[1];
  if (!chartType || !categoryFormula || !valueFormula) return null;
  const categories = parseRange(decodeXml(categoryFormula)), values = parseRange(decodeXml(valueFormula));
  if (!categories || !values || categories.sheet !== values.sheet || categories.start.row !== values.start.row || categories.end.row !== values.end.row || categories.start.column !== categories.end.column || values.start.column !== values.end.column) return null;
  const sheet = sheets.find(candidate => candidate.name.toLocaleLowerCase() === categories.sheet.toLocaleLowerCase());
  if (!sheet) return null;
  const header = categories.start.row > 1, startRow = header ? categories.start.row - 1 : categories.start.row, startColumn = Math.min(categories.start.column, values.start.column), endColumn = Math.max(categories.end.column, values.end.column), title = decodeXml(/<c:title>[\s\S]*?<a:t>([\s\S]*?)<\/a:t>/u.exec(xml)?.[1] ?? `Imported ${chartType} chart`);
  return { sheet, value: { id: externalId("chart", path), title, kind: "chart", range: { start: cell(startRow, startColumn), end: cell(values.end.row, endColumn) }, rowColumn: categories.start.column, valueColumn: values.start.column, aggregate: "sum", header, chartType } };
}

function parsePivot(path: string, tableXml: string, cacheXml: string, sheets: Worksheet[]): { sheet: Worksheet; value: SavedSheetAnalysis } | null {
  const source = /<worksheetSource\b([^>]*)\/?\s*>/u.exec(cacheXml)?.[1];
  if (!source) return null;
  const sheetName = decodeXml(attribute(source, "sheet") ?? ""), range = parseBareRange(attribute(source, "ref") ?? "");
  const sheet = sheets.find(candidate => candidate.name.toLocaleLowerCase() === sheetName.toLocaleLowerCase());
  if (!sheet || !range) return null;
  const rowField = Number(attribute(/<rowFields[\s\S]*?<field\b([^>]*)\/?\s*>/u.exec(tableXml)?.[1] ?? "", "x")), columnRaw = attribute(/<colFields[\s\S]*?<field\b([^>]*)\/?\s*>/u.exec(tableXml)?.[1] ?? "", "x"), data = /<dataField\b([^>]*)\/?\s*>/u.exec(tableXml)?.[1];
  if (!data) return null;
  const valueField = Number(attribute(data, "fld")), aggregate = aggregateValue(attribute(data, "subtotal"));
  if (!Number.isInteger(rowField) || !Number.isInteger(valueField) || !aggregate) return null;
  const columnField = columnRaw === undefined ? undefined : Number(columnRaw), width = range.end.column - range.start.column + 1;
  if (rowField < 0 || valueField < 0 || rowField >= width || valueField >= width || (columnField !== undefined && (!Number.isInteger(columnField) || columnField < 0 || columnField >= width))) return null;
  const title = decodeXml(attribute(data, "name") ?? attribute(/<pivotTableDefinition\b([^>]*)>/u.exec(tableXml)?.[1] ?? "", "dataCaption") ?? "Imported pivot");
  return { sheet, value: { id: externalId("pivot", path), title, kind: "pivot", range: { start: cell(range.start.row, range.start.column), end: cell(range.end.row, range.end.column) }, rowColumn: range.start.column + rowField, valueColumn: range.start.column + valueField, ...(columnField !== undefined ? { columnColumn: range.start.column + columnField } : {}), aggregate, header: true } };
}

function pivotCachePaths(workbookXml: string, relationshipsXml: string): Map<string, string> {
  const relationships = new Map<string, string>();
  for (const match of relationshipsXml.matchAll(/<Relationship\b([^>]*)\/>/gu)) { const id = attribute(match[1]!, "Id"), target = attribute(match[1]!, "Target"); if (id && target) relationships.set(id, target.startsWith("/") ? target.slice(1) : target.startsWith("xl/") ? target : `xl/${target}`); }
  const result = new Map<string, string>();
  for (const match of workbookXml.matchAll(/<pivotCache\b([^>]*)\/>/gu)) { const cacheId = attribute(match[1]!, "cacheId"), relationId = attribute(match[1]!, "r:id"), target = relationId ? relationships.get(relationId) : undefined; if (cacheId && target) result.set(cacheId, target); }
  return result;
}

function parseRange(formula: string): { sheet: string; start: ReturnType<typeof parseCellAddress>; end: ReturnType<typeof parseCellAddress> } | null {
  const match = /^(?:'((?:[^']|'')+)'|([^!]+))!([^:]+):([^:]+)$/u.exec(formula.trim());
  if (!match) return null;
  const range = parseBareRange(`${match[3]}:${match[4]}`);
  return range ? { sheet: (match[1] ?? match[2]!).replace(/''/gu, "'"), ...range } : null;
}

function parseBareRange(value: string): { start: ReturnType<typeof parseCellAddress>; end: ReturnType<typeof parseCellAddress> } | null {
  const parts = value.replace(/\$/gu, "").split(":");
  if (parts.length !== 2) return null;
  try { return { start: parseCellAddress(normalizeCellAddress(parts[0]!)), end: parseCellAddress(normalizeCellAddress(parts[1]!)) }; } catch { return null; }
}

function cell(row: number, column: number): string { let label = "", current = column; while (current > 0) { const remainder = (current - 1) % 26; label = String.fromCharCode(65 + remainder) + label; current = Math.floor((current - 1) / 26); } return `${label}${row}`; }
function attribute(source: string, name: string): string | undefined { const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"); return new RegExp(`(?:^|\\s)${escaped}="([^"]*)"`, "u").exec(source)?.[1]; }
function externalId(kind: string, path: string): string { return `xlsx-${kind}-${/([0-9]+)\.xml$/u.exec(path)?.[1] ?? "1"}`; }
function aggregateValue(value: string | undefined): SavedSheetAnalysis["aggregate"] | null { return value === "count" || value === "average" || value === "min" || value === "max" || value === "sum" ? value : value === undefined ? "sum" : null; }
