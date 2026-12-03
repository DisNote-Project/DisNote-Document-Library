"""Independent OOXML read check. Requires openpyxl; no production dependency."""
import json
import sys
from pathlib import Path
from openpyxl import load_workbook

source = Path(sys.argv[1])
book = load_workbook(source, data_only=False)
charts = sum(len(sheet._charts) for sheet in book)
pivots = sum(len(sheet._pivots) for sheet in book)
expected_charts = int(sys.argv[2]) if len(sys.argv) > 2 else 1
assert charts == expected_charts, charts
assert pivots == 1, pivots
assert "Revenue" in book.defined_names
assert len(book["Sales"].data_validations.dataValidation) == 2
assert book["Sales"]["E9"].value == "=SUM(Revenue)"
assert book["Sales"]["A1"].font.bold is True
pivot = next(pivot for sheet in book for pivot in sheet._pivots)
assert pivot.cache.recordCount == 6
assert len(pivot.cache.cacheFields) == 5
assert len(pivot.cache.records.r) == 6
assert pivot.cache.cacheSource.worksheetSource.sheet == "Sales"
assert pivot.dataFields[0].subtotal == "sum"
cached = load_workbook(source, data_only=True)
assert cached["Sales"]["E9"].value == 9305
print(json.dumps({"reader": "openpyxl", "charts": charts, "pivots": pivots,
                  "cache_records": pivot.cache.recordCount,
                  "named_ranges": len(book.defined_names), "cached_total": 9305}))
