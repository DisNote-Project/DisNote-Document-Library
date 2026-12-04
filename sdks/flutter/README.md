# DisNote Flutter SDK

The disnote_flutter package provides typed DisNote document and workbook models,
validators, responsive document and spreadsheet views, secure editor bridge,
NestJS HTTP clients and an autosave document session. It supports Web, Android
and iOS. Document editing uses a separately hosted React editor through an iframe
or WebView.

Current source requires Flutter >=3.50.0 and Dart >=3.13.0 <4.0.0 and uses
material_ui. Version declarations do not confirm registry publication.

## Installation

After publication, run flutter pub add disnote_flutter. During local development,
use a path dependency pointing to DisNote-Document-Library/sdks/flutter.
Import package:disnote_flutter/disnote_flutter.dart.

## Complete documentation

[Frontend Flutter integration and publishing guide](https://github.com/DisNote-Project/DisNote-Document-Library/blob/main/docs/FLUTTER.md)
covers installation, parsing, native rendering, React bridge deployment,
Web/Android/iOS setup, NestJS authentication, autosave, conflict handling,
lifecycle, testing and pub.dev releases.

[Architecture](https://github.com/DisNote-Project/DisNote-Document-Library/blob/main/docs/ARCHITECTURE.md)
explains the shared contract and platform boundaries.

DisNoteDocumentView renders canonical documents. DisNoteDocumentEditor needs a
trusted editor URL and onDocumentChanged callback. NestJS remains the authority
for access, validation and persistence. Review session conflict semantics before
calling retry or load on unsaved work.

`DisNoteWorkbookView` renders a bounded, responsive projection of the shared
workbook contract. `DisNoteSheetClient` keeps authentication, CAS revisions and
idempotency transport-injected so the host remains responsible for policy and
persistence.

`DisNoteAiClient` calls an authenticated backend host for document/workbook
preview and confirmation. Provider secrets remain server-side; the Flutter app
reviews canonical output and persists accepted changes through the normal CAS
clients. See the complete guide for the Node host and Flutter snippets.

## Web demo

The example contains bilingual Document and Spreadsheet destinations:

```bash
cd sdks/flutter/example
flutter pub get
flutter build web --release --no-web-resources-cdn
flutter run -d chrome --no-web-resources-cdn
```

From the repository root, `npm run build:flutter:web` creates the production
assets and `npm run verify:flutter:web:runtime` loads those assets in headless
Chromium without a localhost server. The no-CDN build keeps CanvasKit and other
runtime resources inside the artifact.

Apache-2.0. See LICENSE and CHANGELOG.md.
