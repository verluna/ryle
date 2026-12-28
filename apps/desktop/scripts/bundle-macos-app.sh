#!/usr/bin/env bash
set -euo pipefail

DESKTOP_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
REPO_ROOT="$(cd "${DESKTOP_DIR}/../.." && pwd)"
OUT_DIR="${DESKTOP_DIR}/dist-macos"
APP_DIR="${OUT_DIR}/Ryle.app"
APP_VERSION="$(node -p "require('${DESKTOP_DIR}/package.json').version")"

echo "[1/4] Building frontend dist (v${APP_VERSION})..."
(cd "${DESKTOP_DIR}" && npm run build)

echo "[2/4] Compiling stripped release Tauri binary (embedded dist)..."
touch "${DESKTOP_DIR}/src-tauri/src/lib.rs"
(cd "${DESKTOP_DIR}/src-tauri" && cargo build --release --locked --features custom-protocol)

BIN_PATH="${DESKTOP_DIR}/src-tauri/target/release/ryle-desktop"
if [[ ! -f "${BIN_PATH}" ]]; then
  echo "ERROR: release binary missing at ${BIN_PATH}" >&2
  exit 1
fi

echo "[3/4] Assembling Ryle.app bundle..."
rm -rf "${APP_DIR}"
mkdir -p \
  "${APP_DIR}/Contents/MacOS" \
  "${APP_DIR}/Contents/Resources/ryle-bundle/src/ryle" \
  "${APP_DIR}/Contents/Resources/ryle-bundle/configs"

cp "${BIN_PATH}" "${APP_DIR}/Contents/MacOS/ryle-desktop"
chmod +x "${APP_DIR}/Contents/MacOS/ryle-desktop"

# Bundle stdlib Python daemon + configs (excluding __pycache__)
cp "${REPO_ROOT}"/src/ryle/*.py "${APP_DIR}/Contents/Resources/ryle-bundle/src/ryle/"
cp "${REPO_ROOT}"/configs/*.json "${APP_DIR}/Contents/Resources/ryle-bundle/configs/"

# Generate native macOS .icns icon from icons/icon.png using built-in sips + iconutil
ICON_SRC="${DESKTOP_DIR}/src-tauri/icons/icon.png"
if [[ -f "${ICON_SRC}" ]] && command -v sips >/dev/null 2>&1 && command -v iconutil >/dev/null 2>&1; then
  ICONSET_TMP="$(mktemp -d)/AppIcon.iconset"
  mkdir -p "${ICONSET_TMP}"
  for sz in 16 32 64 128 256 512; do
    sips -z "${sz}" "${sz}" "${ICON_SRC}" --out "${ICONSET_TMP}/icon_${sz}x${sz}.png" >/dev/null 2>&1
    sz2=$((sz * 2))
    sips -z "${sz2}" "${sz2}" "${ICON_SRC}" --out "${ICONSET_TMP}/icon_${sz}x${sz}@2x.png" >/dev/null 2>&1
  done
  iconutil -c icns "${ICONSET_TMP}" -o "${APP_DIR}/Contents/Resources/AppIcon.icns"
  rm -rf "$(dirname "${ICONSET_TMP}")"
fi

cat > "${APP_DIR}/Contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleDisplayName</key>
  <string>Ryle</string>
  <key>CFBundleExecutable</key>
  <string>ryle-desktop</string>
  <key>CFBundleIconFile</key>
  <string>AppIcon</string>
  <key>CFBundleIdentifier</key>
  <string>de.verluna.ryle</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Ryle</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>${APP_VERSION}</string>
  <key>CFBundleVersion</key>
  <string>${APP_VERSION}</string>
  <key>LSMinimumSystemVersion</key>
  <string>13.0</string>
  <key>NSHighResolutionCapable</key>
  <true/>
</dict>
</plist>
PLIST

BUILT_VER="$(plutil -extract CFBundleShortVersionString raw "${APP_DIR}/Contents/Info.plist")"
if [[ "${BUILT_VER}" != "${APP_VERSION}" ]]; then
  echo "ERROR: Info.plist version mismatch (${BUILT_VER} != ${APP_VERSION})" >&2
  exit 1
fi

echo "[4/4] Ad-hoc signing Ryle.app for local macOS launch..."
codesign --force --deep --sign - "${APP_DIR}"

echo "Built: ${APP_DIR}"
du -sh "${APP_DIR}"
