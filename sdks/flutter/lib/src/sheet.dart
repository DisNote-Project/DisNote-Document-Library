import 'dart:convert';

import 'api_client.dart';
import 'errors.dart';
import 'model.dart';

final class DisNoteSheetCell {
  const DisNoteSheetCell({this.value, this.formula, this.style, this.note});
  final Object? value;
  final String? formula;
  final JsonMap? style;
  final String? note;

  factory DisNoteSheetCell.fromJson(JsonMap value) => DisNoteSheetCell(
    value: value['value'],
    formula: value['formula'] as String?,
    style: value['style'] is Map<String, Object?>
        ? Map<String, Object?>.from(value['style']! as JsonMap)
        : null,
    note: value['note'] as String?,
  );

  JsonMap toJson() => <String, Object?>{
    'value': ?value,
    'formula': ?formula,
    'style': ?style,
    'note': ?note,
  };
}

final class DisNoteWorksheet {
  const DisNoteWorksheet({
    required this.id,
    required this.name,
    required this.rowCount,
    required this.columnCount,
    required this.cells,
    this.extra = const <String, Object?>{},
  });
  final String id;
  final String name;
  final int rowCount;
  final int columnCount;
  final Map<String, DisNoteSheetCell> cells;
  final JsonMap extra;

  factory DisNoteWorksheet.fromJson(JsonMap value) {
    final Object? rawCells = value['cells'];
    if (rawCells is! Map<String, Object?>) {
      throw const DisNoteFormatException('worksheet cells must be an object');
    }
    return DisNoteWorksheet(
      id: value['id'] as String? ?? '',
      name: value['name'] as String? ?? '',
      rowCount: value['rowCount'] as int? ?? 0,
      columnCount: value['columnCount'] as int? ?? 0,
      cells: rawCells.map(
        (String key, Object? cell) => MapEntry<String, DisNoteSheetCell>(
          key,
          DisNoteSheetCell.fromJson(_sheetMap(cell, 'cell')),
        ),
      ),
      extra: Map<String, Object?>.from(value)
        ..removeWhere(
          (String key, Object? _) => <String>{
            'id',
            'name',
            'rowCount',
            'columnCount',
            'cells',
          }.contains(key),
        ),
    );
  }

  JsonMap toJson() => <String, Object?>{
    ...extra,
    'id': id,
    'name': name,
    'rowCount': rowCount,
    'columnCount': columnCount,
    'cells': cells.map(
      (String key, DisNoteSheetCell cell) =>
          MapEntry<String, Object?>(key, cell.toJson()),
    ),
  };
}

final class DisNoteWorkbook {
  const DisNoteWorkbook({
    required this.id,
    required this.revision,
    required this.title,
    required this.locale,
    required this.activeSheetId,
    required this.sheets,
    required this.metadata,
    this.schemaVersion = 1,
    this.namedRanges = const <JsonMap>[],
  });
  final int schemaVersion;
  final String id;
  final int revision;
  final String title;
  final String locale;
  final String activeSheetId;
  final List<DisNoteWorksheet> sheets;
  final JsonMap metadata;
  final List<JsonMap> namedRanges;

  factory DisNoteWorkbook.fromJson(JsonMap value) {
    final Object? rawSheets = value['sheets'];
    final Object? rawMetadata = value['metadata'];
    final Object? rawNames = value['namedRanges'];
    if (rawSheets is! List<Object?> || rawMetadata is! Map<String, Object?>) {
      throw const DisNoteFormatException('workbook response is malformed');
    }
    final DisNoteWorkbook workbook = DisNoteWorkbook(
      schemaVersion: value['schemaVersion'] as int? ?? 0,
      id: value['id'] as String? ?? '',
      revision: value['revision'] as int? ?? 0,
      title: value['title'] as String? ?? '',
      locale: value['locale'] as String? ?? '',
      activeSheetId: value['activeSheetId'] as String? ?? '',
      sheets: rawSheets
          .map<DisNoteWorksheet>(
            (Object? sheet) =>
                DisNoteWorksheet.fromJson(_sheetMap(sheet, 'worksheet')),
          )
          .toList(growable: false),
      metadata: Map<String, Object?>.from(rawMetadata),
      namedRanges: rawNames is List<Object?>
          ? rawNames
                .map<JsonMap>((Object? item) => _sheetMap(item, 'named range'))
                .toList(growable: false)
          : const <JsonMap>[],
    );
    DisNoteSheetValidator.validate(workbook);
    return workbook;
  }

  JsonMap toJson() => <String, Object?>{
    'schemaVersion': schemaVersion,
    'id': id,
    'revision': revision,
    'title': title,
    'locale': locale,
    'activeSheetId': activeSheetId,
    'sheets': sheets
        .map<JsonMap>((DisNoteWorksheet sheet) => sheet.toJson())
        .toList(growable: false),
    'metadata': metadata,
    if (namedRanges.isNotEmpty) 'namedRanges': namedRanges,
  };
}

abstract final class DisNoteSheetValidator {
  static final RegExp _address = RegExp(r'^([A-Z]{1,3})([1-9][0-9]*)$');

  static void validate(DisNoteWorkbook workbook) {
    if (workbook.schemaVersion != 1 ||
        workbook.id.isEmpty ||
        workbook.title.isEmpty ||
        workbook.locale.isEmpty ||
        workbook.revision < 1 ||
        workbook.sheets.isEmpty ||
        workbook.sheets.length > 256) {
      throw const DisNoteFormatException('invalid workbook');
    }
    final Set<String> ids = <String>{};
    final Set<String> names = <String>{};
    var cells = 0;
    for (final DisNoteWorksheet sheet in workbook.sheets) {
      if (sheet.id.isEmpty ||
          sheet.name.isEmpty ||
          !ids.add(sheet.id) ||
          !names.add(sheet.name.toLowerCase()) ||
          sheet.rowCount < 1 ||
          sheet.rowCount > 1048576 ||
          sheet.columnCount < 1 ||
          sheet.columnCount > 16384) {
        throw const DisNoteFormatException('invalid worksheet');
      }
      cells += sheet.cells.length;
      if (cells > 1000000) {
        throw const DisNoteFormatException('workbook cell limit exceeded');
      }
      for (final MapEntry<String, DisNoteSheetCell> entry
          in sheet.cells.entries) {
        final (int row, int column)? position = _parseAddress(entry.key);
        final Object? scalar = entry.value.value;
        if (position == null ||
            position.$1 > sheet.rowCount ||
            position.$2 > sheet.columnCount ||
            (entry.value.formula != null &&
                (!entry.value.formula!.startsWith('=') ||
                    entry.value.formula!.length > 8192)) ||
            (scalar is num && !scalar.isFinite) ||
            (scalar != null &&
                scalar is! String &&
                scalar is! num &&
                scalar is! bool)) {
          throw DisNoteFormatException('invalid cell', path: entry.key);
        }
      }
    }
    if (!ids.contains(workbook.activeSheetId)) {
      throw const DisNoteFormatException('active worksheet not found');
    }
  }

  static (int, int)? _parseAddress(String value) {
    final RegExpMatch? match = _address.firstMatch(value);
    if (match == null) return null;
    var column = 0;
    for (final int character in match.group(1)!.codeUnits) {
      column = column * 26 + character - 64;
    }
    final int row = int.parse(match.group(2)!);
    return row <= 1048576 && column <= 16384 ? (row, column) : null;
  }
}

final class DisNoteSheetSaveResult {
  const DisNoteSheetSaveResult({
    required this.ok,
    this.workbook,
    this.reason,
    this.currentRevision,
    this.idempotent = false,
  });
  final bool ok;
  final DisNoteWorkbook? workbook;
  final String? reason;
  final int? currentRevision;
  final bool idempotent;

  factory DisNoteSheetSaveResult.fromJson(JsonMap value) =>
      DisNoteSheetSaveResult(
        ok: value['ok'] as bool? ?? false,
        workbook: value['workbook'] is Map<String, Object?>
            ? DisNoteWorkbook.fromJson(value['workbook']! as JsonMap)
            : null,
        reason: value['reason'] as String?,
        currentRevision: value['currentRevision'] as int?,
        idempotent: value['idempotent'] as bool? ?? false,
      );
}

final class DisNoteSheetClient {
  DisNoteSheetClient({
    required this.baseUri,
    required this.transport,
    this.headersProvider,
    this.prefix = '/api/workbooks/',
  });
  final Uri baseUri;
  final DisNoteHttpTransport transport;
  final DisNoteHeadersProvider? headersProvider;
  final String prefix;

  Future<DisNoteWorkbook?> read(String id) async {
    final DisNoteHttpResponse response = await _send(DisNoteHttpMethod.get, id);
    if (response.statusCode == 404) return null;
    return DisNoteWorkbook.fromJson(_sheetMap(_decode(response), 'workbook'));
  }

  Future<DisNoteSheetSaveResult> save({
    required DisNoteWorkbook workbook,
    required int expectedRevision,
    required String idempotencyKey,
  }) async {
    DisNoteSheetValidator.validate(workbook);
    if (expectedRevision < 1 ||
        idempotencyKey.isEmpty ||
        idempotencyKey.length > 200) {
      throw const DisNoteFormatException('invalid sheet save');
    }
    final DisNoteHttpResponse response = await _send(
      DisNoteHttpMethod.put,
      workbook.id,
      body: <String, Object?>{
        'workbook': workbook.toJson(),
        'expectedRevision': expectedRevision,
        'idempotencyKey': idempotencyKey,
      },
    );
    return DisNoteSheetSaveResult.fromJson(
      _sheetMap(_decode(response), 'save result'),
    );
  }

  Future<List<DisNoteWorkbook>> history(String id) async {
    final Object? value = _decode(
      await _send(DisNoteHttpMethod.get, '$id/history'),
    );
    if (value is! List<Object?>) {
      throw const DisNoteFormatException('sheet history must be an array');
    }
    return value
        .map<DisNoteWorkbook>(
          (Object? item) =>
              DisNoteWorkbook.fromJson(_sheetMap(item, 'history item')),
        )
        .toList(growable: false);
  }

  Future<DisNoteSheetSaveResult> restore({
    required String id,
    required int revision,
    required int expectedRevision,
    required String idempotencyKey,
  }) async {
    final DisNoteHttpResponse response = await _send(
      DisNoteHttpMethod.post,
      '$id/restore',
      body: <String, Object?>{
        'revision': revision,
        'expectedRevision': expectedRevision,
        'idempotencyKey': idempotencyKey,
      },
    );
    return DisNoteSheetSaveResult.fromJson(
      _sheetMap(_decode(response), 'restore result'),
    );
  }

  Future<DisNoteHttpResponse> _send(
    DisNoteHttpMethod method,
    String path, {
    JsonMap? body,
  }) async {
    final Map<String, String> headers = <String, String>{
      ...?await headersProvider?.call(),
      if (body != null) 'content-type': 'application/json',
    };
    final Uri uri = baseUri.resolve(
      '${prefix.startsWith('/') ? prefix.substring(1) : prefix}${path.split('/').map(Uri.encodeComponent).join('/')}',
    );
    final DisNoteHttpResponse response = await transport.send(
      DisNoteHttpRequest(
        method: method,
        uri: uri,
        headers: headers,
        body: body == null ? null : jsonEncode(body),
      ),
    );
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final Object? decoded = _tryDecode(response.body);
      final String code =
          decoded is Map<String, Object?> && decoded['error'] is String
          ? decoded['error']! as String
          : 'sheet-request-failed';
      throw DisNoteApiException(response.statusCode, code, code);
    }
    return response;
  }

  Object? _decode(DisNoteHttpResponse response) {
    try {
      return jsonDecode(response.body);
    } on FormatException catch (error) {
      throw DisNoteFormatException('invalid sheet response: ${error.message}');
    }
  }

  Object? _tryDecode(String value) {
    try {
      return jsonDecode(value);
    } on FormatException {
      return null;
    }
  }
}

JsonMap _sheetMap(Object? value, String label) {
  if (value is! Map<String, Object?>) {
    throw DisNoteFormatException('$label must be an object');
  }
  return value;
}
