import { formatCellAddress, parseCellAddress } from "./address.js";

// Match strings first: references inside a quoted formula value must never move.
const REFERENCES = /"(?:[^"]|"")*"|(?:(('(?:[^']|'')+'|[A-Za-z_][A-Za-z0-9_ ]*)!)?)(\$?)([A-Z]{1,3})(\$?)([1-9][0-9]*)(?![A-Za-z0-9_(])/giu;

export function rewriteReferences(formula: string, transform: (reference: { sheet?: string; row: number; column: number; absoluteRow: boolean; absoluteColumn: boolean }) => { row: number; column: number; sheet?: string } | null): string {
  let previousSheet: string | undefined, previousEnd = -1;
  return formula.replace(REFERENCES, (match, qualifier: string | undefined, sheet: string | undefined, absoluteColumn: string, column: string, absoluteRow: string, row: string, offset: number) => {
    if (match.startsWith('"') || (offset > 0 && /[A-Za-z0-9_]/u.test(formula[offset - 1]!))) return match;
    const coordinate = parseCellAddress(`${column}${row}`);
    const name = sheet ? (sheet.startsWith("'") ? sheet.slice(1, -1).replace(/''/gu, "'") : sheet) : formula.slice(previousEnd, offset).trim() === ":" ? previousSheet : undefined;
    previousSheet = name; previousEnd = offset + match.length;
    const next = transform({ ...coordinate, sheet: name, absoluteRow: !!absoluteRow, absoluteColumn: !!absoluteColumn });
    if (!next) return "#REF!";
    try {
      const address = formatCellAddress(next.row, next.column).replace(/([A-Z]+)([0-9]+)/u, (_address, nextColumn: string, nextRow: string) => `${absoluteColumn}${nextColumn}${absoluteRow}${nextRow}`);
      const prefix = next.sheet === undefined ? (qualifier ?? "") : `'${next.sheet.replace(/'/gu, "''")}'!`;
      return `${prefix}${address}`;
    } catch { return "#REF!"; }
  });
}

export function translateFormula(formula: string, rows: number, columns: number): string {
  return rewriteReferences(formula, reference => ({ row: reference.row + (reference.absoluteRow ? 0 : rows), column: reference.column + (reference.absoluteColumn ? 0 : columns) }));
}
