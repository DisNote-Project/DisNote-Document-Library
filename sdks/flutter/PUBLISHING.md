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
For a first manual release, sign in with the pub.dev owner account and run:

```bash
dart pub publish
```

For the configured OIDC workflow, authorize the GitHub repository and `pub.dev`
environment in pub.dev, then push a tag matching the manifest exactly:

```bash
git tag disnote_flutter-v0.2.0
git push origin disnote_flutter-v0.2.0
```

Never reuse a published version or tag. Do not store a long-lived pub token in
the repository. A successful dry-run is not proof that the package name,
publisher authorization or live publication will succeed.
