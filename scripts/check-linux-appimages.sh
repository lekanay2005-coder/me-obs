#!/usr/bin/env bash
set -euo pipefail
shopt -s nullglob
release=apps/desktop/release
x64_images=("$release"/*-linux-x86_64.AppImage)
arm64_images=("$release"/*-linux-arm64.AppImage)
if (( ${#x64_images[@]} != 1 || ${#arm64_images[@]} != 1 )); then
  echo "Expected exactly one x64 and one ARM64 AppImage"; exit 1
fi
x64=${x64_images[0]}
arm64=${arm64_images[0]}
node - "$x64" "$arm64" <<'NODE'
const fs = require('node:fs');
for (const [file, machine] of [[process.argv[2], 62], [process.argv[3], 183]]) {
  const fd = fs.openSync(file, 'r');
  const header = Buffer.alloc(20);
  fs.readSync(fd, header); fs.closeSync(fd);
  if (header.toString('hex', 0, 4) !== '7f454c46' || header.readUInt16LE(18) !== machine) {
    throw new Error('Unexpected ELF architecture: ' + file);
  }
  console.log('PASS AppImage architecture:', file);
}
NODE
temp=$(mktemp -d "${TMPDIR:-/tmp}/lumacast-appimage.XXXXXX")
trap 'rm -rf "$temp"' EXIT
image=$(realpath "$x64")
cd "$temp"
"$image" --appimage-extract >/dev/null
test -x squashfs-root/lumacast-studio
test -s squashfs-root/resources/app.asar
test -s squashfs-root/resources/studio/index.html
test -s squashfs-root/com.lumacast.studio.desktop
echo "PASS x64 AppImage extraction and packaged resources"
