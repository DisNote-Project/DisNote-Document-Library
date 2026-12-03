import type { CellScalar } from "./model.js";
import type { FormulaValue } from "./formula.js";

export class SpreadsheetFunctionError extends Error {}
const valueError = () => { throw new SpreadsheetFunctionError("#VALUE!"); };
const number = (value: FormulaValue | undefined): number => { const result = value === null ? 0 : Number(value); if (Array.isArray(value) || !Number.isFinite(result)) return valueError(); return result; };
const flat = (value: FormulaValue | undefined): CellScalar[] => value === undefined ? [] : Array.isArray(value) ? value.flatMap(flat) : [value];
const text = (value: FormulaValue | undefined): string => { if (Array.isArray(value)) return valueError(); return String(value ?? ""); };

/** The same typed criteria predicate is shared by formulas, filtering and conditional styles. */
export function matchesCriterion(value: CellScalar, criterion: CellScalar): boolean {
  if (typeof criterion !== "string") return value === criterion;
  const match = /^(<=|>=|<>|=|<|>)(.*)$/u.exec(criterion), operator = match?.[1] ?? "=", expected = match?.[2] ?? criterion;
  if ((operator === "=" || operator === "<>") && /[*?~]/u.test(expected)) {
    let pattern = "";
    for (let index = 0; index < expected.length; index += 1) { const character = expected[index]!; if (character === "~" && index + 1 < expected.length) pattern += escapePattern(expected[++index]!); else pattern += character === "*" ? ".*" : character === "?" ? "." : escapePattern(character); }
    const equal = new RegExp(`^${pattern}$`, "iu").test(String(value ?? "")); return operator === "=" ? equal : !equal;
  }
  const numeric = expected.trim() !== "" && Number.isFinite(Number(expected));
  const comparison = numeric && typeof value === "number" ? value - Number(expected) : String(value ?? "").toLowerCase().localeCompare(expected.toLowerCase());
  return operator === "=" ? comparison === 0 : operator === "<>" ? comparison !== 0 : operator === "<" ? comparison < 0 : operator === ">" ? comparison > 0 : operator === "<=" ? comparison <= 0 : comparison >= 0;
}
function escapePattern(value: string): string { return value.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"); }

export function spreadsheetFunction(name: string, args: readonly FormulaValue[]): { handled: boolean; value: FormulaValue } {
  const values = args.flatMap(flat), numeric = values.filter((value): value is number => typeof value === "number");
  let result: FormulaValue;
  if (["SUMIFS", "COUNTIFS", "AVERAGEIFS", "MINIFS", "MAXIFS"].includes(name)) {
    const countOnly = name === "COUNTIFS", values = flat(args[0]), offset = countOnly ? 0 : 1;
    if (args.length < (countOnly ? 2 : 3) || (args.length - offset) % 2 !== 0) return valueError();
    const pairs: { range: CellScalar[]; criterion: CellScalar }[] = [];
    for (let index = offset; index < args.length; index += 2) { const range = flat(args[index]), criterion = args[index + 1]; if (range.length !== values.length || criterion === undefined || Array.isArray(criterion)) return valueError(); pairs.push({ range, criterion }); }
    const selected = values.filter((_, index) => pairs.every(pair => matchesCriterion(pair.range[index]!, pair.criterion)));
    const numbers = selected.filter((value): value is number => typeof value === "number");
    if (name === "AVERAGEIFS" && !numbers.length) throw new SpreadsheetFunctionError("#DIV/0!");
    result = countOnly ? selected.length : name === "MINIFS" ? numbers.reduce((a, b) => Math.min(a, b), numbers[0] ?? 0) : name === "MAXIFS" ? numbers.reduce((a, b) => Math.max(a, b), numbers[0] ?? 0) : numbers.reduce((sum, value) => sum + value, 0) / (name === "AVERAGEIFS" ? numbers.length : 1);
  }
  else if (name === "ABS") result = Math.abs(number(args[0]));
  else if (name === "SQRT") { const value = number(args[0]); if (value < 0) throw new SpreadsheetFunctionError("#NUM!"); result = Math.sqrt(value); }
  else if (name === "POWER") result = number(args[0]) ** number(args[1]);
  else if (name === "MOD") { const divisor = number(args[1]); if (!divisor) throw new SpreadsheetFunctionError("#DIV/0!"); result = ((number(args[0]) % divisor) + divisor) % divisor; }
  else if (name === "INT") result = Math.floor(number(args[0]));
  else if (name === "ROUNDUP" || name === "ROUNDDOWN") { const value = number(args[0]), scale = 10 ** number(args[1] ?? 0); result = Math.sign(value) * (name === "ROUNDUP" ? Math.ceil(Math.abs(value) * scale) : Math.floor(Math.abs(value) * scale)) / scale; }
  else if (name === "PRODUCT") result = numeric.reduce((product, value) => product * value, 1);
  else if (["STDEV.S", "STDEV.P", "VAR.S", "VAR.P"].includes(name)) { const sample = name.endsWith(".S"), divisor = numeric.length - (sample ? 1 : 0); if (divisor <= 0) throw new SpreadsheetFunctionError("#DIV/0!"); const mean = numeric.reduce((sum, value) => sum + value, 0) / numeric.length, variance = numeric.reduce((sum, value) => sum + (value - mean) ** 2, 0) / divisor; result = name.startsWith("STDEV") ? Math.sqrt(variance) : variance; }
  else if (name === "LOG10") { const value = number(args[0]); if (value <= 0) throw new SpreadsheetFunctionError("#NUM!"); result = Math.log10(value); }
  else if (name === "LN" || name === "EXP") { const value = number(args[0]); if (name === "LN" && value <= 0) throw new SpreadsheetFunctionError("#NUM!"); result = name === "LN" ? Math.log(value) : Math.exp(value); }
  else if (name === "PMT" || name === "FV" || name === "PV") {
    const rate = number(args[0]), periods = number(args[1]), amount = number(args[2]), future = number(args[3] ?? 0), type = number(args[4] ?? 0), growth = (1 + rate) ** periods;
    if (periods <= 0 || ![0, 1].includes(type)) return valueError();
    result = name === "PMT" ? rate === 0 ? -(amount + future) / periods : -(amount * growth + future) * rate / ((1 + rate * type) * (growth - 1)) : name === "FV" ? rate === 0 ? -(future + amount * periods) : -(future * growth + amount * (1 + rate * type) * (growth - 1) / rate) : rate === 0 ? -(future + amount * periods) : -(future + amount * (1 + rate * type) * (growth - 1) / rate) / growth;
  }
  else if (name === "NPV") { const rate = number(args[0]); result = args.slice(1).flatMap(flat).filter((value): value is number => typeof value === "number").reduce((sum, value, index) => sum + value / (1 + rate) ** (index + 1), 0); }
  else if (name === "MEDIAN") { if (!numeric.length) throw new SpreadsheetFunctionError("#NUM!"); numeric.sort((a, b) => a - b); result = numeric.length % 2 ? numeric[Math.floor(numeric.length / 2)]! : (numeric[numeric.length / 2 - 1]! + numeric[numeric.length / 2]!) / 2; }
  else if (name === "LEN") result = text(args[0]).length;
  else if (name === "LOWER") result = text(args[0]).toLowerCase();
  else if (name === "UPPER") result = text(args[0]).toUpperCase();
  else if (name === "TRIM") result = text(args[0]).trim().replace(/ +/gu, " ");
  else if (name === "LEFT" || name === "RIGHT") { const length = number(args[1] ?? 1); if (length < 0) return valueError(); result = name === "LEFT" ? text(args[0]).slice(0, length) : length ? text(args[0]).slice(-length) : ""; }
  else if (name === "MID") { const start = number(args[1]), length = number(args[2]); if (start < 1 || length < 0) return valueError(); result = text(args[0]).slice(start - 1, start - 1 + length); }
  else if (name === "SUBSTITUTE") { const source = text(args[0]), old = text(args[1]), replacement = text(args[2]); if (!old) result = source; else if (args[3] === undefined) result = source.split(old).join(replacement); else { let occurrence = 0; const chosen = number(args[3]); if (chosen < 1) return valueError(); result = source.replace(new RegExp(escapePattern(old), "gu"), match => ++occurrence === chosen ? replacement : match); } }
  else if (name === "TEXTJOIN") result = args.slice(2).flatMap(flat).filter(value => !args[1] || (value !== null && value !== "")).map(value => String(value ?? "")).join(text(args[0]));
  else if (name === "ISBLANK") result = args[0] === null;
  else if (name === "ISNUMBER") result = typeof args[0] === "number";
  else if (name === "ISTEXT") result = typeof args[0] === "string";
  else if (name === "COUNTBLANK") result = flat(args[0]).filter(value => value === null || value === "").length;
  else if (["SUMIF", "COUNTIF", "AVERAGEIF"].includes(name)) {
    const criteria = flat(args[0]), sums = args[2] === undefined ? criteria : flat(args[2]);
    if (sums.length !== criteria.length || Array.isArray(args[1]) || args[1] === undefined) return valueError();
    const selected = criteria.flatMap((value, index) => matchesCriterion(value, args[1] as CellScalar) ? [sums[index]!] : []);
    const numbers = selected.filter((value): value is number => typeof value === "number");
    if (name === "AVERAGEIF" && !numbers.length) throw new SpreadsheetFunctionError("#DIV/0!");
    result = name === "COUNTIF" ? selected.length : numbers.reduce((sum, value) => sum + value, 0) / (name === "AVERAGEIF" ? numbers.length : 1);
  } else if (name === "MATCH") {
    const source = flat(args[1]), mode = number(args[2] ?? 1); let index = source.findIndex(value => matchesCriterion(value, args[0] as CellScalar));
    if (mode !== 0) { index = -1; source.forEach((value, current) => { if (typeof value === typeof args[0] && (mode > 0 ? value! <= args[0]! : value! >= args[0]!)) index = current; }); }
    if (index < 0) throw new SpreadsheetFunctionError("#N/A"); result = index + 1;
  } else if (name === "INDEX") {
    const matrix = Array.isArray(args[0]) ? args[0] : [[args[0] ?? null]], row = number(args[1]), column = number(args[2] ?? 1);
    const target = matrix[row - 1], selected = Array.isArray(target) ? target[column - 1] : column === 1 ? target : undefined;
    if (selected === undefined || Array.isArray(selected)) throw new SpreadsheetFunctionError("#REF!"); result = selected;
  } else if (name === "XLOOKUP") {
    const lookup = flat(args[1]), returns = flat(args[2]); if (lookup.length !== returns.length) return valueError();
    const index = lookup.findIndex(value => value === args[0]); if (index < 0 && args[3] === undefined) throw new SpreadsheetFunctionError("#N/A"); result = index < 0 ? args[3]! : returns[index]!;
  } else if (name === "VLOOKUP" || name === "HLOOKUP") {
    let matrix: FormulaValue[][] = Array.isArray(args[1]) ? args[1].map(value => Array.isArray(value) ? value : [value]) : [[args[1] ?? null]];
    if (name === "HLOOKUP") matrix = (matrix[0] ?? []).map((_, column) => matrix.map(row => row[column] ?? null));
    const column = number(args[2]); if (!Number.isInteger(column) || column < 1 || column > (matrix[0]?.length ?? 0)) throw new SpreadsheetFunctionError("#REF!");
    const approximate = args[3] === undefined || !!args[3]; let found: FormulaValue[] | undefined;
    for (const row of matrix) { if (row[0] === args[0]) { found = row; break; } if (approximate && typeof row[0] === typeof args[0] && row[0]! <= args[0]!) found = row; }
    if (!found) throw new SpreadsheetFunctionError("#N/A"); result = found[column - 1]!;
  } else if (name === "DATE") {
    let year = number(args[0]); if (year >= 0 && year < 1900) year += 1900;
    const date = new Date(0); date.setUTCFullYear(year, number(args[1]) - 1, number(args[2])); result = excelSerial(date.getTime());
  } else if (["YEAR", "MONTH", "DAY"].includes(name)) {
    const serial = number(args[0]), date = new Date(Date.UTC(1899, 11, 31) + (serial >= 60 ? serial - 1 : serial) * 86400000);
    result = name === "YEAR" ? date.getUTCFullYear() : name === "MONTH" ? date.getUTCMonth() + 1 : date.getUTCDate();
  } else return { handled: false, value: null };
  if (typeof result === "number" && !Number.isFinite(result)) throw new SpreadsheetFunctionError("#NUM!");
  return { handled: true, value: result };
}
function excelSerial(milliseconds: number): number { const days = (milliseconds - Date.UTC(1899, 11, 31)) / 86400000; return days >= 60 ? days + 1 : days; }
