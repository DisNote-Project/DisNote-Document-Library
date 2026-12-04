import 'dart:convert';

import 'package:disnote_flutter/disnote_flutter.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

Map<String, Object?> fixture() => <String, Object?>{
  'schemaVersion': 1,
  'id': 'book',
  'revision': 1,
  'title': 'Budget',
  'locale': 'en',
  'activeSheetId': 'sheet',
  'metadata': <String, Object?>{
    'createdAt': '2026-12-03T00:00:00Z',
    'updatedAt': '2026-12-03T00:00:00Z',
  },
  'sheets': <Object?>[
    <String, Object?>{
      'id': 'sheet',
      'name': 'Sheet 1',
      'rowCount': 10,
      'columnCount': 10,
      'cells': <String, Object?>{
        'A1': <String, Object?>{'value': 10},
        'A2': <String, Object?>{'formula': '=A1*2'},
      },
    },
  ],
};

final class FakeTransport implements DisNoteHttpTransport {
  DisNoteHttpRequest? request;
  @override
  Future<DisNoteHttpResponse> send(DisNoteHttpRequest request) async {
    this.request = request;
    return DisNoteHttpResponse(
      200,
      jsonEncode(<String, Object?>{'ok': true, 'workbook': fixture()}),
    );
  }
}

void main() {
  test('sheet model validates and round-trips the shared JSON contract', () {
    final DisNoteWorkbook workbook = DisNoteWorkbook.fromJson(fixture());
    expect(workbook.sheets.single.cells['A2']?.formula, '=A1*2');
    expect(DisNoteWorkbook.fromJson(workbook.toJson()).id, 'book');
    final Map<String, Object?> invalid = fixture()
      ..['activeSheetId'] = 'missing';
    expect(
      () => DisNoteWorkbook.fromJson(invalid),
      throwsA(isA<DisNoteFormatException>()),
    );
  });

  test('sheet client sends CAS and idempotency values through the injected transport', () async {
    final FakeTransport transport = FakeTransport();
    final DisNoteSheetClient client = DisNoteSheetClient(
      baseUri: Uri.parse('https://api.example.test/'),
      transport: transport,
    );
    final DisNoteSheetSaveResult result = await client.save(
      workbook: DisNoteWorkbook.fromJson(fixture()),
      expectedRevision: 1,
      idempotencyKey: 'op-1',
    );
    expect(result.ok, isTrue);
    final Map<String, Object?> body =
        jsonDecode(transport.request!.body!) as Map<String, Object?>;
    expect(body['expectedRevision'], 1);
    expect(body['idempotencyKey'], 'op-1');
    expect(transport.request!.headers['content-type'], 'application/json');
  });

  testWidgets('workbook view renders a bounded localized grid', (
    WidgetTester tester,
  ) async {
    final DisNoteWorkbook workbook = DisNoteWorkbook.fromJson(fixture());
    await tester.pumpWidget(
      MaterialApp(
        home: Scaffold(
          body: DisNoteWorkbookView(
            workbook: workbook,
            theme: const DisNoteSheetViewTheme(
              maxVisibleRows: 3,
              maxVisibleColumns: 3,
            ),
          ),
        ),
      ),
    );

    expect(find.text('Budget'), findsOneWidget);
    expect(find.text('Sheet 1'), findsOneWidget);
    expect(find.text('10'), findsOneWidget);
    expect(find.text('=A1*2'), findsOneWidget);
    expect(find.text('D'), findsNothing);
  });
}
