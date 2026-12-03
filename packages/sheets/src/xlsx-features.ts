import { formatCellAddress, normalizeCellAddress, parseCellAddress } from "./address.js";
import type { NamedSheetRange, SheetValidationRule, SpreadsheetDiagnostic, SpreadsheetWorkbook, Worksheet } from "./model.js";

export const escapeXml = (value: string) => value.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;").replace(/'/gu, "&apos;");
export const decodeXml = (value: string) => value.replace(/&#(x[0-9a-f]+|[0-9]+);/giu, (_match, source: string) => { const code = source[0]?.toLowerCase() === "x" ? parseInt(source.slice(1), 16) : Number(source); if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff) || code === 0) throw new Error("spreadsheet-invalid-xlsx"); return String.fromCodePoint(code); }).replace(/&quot;/gu, '"').replace(/&apos;/gu, "'").replace(/&lt;/gu, "<").replace(/&gt;/gu, ">").replace(/&amp;/gu, "&");
const attribute = (xml: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`, "u").exec(xml)?.[1];
const absolute = (address: string) => normalizeCellAddress(address).replace(/([A-Z]+)([0-9]+)/u, (_match, column: string, row: string) => `$${column}$${row}`);
export const sheetReference = (name: string, start: string, end = start) => `'${name.replace(/'/gu, "''")}'!${absolute(start)}:${absolute(end)}`;

export function namedRangesXml(workbook: SpreadsheetWorkbook): string {
  if (!workbook.namedRanges?.length) return "";
  return `<definedNames>${workbook.namedRanges.map(item => `<definedName name="${escapeXml(item.name)}">${escapeXml(sheetReference(workbook.sheets.find(sheet => sheet.id === item.sheetId)!.name, item.range.start, item.range.end))}</definedName>`).join("")}</definedNames>`;
}
export function importNamedRanges(xml: string, sheets: Worksheet[], diagnostics: SpreadsheetDiagnostic[]): NamedSheetRange[] {
  const ranges: NamedSheetRange[] = [];
  for (const match of xml.matchAll(/<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/gu)) {
    const name = attribute(match[1]!, "name"), reference = decodeXml(match[2]!), separator = reference.lastIndexOf("!");
    if (!name || name.startsWith("_xlnm.") || attribute(match[1]!, "localSheetId") !== undefined) continue;
    const sheetName = reference.slice(0, separator).replace(/^'|'$/gu, "").replace(/''/gu, "'"), sheet = sheets.find(item => item.name === sheetName);
    try { if (!sheet || separator < 0) throw new Error(); const parts = reference.slice(separator + 1).split(":"), start = normalizeCellAddress(parts[0]!), end = normalizeCellAddress(parts[1] ?? parts[0]!); ranges.push({ name: decodeXml(name), sheetId: sheet.id, range: { start, end } }); } catch { diagnostics.push({ code: "xlsx-named-expression-unsupported", message: "A dynamic or external named expression was not imported." }); }
  }
  return ranges;
}
export function dataValidationXml(sheet: Worksheet, diagnostics: SpreadsheetDiagnostic[]): string {
  const rules: string[] = [];
  for (const rule of sheet.validations ?? []) {
    let first: string, second: string | undefined, operator = "between";
    if (rule.kind === "list") {
      if (rule.values.some(value => /[,\n\r]/u.test(value)) || rule.values.join(",").length > 250) { diagnostics.push({ code: "xlsx-validation-list-snapshot-only", message: "Long lists or list values containing commas remain in the canonical snapshot.", sheetId: sheet.id }); continue; }
      first = `"${rule.values.join(",").replace(/"/gu, '""')}"`;
    } else {
      const formula = (value: string | number) => typeof value === "number" ? String(value) : `DATE(${value.split("-").map(Number).join(",")})`;
      if (rule.minimum !== undefined && rule.maximum !== undefined) { first = formula(rule.minimum); second = formula(rule.maximum); }
      else if (rule.maximum !== undefined) { first = formula(rule.maximum); operator = "lessThanOrEqual"; }
      else { first = rule.minimum !== undefined ? formula(rule.minimum) : rule.kind === "date" ? "0" : "-1E307"; operator = "greaterThanOrEqual"; }
    }
    rules.push(`<dataValidation type="${rule.kind === "number" ? "decimal" : rule.kind}"${rule.kind !== "list" ? ` operator="${operator}"` : ""} allowBlank="${rule.allowBlank !== false ? 1 : 0}" showErrorMessage="1" errorStyle="stop" sqref="${rule.range.start}:${rule.range.end}"><formula1>${escapeXml(first)}</formula1>${second === undefined ? "" : `<formula2>${escapeXml(second)}</formula2>`}</dataValidation>`);
  }
  return rules.length ? `<dataValidations count="${rules.length}">${rules.join("")}</dataValidations>` : "";
}
export function importDataValidation(xml: string, diagnostics: SpreadsheetDiagnostic[], sheetId: string): SheetValidationRule[] {
  const result: SheetValidationRule[] = [];
  for (const match of xml.matchAll(/<dataValidation\b([^>]*)>([\s\S]*?)<\/dataValidation>/gu)) {
    const type = attribute(match[1]!, "type"), reference = attribute(match[1]!, "sqref"), first = decodeXml(/<formula1>([\s\S]*?)<\/formula1>/u.exec(match[2]!)?.[1] ?? ""), second = decodeXml(/<formula2>([\s\S]*?)<\/formula2>/u.exec(match[2]!)?.[1] ?? "");
    try {
      if (!reference || /\s/u.test(reference)) throw new Error(); const [start, end = start] = reference.split(":"), common = { id: `xlsx-validation-${result.length + 1}`, range: { start: normalizeCellAddress(start!), end: normalizeCellAddress(end!) }, allowBlank: ["1", "true"].includes(attribute(match[1]!, "allowBlank") ?? "0") };
      if (type === "list" && first.startsWith('"') && first.endsWith('"')) result.push({ ...common, kind: "list", values: first.slice(1, -1).replace(/""/gu, '"').split(",") });
      else if (["decimal", "whole", "date"].includes(type ?? "")) {
        const operator = attribute(match[1]!, "operator") ?? "between"; if (!["between", "greaterThanOrEqual", "lessThanOrEqual"].includes(operator)) throw new Error();
        const date = (value: string) => { const formula = /^DATE\(([0-9]+),([0-9]+),([0-9]+)\)$/iu.exec(value); if (formula) return `${formula[1]!.padStart(4, "0")}-${formula[2]!.padStart(2, "0")}-${formula[3]!.padStart(2, "0")}`; const serial = Number(value); if (!Number.isFinite(serial)) throw new Error(); return new Date(Date.UTC(1899, 11, 31) + (serial >= 60 ? serial - 1 : serial) * 86400000).toISOString().slice(0, 10); };
        if (type === "date") result.push({ ...common, kind: "date", ...(operator === "lessThanOrEqual" ? { maximum: date(first) } : { minimum: date(first) }), ...(operator === "between" ? { maximum: date(second) } : {}) });
        else { if (!Number.isFinite(Number(first)) || (operator === "between" && !Number.isFinite(Number(second)))) throw new Error(); result.push({ ...common, kind: "number", ...(operator === "lessThanOrEqual" ? { maximum: Number(first) } : { minimum: Number(first) }), ...(operator === "between" ? { maximum: Number(second) } : {}) }); }
      } else throw new Error();
      const rule = result.at(-1); if (rule) { const position = parseCellAddress(rule.range.end); if (position.row > 1048576 || position.column > 16384) throw new Error(); }
    } catch { diagnostics.push({ code: "xlsx-validation-unsupported", message: "An external validation expression is outside the supported typed rule model.", sheetId }); }
  }
  return result;
}

export function importProtection(xml: string, styles: string, sheet: Worksheet, diagnostics: SpreadsheetDiagnostic[]): void {
  if (!/<sheetProtection\b[^>]*sheet="(?:1|true)"/u.test(xml)) return;
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/u.exec(styles)?.[1] ?? "", locks = [...xfs.matchAll(/<xf\b[^>]*\/>|<xf\b[^>]*>[\s\S]*?<\/xf>/gu)].map(match => !/<protection\b[^>]*locked="(?:0|false)"/u.test(match[0]));
  if (locks[0] !== false) { sheet.protection = { enabled: true, ranges: [{ start: "A1", end: formatCellAddress(sheet.rowCount, sheet.columnCount) }] }; diagnostics.push({ code: "xlsx-default-locked-sheet", message: "Default-locked external sheets are imported with whole-used-range protection.", sheetId: sheet.id }); return; }
  const rows = new Map<number, number[]>();
  for (const match of xml.matchAll(/<c\b([^>]*)>/gu)) { const address = attribute(match[1]!, "r"), style = Number(attribute(match[1]!, "s") ?? 0); if (address && locks[style]) { const position = parseCellAddress(address), columns = rows.get(position.row) ?? []; columns.push(position.column); rows.set(position.row, columns); } }
  const ranges: import("./model.js").CellRange[] = [], previous = new Map<string, import("./model.js").CellRange>();
  for (const [row, columns] of [...rows].sort(([a], [b]) => a - b)) {
    columns.sort((a, b) => a - b); let first = columns[0]!, last = first;
    const add = () => { const key = `${first}:${last}`, old = previous.get(key); if (old && parseCellAddress(old.end).row === row - 1) old.end = formatCellAddress(row, last); else { const range = { start: formatCellAddress(row, first), end: formatCellAddress(row, last) }; ranges.push(range); previous.set(key, range); } };
    for (const column of columns.slice(1)) if (column === last + 1) last = column; else { add(); first = last = column; } add();
  }
  sheet.protection = { enabled: true, ranges: ranges.length <= 256 ? ranges : [{ start: "A1", end: formatCellAddress(sheet.rowCount, sheet.columnCount) }] };
  if (ranges.length > 256) diagnostics.push({ code: "xlsx-complex-protection", message: "Complex external protection is conservatively imported as whole-used-range protection.", sheetId: sheet.id });
}
