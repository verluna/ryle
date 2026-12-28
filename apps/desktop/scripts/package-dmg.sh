#!/usr/bin/env bash
set -euo pipefail

# Build a clean macOS drag-to-Applications DMG for Ryle.app (RYL-R1 / RYL-R3).
# Optional notarization: export APPLE_SIGN_IDENTITY and NOTARY_PROFILE to sign & notarize.

SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
APP_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
VERSION="$(node -p "require('$APP_DIR/package.json').version")"
APP_BUNDLE="$APP_DIR/dist-macos/Ryle.app"
DMG_OUT="$APP_DIR/dist-macos/Ryle-${VERSION}.dmg"

if [ ! -d "$APP_BUNDLE" ]; then
  echo "Building Ryle.app first..."
  (cd "$APP_DIR" && npm run bundle:macos)
fi

if [ -n "${APPLE_SIGN_IDENTITY:-}" ]; then
  echo "Signing Ryle.app with Developer ID: $APPLE_SIGN_IDENTITY"
  codesign --force --deep --options runtime --timestamp --sign "$APPLE_SIGN_IDENTITY" "$APP_BUNDLE"
fi

codesign --verify --deep --strict "$APP_BUNDLE"

STAGE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ryle-dmg.XXXXXX")"
trap 'rm -rf "$STAGE_DIR"' EXIT

cp -R "$APP_BUNDLE" "$STAGE_DIR/Ryle.app"
ln -s /Applications "$STAGE_DIR/Applications"

rm -f "$DMG_OUT"
hdiutil create \
  -volname "Ryle ${VERSION}" \
  -srcfolder "$STAGE_DIR" \
  -ov \
  -format UDZO \
  "$DMG_OUT" >/dev/null

if [ -n "${APPLE_SIGN_IDENTITY:-}" ] && [ -n "${NOTARY_PROFILE:-}" ]; then
  echo "Submitting DMG for Apple notarization..."
  xcrun notarytool submit "$DMG_OUT" --keychain-profile "$NOTARY_PROFILE" --wait
  xcrun stapler staple "$DMG_OUT"
fi

echo "Packaged: $DMG_OUT"
du -sh "$DMG_OUT"
