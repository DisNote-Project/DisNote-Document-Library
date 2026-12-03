import { strFromU8, strToU8 } from "fflate";
import { expandCellRange, formatCellAddress, parseCellAddress } from "./address.js";
import { pivotMatrix, pivotWorkbook } from "./analytics.js";
import { SPREADSHEET_ERRORS, SPREADSHEET_LIMITS } from "./constants.js";
import { createWorkbookEvaluator } from "./formula.js";
import type { CellScalar, SavedSheetAnalysis, SpreadsheetWorkbook, Worksheet } from "./model.js";
import { createWorksheet } from "./workbook.js";
import { escapeXml as esc, sheetReference } from "./xlsx-features.js";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>', REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships/", MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
type Files = Record<string, Uint8Array>;
interface NativeAnalysis { source: Worksheet; analysis: SavedSheetAnalysis; data: Worksheet; target: Worksheet; rows: { label: string; value: number }[] }

/** Generate real DrawingML charts and refreshable PivotTable/cache parts from saved typed analyses. */
export function prepareNativeAnalyses(input: SpreadsheetWorkbook): { workbook: SpreadsheetWorkbook; write(files: Files): void } {
  const workbook = structuredClone(input), evaluator = createWorkbookEvaluator(input), exports: NativeAnalysis[] = [];
  const addSheet = (prefix: string, hidden: boolean): Worksheet => { if (workbook.sheets.length >= SPREADSHEET_LIMITS.MAX_SHEETS) throw new Error(SPREADSHEET_ERRORS.LIMIT_EXCEEDED); let index = 1; while (workbook.sheets.some(sheet => sheet.name === `${prefix} ${index}`)) index += 1; const sheet = createWorksheet({ id: `xlsx-${prefix}-${index}`, name: `${prefix} ${index}`, rowCount: 1, columnCount: 1 }); sheet.hidden = hidden; workbook.sheets.push(sheet); return sheet; };
  const put = (sheet: Worksheet, row: number, column: number, value: CellScalar, formula?: string) => { sheet.rowCount = Math.max(sheet.rowCount, row); sheet.columnCount = Math.max(sheet.columnCount, column); sheet.cells[formatCellAddress(row, column)] = { value, ...(formula ? { formula } : {}) }; };
  for (const source of input.sheets) for (const analysis of source.analyses ?? []) {
    if (exports.length >= 64) throw new Error(SPREADSHEET_ERRORS.LIMIT_EXCEEDED);
    expandCellRange(analysis.range);
    const start = parseCellAddress(analysis.range.start), end = parseCellAddress(analysis.range.end), rows = pivotWorkbook(input, source.id, analysis);
    if (analysis.kind === "chart") {
      const data = addSheet("_DisNoteChart", true), sourceStart = start.row + (analysis.header ? 1 : 0), rowRange = sheetReference(source.name, formatCellAddress(sourceStart, analysis.rowColumn), formatCellAddress(end.row, analysis.rowColumn)), valueRange = sheetReference(source.name, formatCellAddress(sourceStart, analysis.valueColumn), formatCellAddress(end.row, analysis.valueColumn));
      put(data, 1, 1, "Group"); put(data, 1, 2, analysis.title);
      rows.forEach((row, index) => { const targetRow = index + 2; put(data, targetRow, 1, row.label); const aggregate = analysis.aggregate === "count" ? `COUNTIF(${rowRange},A${targetRow})` : `${analysis.aggregate === "sum" ? "SUMIF" : analysis.aggregate === "average" ? "AVERAGEIF" : analysis.aggregate === "min" ? "MINIFS" : "MAXIFS"}(${analysis.aggregate === "min" || analysis.aggregate === "max" ? `${valueRange},${rowRange},A${targetRow}` : `${rowRange},A${targetRow},${valueRange}`})`; put(data, targetRow, 2, row.value, `=${aggregate}`); });
      exports.push({ source, analysis, data, target: source, rows });
    } else {
      let data = source;
      if (!analysis.header) { data = addSheet("_DisNoteSource", true); for (let column = start.column; column <= end.column; column += 1) put(data, 1, column - start.column + 1, `Column ${column}`); for (let row = start.row; row <= end.row; row += 1) for (let column = start.column; column <= end.column; column += 1) { const address = formatCellAddress(row, column), value = evaluator.cell(source.id, address); put(data, row - start.row + 2, column - start.column + 1, value.error ?? value.value, `=${sheetReference(source.name, address).split(":")[0]}`); } }
      const target = addSheet("Pivot", false), matrix = analysis.columnColumn ? pivotMatrix(input, source.id, { ...analysis, columnColumn: analysis.columnColumn }) : null;
      put(target, 1, 1, String(evaluator.cell(source.id, formatCellAddress(start.row, analysis.rowColumn)).value ?? "Group"));
      if (matrix) { matrix.columns.forEach((column, index) => put(target, 1, index + 2, column)); matrix.rows.forEach((row, rowIndex) => { put(target, rowIndex + 2, 1, row.label); row.values.forEach((value, column) => put(target, rowIndex + 2, column + 2, value)); }); }
      else { put(target, 1, 2, analysis.title); rows.forEach((row, index) => { put(target, index + 2, 1, row.label); put(target, index + 2, 2, row.value); }); }
      exports.push({ source, analysis, data, target, rows });
    }
  }
  return { workbook, write(files) {
    let chartId = 0, pivotId = 0;
    const drawings = new Map<number, { anchors: string[]; relationships: string[] }>(), caches: string[] = [];
    const content = (path: string, kind: string) => appendXml(files, "[Content_Types].xml", "Types", `<Override PartName="/${path}" ContentType="application/vnd.openxmlformats-officedocument.${kind}+xml"/>`);
    for (const item of exports) {
      const sheetIndex = workbook.sheets.findIndex(sheet => sheet.id === item.target.id) + 1;
      if (item.analysis.kind === "chart") {
        chartId += 1; const path = `xl/charts/chart${chartId}.xml`, drawing = drawings.get(sheetIndex) ?? { anchors: [], relationships: [] }, index = drawing.anchors.length;
        files[path] = strToU8(chartXml(item)); content(path, "drawingml.chart"); drawing.relationships.push(relationship(`rIdChart${chartId}`, "chart", `../charts/chart${chartId}.xml`));
        const column = Math.min(parseCellAddress(item.analysis.range.end).column + 1, 100), row = 1 + index * 20;
        drawing.anchors.push(`<xdr:twoCellAnchor><xdr:from><xdr:col>${column}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:from><xdr:to><xdr:col>${column + 8}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row + 18}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:to><xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="${chartId + 1}" name="${esc(item.analysis.title)}"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:r="${REL.slice(0, -1)}" r:id="rIdChart${chartId}"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor>`); drawings.set(sheetIndex, drawing);
      } else {
        pivotId += 1; const pivotPath = `xl/pivotTables/pivotTable${pivotId}.xml`, cachePath = `xl/pivotCache/pivotCacheDefinition${pivotId}.xml`, recordsPath = `xl/pivotCache/pivotCacheRecords${pivotId}.xml`, parts = pivotParts(input, item, pivotId);
        files[pivotPath] = strToU8(parts.table); files[cachePath] = strToU8(parts.cache); files[recordsPath] = strToU8(parts.records);
        content(pivotPath, "spreadsheetml.pivotTable"); content(cachePath, "spreadsheetml.pivotCacheDefinition"); content(recordsPath, "spreadsheetml.pivotCacheRecords");
        addRelationship(files, `xl/worksheets/_rels/sheet${sheetIndex}.xml.rels`, relationship(`rIdPivot${pivotId}`, "pivotTable", `../pivotTables/pivotTable${pivotId}.xml`));
        addRelationship(files, `xl/pivotTables/_rels/pivotTable${pivotId}.xml.rels`, relationship("rIdCache", "pivotCacheDefinition", `../pivotCache/pivotCacheDefinition${pivotId}.xml`));
        addRelationship(files, `xl/pivotCache/_rels/pivotCacheDefinition${pivotId}.xml.rels`, relationship("rIdRecords", "pivotCacheRecords", `pivotCacheRecords${pivotId}.xml`));
        addRelationship(files, "xl/_rels/workbook.xml.rels", relationship(`rIdPivotCache${pivotId}`, "pivotCacheDefinition", `pivotCache/pivotCacheDefinition${pivotId}.xml`)); caches.push(`<pivotCache cacheId="${pivotId}" r:id="rIdPivotCache${pivotId}"/>`);
      }
    }
    for (const [index, drawing] of drawings) {
      const path = `xl/drawings/drawing${index}.xml`; files[path] = strToU8(`${XML}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">${drawing.anchors.join("")}</xdr:wsDr>`); content(path, "drawing+xml".replace("+xml", ""));
      addRelationship(files, `xl/drawings/_rels/drawing${index}.xml.rels`, drawing.relationships.join("")); addRelationship(files, `xl/worksheets/_rels/sheet${index}.xml.rels`, relationship("rIdDrawing", "drawing", `../drawings/drawing${index}.xml`));
      const sheetPath = `xl/worksheets/sheet${index}.xml`, xml = strFromU8(files[sheetPath]!); files[sheetPath] = strToU8(xml.includes("<legacyDrawing") ? xml.replace("<legacyDrawing", '<drawing r:id="rIdDrawing"/><legacyDrawing') : xml.replace("</worksheet>", '<drawing r:id="rIdDrawing"/></worksheet>'));
    }
    if (caches.length) appendXml(files, "xl/workbook.xml", "workbook", `<pivotCaches>${caches.join("")}</pivotCaches>`);
  } };
}

function relationship(id: string, type: string, target: string): string { return `<Relationship Id="${id}" Type="${REL}${type}" Target="${target}"/>`; }
function appendXml(files: Files, path: string, root: string, content: string): void { files[path] = strToU8(strFromU8(files[path]!).replace(`</${root}>`, `${content}</${root}>`)); }
function addRelationship(files: Files, path: string, content: string): void { if (!files[path]) files[path] = strToU8(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>`); appendXml(files, path, "Relationships", content); }

function chartXml(item: NativeAnalysis): string {
  const { analysis, data, rows } = item, type = analysis.chartType ?? "bar", end = Math.max(rows.length + 1, 2), categories = rows.map((row, index) => `<c:pt idx="${index}"><c:v>${esc(row.label)}</c:v></c:pt>`).join(""), values = rows.map((row, index) => `<c:pt idx="${index}"><c:v>${row.value}</c:v></c:pt>`).join("");
  const series = `<c:ser><c:idx val="0"/><c:order val="0"/><c:tx><c:v>${esc(analysis.title)}</c:v></c:tx><c:cat><c:strRef><c:f>${esc(sheetReference(data.name, "A2", `A${end}`))}</c:f><c:strCache><c:ptCount val="${rows.length}"/>${categories}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>${esc(sheetReference(data.name, "B2", `B${end}`))}</c:f><c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${rows.length}"/>${values}</c:numCache></c:numRef></c:val></c:ser>`;
  const plot = type === "pie" ? `<c:pieChart><c:varyColors val="1"/>${series}</c:pieChart>` : `<c:${type === "line" ? "lineChart" : "barChart"}>${type === "line" ? '<c:grouping val="standard"/>' : '<c:barDir val="col"/><c:grouping val="clustered"/>'}${series}<c:axId val="1"/><c:axId val="2"/></c:${type === "line" ? "lineChart" : "barChart"}><c:catAx><c:axId val="1"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="b"/><c:tickLblPos val="nextTo"/><c:crossAx val="2"/><c:crosses val="autoZero"/></c:catAx><c:valAx><c:axId val="2"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:axPos val="l"/><c:numFmt formatCode="General" sourceLinked="1"/><c:tickLblPos val="nextTo"/><c:crossAx val="1"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`;
  return `${XML}<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><c:chart><c:title><c:tx><c:rich><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>${esc(analysis.title)}</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:layout/>${plot}</c:plotArea><c:plotVisOnly val="0"/></c:chart></c:chartSpace>`;
}

function pivotParts(workbook: SpreadsheetWorkbook, item: NativeAnalysis, id: number): { table: string; cache: string; records: string } {
  const analysis = item.analysis, start = parseCellAddress(analysis.range.start), end = parseCellAddress(analysis.range.end), evaluator = createWorkbookEvaluator(workbook), count = end.column - start.column + 1;
  const rowField = analysis.rowColumn - start.column, columnField = analysis.columnColumn === undefined ? undefined : analysis.columnColumn - start.column, valueField = analysis.valueColumn - start.column;
  const headers = Array.from({ length: count }, (_, column) => analysis.header ? String(evaluator.cell(item.source.id, formatCellAddress(start.row, start.column + column)).value ?? `Column ${column + 1}`) : `Column ${column + 1}`), uniqueHeaders = headers.map((header, index) => headers.indexOf(header) === index ? header || `Column ${index + 1}` : `${header} ${index + 1}`), values: CellScalar[][] = [];
  for (let row = start.row + (analysis.header ? 1 : 0); row <= end.row; row += 1) values.push(Array.from({ length: count }, (_, column) => { const result = evaluator.cell(item.source.id, formatCellAddress(row, start.column + column)); const value = result.error ?? result.value; return column === rowField || column === columnField ? String(value ?? "") : value; }));
  const shared: CellScalar[][] = Array.from({ length: count }, (_, column) => [...new Map(values.map(row => [JSON.stringify(row[column]), row[column] ?? null])).values()]);
  const scalar = (value: CellScalar) => value === null ? "<m/>" : `<${typeof value === "number" ? "n" : typeof value === "boolean" ? "b" : "s"} v="${esc(typeof value === "boolean" ? value ? "1" : "0" : String(value))}"/>`;
  const dataRange = analysis.header ? `${analysis.range.start}:${analysis.range.end}` : `A1:${formatCellAddress(values.length + 1, count)}`;
  const cache = `${XML}<pivotCacheDefinition xmlns="${MAIN}" xmlns:r="${REL.slice(0, -1)}" r:id="rIdRecords" refreshOnLoad="1" saveData="1" recordCount="${values.length}" createdVersion="6" refreshedVersion="6" minRefreshableVersion="3"><cacheSource type="worksheet"><worksheetSource ref="${dataRange}" sheet="${esc(item.data.name)}"/></cacheSource><cacheFields count="${count}">${shared.map((items, column) => `<cacheField name="${esc(uniqueHeaders[column]!)}" numFmtId="0"><sharedItems count="${items.length}" containsString="${items.some(value => typeof value === "string") ? 1 : 0}" containsNumber="${items.some(value => typeof value === "number") ? 1 : 0}" containsBlank="${items.includes(null) ? 1 : 0}" containsMixedTypes="${new Set(items.map(value => typeof value)).size > 1 ? 1 : 0}">${items.map(scalar).join("")}</sharedItems></cacheField>`).join("")}</cacheFields></pivotCacheDefinition>`;
  const records = `${XML}<pivotCacheRecords xmlns="${MAIN}" count="${values.length}">${values.map(row => `<r>${row.map((value, column) => `<x v="${shared[column]!.findIndex(candidate => candidate === value)}"/>`).join("")}</r>`).join("")}</pivotCacheRecords>`;
  const table = `${XML}<pivotTableDefinition xmlns="${MAIN}" name="DisNotePivot${id}" cacheId="${id}" dataCaption="${esc(analysis.title)}" rowGrandTotals="0" colGrandTotals="0" compact="0" compactData="0" outline="1" updatedVersion="6" createdVersion="6" minRefreshableVersion="3"><location ref="A1:${formatCellAddress(item.target.rowCount, item.target.columnCount)}" firstHeaderRow="0" firstDataRow="1" firstDataCol="1"/><pivotFields count="${count}">${shared.map((items, column) => `<pivotField${column === rowField ? ' axis="axisRow"' : column === columnField ? ' axis="axisCol"' : ""}${column === valueField ? ' dataField="1"' : ""} showAll="0" defaultSubtotal="0">${column === rowField || column === columnField ? `<items count="${items.length}">${items.map((_, index) => `<item x="${index}"/>`).join("")}</items>` : ""}</pivotField>`).join("")}</pivotFields><rowFields count="1"><field x="${rowField}"/></rowFields><rowItems count="${shared[rowField]!.length}">${shared[rowField]!.map((_, index) => `<i><x v="${index}"/></i>`).join("")}</rowItems>${columnField === undefined ? "" : `<colFields count="1"><field x="${columnField}"/></colFields><colItems count="${shared[columnField]!.length}">${shared[columnField]!.map((_, index) => `<i><x v="${index}"/></i>`).join("")}</colItems>`}<dataFields count="1"><dataField name="${esc(analysis.title)}" fld="${valueField}" subtotal="${analysis.aggregate}" baseField="0" baseItem="0"/></dataFields><pivotTableStyleInfo name="PivotStyleLight16" showRowHeaders="1" showColHeaders="1" showRowStripes="0" showColStripes="0" showLastColumn="1"/></pivotTableDefinition>`;
  return { table, cache, records };
}
