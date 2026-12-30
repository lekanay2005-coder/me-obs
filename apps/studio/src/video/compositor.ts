// Canvas compositor for the program and preview outputs. Draws scenes and transitions.

import type { MediaRegistry } from './media';
import type { Scene, Source, TransitionType } from './scenes';
import { clamp } from '../lib/format';

export interface ProgramState {
  sceneId: string;
  transition: {
    fromSceneId: string;
    type: TransitionType;
    startedAtMs: number;
    durationMs: number;
  } | null;
}

function drawContained(
  ctx: CanvasRenderingContext2D,
  media: CanvasImageSource,
  vw: number,
  vh: number,
  x: number,
  y: number,
  w: number,
  h: number,
  fit: 'cover' | 'contain',
): void {
  if (vw <= 0 || vh <= 0) return;
  const scale = fit === 'cover' ? Math.max(w / vw, h / vh) : Math.min(w / vw, h / vh);
  const sw = w / scale;
  const sh = h / scale;
  const sx = (vw - sw) / 2;
  const sy = (vh - sh) / 2;
  ctx.drawImage(media, sx, sy, sw, sh, x, y, w, h);
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let line = words[0];
    for (let i = 1; i < words.length; i++) {
      const test = `${line} ${words[i]}`;
      if (ctx.measureText(test).width <= maxWidth) line = test;
      else {
        lines.push(line);
        line = words[i];
      }
    }
    lines.push(line);
  }
  return lines;
}

function drawText(
  ctx: CanvasRenderingContext2D,
  src: Source,
  h: number,
  x: number,
  y: number,
  dw: number,
  dh: number,
): void {
  const t = src.text;
  if (!t || !t.text.trim()) return;
  const scale = h / 1080;
  const fontPx = Math.max(10, t.fontSize * scale);
  const lineHeight = fontPx * 1.22;
  const pad = fontPx * 0.45;
  ctx.font = `${t.bold ? '700' : '400'} ${fontPx}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textBaseline = 'middle';
  const lines = wrapText(ctx, t.text, Math.max(20, dw - pad * 2));
  const textH = lines.length * lineHeight;
  if (t.background && t.background !== 'transparent') {
    ctx.fillStyle = t.background;
    const boxH = Math.min(dh, textH + pad * 2);
    const boxY = y + (dh - boxH) / 2;
    ctx.fillRect(x, boxY, dw, boxH);
  }
  ctx.fillStyle = t.color;
  ctx.textAlign = t.align;
  const tx = t.align === 'left' ? x + pad : t.align === 'right' ? x + dw - pad : x + dw / 2;
  const firstY = y + dh / 2 - (lines.length - 1) * lineHeight * 0.5;
  lines.forEach((line, i) => ctx.fillText(line, tx, firstY + i * lineHeight));
}

function drawSource(ctx: CanvasRenderingContext2D, w: number, h: number, src: Source, registry: MediaRegistry): void {
  const x = src.x * w;
  const y = src.y * h;
  const dw = src.w * w;
  const dh = src.h * h;
  const entry = registry.get(src.id);

  if (src.type === 'text') {
    drawText(ctx, src, h, x, y, dw, dh);
    return;
  }
  if (src.type === 'browser') {
    ctx.fillStyle = '#121a28';
    ctx.fillRect(x, y, dw, dh);
    ctx.strokeStyle = '#2d3c55';
    ctx.lineWidth = Math.max(1, h / 540);
    ctx.strokeRect(x, y, dw, dh);
    ctx.fillStyle = '#9fb2cc';
    const px = Math.max(12, h / 40);
    ctx.font = `500 ${px}px system-ui, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Browser source (not captured in this build)', x + dw / 2, y + dh / 2 - px);
    ctx.font = `400 ${px * 0.8}px system-ui, sans-serif`;
    ctx.fillText((src.url ?? '').slice(0, 80), x + dw / 2, y + dh / 2 + px);
    return;
  }
  if (src.type === 'image') {
    const img = entry?.image;
    if (img && img.complete && img.naturalWidth > 0) {
      drawContained(ctx, img, img.naturalWidth, img.naturalHeight, x, y, dw, dh, src.fit);
      return;
    }
    drawPlaceholder(ctx, x, y, dw, dh, h, `${src.name} (image not loaded)`);
    return;
  }
  // camera, screen, video
  const video = entry?.video;
  if (video && video.readyState >= 2 && video.videoWidth > 0) {
    drawContained(ctx, video, video.videoWidth, video.videoHeight, x, y, dw, dh, src.fit);
    return;
  }
  drawPlaceholder(ctx, x, y, dw, dh, h, `${src.name} (no signal)`);
}

function drawPlaceholder(ctx: CanvasRenderingContext2D, x: number, y: number, dw: number, dh: number, h: number, label: string): void {
  ctx.fillStyle = '#0e1522';
  ctx.fillRect(x, y, dw, dh);
  ctx.strokeStyle = '#2a3850';
  ctx.lineWidth = Math.max(1, h / 540);
  ctx.strokeRect(x, y, dw, dh);
  ctx.fillStyle = '#7d90ab';
  const px = Math.max(12, h / 42);
  ctx.font = `500 ${px}px system-ui, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(label, x + dw / 2, y + dh / 2);
}

/** Draw one complete scene into a 2D context of size w x h. */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  scene: Scene | undefined,
  registry: MediaRegistry,
): void {
  ctx.save();
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#05080e';
  ctx.fillRect(0, 0, w, h);
  if (scene) {
    for (const src of scene.sources) {
      if (!src.visible) continue;
      ctx.save();
      ctx.globalAlpha = clamp(src.opacity, 0, 1);
      drawSource(ctx, w, h, src, registry);
      ctx.restore();
    }
  }
  ctx.restore();
}

/** Draw the program output, applying the active transition (cut or crossfade). */
export function drawProgramFrame(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  program: ProgramState,
  scenes: Scene[],
  registry: MediaRegistry,
  nowMs: number,
): void {
  const current = scenes.find((s) => s.id === program.sceneId);
  const tr = program.transition;
  if (!tr || tr.type === 'cut' || tr.durationMs <= 0) {
    drawScene(ctx, w, h, current, registry);
    return;
  }
  const t = clamp((nowMs - tr.startedAtMs) / tr.durationMs, 0, 1);
  if (t >= 1) {
    drawScene(ctx, w, h, current, registry);
    return;
  }
  const previous = scenes.find((s) => s.id === tr.fromSceneId);
  drawScene(ctx, w, h, previous, registry);
  ctx.save();
  ctx.globalAlpha = t;
  drawScene(ctx, w, h, current, registry);
  ctx.restore();
}
