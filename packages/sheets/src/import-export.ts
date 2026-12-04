import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { expandCellRange, formatCellAddress, normalizeCellAddress, parseCellAddress } from "./address.js";
import { SPREADSHEET_ERRORS, SPREADSHEET_LIMITS, XLSX_PATHS } from "./constants.js";
import { sha256Hex } from "./hash.js";
import type { CellScalar, SpreadsheetCell, SpreadsheetDiagnostic, SpreadsheetWorkbook, Worksheet } from "./model.js";
import { assertWorkbook } from "./validation.js";
import { createWorkbook, createWorksheet, findSheet } from "./workbook.js";
import { createXlsxStyles, importConditionalRules, parseXlsxStyles, xlsxConditionalRules } from "./xlsx-styles.js";
import { createWorkbookEvaluator, evaluateCell } from "./formula.js";
import { importXlsxNotes, xlsxNoteParts } from "./xlsx-notes.js";
import { dataValidationXml, decodeXml as decodeXlsxXml, importDataValidation, importNamedRanges, importProtection, namedRangesXml } from "./xlsx-features.js";
import { prepareNativeAnalyses } from "./xlsx-analyses.js";
import { protectedCell } from "./rules.js";
import { applyXlsxMacros, extractXlsxMacros, type XlsxMacroPackage } from "./xlsx-macros.js";
import { importExternalAnalyses } from "./xlsx-external-analyses.js";

const XML_HEADER = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const SNAPSHOT_PATH = "customXml/disnote-workbook.xml";

export interface CsvImportOptions {
  id: string;
  title: string;
  sheetId?: string;
  sheetName?: string;
  locale?: string;
  delimiter?: string;
  inferTypes?: boolean;
  now?: string;
}

export interface CsvExportOptions {
  delimiter?: string;
  formulas?: "formula" | "cached-value";
  escapeFormulaLikeText?: boolean;
}

export interface SpreadsheetImportResult {
  workbook: SpreadsheetWorkbook;
  diagnostics: SpreadsheetDiagnostic[];
  source: "embedded-canonical" | "xlsx" | "csv";
  macro?: XlsxMacroPackage;
}

export interface SpreadsheetExportResult {
  bytes: Uint8Array;
  diagnostics: SpreadsheetDiagnostic[];
  macroEnabled?: boolean;
}

export interface XlsxExportOptions { macro?: XlsxMacroPackage }

export function importCsv(source: string, options: CsvImportOptions): SpreadsheetImportResult {
  const delimiter = options.delimiter ?? ",";
  if (delimiter.length !== 1) throw new Error(SPREADSHEET_ERRORS.INVALID_CSV);
  const rows = parseCsv(source, delimiter);
  const cells: Record<string, SpreadsheetCell> = {};
  let columnCount = 1;
  rows.forEach((row, rowIndex) => {
    columnCount = Math.max(columnCount, row.length);
    row.forEach((value, columnIndex) => {
      if (value !== "") cells[formatCellAddress(rowIndex + 1, columnIndex + 1)] = { value: options.inferTypes === false ? value : inferScalar(value) };
    });
  });
  const sheet = createWorksheet({ id: options.sheetId ?? "sheet-1", name: options.sheetName ?? "Sheet 1", rowCount: Math.max(rows.length, 1), columnCount });
  sheet.cells = cells;
  const workbook = createWorkbook({ id: options.id, title: options.title, locale: options.locale, now: options.now, sheets: [sheet] });
  return { workbook, diagnostics: [], source: "csv" };
}

export function exportCsv(workbook: SpreadsheetWorkbook, sheetId: string, options: CsvExportOptions = {}): string {
  const sheet = findSheet(workbook, sheetId);
  if (!sheet) throw new Error(SPREADSHEET_ERRORS.SHEET_NOT_FOUND);
  const delimiter = options.delimiter ?? ",";
  if (delimiter.length !== 1) throw new Error(SPREADSHEET_ERRORS.INVALID_CSV);
  const used = Object.keys(sheet.cells).map(parseCellAddress);
  const lastRow = used.reduce((maximum, coordinate) => Math.max(maximum, coordinate.row), 1);
  const lastColumn = used.reduce((maximum, coordinate) => Math.max(maximum, coordinate.column), 1);
  if (lastRow * lastColumn > SPREADSHEET_LIMITS.MAX_CELLS) throw new Error(SPREADSHEET_ERRORS.LIMIT_EXCEEDED);
  const lines: string[] = [];
  for (let row = 1; row <= lastRow; row += 1) {
    const values: string[] = [];
    for (let column = 1; column <= lastColumn; column += 1) {
      const cell = sheet.cells[formatCellAddress(row, column)];
      const evaluated = options.formulas === "cached-value" && cell?.formula ? evaluateCell(workbook, sheet.id, formatCellAddress(row, column)) : undefined;
      const value = evaluated ? evaluated.error ?? evaluated.value ?? "" : cell?.formula ?? cell?.value ?? "";
      const text = typeof value === "string" && !(cell?.formula && options.formulas !== "cached-value") && options.escapeFormulaLikeText !== false && /^[=+\-@\t\r]/u.test(value) ? `'${value}` : String(value);
      values.push(escapeCsv(text, delimiter));
    }
    lines.push(values.join(delimiter));
  }
  return lines.join("\r\n");
}

export function exportXlsx(workbook: SpreadsheetWorkbook, options: XlsxExportOptions = {}): SpreadsheetExportResult {
  assertWorkbook(workbook);
  const diagnostics: SpreadsheetDiagnostic[] = [];
  const native = prepareNativeAnalyses(workbook), projection = native.workbook, evaluator = createWorkbookEvaluator(projection);
  for (const sheet of projection.sheets) if (sheet.protection?.enabled) for (const range of sheet.protection.ranges) for (const address of expandCellRange(range)) sheet.cells[address] ??= {};
  for (const sheet of projection.sheets) for (const [address, cell] of Object.entries(sheet.cells)) if (cell.formula) { const result = evaluator.cell(sheet.id, address); cell.value = result.error ?? result.value; }
  const styles = createXlsxStyles(projection);
  const worksheetParts = projection.sheets.map(sheet => { const xml = worksheetXml(sheet, styles.index).replace("</sheetData>", `</sheetData>${sheet.protection?.enabled ? '<sheetProtection sheet="1" objects="1" scenarios="1" selectLockedCells="0" selectUnlockedCells="0"/>' : ""}`), rules = xlsxConditionalRules(sheet, styles.differentialIndex) + dataValidationXml(sheet, diagnostics); return xml.includes("<legacyDrawing") ? xml.replace("<legacyDrawing", `${rules}<legacyDrawing`) : xml.replace("</worksheet>", `${rules}</worksheet>`); });
  const workbookPart = workbookXml(projection).replace("</workbook>", `${namedRangesXml(projection)}<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`);
  const stylesPart = styles.xml;
  const files: Record<string, Uint8Array> = {
    [XLSX_PATHS.CONTENT_TYPES]: strToU8(contentTypes(projection.sheets.length).replace("</Types>", `<Default Extension="vml" ContentType="application/vnd.openxmlformats-officedocument.vmlDrawing"/>${projection.sheets.map((sheet, index) => Object.values(sheet.cells).some(cell => cell.note !== undefined) ? `<Override PartName="/xl/comments${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.comments+xml"/>` : "").join("")}</Types>`)),
    [XLSX_PATHS.ROOT_RELS]: strToU8(rootRelationships()),
    [XLSX_PATHS.WORKBOOK]: strToU8(workbookPart),
    [XLSX_PATHS.WORKBOOK_RELS]: strToU8(workbookRelationships(projection.sheets.length)),
    [XLSX_PATHS.STYLES]: strToU8(stylesPart),
    "docProps/core.xml": strToU8(coreProperties(workbook)),
    "docProps/app.xml": strToU8(appProperties(projection.sheets.map((sheet) => sheet.name))),
  };
  worksheetParts.forEach((xml, index) => { files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(xml); Object.assign(files, xlsxNoteParts(projection.sheets[index]!, index + 1)); });
  native.write(files);
  if (options.macro) { applyXlsxMacros(files, options.macro); diagnostics.push({ code: "xlsx-macro-preserved-not-executed", message: "The supplied VBA project was preserved as an opaque binary and was not executed or inspected." }); }
  files[SNAPSHOT_PATH] = strToU8(snapshotXml(workbook, archiveFingerprint(files)));
  if (Object.keys(files).length > SPREADSHEET_LIMITS.MAX_ARCHIVE_ENTRIES || Object.values(files).reduce((size, bytes) => size + bytes.byteLength, 0) > SPREADSHEET_LIMITS.MAX_ARCHIVE_BYTES) throw new Error(SPREADSHEET_ERRORS.LIMIT_EXCEEDED);
  return { bytes: zipSync(files, { level: 6 }), diagnostics, ...(options.macro ? { macroEnabled: true } : {}) };
}

export function importXlsx(bytes: Uint8Array, options: { id?: string; now?: string; preferEmbeddedSnapshot?: boolean } = {}): SpreadsheetImportResult {
  const files = boundedUnzip(bytes);
  const workbookBytes = files[XLSX_PATHS.WORKBOOK];
  const relationBytes = files[XLSX_PATHS.WORKBOOK_RELS];
  if (!workbookBytes || !relationBytes) throw new Error(SPREADSHEET_ERRORS.INVALID_XLSX);
  const workbookSource = strFromU8(workbookBytes);
  const stylesSource = files[XLSX_PATHS.STYLES] ? strFromU8(files[XLSX_PATHS.STYLES]!) : "";
  const relationships = parseRelationships(strFromU8(relationBytes));
  const descriptors = parseSheetDescriptors(workbookSource, relationships);
  const worksheetParts = descriptors.map((descriptor) => {
    const part = files[descriptor.path];
    if (!part || part.byteLength > SPREADSHEET_LIMITS.MAX_XML_BYTES) throw new Error(SPREADSHEET_ERRORS.INVALID_XLSX);
    return strFromU8(part);
  });
  const diagnostics: SpreadsheetDiagnostic[] = [];
  const macro = extractXlsxMacros(files, diagnostics);
  const snapshot = files[SNAPSHOT_PATH];
  if (options.preferEmbeddedSnapshot !== false && snapshot) {
    const restored = restoreSnapshot(strFromU8(snapshot), archiveFingerprint(files));
    if (restored) return { workbook: restored, diagnostics: [...diagnostics, { code: "xlsx-embedded-snapshot-used", message: "The validated DisNote workbook snapshot was restored exactly." }], source: "embedded-canonical", ...(macro ? { macro } : {}) };
    diagnostics.push({ code: "xlsx-embedded-snapshot-stale", message: "The embedded snapshot did not match the worksheet content and was ignored." });
  }
  const sharedStrings = parseSharedStrings(files[XLSX_PATHS.SHARED_STRINGS]);
  const styles = parseXlsxStyles(stylesSource);
  const sheets = descriptors.map((descriptor, index) => parseWorksheet(worksheetParts[index]!, descriptor, sharedStrings, diagnostics, styles));
  sheets.forEach((sheet, index) => importProtection(worksheetParts[index]!, stylesSource, sheet, diagnostics));
  sheets.forEach((sheet, index) => { const rules = importDataValidation(worksheetParts[index]!, diagnostics, sheet.id); if (rules.length) sheet.validations = rules; });
  sheets.forEach((sheet, index) => { const rules = importConditionalRules(worksheetParts[index]!, stylesSource); if (rules.length) sheet.conditionalFormats = rules;
    const count = [...worksheetParts[index]!.matchAll(/<cfRule\b/gu)].length; if (count > rules.length) diagnostics.push({ code: "xlsx-conditional-rule-unsupported", message: "Some external conditional formatting rules are not supported and were omitted.", sheetId: sheet.id });
  });
  sheets.forEach((sheet, index) => importXlsxNotes(files, descriptors[index]!.path, sheet));
  const now = options.now ?? new Date().toISOString();
  const workbook = createWorkbook({ id: options.id ?? `xlsx-${sha256Hex(workbookSource).slice(0, 16)}`, title: parseWorkbookTitle(files["docProps/core.xml"]) ?? "Imported workbook", now, sheets });
  workbook.namedRanges = importNamedRanges(workbookSource, sheets, diagnostics);
  importExternalAnalyses(files, workbookSource, strFromU8(relationBytes), workbook.sheets, diagnostics);
  if (Object.keys(files).some(path => /^xl\/externalLinks\//u.test(path))) diagnostics.push({ code: "xlsx-external-links-unsupported", message: "External workbook links are not imported because they can disclose data or become unavailable." });
  assertWorkbook(workbook);
  return { workbook, diagnostics, source: "xlsx", ...(macro ? { macro } : {}) };
}

function worksheetXml(sheet: Worksheet, styleIndex: ReturnType<typeof createXlsxStyles>["index"]): string {
  const addresses = Object.keys(sheet.cells).sort(compareAddresses);
  const rows = new Map<number, string[]>();
  for (const address of addresses) {
    const coordinate = parseCellAddress(address);
    const list = rows.get(coordinate.row) ?? [];
    list.push(cellXml(address, sheet.cells[address]!, styleIndex(sheet.cells[address]!.style, protectedCell(sheet, address))));
    rows.set(coordinate.row, list);
  }
  const used = addresses.map(parseCellAddress);
  const lastRow = used.reduce((maximum, coordinate) => Math.max(maximum, coordinate.row), sheet.rowCount);
  const lastColumn = used.reduce((maximum, coordinate) => Math.max(maximum, coordinate.column), sheet.columnCount);
  const columns = (sheet.columns ?? []).map((column) => `<col min="${column.index}" max="${column.index}"${column.size ? ` width="${column.size}" customWidth="1"` : ""}${column.hidden ? ' hidden="1"' : ""}/>`).join("");
  const panes = sheet.frozenRows || sheet.frozenColumns ? `<sheetViews><sheetView workbookViewId="0"><pane${sheet.frozenColumns ? ` xSplit="${sheet.frozenColumns}"` : ""}${sheet.frozenRows ? ` ySplit="${sheet.frozenRows}"` : ""} topLeftCell="${formatCellAddress((sheet.frozenRows ?? 0) + 1, (sheet.frozenColumns ?? 0) + 1)}" state="frozen"/></sheetView></sheetViews>` : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';
  const merges = sheet.mergedCells?.length ? `<mergeCells count="${sheet.mergedCells.length}">${sheet.mergedCells.map((range) => `<mergeCell ref="${escapeXml(range.start)}:${escapeXml(range.end)}"/>`).join("")}</mergeCells>` : "";
  for (const row of sheet.rows ?? []) if (!rows.has(row.index)) rows.set(row.index, []);
  return `${XML_HEADER}<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1:${formatCellAddress(lastRow, lastColumn)}"/>${panes}${columns ? `<cols>${columns}</cols>` : ""}<sheetData>${[...rows].sort(([a], [b]) => a - b).map(([row, cells]) => { const dimension = sheet.rows?.find(item => item.index === row); return `<row r="${row}"${dimension?.size ? ` ht="${dimension.size}" customHeight="1"` : ""}${dimension?.hidden ? ' hidden="1"' : ""}>${cells.join("")}</row>`; }).join("")}</sheetData>${merges}${Object.values(sheet.cells).some(cell => cell.note !== undefined) ? '<legacyDrawing r:id="rIdNotes"/>' : ""}</worksheet>`;
}

function cellXml(address: string, cell: SpreadsheetCell, styleIndex: number): string {
  const attributes = `r="${address}" s="${styleIndex}"`;
  const formula = cell.formula ? `<f>${escapeXml(cell.formula.slice(1))}</f>` : "";
  const value = cell.value;
  if (cell.formula && typeof value === "string") return `<c ${attributes} t="${/^#(?:REF!|N\/A|NUM!|VALUE!|DIV\/0!|NAME\?|CYCLE!|LIMIT!|PARSE!)$/u.test(value) ? "e" : "str"}">${formula}<v>${escapeXml(value)}</v></c>`;
  if (typeof value === "string") return `<c ${attributes} t="inlineStr">${formula}<is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
  if (typeof value === "boolean") return `<c ${attributes} t="b">${formula}<v>${value ? 1 : 0}</v></c>`;
  if (typeof value === "number") return `<c ${attributes} t="n">${formula}<v>${value}</v></c>`;
  return `<c ${attributes}>${formula}</c>`;
}

function parseWorksheet(xml: string, descriptor: SheetDescriptor, sharedStrings: string[], diagnostics: SpreadsheetDiagnostic[], styles: ReturnType<typeof parseXlsxStyles>): Worksheet {
  const cells: Record<string, SpreadsheetCell> = {};
  let maxRow = 1, maxColumn = 1;
  for (const match of xml.matchAll(/<c\b([^>]*)>([\s\S]*?)<\/c>|<c\b([^>]*)\/>/gu)) {
    const attributes = match[1] ?? match[3] ?? "";
    const body = match[2] ?? "";
    const rawAddress = attribute(attributes, "r");
    if (!rawAddress) continue;
    let address: string;
    try { address = normalizeCellAddress(rawAddress); } catch { diagnostics.push({ code: "xlsx-invalid-cell-address", message: `Invalid cell address ${rawAddress} was ignored.`, sheetId: descriptor.id }); continue; }
    const coordinate = parseCellAddress(address);
    maxRow = Math.max(maxRow, coordinate.row); maxColumn = Math.max(maxColumn, coordinate.column);
    const type = attribute(attributes, "t");
    const formula = elementText(body, "f");
    const rawValue = elementText(body, "v");
    const inline = elementText(body, "t");
    const cell: SpreadsheetCell = {};
    if (formula !== undefined) cell.formula = `=${decodeXml(formula)}`;
    if (type === "inlineStr") cell.value = decodeXml(inline ?? "");
    else if (type === "s") cell.value = sharedStrings[Number(rawValue)] ?? "";
    else if (type === "b") cell.value = rawValue === "1";
    else if (type === "str" || type === "e") cell.value = decodeXml(rawValue ?? "");
    else if (rawValue !== undefined && rawValue !== "") cell.value = Number.isFinite(Number(rawValue)) ? Number(rawValue) : decodeXml(rawValue);
    cells[address] = cell;
    const style = styles[Number(attribute(attributes, "s") ?? 0)];
    if (style && Object.keys(style).length) cell.style = structuredClone(style);
  }
  const dimension = /<dimension\b[^>]*ref="(?:[^:"]+:)?([A-Z]+[0-9]+)"/u.exec(xml)?.[1];
  if (dimension) { const coordinate = parseCellAddress(dimension); maxRow = Math.max(maxRow, coordinate.row); maxColumn = Math.max(maxColumn, coordinate.column); }
  const sheet = createWorksheet({ id: descriptor.id, name: descriptor.name, rowCount: maxRow, columnCount: maxColumn });
  sheet.cells = cells;
  sheet.hidden = descriptor.hidden;
  sheet.rows = [...xml.matchAll(/<row\b([^>]*)>/gu)].flatMap(match => { const index = Number(attribute(match[1]!, "r")), size = Number(attribute(match[1]!, "ht")), hidden = attribute(match[1]!, "hidden") === "1"; return size || hidden ? [{ index, ...(size ? { size } : {}), hidden }] : []; });
  sheet.columns = [...xml.matchAll(/<col\b([^>]*)\/>/gu)].flatMap(match => { const start = Number(attribute(match[1]!, "min")), end = Number(attribute(match[1]!, "max")), size = Number(attribute(match[1]!, "width")); if (start < 1 || end > SPREADSHEET_LIMITS.MAX_COLUMNS || end < start) throw new Error(SPREADSHEET_ERRORS.INVALID_XLSX); return Array.from({ length: end - start + 1 }, (_, offset) => ({ index: start + offset, ...(size ? { size } : {}), hidden: attribute(match[1]!, "hidden") === "1" })); });
  sheet.mergedCells = [...xml.matchAll(/<mergeCell\b[^>]*ref="([A-Z]+[0-9]+):([A-Z]+[0-9]+)"[^>]*\/>/gu)].map((match) => ({ start: normalizeCellAddress(match[1]!), end: normalizeCellAddress(match[2]!) }));
  const pane = /<pane\b([^>]*)\/>/u.exec(xml)?.[1];
  if (pane) { const rows = Number(attribute(pane, "ySplit")); const columns = Number(attribute(pane, "xSplit")); if (rows > 0) sheet.frozenRows = rows; if (columns > 0) sheet.frozenColumns = columns; }
  return sheet;
}

interface SheetDescriptor { id: string; name: string; path: string; hidden?: boolean }

function parseSheetDescriptors(xml: string, relationships: Map<string, string>): SheetDescriptor[] {
  return [...xml.matchAll(/<sheet\b([^>]*)\/?\s*>/gu)].map((match, index) => {
    const attributes = match[1]!;
    const relationship = attribute(attributes, "r:id");
    const target = relationship ? relationships.get(relationship) : undefined;
    if (!target) throw new Error(SPREADSHEET_ERRORS.INVALID_XLSX);
    return { id: `sheet-${index + 1}`, name: decodeXml(attribute(attributes, "name") ?? `Sheet ${index + 1}`), path: normalizeXlsxTarget(target), ...(attribute(attributes, "state") === "hidden" ? { hidden: true } : {}) };
  });
}

function boundedUnzip(bytes: Uint8Array): Record<string, Uint8Array> {
  if (bytes.byteLength === 0 || bytes.byteLength > SPREADSHEET_LIMITS.MAX_ARCHIVE_BYTES) throw new Error(SPREADSHEET_ERRORS.LIMIT_EXCEEDED);
  let entries = 0, expanded = 0;
  try {
    const files = unzipSync(bytes, { filter: (file) => {
      entries += 1; expanded += file.originalSize;
      if (entries > SPREADSHEET_LIMITS.MAX_ARCHIVE_ENTRIES || file.originalSize > SPREADSHEET_LIMITS.MAX_ENTRY_BYTES || expanded > SPREADSHEET_LIMITS.MAX_ARCHIVE_BYTES || unsafePath(file.name)) throw new Error(SPREADSHEET_ERRORS.LIMIT_EXCEEDED);
      return true;
    } });
    if (!files[XLSX_PATHS.CONTENT_TYPES]) throw new Error(SPREADSHEET_ERRORS.INVALID_XLSX);
    return files;
  } catch (error) {
    if (error instanceof Error && Object.values(SPREADSHEET_ERRORS).includes(error.message as typeof SPREADSHEET_ERRORS[keyof typeof SPREADSHEET_ERRORS])) throw error;
    throw new Error(SPREADSHEET_ERRORS.INVALID_XLSX, { cause: error });
  }
}

function parseRelationships(xml: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const match of xml.matchAll(/<Relationship\b([^>]*)\/>/gu)) {
    const id = attribute(match[1]!, "Id"), target = attribute(match[1]!, "Target");
    if (id && target) result.set(id, target);
  }
  return result;
}

function parseSharedStrings(bytes: Uint8Array | undefined): string[] {
  if (!bytes) return [];
  return [...strFromU8(bytes).matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/gu)].map((match) => [...match[1]!.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/gu)].map((part) => decodeXml(part[1]!)).join(""));
}

function restoreSnapshot(xml: string, fingerprint: string): SpreadsheetWorkbook | null {
  if (attribute(xml, "worksheetFingerprint") !== fingerprint) return null;
  const json = /<disnote:json>([\s\S]*?)<\/disnote:json>/u.exec(xml)?.[1];
  if (!json) return null;
  try { return assertWorkbook(JSON.parse(decodeXml(json)) as SpreadsheetWorkbook); } catch { return null; }
}

function snapshotXml(workbook: SpreadsheetWorkbook, fingerprint: string): string { return `${XML_HEADER}<disnote:workbook xmlns:disnote="https://disnote.app/ns/spreadsheet" worksheetFingerprint="${fingerprint}"><disnote:json>${escapeXml(JSON.stringify(workbook))}</disnote:json></disnote:workbook>`; }
function workbookXml(workbook: SpreadsheetWorkbook): string { return `${XML_HEADER}<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><bookViews><workbookView/></bookViews><sheets>${workbook.sheets.map((sheet, index) => `<sheet name="${escapeXml(sheet.name)}" sheetId="${index + 1}" r:id="rIdSheet${index + 1}"${sheet.hidden ? ' state="hidden"' : ""}/>`).join("")}</sheets></workbook>`; }
function workbookRelationships(count: number): string { return `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${Array.from({ length: count }, (_, index) => `<Relationship Id="rIdSheet${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join("")}<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdDisNoteWorkbook" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/customXml" Target="../customXml/disnote-workbook.xml"/></Relationships>`; }
function contentTypes(count: number): string { return `${XML_HEADER}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${Array.from({ length: count }, (_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>`; }
function rootRelationships(): string { return `${XML_HEADER}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>`; }
function coreProperties(workbook: SpreadsheetWorkbook): string { return `${XML_HEADER}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${escapeXml(workbook.title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${escapeXml(workbook.metadata.createdAt)}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${escapeXml(workbook.metadata.updatedAt)}</dcterms:modified></cp:coreProperties>`; }
function appProperties(names: string[]): string { return `${XML_HEADER}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>DisNote Sheets</Application><TitlesOfParts><vt:vector xmlns:vt="http://schemas.openxmlformats.org/officeDocument/2006/docPropsVTypes" size="${names.length}" baseType="lpstr">${names.map((name) => `<vt:lpstr>${escapeXml(name)}</vt:lpstr>`).join("")}</vt:vector></TitlesOfParts></Properties>`; }

function parseCsv(source: string, delimiter: string): string[][] {
  const rows: string[][] = [[]];
  let value = "", quoted = false;
  for (let index = 0; index < source.length; index += 1) {
    const character = source[index]!;
    if (quoted) {
      if (character === '"' && source[index + 1] === '"') { value += '"'; index += 1; }
      else if (character === '"') quoted = false;
      else value += character;
    } else if (character === '"' && value === "") quoted = true;
    else if (character === delimiter) { rows.at(-1)!.push(value); value = ""; }
    else if (character === "\n" || character === "\r") {
      if (character === "\r" && source[index + 1] === "\n") index += 1;
      rows.at(-1)!.push(value); value = "";
      if (index < source.length - 1) rows.push([]);
    } else value += character;
  }
  if (quoted) throw new Error(SPREADSHEET_ERRORS.INVALID_CSV);
  rows.at(-1)!.push(value);
  return rows;
}

function inferScalar(value: string): CellScalar { if (/^(true|false)$/iu.test(value)) return value.toLowerCase() === "true"; if (/^-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?$/u.test(value) && Number.isFinite(Number(value))) return Number(value); return value; }
function escapeCsv(value: string, delimiter: string): string { return value.includes(delimiter) || /["\r\n]/u.test(value) ? `"${value.replace(/"/gu, '""')}"` : value; }
function escapeXml(value: string): string { return value.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;").replace(/'/gu, "&apos;"); }
function decodeXml(value: string): string { return decodeXlsxXml(value); }
function attribute(source: string, name: string): string | undefined { const escaped = name.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"); return new RegExp(`(?:^|\\s)${escaped}="([^"]*)"`, "u").exec(source)?.[1]; }
function elementText(source: string, name: string): string | undefined { return new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, "u").exec(source)?.[1]; }
function normalizeXlsxTarget(target: string): string { const normalized = decodeXml(target).replace(/\\/gu, "/").replace(/^\.\//u, ""); const packagePath = normalized.startsWith("/xl/") ? normalized.slice(1) : normalized; if (unsafePath(packagePath) || /:/u.test(packagePath)) throw new Error(SPREADSHEET_ERRORS.INVALID_XLSX); return packagePath.startsWith("xl/") ? packagePath : `xl/${packagePath}`; }
function unsafePath(path: string): boolean { const normalized = path.replace(/\\/gu, "/"); return normalized.startsWith("/") || /^[A-Za-z]:/u.test(normalized) || normalized.split("/").includes(".."); }
function compareAddresses(left: string, right: string): number { const a = parseCellAddress(left), b = parseCellAddress(right); return a.row - b.row || a.column - b.column; }
function parseWorkbookTitle(bytes: Uint8Array | undefined): string | undefined { if (!bytes) return undefined; const value = /<dc:title>([\s\S]*?)<\/dc:title>/u.exec(strFromU8(bytes))?.[1]; return value ? decodeXml(value) : undefined; }
function archiveFingerprint(files: Record<string, Uint8Array>): string { return sha256Hex(Object.keys(files).filter(path => path !== SNAPSHOT_PATH).sort().map(path => `${path}\u0000${sha256Hex(files[path]!)}`).join("\u0000")); }
