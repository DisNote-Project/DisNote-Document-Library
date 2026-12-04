import 'dart:convert';

import 'package:disnote_flutter/disnote_flutter.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  test('AI client previews and confirms through the trusted host', () async {
    final _AiTransport transport = _AiTransport();
    final DisNoteAiClient client = DisNoteAiClient(
      baseUri: Uri.parse('https://api.disnote.app'),
      transport: transport,
      headersProvider: () async => <String, String>{
        'authorization': 'Bearer session',
      },
    );
    final DisNoteDocumentAiPreview preview = await client.previewDocument(
      document: _document('Before'),
      prompt: 'Rewrite clearly',
    );
    expect(preview.document.blocks.first.content.first, isA<DisNoteText>());
    expect(
      transport.requests.first.uri.path,
      '/api/content/ai/documents/doc-1/preview',
    );
    expect(transport.requests.first.headers['authorization'], 'Bearer session');
    final DisNoteDocument accepted = await client.confirmDocument(
      current: _document('Before'),
      preview: preview,
    );
    expect((accepted.blocks.first.content.first as DisNoteText).text, 'After');
  });

  test(
    'AI client surfaces a stale preview without exposing provider details',
    () async {
      final DisNoteAiClient client = DisNoteAiClient(
        baseUri: Uri.parse('https://api.disnote.app'),
        transport: _StaleTransport(),
      );
      await expectLater(
        client.confirmDocument(
          current: _document('Current'),
          preview: DisNoteDocumentAiPreview(
            baseChecksum: 'old',
            operations: const <JsonMap>[],
            diff: const <JsonMap>[],
            document: _document('Preview'),
          ),
        ),
        throwsA(
          isA<DisNoteApiException>().having(
            (DisNoteApiException error) => error.code,
            'code',
            'ai-preview-stale',
          ),
        ),
      );
    },
  );
}

final class _AiTransport implements DisNoteHttpTransport {
  final List<DisNoteHttpRequest> requests = <DisNoteHttpRequest>[];

  @override
  Future<DisNoteHttpResponse> send(DisNoteHttpRequest request) async {
    requests.add(request);
    if (request.uri.path.endsWith('/preview')) {
      return DisNoteHttpResponse(
        200,
        jsonEncode(<String, Object?>{
          'baseChecksum': 'checksum',
          'operations': <JsonMap>[
            <String, Object?>{'kind': 'update'},
          ],
          'diff': <JsonMap>[
            <String, Object?>{'change': 'changed'},
          ],
          'document': _document('After').toJson(),
        }),
      );
    }
    return DisNoteHttpResponse(200, jsonEncode(_document('After').toJson()));
  }
}

final class _StaleTransport implements DisNoteHttpTransport {
  @override
  Future<DisNoteHttpResponse> send(DisNoteHttpRequest request) async =>
      const DisNoteHttpResponse(409, '{"error":"ai-preview-stale"}');
}

DisNoteDocument _document(String value) => DisNoteDocument(
  id: 'doc-1',
  blocks: <DisNoteBlock>[
    DisNoteBlock(
      id: 'paragraph-1',
      type: 'paragraph',
      version: 1,
      content: <DisNoteInline>[DisNoteText(value)],
    ),
  ],
  metadata: const DisNoteMetadata(
    createdAt: '2026-12-04T00:00:00.000Z',
    updatedAt: '2026-12-04T00:00:00.000Z',
  ),
);
