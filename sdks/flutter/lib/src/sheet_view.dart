import 'package:material_ui/material_ui.dart';

import 'constants.dart';
import 'sheet.dart';

@immutable
final class DisNoteSheetMessages {
  const DisNoteSheetMessages({
    required this.emptyCell,
    required this.formula,
    required this.trueValue,
    required this.falseValue,
  });

  final String emptyCell;
  final String formula;
  final String trueValue;
  final String falseValue;

  static const DisNoteSheetMessages english = DisNoteSheetMessages(
    emptyCell: 'Empty',
    formula: 'Formula',
    trueValue: 'True',
    falseValue: 'False',
  );

  static const DisNoteSheetMessages vietnamese = DisNoteSheetMessages(
    emptyCell: 'Trống',
    formula: 'Công thức',
    trueValue: 'Đúng',
    falseValue: 'Sai',
  );

  static DisNoteSheetMessages forLocale(String locale) =>
      locale.toLowerCase().startsWith(DisNoteLocales.vietnamese)
      ? vietnamese
      : english;
}

@immutable
final class DisNoteSheetViewTheme {
  const DisNoteSheetViewTheme({
    this.padding = const EdgeInsets.all(16),
    this.maxVisibleRows = 100,
    this.maxVisibleColumns = 26,
    this.rowHeight = 44,
    this.rowHeaderWidth = 56,
    this.columnWidth = 132,
    this.maxContentWidth = 1440,
  }) : assert(maxVisibleRows > 0),
       assert(maxVisibleColumns > 0),
       assert(rowHeight > 0),
       assert(rowHeaderWidth > 0),
       assert(columnWidth > 0),
       assert(maxContentWidth > 0);

  final EdgeInsetsGeometry padding;
  final int maxVisibleRows;
  final int maxVisibleColumns;
  final double rowHeight;
  final double rowHeaderWidth;
  final double columnWidth;
  final double maxContentWidth;
}

final class DisNoteWorkbookView extends StatefulWidget {
  const DisNoteWorkbookView({
    required this.workbook,
    this.activeSheetId,
    this.onSheetSelected,
    this.messages,
    this.theme = const DisNoteSheetViewTheme(),
    super.key,
  });

  final DisNoteWorkbook workbook;
  final String? activeSheetId;
  final ValueChanged<String>? onSheetSelected;
  final DisNoteSheetMessages? messages;
  final DisNoteSheetViewTheme theme;

  @override
  State<DisNoteWorkbookView> createState() => _DisNoteWorkbookViewState();
}

final class _DisNoteWorkbookViewState extends State<DisNoteWorkbookView> {
  late String _selectedSheetId = _resolvedSheetId(widget);

  @override
  void didUpdateWidget(covariant DisNoteWorkbookView oldWidget) {
    super.didUpdateWidget(oldWidget);
    final Set<String> currentIds = widget.workbook.sheets
        .map((DisNoteWorksheet sheet) => sheet.id)
        .toSet();
    if (widget.activeSheetId != oldWidget.activeSheetId ||
        !currentIds.contains(_selectedSheetId)) {
      _selectedSheetId = _resolvedSheetId(widget);
    }
  }

  @override
  Widget build(BuildContext context) {
    final DisNoteWorksheet sheet = widget.workbook.sheets.firstWhere(
      (DisNoteWorksheet candidate) => candidate.id == _selectedSheetId,
      orElse: () => widget.workbook.sheets.first,
    );
    final DisNoteSheetMessages messages =
        widget.messages ??
        DisNoteSheetMessages.forLocale(widget.workbook.locale);

    return Align(
      alignment: Alignment.topCenter,
      child: ConstrainedBox(
        constraints: BoxConstraints(maxWidth: widget.theme.maxContentWidth),
        child: Padding(
          padding: widget.theme.padding,
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: <Widget>[
              _WorkbookHeader(
                workbook: widget.workbook,
                selectedSheetId: sheet.id,
                onSelected: _selectSheet,
              ),
              const SizedBox(height: 12),
              Expanded(
                child: _SheetGrid(
                  sheet: sheet,
                  messages: messages,
                  theme: widget.theme,
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }

  void _selectSheet(String id) {
    if (id == _selectedSheetId) return;
    setState(() => _selectedSheetId = id);
    widget.onSheetSelected?.call(id);
  }
}

final class _WorkbookHeader extends StatelessWidget {
  const _WorkbookHeader({
    required this.workbook,
    required this.selectedSheetId,
    required this.onSelected,
  });

  final DisNoteWorkbook workbook;
  final String selectedSheetId;
  final ValueChanged<String> onSelected;

  @override
  Widget build(BuildContext context) => Column(
    crossAxisAlignment: CrossAxisAlignment.stretch,
    children: <Widget>[
      Text(workbook.title, style: Theme.of(context).textTheme.headlineSmall),
      const SizedBox(height: 8),
      SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Wrap(
          spacing: 8,
          children: <Widget>[
            for (final DisNoteWorksheet sheet in workbook.sheets)
              ChoiceChip(
                label: Text(sheet.name),
                selected: sheet.id == selectedSheetId,
                onSelected: (_) => onSelected(sheet.id),
              ),
          ],
        ),
      ),
    ],
  );
}

final class _SheetGrid extends StatelessWidget {
  const _SheetGrid({
    required this.sheet,
    required this.messages,
    required this.theme,
  });

  final DisNoteWorksheet sheet;
  final DisNoteSheetMessages messages;
  final DisNoteSheetViewTheme theme;

  @override
  Widget build(BuildContext context) {
    final int rowCount = sheet.rowCount.clamp(1, theme.maxVisibleRows);
    final int columnCount = sheet.columnCount.clamp(1, theme.maxVisibleColumns);
    final Color borderColor = Theme.of(context).colorScheme.outlineVariant;
    final Color headerColor = Theme.of(context)
        .colorScheme
        .surfaceContainerHighest;

    return DecoratedBox(
      decoration: BoxDecoration(
        border: Border.all(color: borderColor),
        borderRadius: BorderRadius.circular(12),
      ),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(11),
        child: Scrollbar(
          thumbVisibility: true,
          child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: SingleChildScrollView(
              child: Table(
                defaultVerticalAlignment: TableCellVerticalAlignment.middle,
                columnWidths: <int, TableColumnWidth>{
                  0: FixedColumnWidth(theme.rowHeaderWidth),
                  for (int column = 1; column <= columnCount; column += 1)
                    column: FixedColumnWidth(theme.columnWidth),
                },
                border: TableBorder.all(color: borderColor),
                children: <TableRow>[
                  TableRow(
                    decoration: BoxDecoration(color: headerColor),
                    children: <Widget>[
                      SizedBox(height: theme.rowHeight),
                      for (int column = 1; column <= columnCount; column += 1)
                        _GridText(
                          text: _columnLabel(column),
                          height: theme.rowHeight,
                          emphasized: true,
                        ),
                    ],
                  ),
                  for (int row = 1; row <= rowCount; row += 1)
                    TableRow(
                      children: <Widget>[
                        ColoredBox(
                          color: headerColor,
                          child: _GridText(
                            text: '$row',
                            height: theme.rowHeight,
                            emphasized: true,
                          ),
                        ),
                        for (int column = 1; column <= columnCount; column += 1)
                          _CellView(
                            cell: sheet.cells['${_columnLabel(column)}$row'],
                            messages: messages,
                            height: theme.rowHeight,
                          ),
                      ],
                    ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}

final class _CellView extends StatelessWidget {
  const _CellView({
    required this.cell,
    required this.messages,
    required this.height,
  });

  final DisNoteSheetCell? cell;
  final DisNoteSheetMessages messages;
  final double height;

  @override
  Widget build(BuildContext context) {
    final String label = _cellLabel(cell, messages);
    final String? formula = cell?.formula;
    final Widget body = _GridText(text: label, height: height);
    if (formula == null || formula.isEmpty) return body;
    return Tooltip(message: '${messages.formula}: $formula', child: body);
  }
}

final class _GridText extends StatelessWidget {
  const _GridText({
    required this.text,
    required this.height,
    this.emphasized = false,
  });

  final String text;
  final double height;
  final bool emphasized;

  @override
  Widget build(BuildContext context) => SizedBox(
    height: height,
    child: Padding(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      child: Align(
        alignment: Alignment.centerLeft,
        child: Text(
          text,
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: emphasized
              ? Theme.of(context).textTheme.labelLarge
              : Theme.of(context).textTheme.bodyMedium,
        ),
      ),
    ),
  );
}

String _resolvedSheetId(DisNoteWorkbookView widget) {
  final Set<String> ids = widget.workbook.sheets
      .map((DisNoteWorksheet sheet) => sheet.id)
      .toSet();
  final String requested =
      widget.activeSheetId ?? widget.workbook.activeSheetId;
  return ids.contains(requested) ? requested : widget.workbook.sheets.first.id;
}

String _cellLabel(DisNoteSheetCell? cell, DisNoteSheetMessages messages) {
  if (cell == null) return '';
  final Object? value = cell.value;
  if (value is bool) return value ? messages.trueValue : messages.falseValue;
  if (value != null) return value.toString();
  return cell.formula ?? messages.emptyCell;
}

String _columnLabel(int column) {
  var value = column;
  final StringBuffer result = StringBuffer();
  while (value > 0) {
    value -= 1;
    result.writeCharCode(65 + value % 26);
    value ~/= 26;
  }
  return result.toString().split('').reversed.join();
}
