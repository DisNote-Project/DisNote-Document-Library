import type { SheetValidationRule } from "../model.js";

export function CellEditor(props: { label: string; value: string; rule?: SheetValidationRule; change(value: string): void; commit(direction?: "row" | "column"): void; cancel(): void }) {
  const common = { autoFocus: true, "aria-label": props.label, value: props.value, onChange: (event: import("react").ChangeEvent<HTMLInputElement | HTMLSelectElement>) => props.change(event.target.value), onBlur: () => props.commit(), onKeyDown: (event: import("react").KeyboardEvent<HTMLInputElement | HTMLSelectElement>) => { event.stopPropagation(); if (event.nativeEvent.isComposing) return; if (event.key === "Escape") { event.preventDefault(); props.cancel(); } else if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); props.commit(event.key === "Enter" ? "row" : "column"); } } };
  return props.rule?.kind === "list" ? <select {...common}><option value=""/>{props.rule.values.map(value => <option key={value} value={value}>{value}</option>)}</select> : <input {...common} type={props.rule?.kind === "date" ? "date" : "text"}/>;
}
