// Live caption logic: language list, caption queue, timing, manual correction and SRT/WebVTT export.
// Pure functions: no DOM, no recogniser, no audio. The studio wires recognisers to this queue.
//
// Language scope is deliberately limited to Yoruba and Nigerian Pidgin. More languages can be
// added to CAPTION_LANGUAGES without changing the queue, overlay or export code.

export type CaptionLanguageId = 'yo' | 'pcm';

export interface CaptionLanguageInfo {
  id: CaptionLanguageId;
  label: string;
  /** BCP-47 locale passed to browser speech recognition, or null when none is suitable. */
  speechLocale: string | null;
  /** Code for a Whisper-style local/remote provider; null when the model has no code for it. */
  providerCode: string | null;
  /** Honest note about engine support, shown in the user interface. */
  note: string;
}

export const CAPTION_LANGUAGES: Record<CaptionLanguageId, CaptionLanguageInfo> = {
  yo: {
    id: 'yo',
    label: 'Yoruba',
    speechLocale: 'yo-NG',
    providerCode: 'yo',
    note: 'Uses the yo-NG locale. Browser support for yo-NG is limited. Test with real speech before an event.',
  },
  pcm: {
    id: 'pcm',
    label: 'Nigerian Pidgin',
    speechLocale: 'en-NG',
    providerCode: null,
    note: 'Nigerian Pidgin has no separate browser locale. The browser engine uses en-NG and can miss Pidgin words. A provider with a Pidgin-capable model is recommended.',
  },
};

export const CAPTION_LANGUAGE_IDS: CaptionLanguageId[] = ['yo', 'pcm'];

export type CaptionMode = 'verbatim' | 'translate';
export type CaptionPosition = 'bottom' | 'top' | 'lower-third' | 'center';
export type CaptionAlign = 'left' | 'center' | 'right';

export interface CaptionStyle {
  /** Font size in pixels at a 1080p frame height. */
  fontSizePx: number;
  color: string;
  background: string;
  position: CaptionPosition;
  align: CaptionAlign;
  maxLines: number;
  showSpeaker: boolean;
  showConfidence: boolean;
}

export const DEFAULT_CAPTION_STYLE: CaptionStyle = {
  fontSizePx: 46,
  color: '#ffffff',
  background: 'rgba(6, 10, 18, 0.78)',
  position: 'bottom',
  align: 'center',
  maxLines: 3,
  showSpeaker: true,
  showConfidence: false,
};

export interface CaptionSegment {
  id: string;
  /** Milliseconds from the start of the caption session. */
  startMs: number;
  endMs: number;
  /** Text shown on screen (the translation in translate mode when a provider supplied one). */
  text: string;
  /** What was recognised before translation or manual edits. */
  sourceText: string;
  language: CaptionLanguageId;
  mode: CaptionMode;
  /** True once the recogniser marked the sentence as final, or the operator saved it. */
  final: boolean;
  /** True when the operator edited the text by hand. */
  edited: boolean;
  /** True when text is a translation of sourceText (translate mode with provider output). */
  translated: boolean;
  confidence: number | null;
  speaker: string | null;
  /** Last interim update time; used to close an unfinished caption after a pause. */
  lastUpdateMs: number;
}

export type RecognitionEvent =
  | { kind: 'interim'; text: string; atMs: number; confidence?: number | null; speaker?: string | null }
  | { kind: 'final'; text: string; atMs: number; confidence?: number | null; speaker?: string | null; translation?: string | null }
  | { kind: 'error'; message: string; fatal?: boolean }
  | { kind: 'end' };

export interface RecognitionOptions {
  language: CaptionLanguageId;
  mode: CaptionMode;
  /** Translation supplied by the provider (translate mode only). */
  translation?: string | null;
}

let segSeq = 0;

function clampConfidence(value: number | null | undefined): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return Math.min(1, value);
}

function cleanText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** Split long text into cues at sentence boundaries, then word boundaries. */
export function splitCaptionText(text: string, maxChars = 84): string[] {
  const clean = cleanText(text);
  if (!clean) return [];
  if (clean.length <= maxChars) return [clean];
  // First split at sentence ends.
  const sentences = clean.match(/[^.!?…]+[.!?…]*\s*/g)?.map((s) => s.trim()).filter(Boolean) ?? [clean];
  const cues: string[] = [];
  let current = '';
  const pushWords = (sentence: string, forceFlush: boolean) => {
    const words = sentence.split(' ');
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (test.length > maxChars && current && forceFlush) {
        cues.push(current);
        current = word;
      } else {
        current = test;
      }
    }
  };
  for (const sentence of sentences) {
    if (sentence.length > maxChars) {
      pushWords(sentence, true);
      if (current) {
        cues.push(current);
        current = '';
      }
      continue;
    }
    const test = current ? `${current} ${sentence}` : sentence;
    if (test.length > maxChars && current) {
      cues.push(current);
      current = sentence;
    } else {
      current = test;
    }
  }
  if (current) cues.push(current);
  return cues;
}

/**
 * Apply one recogniser event to the track. Returns a new track (never mutates the input).
 * - interim results replace or create the unfinished caption.
 * - final results close the unfinished caption (or create one when no interim came first).
 * - translate mode uses provider translation when present; otherwise it keeps the source text
 *   and marks `translated = false` so the operator can see that no translation happened.
 */
export function applyRecognitionEvent(
  track: CaptionSegment[],
  event: RecognitionEvent,
  opts: RecognitionOptions,
  maxChars = 84,
): CaptionSegment[] {
  if (event.kind !== 'interim' && event.kind !== 'final') return track;
  const atMs = Math.max(0, Math.round(event.atMs));
  const raw = cleanText(event.text);
  const provisional = event.kind === 'final' && typeof event.translation === 'string' ? cleanText(event.translation) : '';
  const translation = opts.mode === 'translate' && provisional ? provisional : null;

  const last = track[track.length - 1];
  const open = last && !last.final ? last : null;

  if (event.kind === 'interim') {
    if (!raw) return track;
    const text = translation ?? raw;
    if (open) {
      return track.map((seg) => (seg.id === open.id
        ? { ...seg, text, sourceText: raw, translated: translation !== null && translation !== raw, confidence: clampConfidence(event.confidence) ?? seg.confidence, speaker: event.speaker ?? seg.speaker, endMs: Math.max(seg.startMs, atMs), lastUpdateMs: atMs }
        : seg));
    }
    const seg: CaptionSegment = {
      id: `cap_${++segSeq}`,
      startMs: atMs,
      endMs: atMs,
      text,
      sourceText: raw,
      language: opts.language,
      mode: opts.mode,
      final: false,
      edited: false,
      translated: translation !== null && translation !== raw,
      confidence: clampConfidence(event.confidence),
      speaker: event.speaker ?? null,
      lastUpdateMs: atMs,
    };
    return [...track, seg];
  }

  // final event
  const text = translation ?? raw;
  const startMs = open ? open.startMs : last ? Math.max(last.endMs, 0) : Math.max(0, atMs - 2000);
  const endMs = Math.max(startMs, atMs);
  const language = open?.language ?? opts.language;
  const speaker = event.speaker ?? open?.speaker ?? null;
  const confidence = clampConfidence(event.confidence) ?? open?.confidence ?? null;
  const base = track.filter((seg) => seg.id !== open?.id);

  if (!text) {
    // Empty final closes the interim without adding a caption.
    return base;
  }

  // Split very long sentences into readable cues spread over the segment time.
  const baseSource = translation !== null ? raw : text;
  const parts = text.length > maxChars * 2.5 ? splitCaptionText(text, maxChars) : [text];
  const sourceParts = parts.length > 1 ? splitCaptionText(baseSource, maxChars) : [baseSource];
  const span = Math.max(1, endMs - startMs);
  const added: CaptionSegment[] = parts.map((part, i) => ({
    id: i === 0 && open && parts.length === 1 ? open.id : `cap_${++segSeq}`,
    startMs: startMs + Math.round((span * i) / parts.length),
    endMs: startMs + Math.round((span * (i + 1)) / parts.length),
    text: part,
    sourceText: sourceParts[Math.min(i, sourceParts.length - 1)] ?? baseSource,
    language,
    mode: opts.mode,
    final: true,
    edited: false,
    translated: translation !== null && translation !== raw,
    confidence,
    speaker,
    lastUpdateMs: atMs,
  }));
  // Keep segment ids unique when an open caption is split into several parts.
  if (added.length > 1) added[0].id = `cap_${++segSeq}`;
  return [...base, ...added];
}

/**
 * Close unfinished captions that received no update for `pauseMs` (a pause or sentence boundary).
 * Returns a new track. Empty unfinished captions are dropped.
 */
export function closeStaleInterims(track: CaptionSegment[], nowMs: number, pauseMs = 1500): CaptionSegment[] {
  let changed = false;
  const out: CaptionSegment[] = [];
  for (const seg of track) {
    if (!seg.final && nowMs - seg.lastUpdateMs >= pauseMs) {
      changed = true;
      if (!cleanText(seg.text)) continue;
      out.push({ ...seg, final: true, endMs: Math.max(seg.startMs, seg.lastUpdateMs) });
    } else {
      out.push(seg);
    }
  }
  return changed ? out : track;
}

/** Manual correction by the operator. Saving text marks the caption as final and edited. */
export function correctSegment(track: CaptionSegment[], id: string, text: string): CaptionSegment[] {
  const clean = cleanText(text);
  if (!clean) return removeSegment(track, id);
  return track.map((seg) => (seg.id === id ? { ...seg, text: clean, edited: true, final: true, endMs: Math.max(seg.endMs, seg.startMs + 500) } : seg));
}

export function removeSegment(track: CaptionSegment[], id: string): CaptionSegment[] {
  return track.filter((seg) => seg.id !== id);
}

export function clearTrack(): CaptionSegment[] {
  return [];
}

/**
 * Caption to show at `nowMs`. The newest caption that has started is shown; a finished caption
 * stays for `holdMs` so viewers can read it, then it clears.
 */
export function activeCaption(track: CaptionSegment[], nowMs: number, holdMs = 6000): CaptionSegment | null {
  for (let i = track.length - 1; i >= 0; i--) {
    const seg = track[i];
    if (seg.startMs > nowMs) continue;
    if (!cleanText(seg.text)) continue;
    if (seg.final && nowMs > seg.endMs + holdMs) return null;
    return seg;
  }
  return null;
}

/** Display text for one caption (adds the speaker label when enabled). */
export function captionDisplayText(seg: CaptionSegment, style: Pick<CaptionStyle, 'showSpeaker'>): string {
  if (style.showSpeaker && seg.speaker) return `${seg.speaker}: ${seg.text}`;
  return seg.text;
}

function pad(n: number, width = 2): string {
  return String(n).padStart(width, '0');
}

/** Format milliseconds as HH:MM:SS,mmm (SRT) or HH:MM:SS.mmm (WebVTT). */
export function formatTimestamp(ms: number, sep: ',' | '.' = ','): string {
  const total = Math.max(0, Math.round(ms));
  const h = Math.floor(total / 3600000);
  const m = Math.floor((total % 3600000) / 60000);
  const s = Math.floor((total % 60000) / 1000);
  const milli = total % 1000;
  return `${pad(h)}:${pad(m)}:${pad(s)}${sep}${pad(milli, 3)}`;
}

export interface ExportOptions {
  /** Include unfinished (interim) captions. Default false: only final captions are exported. */
  includeInterim?: boolean;
}

function exportable(track: CaptionSegment[], opts: ExportOptions): CaptionSegment[] {
  return track
    .filter((seg) => cleanText(seg.text) && (opts.includeInterim || seg.final))
    .slice()
    .sort((a, b) => a.startMs - b.startMs);
}

/** SubRip (.srt) export. */
export function formatSrt(track: CaptionSegment[], opts: ExportOptions = {}): string {
  const cues = exportable(track, opts);
  return cues
    .map((seg, i) => {
      const end = Math.max(seg.endMs, seg.startMs + 1);
      return `${i + 1}\n${formatTimestamp(seg.startMs, ',')} --> ${formatTimestamp(end, ',')}\n${seg.text.replace(/\r/g, '')}\n`;
    })
    .join('\n');
}

/** WebVTT (.vtt) export. */
export function formatVtt(track: CaptionSegment[], opts: ExportOptions = {}): string {
  const cues = exportable(track, opts);
  const body = cues
    .map((seg) => {
      const end = Math.max(seg.endMs, seg.startMs + 1);
      return `${formatTimestamp(seg.startMs, '.')} --> ${formatTimestamp(end, '.')}\n${seg.text.replace(/\r/g, '')}\n`;
    })
    .join('\n');
  return `WEBVTT\n\n${body}`;
}
