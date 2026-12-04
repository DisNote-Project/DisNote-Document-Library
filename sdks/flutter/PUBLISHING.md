# Publishing disnote_flutter

Publication is independent from the npm workspaces. Run every command from
`sdks/flutter` with the stable Flutter version allowed by `pubspec.yaml`.

```bash
flutter pub get
dart format --output=none --set-exit-if-changed lib test example
flutter analyze
flutter test
flutter test --platform chrome test/web_compile_test.dart
dart pub publish --dry-run
```

Review `pubspec.yaml`, `CHANGELOG.md`, the archive inventory and public exports.
From the repository root, run the automated helper (which reads `version` directly
from `pubspec.yaml`, skips re-uploading if already live on pub.dev, and pushes
the matching git tag):

```bash
npm run release:flutter
```

Or for a manual release from `sdks/flutter`:

```bash
dart pub publish --force
git tag disnote_flutter-v0.2.0
git push origin disnote_flutter-v0.2.0
```

Never reuse a published version or tag. Do not store a long-lived pub token in
the repository. A successful dry-run is not proof that the package name,
publisher authorization or live publication will succeed.
