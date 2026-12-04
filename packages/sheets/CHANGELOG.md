# @disnote/sheets

## 0.3.0

### Minor Changes

- Add authenticated, bounded HTTP adapters for document and workbook AI
  preview/confirm flows. Validate canonical input before provider access and keep
  provider credentials on the trusted host so Flutter and other clients can use AI
  without embedding server secrets.
- 10e4455: Add an optional localized React spreadsheet grid, atomic range/structure commands,
  reference rewriting, additional formula functions, native XLSX styles/notes and
  criteria formatting. Add policy-injected workbook services, HTTP/browser adapters,
  bounded revision history and draft-preserving revision reconciliation. Document
  the supported subset and keep React outside the framework-neutral root import.

  Expand the workbench with named ranges, validation, protected ranges, find/replace,
  extended formatting, structured clipboard relocation, saved bar/line/pie charts,
  two-axis pivots and print views. Export native XLSX chart/pivot/cache objects and
  typed validation/names/protection. Include localized optional sample workbooks.

## 0.2.0

### Minor Changes

- 8adeb9d: Introduce the standalone DisNote spreadsheet engine with sparse workbooks, safe
  formulas, CSV/XLSX conversion, plugins and CAS persistence adapters for memory,
  MongoDB and PostgreSQL.
