import type { CellStyle } from "./model.js";
export function formatCellValue(value: unknown, format: string | undefined, locale: string): string {
  if (!format || format === "General") return String(value ?? "");
  try {
    if (/[dmy]{2}/iu.test(format)) {
      const date = typeof value === "number" ? new Date(Date.UTC(1899, 11, 31) + (value >= 60 ? value - 1 : value) * 86400000) : new Date(String(value));
      if (Number.isFinite(date.getTime())) return new Intl.DateTimeFormat(locale, { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "UTC" }).format(date);
    }
    if (typeof value !== "number") return String(value ?? "");
    const decimals = /\.([0#]+)/u.exec(format)?.[1]?.length ?? 0, suffix = /"([^"]+)"$/u.exec(format)?.[1] ?? "";
    return new Intl.NumberFormat(locale, { style: format.includes("%") ? "percent" : "decimal", minimumFractionDigits: decimals, maximumFractionDigits: decimals, useGrouping: format.includes(",") }).format(value) + suffix;
  } catch { return String(value ?? ""); }
}
export function cellCss(style?: CellStyle): Record<string, string | number | undefined> {
  return { fontWeight: style?.bold ? "bold" : undefined, fontStyle: style?.italic ? "italic" : undefined, textDecoration: style?.underline ? "underline" : undefined, color: style?.textColor, backgroundColor: style?.fillColor, textAlign: style?.horizontalAlign, fontFamily: style?.fontFamily, fontSize: style?.fontSize, display: style?.verticalAlign ? "flex" : undefined, alignItems: style?.verticalAlign === "top" ? "flex-start" : style?.verticalAlign === "middle" ? "center" : style?.verticalAlign === "bottom" ? "flex-end" : undefined, justifyContent: style?.verticalAlign ? style.horizontalAlign === "center" ? "center" : style.horizontalAlign === "right" ? "flex-end" : "flex-start" : undefined, border: style?.border ? `${style.border.style === "medium" ? 2 : 1}px ${style.border.style === "dashed" ? "dashed" : "solid"} ${style.border.color}` : undefined, whiteSpace: style?.wrap ? "normal" : "nowrap" };
}
