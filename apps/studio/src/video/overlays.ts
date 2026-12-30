// Overlay drawing for live captions and Bible scripture on the preview and program canvases.

import { activeCaption, captionDisplayText, type CaptionSegment, type CaptionStyle } from '@lumacast/captions';
import type { ScripturePassage } from '@lumacast/bible';
import { clamp } from '../lib/format';

export type ScriptureTemplate = 'lower-third' | 'full-screen';

export interface ScriptureStyle {
  /** Font size in pixels at a 1080p frame height. */
  fontSizePx: number;
  color: string;
  background: string;
  accent: string;
  align: 'left' | 'center';
  showHeading: boolean;
  showNumbers: boolean;
  showTranslation: boolean;
  fadeMs: number;
}

export const DEFAULT_SCRIPTURE_STYLE: ScriptureStyle = {
  fontSizePx: 58,
  color: '#ffffff',
  background: 'rgba(6, 10, 18, 0.86)',
  accent: '#f5c451',
  align: 'left',
  showHeading: true,
  showNumbers: true,
  showTranslation: true,
  fadeMs: 450,
};

export interface LiveScripture {
  passage: ScripturePassage;
  comparePassage: ScripturePassage | null;
  template: ScriptureTemplate;
  /** performance.now() when the overlay started fading in. */
  startedAtMs: number;
  /** performance.now() when fade-out started; null while visible. */
  fadeOutAtMs: number | null;
}

export interface OverlayDrawSpec {
  scripture: LiveScripture | null;
  scriptureStyle: ScriptureStyle;
  nowMs: number;
  captionsEnabled: boolean;
  captions: CaptionSegment[];
  captionStyle: CaptionStyle;
  captionNowMs: number;
}

const SANS = 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif';

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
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

function truncateLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const lines = wrapLines(ctx, text, maxWidth);
  if (lines.length <= maxLines) return lines;
  const kept = lines.slice(0, maxLines);
  let last = kept[maxLines - 1];
  while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) last = last.slice(0, -1);
  kept[maxLines - 1] = `${last.trimEnd()}…`;
  return kept;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

/** Draw the live scripture overlay with fade-in and optional fade-out. */
export function drawScripture(ctx: CanvasRenderingContext2D, w: number, h: number, live: LiveScripture, style: ScriptureStyle, nowMs: number): void {
  const fade = Math.max(1, style.fadeMs);
  let alpha = clamp((nowMs - live.startedAtMs) / fade, 0, 1);
  if (live.fadeOutAtMs !== null) alpha = Math.min(alpha, clamp(1 - (nowMs - live.fadeOutAtMs) / fade, 0, 1));
  if (alpha <= 0) return;

  const scale = h / 1080;
  const p = live.passage;
  const heading = style.showHeading ? p.reference : '';
  const translationLabel = style.showTranslation ? p.translationName : '';
  const compare = live.comparePassage;

  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.textBaseline = 'top';

  if (live.template === 'full-screen') {
    const fontPx = Math.max(12, style.fontSizePx * scale * 1.15);
    const headPx = Math.max(10, fontPx * 0.62);
    const pad = fontPx * 0.9;
    const marginX = w * 0.1;
    const contentW = w - marginX * 2;
    ctx.fillStyle = style.background;
    ctx.fillRect(0, 0, w, h);

    ctx.font = `600 ${headPx}px ${SANS}`;
    const headH = heading ? headPx * 1.5 : 0;
    const labelH = translationLabel ? headPx * 1.15 : 0;

    // Measure total height first to center the block.
    const blocks: { lines: string[]; fontPx: number; color: string; weight: number; gap: number }[] = [];
    ctx.font = `${style.align === 'center' ? 600 : 500} ${fontPx}px ${SANS}`;
    for (const v of p.verses) {
      const text = `${style.showNumbers ? `${v.verse}. ` : ''}${v.text}`;
      blocks.push({ lines: wrapLines(ctx, text, contentW), fontPx, color: style.color, weight: style.align === 'center' ? 600 : 500, gap: fontPx * 0.35 });
      const other = compare?.verses.find((cv) => cv.verse === v.verse);
      if (compare && other) {
        ctx.font = `400 ${fontPx * 0.72}px ${SANS}`;
        blocks.push({ lines: wrapLines(ctx, `${compare.translationName}: ${other.text}`, contentW), fontPx: fontPx * 0.72, color: style.accent, weight: 400, gap: fontPx * 0.5 });
      }
    }
    const lineH = (fp: number) => fp * 1.28;
    const totalH = headH + labelH + blocks.reduce((sum, b) => sum + b.lines.length * lineH(b.fontPx) + b.gap, 0);
    let y = Math.max(pad * 0.4, (h - totalH) / 2);
    const align = style.align;
    ctx.textAlign = align === 'center' ? 'center' : 'left';
    const tx = align === 'center' ? w / 2 : marginX;

    if (heading) {
      ctx.fillStyle = style.accent;
      ctx.font = `700 ${headPx}px ${SANS}`;
      ctx.fillText(heading, tx, y);
      y += headH;
    }
    if (translationLabel) {
      ctx.fillStyle = 'rgba(255,255,255,0.62)';
      ctx.font = `500 ${headPx * 0.78}px ${SANS}`;
      ctx.fillText(translationLabel, tx, y);
      y += labelH;
    }
    for (const b of blocks) {
      ctx.fillStyle = b.color;
      ctx.font = `${b.weight} ${b.fontPx}px ${SANS}`;
      for (const line of b.lines) {
        ctx.fillText(line, tx, y);
        y += lineH(b.fontPx);
      }
      y += b.gap;
    }
    ctx.restore();
    return;
  }

  // Lower-third: box near the bottom with an accent bar, wrapped verse text and optional comparison.
  const fontPx = Math.max(10, style.fontSizePx * scale * 0.85);
  const headPx = Math.max(9, fontPx * 0.56);
  const pad = fontPx * 0.7;
  const x = w * 0.05;
  const boxW = w * 0.9;
  const contentW = boxW - pad * 2 - fontPx * 0.4;
  ctx.font = `500 ${fontPx}px ${SANS}`;
  const lines: { text: string; size: number; color: string; weight: number }[] = [];
  for (const v of p.verses) {
    const text = `${style.showNumbers ? `${v.verse}. ` : ''}${v.text}`;
    for (const line of wrapLines(ctx, text, contentW)) lines.push({ text: line, size: fontPx, color: style.color, weight: 500 });
    const other = compare?.verses.find((cv) => cv.verse === v.verse);
    if (compare && other) {
      ctx.font = `400 ${fontPx * 0.74}px ${SANS}`;
      for (const line of wrapLines(ctx, `${compare.translationName}: ${other.text}`, contentW)) lines.push({ text: line, size: fontPx * 0.74, color: style.accent, weight: 400 });
      ctx.font = `500 ${fontPx}px ${SANS}`;
    }
  }
  const maxBoxH = h * 0.46;
  const headH = heading || translationLabel ? headPx * 1.55 : 0;
  let linesH = lines.reduce((sum, l) => sum + l.size * 1.28, 0);
  const boxH = Math.min(maxBoxH, pad * 2 + headH + linesH);
  const boxY = h - h * 0.08 - boxH;

  ctx.fillStyle = style.background;
  roundRect(ctx, x, boxY, boxW, boxH, fontPx * 0.25);
  ctx.fill();
  ctx.fillStyle = style.accent;
  ctx.fillRect(x, boxY, Math.max(3, w * 0.006), boxH);

  ctx.save();
  roundRect(ctx, x, boxY, boxW, boxH, fontPx * 0.25);
  ctx.clip();
  let y = boxY + pad;
  const tx = x + pad + fontPx * 0.4;
  ctx.textAlign = 'left';
  if (heading || translationLabel) {
    ctx.fillStyle = style.accent;
    ctx.font = `700 ${headPx}px ${SANS}`;
    const label = [heading, translationLabel].filter(Boolean).join('  ·  ');
    ctx.fillText(label, tx, y);
    y += headH;
  }
  for (const l of lines) {
    if (y > boxY + boxH - pad) break;
    ctx.fillStyle = l.color;
    ctx.font = `${l.weight} ${l.size}px ${SANS}`;
    ctx.fillText(l.text, tx, y);
    y += l.size * 1.28;
  }
  ctx.restore();
  ctx.restore();
}

/** Draw one caption cue on top of the frame. */
export function drawCaption(ctx: CanvasRenderingContext2D, w: number, h: number, seg: CaptionSegment, style: CaptionStyle, nowMs: number): void {
  const scale = h / 1080;
  const fontPx = Math.max(10, style.fontSizePx * scale);
  const pad = fontPx * 0.5;
  const maxW = w * 0.88;
  const text = captionDisplayText(seg, style);
  ctx.save();
  ctx.font = `600 ${fontPx}px ${SANS}`;
  ctx.textBaseline = 'top';
  ctx.textAlign = style.align;
  const lines = truncateLines(ctx, text, maxW - pad * 2, Math.max(1, style.maxLines));
  const lineH = fontPx * 1.26;
  const boxH = lines.length * lineH + pad * 2;
  const boxW = maxW;
  let boxY: number;
  switch (style.position) {
    case 'top':
      boxY = h * 0.045;
      break;
    case 'center':
      boxY = (h - boxH) / 2;
      break;
    case 'lower-third':
      boxY = Math.max(h * 0.045, h * 0.7 - boxH);
      break;
    default:
      boxY = h - h * 0.045 - boxH;
  }
  const boxX = (w - boxW) / 2;
  if (style.background && style.background !== 'transparent') {
    ctx.fillStyle = style.background;
    roundRect(ctx, boxX, boxY, boxW, boxH, fontPx * 0.25);
    ctx.fill();
  }
  ctx.fillStyle = style.color;
  const tx = style.align === 'left' ? boxX + pad : style.align === 'right' ? boxX + boxW - pad : w / 2;
  lines.forEach((line, i) => ctx.fillText(line, tx, boxY + pad + i * lineH));
  if (style.showConfidence && seg.confidence !== null) {
    const label = `confidence ${Math.round(seg.confidence * 100)}%${seg.edited ? ' · edited' : ''}${seg.mode === 'translate' && !seg.translated ? ' · not translated' : ''}`;
    const small = Math.max(9, fontPx * 0.42);
    ctx.font = `500 ${small}px ${SANS}`;
    ctx.textAlign = 'right';
    ctx.fillStyle = 'rgba(255,255,255,0.72)';
    ctx.fillText(label, boxX + boxW - pad, Math.max(2, boxY - small * 1.4));
  }
  ctx.restore();
  // nowMs is reserved for future timed cue animations; the active cue is chosen by activeCaption().
  void nowMs;
}

/** Draw all overlays in order: scripture first, captions on top. */
export function drawOverlays(ctx: CanvasRenderingContext2D, w: number, h: number, spec: OverlayDrawSpec): void {
  if (spec.scripture) drawScripture(ctx, w, h, spec.scripture, spec.scriptureStyle, spec.nowMs);
  if (spec.captionsEnabled) {
    const seg = activeCaption(spec.captions, spec.captionNowMs);
    if (seg) drawCaption(ctx, w, h, seg, spec.captionStyle, spec.captionNowMs);
  }
}

export { activeCaption };
