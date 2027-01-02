import { mkdir, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';

function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const tag = Buffer.from(type);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, data])));
  return Buffer.concat([length, tag, data, crc]);
}

function icon(size, foreground = false) {
  const channels = foreground ? 4 : 3;
  const pixels = Buffer.alloc((size * channels + 1) * size);
  const heights = [.12, .24, .38, .53, .33, .20, .11];
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const nx = x / size, ny = y / size;
    const index = Math.round((nx - .2) / .1);
    const dx = nx - (.2 + index * .1);
    const half = (heights[index] ?? 0) / 2;
    const distance = Math.hypot(dx, Math.max(0, Math.abs(ny - .5) - half));
    const glow = Math.max(0, 1 - Math.hypot(nx - .72, ny - .25));
    const color = index >= 0 && index < heights.length && distance < .023
      ? [242, 178, 92] : [30 + 38 * glow, 19 + 23 * glow, 10 + 10 * glow];
    const offset = y * (size * channels + 1) + 1 + x * channels;
    for (let c = 0; c < 3; c++) pixels[offset + c] = Math.round(color[c]);
    if (foreground) pixels[offset + 3] = index >= 0 && index < heights.length && distance < .023 ? 255 : 0;
  }
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0); header.writeUInt32BE(size, 4);
  header[8] = 8; header[9] = foreground ? 6 : 2;
  return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]), chunk('IHDR', header), chunk('IDAT', deflateSync(pixels)), chunk('IEND', Buffer.alloc(0))]);
}

const dir = new URL('../public/icons/', import.meta.url);
await mkdir(dir, { recursive: true });
for (const size of [192, 512]) await writeFile(new URL(`studio-${size}.png`, dir), icon(size));

for (const [density, size, foregroundSize] of [
  ['mdpi', 48, 108], ['hdpi', 72, 162], ['xhdpi', 96, 216], ['xxhdpi', 144, 324], ['xxxhdpi', 192, 432],
]) {
  const android = new URL(`../../mobile/android/app/src/main/res/mipmap-${density}/`, import.meta.url);
  await mkdir(android, { recursive: true });
  await writeFile(new URL('ic_launcher.png', android), icon(size));
  await writeFile(new URL('ic_launcher_round.png', android), icon(size));
  await writeFile(new URL('ic_launcher_foreground.png', android), icon(foregroundSize, true));
}
