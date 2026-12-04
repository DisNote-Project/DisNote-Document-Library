import { strFromU8, strToU8 } from "fflate";
import { SPREADSHEET_ERRORS, SPREADSHEET_LIMITS } from "./constants.js";
import type { SpreadsheetDiagnostic } from "./model.js";

const VBA_PROJECT_PATH = "xl/vbaProject.bin";
const VBA_SIGNATURE_PATH = "xl/vbaProjectSignature.bin";
const VBA_RELATIONSHIP_PATH = "xl/_rels/vbaProject.bin.rels";
const CONTENT_TYPES_PATH = "[Content_Types].xml";
const WORKBOOK_RELATIONSHIPS_PATH = "xl/_rels/workbook.xml.rels";

export interface XlsxMacroPackage {
  vbaProject: Uint8Array;
  signature?: Uint8Array;
}

export function extractXlsxMacros(files: Readonly<Record<string, Uint8Array>>, diagnostics: SpreadsheetDiagnostic[]): XlsxMacroPackage | undefined {
  const project = files[VBA_PROJECT_PATH];
  if (!project) return undefined;
  assertMacroPart(project);
  const signature = files[VBA_SIGNATURE_PATH];
  if (signature) assertMacroPart(signature);
  diagnostics.push({ code: "xlsx-macro-preserved-not-executed", message: "The VBA project was preserved as an opaque binary and was not executed or inspected." });
  return { vbaProject: project.slice(), ...(signature ? { signature: signature.slice() } : {}) };
}

export function applyXlsxMacros(files: Record<string, Uint8Array>, macro: XlsxMacroPackage): void {
  assertMacroPart(macro.vbaProject);
  if (macro.signature) assertMacroPart(macro.signature);
  files[VBA_PROJECT_PATH] = macro.vbaProject.slice();
  const contentTypes = requiredXml(files, CONTENT_TYPES_PATH)
    .replace("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml", "application/vnd.ms-excel.sheet.macroEnabled.main+xml")
    .replace("</Types>", `<Override PartName="/${VBA_PROJECT_PATH}" ContentType="application/vnd.ms-office.vbaProject"/>${macro.signature ? `<Override PartName="/${VBA_SIGNATURE_PATH}" ContentType="application/vnd.ms-office.vbaProjectSignature"/>` : ""}</Types>`);
  files[CONTENT_TYPES_PATH] = strToU8(contentTypes);
  const relationships = requiredXml(files, WORKBOOK_RELATIONSHIPS_PATH).replace("</Relationships>", '<Relationship Id="rIdVbaProject" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProject" Target="vbaProject.bin"/></Relationships>');
  files[WORKBOOK_RELATIONSHIPS_PATH] = strToU8(relationships);
  if (macro.signature) {
    files[VBA_SIGNATURE_PATH] = macro.signature.slice();
    files[VBA_RELATIONSHIP_PATH] = strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdVbaSignature" Type="http://schemas.microsoft.com/office/2006/relationships/vbaProjectSignature" Target="vbaProjectSignature.bin"/></Relationships>');
  }
}

function assertMacroPart(bytes: Uint8Array): void {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) throw new Error(SPREADSHEET_ERRORS.INVALID_XLSX);
  if (bytes.byteLength > SPREADSHEET_LIMITS.MAX_ENTRY_BYTES) throw new Error(SPREADSHEET_ERRORS.LIMIT_EXCEEDED);
}

function requiredXml(files: Readonly<Record<string, Uint8Array>>, path: string): string {
  const value = files[path];
  if (!value) throw new Error(SPREADSHEET_ERRORS.INVALID_XLSX);
  return strFromU8(value);
}
