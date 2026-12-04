import 'package:disnote_flutter/disnote_flutter.dart';
import 'package:material_ui/material_ui.dart';

void main() => runApp(const DisNoteExampleApp());

final class DisNoteExampleApp extends StatefulWidget {
  const DisNoteExampleApp({super.key});

  @override
  State<DisNoteExampleApp> createState() => _DisNoteExampleAppState();
}

final class _DisNoteExampleAppState extends State<DisNoteExampleApp> {
  var _locale = DisNoteLocales.vietnamese;
  var _destination = _ExampleDestination.document;

  @override
  Widget build(BuildContext context) {
    final _ExampleCopy copy = _ExampleCopy.forLocale(_locale);
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      title: copy.appTitle,
      theme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF5865F2),
          brightness: Brightness.light,
        ),
        useMaterial3: true,
      ),
      darkTheme: ThemeData(
        colorScheme: ColorScheme.fromSeed(
          seedColor: const Color(0xFF8EA1E1),
          brightness: Brightness.dark,
        ),
        useMaterial3: true,
      ),
      home: Scaffold(
        appBar: AppBar(
          title: Text(copy.appTitle),
          actions: <Widget>[
            TextButton.icon(
              onPressed: _toggleLocale,
              icon: const Icon(Icons.translate),
              label: Text(copy.languageAction),
            ),
            const SizedBox(width: 8),
          ],
        ),
        body: switch (_destination) {
          _ExampleDestination.document => DisNoteDocumentView(
            document: _document(copy, _locale),
            locale: _locale,
          ),
          _ExampleDestination.sheet => DisNoteWorkbookView(
            workbook: _workbook(copy, _locale),
          ),
        },
        bottomNavigationBar: NavigationBar(
          selectedIndex: _destination.index,
          onDestinationSelected: (int index) =>
              setState(() => _destination = _ExampleDestination.values[index]),
          destinations: <NavigationDestination>[
            NavigationDestination(
              icon: const Icon(Icons.description_outlined),
              selectedIcon: const Icon(Icons.description),
              label: copy.documentTab,
            ),
            NavigationDestination(
              icon: const Icon(Icons.grid_on_outlined),
              selectedIcon: const Icon(Icons.grid_on),
              label: copy.sheetTab,
            ),
          ],
        ),
      ),
    );
  }

  void _toggleLocale() => setState(
    () => _locale = _locale == DisNoteLocales.vietnamese
        ? DisNoteLocales.english
        : DisNoteLocales.vietnamese,
  );
}

enum _ExampleDestination { document, sheet }

final class _ExampleCopy {
  const _ExampleCopy({
    required this.appTitle,
    required this.languageAction,
    required this.documentTab,
    required this.sheetTab,
    required this.documentHeading,
    required this.documentBody,
    required this.checklist,
    required this.callout,
    required this.workbookTitle,
    required this.summarySheet,
    required this.monthHeader,
    required this.revenueHeader,
    required this.costHeader,
    required this.profitHeader,
    required this.totalLabel,
  });

  final String appTitle;
  final String languageAction;
  final String documentTab;
  final String sheetTab;
  final String documentHeading;
  final String documentBody;
  final String checklist;
  final String callout;
  final String workbookTitle;
  final String summarySheet;
  final String monthHeader;
  final String revenueHeader;
  final String costHeader;
  final String profitHeader;
  final String totalLabel;

  static const _ExampleCopy vietnamese = _ExampleCopy(
    appTitle: 'DisNote Flutter Web',
    languageAction: 'English',
    documentTab: 'Tài liệu',
    sheetTab: 'Bảng tính',
    documentHeading: 'Một tài liệu, mọi nền tảng',
    documentBody: 'Cùng một DisNoteDocument có thể được kiểm tra, lưu và hiển thị trên Node.js, React, Flutter và Go.',
    checklist: 'Renderer Flutter responsive trên Web, Android và iOS',
    callout: 'Dữ liệu dùng contract chung và không phụ thuộc editor.',
    workbookTitle: 'Tổng quan kinh doanh',
    summarySheet: 'Tổng hợp',
    monthHeader: 'Tháng',
    revenueHeader: 'Doanh thu',
    costHeader: 'Chi phí',
    profitHeader: 'Lợi nhuận',
    totalLabel: 'Tổng',
  );

  static const _ExampleCopy english = _ExampleCopy(
    appTitle: 'DisNote Flutter Web',
    languageAction: 'Tiếng Việt',
    documentTab: 'Document',
    sheetTab: 'Spreadsheet',
    documentHeading: 'One document, every platform',
    documentBody: 'The same DisNoteDocument can be validated, stored and rendered by Node.js, React, Flutter and Go.',
    checklist: 'Responsive Flutter renderer for Web, Android and iOS',
    callout: 'Data uses the shared contract and remains editor-independent.',
    workbookTitle: 'Business overview',
    summarySheet: 'Summary',
    monthHeader: 'Month',
    revenueHeader: 'Revenue',
    costHeader: 'Cost',
    profitHeader: 'Profit',
    totalLabel: 'Total',
  );

  static _ExampleCopy forLocale(String locale) =>
      locale == DisNoteLocales.vietnamese ? vietnamese : english;
}

DisNoteDocument _document(_ExampleCopy copy, String locale) => DisNoteDocument(
  id: _ExampleIds.document,
  blocks: <DisNoteBlock>[
    DisNoteBlock(
      id: _ExampleIds.heading,
      type: DisNoteBlockType.heading,
      version: 1,
      props: const <String, Object?>{'level': 1},
      content: <DisNoteInline>[DisNoteText(copy.documentHeading)],
    ),
    DisNoteBlock(
      id: _ExampleIds.paragraph,
      type: DisNoteBlockType.paragraph,
      version: 1,
      content: <DisNoteInline>[DisNoteText(copy.documentBody)],
    ),
    DisNoteBlock(
      id: _ExampleIds.checklist,
      type: DisNoteBlockType.checklistItem,
      version: 1,
      props: const <String, Object?>{'checked': true},
      content: <DisNoteInline>[DisNoteText(copy.checklist)],
    ),
    DisNoteBlock(
      id: _ExampleIds.callout,
      type: DisNoteBlockType.callout,
      version: 1,
      content: <DisNoteInline>[DisNoteText(copy.callout)],
    ),
  ],
  metadata: DisNoteMetadata(
    title: copy.appTitle,
    locale: locale,
    createdAt: _ExampleIds.timestamp,
    updatedAt: _ExampleIds.timestamp,
  ),
);

DisNoteWorkbook _workbook(_ExampleCopy copy, String locale) => DisNoteWorkbook(
  id: _ExampleIds.workbook,
  revision: 1,
  title: copy.workbookTitle,
  locale: locale,
  activeSheetId: _ExampleIds.summarySheet,
  sheets: <DisNoteWorksheet>[
    DisNoteWorksheet(
      id: _ExampleIds.summarySheet,
      name: copy.summarySheet,
      rowCount: 8,
      columnCount: 4,
      cells: <String, DisNoteSheetCell>{
        'A1': DisNoteSheetCell(value: copy.monthHeader),
        'B1': DisNoteSheetCell(value: copy.revenueHeader),
        'C1': DisNoteSheetCell(value: copy.costHeader),
        'D1': DisNoteSheetCell(value: copy.profitHeader),
        'A2': const DisNoteSheetCell(value: '01/2027'),
        'B2': const DisNoteSheetCell(value: 125000),
        'C2': const DisNoteSheetCell(value: 76000),
        'D2': const DisNoteSheetCell(value: 49000, formula: '=B2-C2'),
        'A3': const DisNoteSheetCell(value: '02/2027'),
        'B3': const DisNoteSheetCell(value: 142000),
        'C3': const DisNoteSheetCell(value: 81000),
        'D3': const DisNoteSheetCell(value: 61000, formula: '=B3-C3'),
        'A5': DisNoteSheetCell(value: copy.totalLabel),
        'B5': const DisNoteSheetCell(value: 267000, formula: '=SUM(B2:B3)'),
        'C5': const DisNoteSheetCell(value: 157000, formula: '=SUM(C2:C3)'),
        'D5': const DisNoteSheetCell(value: 110000, formula: '=SUM(D2:D3)'),
      },
    ),
  ],
  metadata: const <String, Object?>{
    'createdAt': _ExampleIds.timestamp,
    'updatedAt': _ExampleIds.timestamp,
  },
);

abstract final class _ExampleIds {
  static const String document = 'flutter-example';
  static const String heading = 'heading';
  static const String paragraph = 'paragraph';
  static const String checklist = 'checklist';
  static const String callout = 'callout';
  static const String workbook = 'flutter-workbook';
  static const String summarySheet = 'summary';
  static const String timestamp = '2026-12-03T00:00:00.000Z';
}
