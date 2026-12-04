import 'dart:convert';

import 'api_client.dart';
import 'errors.dart';
import 'model.dart';
import 'sheet.dart';
import 'validation.dart';

final class DisNoteDocumentAiPreview {
  const DisNoteDocumentAiPreview({
    required this.baseChecksum,
    required this.operations,
    required this.diff,
    required this.document,
  });

  final String baseChecksum;
  final List<JsonMap> operations;
  final List<JsonMap> diff;
  final DisNoteDocument document;

  factory DisNoteDocumentAiPreview.fromJson(JsonMap value) {
    final Object? rawOperations = value['operations'];
    final Object? rawDiff = value['diff'];
    final Object? rawDocument = value['document'];
    if (value['baseChecksum'] is! String ||
        rawOperations is! List<Object?> ||
        rawDiff is! List<Object?> ||
        rawDocument is! Map<String, Object?>) {
      throw const DisNoteFormatException('invalid document AI preview');
    }
    final DisNoteDocument document = DisNoteDocument.fromJson(rawDocument);
    if (!DisNoteValidator.validate(document).isValid) {
      throw const DisNoteFormatException('invalid AI preview document');
    }
    return DisNoteDocumentAiPreview(
      baseChecksum: value['baseChecksum']! as String,
      operations: rawOperations
          .map<JsonMap>((Object? item) => _aiMap(item, 'AI operation'))
          .toList(growable: false),
      diff: rawDiff
          .map<JsonMap>((Object? item) => _aiMap(item, 'AI diff'))
          .toList(growable: false),
      document: document,
    );
  }

  JsonMap toJson() => <String, Object?>{
    'baseChecksum': baseChecksum,
    'operations': operations,
    'diff': diff,
    'document': document.toJson(),
  };
}

final class DisNoteWorkbookAiPreview {
  const DisNoteWorkbookAiPreview({
    required this.workbookId,
    required this.baseRevision,
    required this.commands,
    required this.workbook,
  });

  final String workbookId;
  final int baseRevision;
  final List<JsonMap> commands;
  final DisNoteWorkbook workbook;

  factory DisNoteWorkbookAiPreview.fromJson(JsonMap value) {
    final Object? rawCommands = value['commands'];
    final Object? rawWorkbook = value['workbook'];
    if (value['workbookId'] is! String ||
        value['baseRevision'] is! int ||
        rawCommands is! List<Object?> ||
        rawWorkbook is! Map<String, Object?>) {
      throw const DisNoteFormatException('invalid workbook AI preview');
    }
    return DisNoteWorkbookAiPreview(
      workbookId: value['workbookId']! as String,
      baseRevision: value['baseRevision']! as int,
      commands: rawCommands
          .map<JsonMap>((Object? item) => _aiMap(item, 'AI command'))
          .toList(growable: false),
      workbook: DisNoteWorkbook.fromJson(rawWorkbook),
    );
  }

  JsonMap toJson() => <String, Object?>{
    'workbookId': workbookId,
    'baseRevision': baseRevision,
    'commands': commands,
    'workbook': workbook.toJson(),
  };
}

/// Calls a trusted DisNote host. Provider credentials must never be supplied to
/// this client or embedded in Flutter Web, Android or iOS artifacts.
final class DisNoteAiClient {
  DisNoteAiClient({
    required Uri baseUri,
    required this.transport,
    this.headersProvider,
    this.documentPrefix = '/api/content/ai/documents/',
    this.workbookPrefix = '/api/content/ai/workbooks/',
    this.maxResponseBytes = 8 * 1024 * 1024,
  }) : baseUri = _aiBaseUri(baseUri);

  final Uri baseUri;
  final DisNoteHttpTransport transport;
  final DisNoteHeadersProvider? headersProvider;
  final String documentPrefix;
  final String workbookPrefix;
  final int maxResponseBytes;

  Future<DisNoteDocumentAiPreview> previewDocument({
    required DisNoteDocument document,
    required String prompt,
    List<DisNoteDocument> context = const <DisNoteDocument>[],
  }) async {
    _validatePrompt(prompt);
    if (!DisNoteValidator.validate(document).isValid ||
        context.length > 20 ||
        context.any(
          (DisNoteDocument item) => !DisNoteValidator.validate(item).isValid,
        )) {
      throw const DisNoteFormatException('invalid document AI input');
    }
    return DisNoteDocumentAiPreview.fromJson(
      await _post(documentPrefix, document.id, 'preview', <String, Object?>{
        'document': document.toJson(),
        'prompt': prompt,
        if (context.isNotEmpty)
          'context': context
              .map<JsonMap>((DisNoteDocument item) => item.toJson())
              .toList(growable: false),
      }),
    );
  }

  Future<DisNoteDocument> confirmDocument({
    required DisNoteDocument current,
    required DisNoteDocumentAiPreview preview,
  }) async {
    final JsonMap value = await _post(
      documentPrefix,
      current.id,
      'confirm',
      <String, Object?>{
        'current': current.toJson(),
        'preview': preview.toJson(),
      },
    );
    final DisNoteDocument document = DisNoteDocument.fromJson(value);
    if (!DisNoteValidator.validate(document).isValid) {
      throw const DisNoteFormatException('invalid confirmed AI document');
    }
    return document;
  }

  Future<DisNoteWorkbookAiPreview> previewWorkbook({
    required DisNoteWorkbook workbook,
    required String prompt,
  }) async {
    _validatePrompt(prompt);
    DisNoteSheetValidator.validate(workbook);
    return DisNoteWorkbookAiPreview.fromJson(
      await _post(workbookPrefix, workbook.id, 'preview', <String, Object?>{
        'workbook': workbook.toJson(),
        'prompt': prompt,
      }),
    );
  }

  Future<DisNoteWorkbook> confirmWorkbook({
    required DisNoteWorkbook current,
    required DisNoteWorkbookAiPreview preview,
  }) async => DisNoteWorkbook.fromJson(
    await _post(workbookPrefix, current.id, 'confirm', <String, Object?>{
      'current': current.toJson(),
      'preview': preview.toJson(),
    }),
  );

  Future<JsonMap> _post(
    String prefix,
    String id,
    String action,
    JsonMap body,
  ) async {
    if (!_aiIdentifier.hasMatch(id)) {
      throw ArgumentError.value(id, 'id', 'must be a valid DisNote identifier');
    }
    final String normalizedPrefix = prefix.startsWith('/')
        ? prefix.substring(1)
        : prefix;
    final DisNoteHttpResponse response = await transport.send(
      DisNoteHttpRequest(
        method: DisNoteHttpMethod.post,
        uri: baseUri.resolve(
          '$normalizedPrefix${Uri.encodeComponent(id)}/$action',
        ),
        headers: <String, String>{
          ...?await headersProvider?.call(),
          'accept': 'application/json',
          'content-type': 'application/json',
        },
        body: jsonEncode(body),
      ),
    );
    if (utf8.encode(response.body).length > maxResponseBytes) {
      throw const DisNoteFormatException('AI response exceeds size limit');
    }
    final Object? decoded;
    try {
      decoded = response.body.isEmpty ? null : jsonDecode(response.body);
    } on FormatException {
      throw const DisNoteFormatException('AI response is not valid JSON');
    }
    if (response.statusCode < 200 || response.statusCode >= 300) {
      final JsonMap error = decoded is Map<String, Object?>
          ? decoded
          : const <String, Object?>{};
      final String code = error['error'] is String
          ? error['error']! as String
          : 'ai-request-failed';
      throw DisNoteApiException(response.statusCode, code, code);
    }
    return _aiMap(decoded, 'AI response');
  }
}

final RegExp _aiIdentifier = RegExp(r'^[a-zA-Z0-9_-]{1,160}$');

void _validatePrompt(String value) {
  if (value.trim().isEmpty || value.length > 10000) {
    throw ArgumentError.value(
      value,
      'prompt',
      'must contain 1 to 10000 characters',
    );
  }
}

Uri _aiBaseUri(Uri value) {
  if (!value.hasScheme || (value.scheme != 'https' && value.scheme != 'http')) {
    throw ArgumentError.value(
      value,
      'baseUri',
      'must be an absolute HTTP(S) URI',
    );
  }
  return value.replace(
    path: value.path.endsWith('/') ? value.path : '${value.path}/',
  );
}

JsonMap _aiMap(Object? value, String label) {
  if (value is! Map<Object?, Object?>) {
    throw DisNoteFormatException('$label must be an object');
  }
  return value.map<String, Object?>((Object? key, Object? item) {
    if (key is! String) {
      throw DisNoteFormatException('$label has a non-string key');
    }
    return MapEntry<String, Object?>(key, item);
  });
}
