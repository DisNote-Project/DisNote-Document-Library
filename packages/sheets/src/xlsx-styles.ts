import type { CellStyle, SpreadsheetWorkbook } from "./model.js";
import { protectedCell } from "./rules.js";
import { decodeXml } from "./xlsx-features.js";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const BUILTIN: Record<number, string> = { 0: "General", 1: "0", 2: "0.00", 9: "0%", 10: "0.00%", 14: "mm-dd-yy", 22: "m/d/yy h:mm", 49: "@" };
const escape = (value: string) => value.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;");
const decode = decodeXml;
const attr = (value: string, name: string) => new RegExp(`(?:^|\\s)${name}="([^"]*)"`, "u").exec(value)?.[1];
const key = (style: CellStyle | undefined) => JSON.stringify(Object.entries(style ?? {}).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b)));

export function createXlsxStyles(workbook: SpreadsheetWorkbook): { xml: string; index(style?: CellStyle, locked?: boolean): number; differentialIndex(style: CellStyle): number } {
  const styles: CellStyle[] = [{}], locks = [false], indices = new Map([[`${key(undefined)}|false`, 0]]);
  for (const sheet of workbook.sheets) for (const [address, cell] of Object.entries(sheet.cells)) { const locked = protectedCell(sheet, address), value = `${key(cell.style)}|${locked}`; if (!indices.has(value)) { indices.set(value, styles.length); styles.push(cell.style ?? {}); locks.push(locked); } }
  const formats: string[] = [];
  const formatId = (style: CellStyle) => {
    if (!style.numberFormat) return 0;
    const builtin = Object.entries(BUILTIN).find(([, value]) => value === style.numberFormat); if (builtin) return Number(builtin[0]);
    if (!formats.includes(style.numberFormat)) formats.push(style.numberFormat); return 164 + formats.indexOf(style.numberFormat);
  };
  const xfs = styles.map((style, index) => `<xf numFmtId="${formatId(style)}" fontId="${index}" fillId="${style.fillColor ? index + 2 : 0}" borderId="${style.border ? index : 0}" xfId="0" applyFont="1" applyFill="1" applyNumberFormat="1" applyAlignment="1" applyProtection="1"><alignment horizontal="${style.horizontalAlign ?? "left"}" vertical="${style.verticalAlign === "middle" ? "center" : style.verticalAlign ?? "bottom"}" wrapText="${style.wrap ? 1 : 0}"/><protection locked="${locks[index] ? 1 : 0}"/></xf>`).join("");
  const xml = `${XML}<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="${formats.length}">${formats.map((format, index) => `<numFmt numFmtId="${164 + index}" formatCode="${escape(format)}"/>`).join("")}</numFmts><fonts count="${styles.length}">${styles.map(style => `<font><sz val="11"/><name val="Calibri"/>${style.bold ? "<b/>" : ""}${style.italic ? "<i/>" : ""}${style.underline ? "<u/>" : ""}${style.textColor ? `<color rgb="FF${style.textColor.slice(1).toUpperCase()}"/>` : ""}</font>`).join("")}</fonts><fills count="${styles.length + 2}"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${styles.map(style => style.fillColor ? `<fill><patternFill patternType="solid"><fgColor rgb="FF${style.fillColor.slice(1).toUpperCase()}"/><bgColor indexed="64"/></patternFill></fill>` : '<fill><patternFill patternType="none"/></fill>').join("")}</fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="${styles.length}">${xfs}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
  const differential: CellStyle[] = [], differentialIndices = new Map<string, number>();
  for (const sheet of workbook.sheets) for (const rule of sheet.conditionalFormats ?? []) if (!differentialIndices.has(key(rule.style))) { differentialIndices.set(key(rule.style), differential.length); differential.push(rule.style); }
  const dxfs = `<dxfs count="${differential.length}">${differential.map(style => `<dxf><font>${style.bold ? "<b/>" : ""}${style.italic ? "<i/>" : ""}${style.underline ? "<u/>" : ""}${style.textColor ? `<color rgb="FF${style.textColor.slice(1)}"/>` : ""}</font>${style.fillColor ? `<fill><patternFill patternType="solid"><fgColor rgb="FF${style.fillColor.slice(1)}"/><bgColor indexed="64"/></patternFill></fill>` : ""}</dxf>`).join("")}</dxfs>`;
  const borders = `<borders count="${styles.length}">${styles.map(style => style.border ? `<border>${["left", "right", "top", "bottom"].map(edge => `<${edge} style="${style.border!.style}"><color rgb="FF${style.border!.color.slice(1)}"/></${edge}>`).join("")}<diagonal/></border>` : "<border/>").join("")}</borders>`;
  const fontAdjusted = xml.replace(/<fonts\b[^>]*>[\s\S]*?<\/fonts>/u, `<fonts count="${styles.length}">${styles.map(style => `<font><sz val="${style.fontSize ?? 11}"/><name val="${escape(style.fontFamily ?? "Calibri")}"/>${style.bold ? "<b/>" : ""}${style.italic ? "<i/>" : ""}${style.underline ? "<u/>" : ""}${style.textColor ? `<color rgb="FF${style.textColor.slice(1)}"/>` : ""}</font>`).join("")}</fonts>`).replace(/<borders\b[^>]*>[\s\S]*?<\/borders>/u, borders);
  return { xml: fontAdjusted.replace("</styleSheet>", `${dxfs}</styleSheet>`), index: (style, locked = false) => indices.get(`${key(style)}|${locked}`) ?? 0, differentialIndex: style => differentialIndices.get(key(style)) ?? 0 };
}

export function xlsxConditionalRules(sheet: SpreadsheetWorkbook["sheets"][number], index: (style: CellStyle) => number): string {
  return (sheet.conditionalFormats ?? []).map((rule, priority) => {
    const criterion = typeof rule.criterion === "string" ? `"${rule.criterion.replace(/"/gu, '""')}"` : rule.criterion === null ? '""' : typeof rule.criterion === "boolean" ? rule.criterion ? "TRUE" : "FALSE" : String(rule.criterion);
    return `<conditionalFormatting sqref="${rule.range.start}:${rule.range.end}"><cfRule type="expression" dxfId="${index(rule.style)}" priority="${priority + 1}"><formula>${escape(`COUNTIF(${rule.range.start},${criterion})>0`)}</formula></cfRule></conditionalFormatting>`;
  }).join("");
}

export function importConditionalRules(worksheetXml: string, stylesXml: string): NonNullable<SpreadsheetWorkbook["sheets"][number]["conditionalFormats"]> {
  const dxfs = [...(/<dxfs\b[^>]*>([\s\S]*?)<\/dxfs>/u.exec(stylesXml)?.[1] ?? "").matchAll(/<dxf\b[^>]*>([\s\S]*?)<\/dxf>/gu)].map(match => match[1]!);
  const result: NonNullable<SpreadsheetWorkbook["sheets"][number]["conditionalFormats"]> = [];
  for (const match of worksheetXml.matchAll(/<conditionalFormatting\b([^>]*)>([\s\S]*?)<\/conditionalFormatting>/gu)) {
    const range = attr(match[1]!, "sqref")?.split(":"); if (!range || /\s/u.test(range.join(""))) continue;
    for (const rule of match[2]!.matchAll(/<cfRule\b([^>]*)>([\s\S]*?)<\/cfRule>/gu)) {
      const body = dxfs[Number(attr(rule[1]!, "dxfId"))]; if (!body) continue;
      const font = /<font\b[^>]*>[\s\S]*?<\/font>/u.exec(body)?.[0] ?? "<font></font>", fill = /<fill\b[^>]*>[\s\S]*?<\/fill>/u.exec(body)?.[0] ?? "<fill></fill>";
      const style = parseXlsxStyles(`<styleSheet><fonts>${font}</fonts><fills>${fill}</fills><cellXfs><xf fontId="0" fillId="0"/></cellXfs></styleSheet>`)[0] ?? {};
      const source = decode(/<formula>([\s\S]*?)<\/formula>/u.exec(rule[2]!)?.[1] ?? ""), countIf = /^COUNTIF\(\$?[A-Z]+\$?[0-9]+,(.*)\)>0$/iu.exec(source);
      let criterion: string | number | boolean | null;
      if (countIf) { const value = countIf[1]!; criterion = value.startsWith('"') ? value.slice(1, -1).replace(/""/gu, '"') : value === "TRUE" ? true : value === "FALSE" ? false : Number(value); }
      else if (attr(rule[1]!, "type") === "cellIs") { const operator = ({ equal: "=", notEqual: "<>", greaterThan: ">", lessThan: "<", greaterThanOrEqual: ">=", lessThanOrEqual: "<=" } as Record<string, string>)[attr(rule[1]!, "operator") ?? ""]; if (!operator) continue; criterion = `${operator}${source.replace(/^"|"$/gu, "")}`; }
      else continue;
      result.push({ range: { start: range[0]!, end: range[1] ?? range[0]! }, criterion, style });
    }
  }
  return result;
}

export function parseXlsxStyles(xml: string): CellStyle[] {
  const formats = new Map<number, string>(Object.entries(BUILTIN).map(([id, format]) => [Number(id), format]));
  for (const match of xml.matchAll(/<numFmt\b([^>]*)\/>/gu)) { const id = Number(attr(match[1]!, "numFmtId")), format = attr(match[1]!, "formatCode"); if (format !== undefined) formats.set(id, decode(format)); }
  const section = (name: string) => new RegExp(`<${name}\\b[^>]*>([\\s\\S]*?)<\\/${name}>`, "u").exec(xml)?.[1] ?? "";
  const fonts = [...section("fonts").matchAll(/<font\b[^>]*>([\s\S]*?)<\/font>/gu)].map(match => match[1]!);
  const fills = [...section("fills").matchAll(/<fill\b[^>]*>([\s\S]*?)<\/fill>/gu)].map(match => match[1]!);
  const borders = [...section("borders").matchAll(/<border\b[^>]*\/>|<border\b[^>]*>[\s\S]*?<\/border>/gu)].map(match => match[0]);
  const color = (source: string, tag: string) => { const value = new RegExp(`<${tag}\\b[^>]*rgb="(?:[0-9A-F]{2})?([0-9A-F]{6})"`, "iu").exec(source)?.[1]; return value ? `#${value}` : undefined; };
  return [...section("cellXfs").matchAll(/<xf\b([^>]*)(?:\/>|>([\s\S]*?)<\/xf>)/gu)].map(match => {
    const attributes = match[1]!, font = fonts[Number(attr(attributes, "fontId") ?? 0)] ?? "", fill = fills[Number(attr(attributes, "fillId") ?? 0)] ?? "", alignment = /<alignment\b([^>]*)/u.exec(match[2] ?? "")?.[1] ?? "";
    const style: CellStyle = {}, horizontal = attr(alignment, "horizontal"), vertical = attr(alignment, "vertical"), format = formats.get(Number(attr(attributes, "numFmtId") ?? 0));
    const size = Number(/<sz\b[^>]*val="([^"]+)"/u.exec(font)?.[1]), family = /<name\b[^>]*val="([^"]+)"/u.exec(font)?.[1];
    if (Number.isFinite(size) && size !== 11 && size >= 6 && size <= 96) style.fontSize = size;
    if (family && family !== "Calibri") style.fontFamily = decode(family);
    const border = borders[Number(attr(attributes, "borderId") ?? 0)] ?? "", edge = /<left\b[^>]*style="(thin|medium|dashed)"[^>]*>([\s\S]*?)<\/left>/u.exec(border);
    const borderColor = edge ? color(edge[2]!, "color") : undefined;
    if (edge && borderColor) style.border = { style: edge[1] as NonNullable<CellStyle["border"]>["style"], color: borderColor };
    for (const [tag, property] of [["b", "bold"], ["i", "italic"], ["u", "underline"]] as const) { const element = new RegExp(`<${tag}(?=[\\s/>])([^>]*)`, "u").exec(font); if (element && attr(element[1]!, "val") !== "0" && attr(element[1]!, "val") !== "false" && attr(element[1]!, "val") !== "none") style[property] = true; }
    const foreground = color(font, "color"), background = color(fill, "fgColor"); if (foreground) style.textColor = foreground; if (background) style.fillColor = background;
    if (horizontal === "left" || horizontal === "center" || horizontal === "right") style.horizontalAlign = horizontal;
    if (vertical === "top" || vertical === "bottom" || vertical === "center") style.verticalAlign = vertical === "center" ? "middle" : vertical;
    if (attr(alignment, "wrapText") === "1" || attr(alignment, "wrapText") === "true") style.wrap = true;
    if (format && format !== "General") style.numberFormat = format;
    return style;
  });
}
