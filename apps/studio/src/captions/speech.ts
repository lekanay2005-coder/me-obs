// Speech recogniser adapters for live captions.
//
// 1. BrowserSpeechRecognizer - uses the Web Speech API built into some browsers. No audio leaves
//    the device through this code, but Chrome/Edge may use a cloud speech service internally.
// 2. HttpRecognizer - records short audio chunks from the microphone and POSTs each complete
//    chunk to an operator-supplied local or remote transcription endpoint. The contract is in
//    README.md. Nothing is sent until the operator starts listening.
// 3. SimulatedRecognizer - a clearly labelled demo transcript that does not use the microphone.
//
// None of these classes runs on the audio render thread. They only call the caption queue callbacks.

import { CAPTION_LANGUAGES, type CaptionLanguageId, type CaptionMode, type RecognitionEvent } from '@lumacast/captions';

export interface RecognizerCallbacks {
  onEvent: (event: RecognitionEvent) => void;
  onStatus: (status: string) => void;
  onError: (message: string, fatal: boolean) => void;
}

export type CaptionSourceId = 'browser' | 'http' | 'simulated';

export interface RecognizerOptions {
  language: CaptionLanguageId;
  mode: CaptionMode;
  /** Endpoint for the HTTP recogniser (local or remote). */
  httpUrl?: string;
  /** Bearer token for the HTTP recogniser. Kept in memory only and never logged. */
  httpToken?: string;
  /** Audio chunk length for the HTTP recogniser, in milliseconds. */
  chunkMs?: number;
}

export interface CaptionRecognizer {
  readonly kind: CaptionSourceId;
  start(): Promise<void>;
  stop(): void;
}

// ---------------------------------------------------------------- Web Speech API (minimal types)

interface SpeechAlternativeLike {
  transcript: string;
  confidence: number;
}
interface SpeechResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechAlternativeLike;
}
interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: { length: number; [index: number]: SpeechResultLike };
}
interface SpeechRecognitionErrorLike {
  error: string;
  message?: string;
}
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: SpeechRecognitionErrorLike) => void) | null;
  onend: (() => void) | null;
  onstart: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function speechCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: SpeechRecognitionCtor; webkitSpeechRecognition?: SpeechRecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export function browserSpeechSupported(): boolean {
  return speechCtor() !== null;
}

const SPEECH_ERRORS: Record<string, string> = {
  'not-allowed': 'Microphone permission for speech recognition was denied. Allow the microphone in the browser and try again.',
  'service-not-allowed': 'The browser refused to use its speech recognition service.',
  'language-not-supported': 'This browser speech engine does not support the selected language. Use the HTTP recogniser with a suitable model, or correct the captions by hand.',
  'audio-capture': 'No microphone was found for speech recognition.',
  'no-speech': 'No speech was detected yet. Keep speaking or check the input device.',
  network: 'The browser speech service could not be reached. Check the internet connection, or use a local/HTTP recognizer.',
  aborted: 'Speech recognition stopped.',
};

export class BrowserSpeechRecognizer implements CaptionRecognizer {
  readonly kind = 'browser' as const;
  private rec: SpeechRecognitionLike | null = null;
  private stopped = false;
  private fatal = false;
  private sessionStartMs = 0;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private opts: RecognizerOptions;
  private cb: RecognizerCallbacks;

  constructor(opts: RecognizerOptions, cb: RecognizerCallbacks) {
    this.opts = opts;
    this.cb = cb;
  }

  async start(): Promise<void> {
    const Ctor = speechCtor();
    if (!Ctor) {
      throw new Error('This browser has no built-in speech recognition. Use a Chromium-based browser, the HTTP recognizer, or the simulated transcript.');
    }
    const lang = CAPTION_LANGUAGES[this.opts.language];
    if (!lang.speechLocale) throw new Error(`No browser speech locale is defined for ${lang.label}.`);
    this.stopped = false;
    this.fatal = false;
    this.sessionStartMs = performance.now();
    this.rec = new Ctor();
    this.attach();
    try {
      this.rec.start();
    } catch (err) {
      this.cb.onError(err instanceof Error ? err.message : String(err), true);
      throw err;
    }
    this.cb.onStatus(`Listening with the browser speech engine (${lang.speechLocale}). ${lang.note}`);
    if (this.opts.mode === 'translate') {
      this.cb.onStatus(`Listening (${lang.speechLocale}). The browser engine cannot translate: captions stay verbatim and are marked "not translated".`);
    }
  }

  private attach(): void {
    const rec = this.rec;
    if (!rec) return;
    const lang = CAPTION_LANGUAGES[this.opts.language];
    rec.lang = lang.speechLocale ?? 'en-NG';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onstart = () => {
      /* status is set in start() and after each automatic restart */
    };
    rec.onresult = (e) => {
      const atMs = performance.now() - this.sessionStartMs;
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i];
        const alt = result[0];
        const text = alt?.transcript ?? '';
        if (!text.trim()) continue;
        this.cb.onEvent({
          kind: result.isFinal ? 'final' : 'interim',
          text,
          atMs,
          confidence: result.isFinal ? alt?.confidence ?? null : null,
        });
      }
    };
    rec.onerror = (e) => {
      const message = SPEECH_ERRORS[e.error] ?? `Speech recognition error: ${e.error}.`;
      const fatal = e.error === 'not-allowed' || e.error === 'service-not-allowed' || e.error === 'language-not-supported' || e.error === 'audio-capture';
      if (fatal) this.fatal = true;
      this.cb.onError(message, fatal);
    };
    rec.onend = () => {
      if (this.stopped || this.fatal) {
        this.cb.onEvent({ kind: 'end' });
        return;
      }
      // Continuous recognition sessions end on silence in many browsers. Restart after a short pause.
      this.restartTimer = setTimeout(() => {
        if (this.stopped || this.fatal || !this.rec) return;
        try {
          this.rec.start();
        } catch (err) {
          this.cb.onError(err instanceof Error ? err.message : String(err), true);
        }
      }, 300);
    };
  }

  stop(): void {
    this.stopped = true;
    if (this.restartTimer) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }
    try {
      this.rec?.abort();
    } catch {
      /* already stopped */
    }
    this.rec = null;
    this.cb.onEvent({ kind: 'end' });
  }
}

// ---------------------------------------------------------------- HTTP endpoint recogniser

interface HttpChunkResponse {
  text?: unknown;
  final?: unknown;
  confidence?: unknown;
  translation?: unknown;
  speaker?: unknown;
}

function pickMime(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  const options = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
  return options.find((m) => MediaRecorder.isTypeSupported(m)) ?? '';
}

export class HttpRecognizer implements CaptionRecognizer {
  readonly kind = 'http' as const;
  private opts: RecognizerOptions;
  private cb: RecognizerCallbacks;
  private stopped = false;
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunkTimer: ReturnType<typeof setTimeout> | null = null;
  private sessionStartMs = 0;
  private mime = '';
  private chain: Promise<void> = Promise.resolve();
  private requests: AbortController | null = null;

  constructor(opts: RecognizerOptions, cb: RecognizerCallbacks) {
    this.opts = opts;
    this.cb = cb;
  }

  async start(): Promise<void> {
    const url = (this.opts.httpUrl ?? '').trim();
    if (!/^https?:\/\//i.test(url)) {
      throw new Error('Enter an http:// or https:// URL for the transcription endpoint.');
    }
    if (typeof MediaRecorder === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      throw new Error('This browser cannot record microphone audio for the HTTP recognizer.');
    }
    const mime = pickMime();
    if (!mime) throw new Error('This browser has no supported audio recording format for the HTTP recognizer.');
    this.mime = mime;
    this.stopped = false;
    this.requests = new AbortController();
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
    });
    if (this.stopped) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    this.stream = stream;
    this.sessionStartMs = performance.now();
    const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(url);
    this.cb.onStatus(`Listening over HTTP → ${isLocal ? 'local' : 'remote'} endpoint (${Math.round((this.opts.chunkMs ?? 3000) / 100) / 10} s chunks). Audio is sent to that endpoint only.`);
    if (this.opts.mode === 'translate') {
      this.cb.onStatus('Translate mode: the endpoint receives X-Lumacast-Mode: translate and should return a "translation" field. Without it, captions stay verbatim and are marked "not translated".');
    }
    this.startChunk();
  }

  private startChunk(): void {
    if (this.stopped || !this.stream) return;
    try {
      const rec = new MediaRecorder(this.stream, { mimeType: this.mime });
      this.recorder = rec;
      const chunks: BlobPart[] = [];
      rec.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) chunks.push(e.data);
      };
      rec.onerror = () => {
        if (!this.stopped) this.cb.onError('Audio recording for captions failed. Check the microphone.', false);
      };
      rec.onstop = () => {
        const atMs = performance.now() - this.sessionStartMs;
        const blob = new Blob(chunks, { type: this.mime });
        if (blob.size > 0) {
          this.chain = this.chain.then(() => this.sendChunk(blob, atMs)).catch(() => undefined);
        }
        if (!this.stopped) this.startChunk();
        else this.cb.onEvent({ kind: 'end' });
      };
      rec.start();
      this.chunkTimer = setTimeout(() => {
        this.chunkTimer = null;
        if (rec.state !== 'inactive') rec.stop();
      }, this.opts.chunkMs ?? 3000);
    } catch (err) {
      this.cb.onError(err instanceof Error ? err.message : String(err), true);
      this.stop();
    }
  }

  private async sendChunk(blob: Blob, atMs: number): Promise<void> {
    if (this.stopped) return;
    const url = (this.opts.httpUrl ?? '').trim();
    const headers: Record<string, string> = {
      'Content-Type': blob.type || this.mime,
      'X-Lumacast-Language': this.opts.language,
      'X-Lumacast-Mode': this.opts.mode,
    };
    if (this.opts.httpToken) headers.Authorization = `Bearer ${this.opts.httpToken}`;
    let res: Response;
    try {
      res = await fetch(url, { method: 'POST', headers, body: blob, signal: this.requests?.signal });
    } catch {
      if (this.stopped) return;
      this.cb.onError('The transcription endpoint could not be reached. Captions wait for the next chunk.', false);
      return;
    }
    if (!res.ok) {
      // Never include the token or endpoint credentials in the error message.
      this.cb.onError(`The transcription endpoint returned HTTP ${res.status}.`, false);
      return;
    }
    let data: HttpChunkResponse;
    try {
      data = (await res.json()) as HttpChunkResponse;
    } catch {
      this.cb.onError('The transcription endpoint did not return JSON with a "text" field.', false);
      return;
    }
    if (this.stopped) return;
    const text = typeof data.text === 'string' ? data.text.trim() : '';
    if (!text) return;
    const confidence = typeof data.confidence === 'number' ? data.confidence : null;
    const translation = typeof data.translation === 'string' && data.translation.trim() ? data.translation.trim() : null;
    const speaker = typeof data.speaker === 'string' && data.speaker.trim() ? data.speaker.trim() : null;
    const final = data.final !== false;
    this.cb.onEvent(
      final
        ? { kind: 'final', text, atMs, confidence, translation, speaker }
        : { kind: 'interim', text, atMs, confidence, speaker },
    );
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.requests?.abort();
    this.requests = null;
    if (this.chunkTimer) {
      clearTimeout(this.chunkTimer);
      this.chunkTimer = null;
    }
    try {
      if (this.recorder && this.recorder.state !== 'inactive') this.recorder.stop();
      else this.cb.onEvent({ kind: 'end' });
    } catch {
      this.cb.onEvent({ kind: 'end' });
    }
    if (this.stream) {
      for (const t of this.stream.getTracks()) t.stop();
      this.stream = null;
    }
  }
}

// ---------------------------------------------------------------- simulated transcript (demo)

const DEMO_LINES: Record<CaptionLanguageId, string[]> = {
  yo: [
    'Ẹ káàbọ̀ sí ìjọsìn yín lónìí.',
    'Ẹ jẹ́ kí a gbọ́ ọ̀rọ̀ Ọlọ́run pẹ̀lú ọkàn mímọ́.',
    'Olúwa ni olùṣọ́ mi, n kò ní fẹ́ ẹ̀rù.',
  ],
  pcm: [
    'How you dey, welcome to the Sunday service today.',
    'Make we listen to the word of God with open heart.',
    'The Lord is my shepherd, I no go fear.',
  ],
};

/** Scripted transcript for trying the caption overlay, export and corrections without a microphone. */
export class SimulatedRecognizer implements CaptionRecognizer {
  readonly kind = 'simulated' as const;
  private opts: RecognizerOptions;
  private cb: RecognizerCallbacks;
  private stopped = false;
  private sessionStartMs = 0;
  private timers: ReturnType<typeof setTimeout>[] = [];

  constructor(opts: RecognizerOptions, cb: RecognizerCallbacks) {
    this.opts = opts;
    this.cb = cb;
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.sessionStartMs = performance.now();
    const lines = DEMO_LINES[this.opts.language];
    this.cb.onStatus(`SIMULATED transcript (${CAPTION_LANGUAGES[this.opts.language].label}). No microphone is used and no speech is recognised.`);
    if (this.opts.mode === 'translate') {
      this.cb.onStatus('SIMULATED transcript: translation is not simulated. Choose an HTTP recogniser that returns a translation to use translate mode.');
    }
    const schedule = (ms: number, fn: () => void) => {
      const t = setTimeout(() => {
        this.timers = this.timers.filter((x) => x !== t);
        if (!this.stopped) fn();
      }, ms);
      this.timers.push(t);
    };
    const runLine = (index: number, delay: number) => {
      const line = lines[index % lines.length];
      const t0 = delay;
      const words = line.split(' ');
      const p1 = words.slice(0, Math.max(1, Math.ceil(words.length / 3))).join(' ');
      const p2 = words.slice(0, Math.max(2, Math.ceil((words.length * 2) / 3))).join(' ');
      schedule(t0 + 350, () => this.cb.onEvent({ kind: 'interim', text: p1, atMs: performance.now() - this.sessionStartMs, confidence: null, speaker: 'Demo speaker' }));
      schedule(t0 + 900, () => this.cb.onEvent({ kind: 'interim', text: p2, atMs: performance.now() - this.sessionStartMs, confidence: null, speaker: 'Demo speaker' }));
      schedule(t0 + 1500, () => this.cb.onEvent({ kind: 'final', text: line, atMs: performance.now() - this.sessionStartMs, confidence: 0.9, speaker: 'Demo speaker' }));
      schedule(t0 + 4600, () => runLine(index + 1, 0));
    };
    runLine(0, 200);
  }

  stop(): void {
    this.stopped = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers = [];
    this.cb.onEvent({ kind: 'end' });
  }
}

export function createRecognizer(source: CaptionSourceId, opts: RecognizerOptions, cb: RecognizerCallbacks): CaptionRecognizer {
  if (source === 'browser') return new BrowserSpeechRecognizer(opts, cb);
  if (source === 'http') return new HttpRecognizer(opts, cb);
  return new SimulatedRecognizer(opts, cb);
}
