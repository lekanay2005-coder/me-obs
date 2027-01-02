#!/usr/bin/env bash
set -euo pipefail
shopt -s nullglob
images=(apps/desktop/release/*.dmg)
if (( ${#images[@]} == 0 )); then echo "No DMG files found"; exit 1; fi
mount_dir=$(mktemp -d "${TMPDIR:-/tmp}/lumacast-dmg.XXXXXX")
cleanup() {
  hdiutil detach "$mount_dir" >/dev/null 2>&1 || true
  rmdir "$mount_dir" 2>/dev/null || true
}
trap cleanup EXIT
for image in "${images[@]}"; do
  hdiutil attach "$image" -readonly -nobrowse -mountpoint "$mount_dir" >/dev/null
  apps=("$mount_dir"/*.app)
  if (( ${#apps[@]} != 1 )); then echo "Expected one app in $image"; exit 1; fi
  app=${apps[0]}
  plutil -lint "$app/Contents/Info.plist"
  test -x "$app/Contents/MacOS/LumaCast Studio"
  test -s "$app/Contents/Resources/app.asar"
  test -s "$app/Contents/Resources/studio/index.html"
  echo "PASS DMG contents: $image"
  hdiutil detach "$mount_dir" >/dev/null
done
