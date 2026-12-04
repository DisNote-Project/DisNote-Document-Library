# @disnote/sheets

Standalone spreadsheet library with a framework-neutral engine and an optional
React grid. The root import does not depend on React, the document model, an
editor vendor or a database driver.

```ts
import { createWorkbook, setCell, evaluateCell } from "@disnote/sheets";

let workbook = createWorkbook({ id: "budget", title: "Budget" });
const sheetId = workbook.activeSheetId;
workbook = setCell(workbook, sheetId, "A1", { value: 10 });
workbook = setCell(workbook, sheetId, "A2", { value: 20 });
workbook = setCell(workbook, sheetId, "A3", { formula: "=SUM(A1:A2)" });

console.log(evaluateCell(workbook, sheetId, "A3"));
```

For a React editor:

```tsx
import { SpreadsheetEditor } from '@disnote/sheets/react';
import '@disnote/sheets/styles.css';

<SpreadsheetEditor initialWorkbook={workbook} locale="vi" onChange={setWorkbook} />
```

`initialWorkbook` is initialization only. Use a new component key when replacing
the workbook. Without a `transport`, changes remain local to the component.
Memoize the transport/draft-store instances. The browser subpath provides
IndexedDB CAS storage and an explicitly namespaced draft store. The demo route
`/sheets` in the library reference app uses IndexedDB, BroadcastChannel hints and
revision reconciliation. The sibling `DisNote-Document-Demo` exposes `/#sheets`
with a business workbook from `@disnote/sheets/samples` and explicit server/local
storage status. Run `npm run dev:sheets` in that app for a browser-only preview.

The grid includes range selection, keyboard editing, TSV clipboard, formula and
numeric-series fill, undo/redo, sheet management, row/column edits, sort/filter,
merge/freeze, sizing, notes, fonts/borders/alignment, conditional styles, named
ranges, typed data validation, protected ranges, find/replace, print/PDF and
persisted bar/line/pie charts and two-axis pivots. Structured clipboard preserves
formulas/styles/notes; cut/paste relocates cells and references atomically. Engine
mutations are atomic; row/column edits update references and feature ranges.
Protection and validation configuration changes require the service's `manage`
policy; UI read-only state alone is never authorization.

Use `WorkbookService` with an injected, fail-closed `WorkbookPolicy` for every
server operation. `createWorkbookHttpHandler` exposes GET/POST/PUT plus history
and restore; authentication is host-supplied. Mount it behind the host's trusted
session/CSRF/tenant controls. `createWorkbookHttpTransport` connects the editor.
`WorkbookSession` auto-merges disjoint edits and retains competing drafts.
Notifications carry only ID/revision; authorization is checked again on read.

Optional AI editing is exposed from `@disnote/sheets/ai`. The host injects a
provider-neutral completion client and the same `WorkbookPolicy` used by the
server. `SpreadsheetAIService.preview` turns model output into bounded atomic
`WorkbookCommand` values; `confirm` rejects a stale workbook revision. AI never
writes storage directly. Save the confirmed workbook through `WorkbookService`
with CAS and an idempotency key.

History retains at most 50 versions within a 12 MiB state envelope; idempotency
retains the latest 256 operations. Older history/receipts expire deliberately.
Use normalized host storage for large archival histories. A reused receipt key
with a different payload is rejected. MongoDB/PostgreSQL adapters remain
driver-neutral; initialize their index/schema before use.

XLSX projects supported fonts/borders, notes, merged cells, frozen panes, names,
typed validation, protection, criteria-based conditional formatting, native
bar/line/pie chart objects and native pivot tables/caches to OOXML. Chart helper
data sheets are hidden; pivot results have a visible generated sheet. These are
export projections; their coordinates are distinct from source analysis ranges.
Canonical snapshots are
verified against all archive parts; external edits trigger semantic import.
Read diagnostics for unsupported external objects. This is not full Excel
formula/file parity: macros, external links, arbitrary external chart/pivot
editing/import, rich themes and arbitrary conditional expressions remain outside
the current model. Own-file snapshots preserve the complete supported model;
external semantic imports emit diagnostics for unsupported objects. React Web is
the grid target; Flutter/Go do not yet have a
native sheet grid/service SDK.

See `docs/TYPESCRIPT.md` and `docs/ARCHITECTURE.md` for integration and evidence.
