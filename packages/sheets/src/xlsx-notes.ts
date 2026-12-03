import { strFromU8, strToU8 } from "fflate";
import { parseCellAddress, normalizeCellAddress } from "./address.js";
import type { SpreadsheetCell, Worksheet } from "./model.js";
import { decodeXml } from "./xlsx-features.js";

const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const escape = (value: string) => value.replace(/&/gu, "&amp;").replace(/</gu, "&lt;").replace(/>/gu, "&gt;").replace(/"/gu, "&quot;");
const decode = decodeXml;

export function xlsxNoteParts(sheet: Worksheet, index: number): Record<string, Uint8Array> {
  const notes = Object.entries(sheet.cells).filter((entry): entry is [string, SpreadsheetCell & { note: string }] => typeof entry[1].note === "string");
  if (!notes.length) return {};
  return {
    [`xl/comments${index}.xml`]: strToU8(`${XML}<comments xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><authors><author>DisNote</author></authors><commentList>${notes.map(([address, cell]) => `<comment ref="${address}" authorId="0"><text><t xml:space="preserve">${escape(cell.note)}</t></text></comment>`).join("")}</commentList></comments>`),
    [`xl/worksheets/_rels/sheet${index}.xml.rels`]: strToU8(`${XML}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdComments" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="../comments${index}.xml"/><Relationship Id="rIdNotes" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/vmlDrawing" Target="../drawings/notes${index}.vml"/></Relationships>`),
    [`xl/drawings/notes${index}.vml`]: strToU8(`<xml xmlns:v="urn:schemas-microsoft-com:vml" xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel"><o:shapelayout v:ext="edit"><o:idmap v:ext="edit" data="1"/></o:shapelayout><v:shapetype id="_x0000_t202" coordsize="21600,21600" o:spt="202" path="m,l,21600r21600,l21600,xe"><v:stroke joinstyle="miter"/><v:path gradientshapeok="t" o:connecttype="rect"/></v:shapetype>${notes.map(([address], noteIndex) => { const coordinate = parseCellAddress(address); return `<v:shape id="_x0000_s${1025 + noteIndex}" type="#_x0000_t202" style="position:absolute;margin-left:60pt;margin-top:1pt;width:108pt;height:60pt;z-index:1;visibility:hidden" fillcolor="#ffffe1" o:insetmode="auto"><v:fill color2="#ffffe1"/><v:shadow on="t" color="black" obscured="t"/><v:path o:connecttype="none"/><v:textbox style="mso-direction-alt:auto"><div style="text-align:left"/></v:textbox><x:ClientData ObjectType="Note"><x:MoveWithCells/><x:SizeWithCells/><x:AutoFill>False</x:AutoFill><x:Row>${coordinate.row - 1}</x:Row><x:Column>${coordinate.column - 1}</x:Column></x:ClientData></v:shape>`; }).join("")}</xml>`),
  };
}

export function importXlsxNotes(files: Record<string, Uint8Array>, worksheetPath: string, sheet: Worksheet): void {
  const slash = worksheetPath.lastIndexOf("/"), directory = worksheetPath.slice(0, slash), name = worksheetPath.slice(slash + 1), relationships = files[`${directory}/_rels/${name}.rels`];
  if (!relationships) return;
  for (const match of strFromU8(relationships).matchAll(/<Relationship\b([^>]*)\/>/gu)) {
    if (!/Type="[^"]*\/comments"/u.test(match[1]!)) continue;
    const target = /Target="([^"]+)"/u.exec(match[1]!)?.[1]; if (!target || /TargetMode="External"/u.test(match[1]!)) continue;
    const parts = directory.split("/"); for (const part of target.split("/")) { if (part === "..") parts.pop(); else if (part !== ".") parts.push(part); }
    const path = parts.join("/"); if (!path.startsWith("xl/")) continue;
    const bytes = files[path]; if (!bytes) continue;
    for (const note of strFromU8(bytes).matchAll(/<comment\b[^>]*ref="([^"]+)"[^>]*>([\s\S]*?)<\/comment>/gu)) {
      const address = normalizeCellAddress(note[1]!), position = parseCellAddress(address); sheet.rowCount = Math.max(sheet.rowCount, position.row); sheet.columnCount = Math.max(sheet.columnCount, position.column);
      const text = [...note[2]!.matchAll(/<t\b[^>]*>([\s\S]*?)<\/t>/gu)].map(part => decode(part[1]!)).join(""); sheet.cells[address] = { ...sheet.cells[address], note: text };
    }
  }
}
