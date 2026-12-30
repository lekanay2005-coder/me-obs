// MediaRecorder wrapper shared by audio, video and podcast recorders.

export interface RecorderUpdate {
  bytes: number;
  elapsedSec: number;
}

export interface RecordingResult {
  blob: Blob;
  mime: string;
  durationSec: number;
  size: number;
}

export const AUDIO_MIME_CANDIDATES = ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus', 'audio/mp4'];
export const VIDEO_MIME_CANDIDATES = ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4'];

/** Pick the first supported MIME type. `isSupported` is injectable for tests. */
export function pickMime(
  candidates: string[],
  isSupported: (type: string) => boolean = (t) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(t),
): string | null {
  for (const c of candidates) {
    try {
      if (isSupported(c)) return c;
    } catch {
      /* keep trying */
    }
  }
  return null;
}

/** File extension for a recording MIME type. */
export function extensionForMime(mime: string): string {
  if (mime.includes('webm')) return 'webm';
  if (mime.includes('ogg')) return 'ogg';
  if (mime.includes('mp4')) return 'm4a';
  if (mime.includes('wav')) return 'wav';
  return 'bin';
}

export class ClipRecorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private startedAt = 0;
  private mime = '';
  private timer: ReturnType<typeof setInterval> | null = null;
  private bytes = 0;
  private onUpdate?: (u: RecorderUpdate) => void;
  private onError?: (message: string) => void;
  private stopPromise: Promise<RecordingResult> | null = null;
  private resolveStop: ((r: RecordingResult) => void) | null = null;
  private fatal: string | null = null;

  get recording(): boolean {
    return this.recorder !== null && this.recorder.state !== 'inactive';
  }

  get error(): string | null {
    return this.fatal;
  }

  start(stream: MediaStream, candidates: string[], opts: { onUpdate?: (u: RecorderUpdate) => void; onError?: (message: string) => void; timesliceMs?: number } = {}): string {
    if (typeof MediaRecorder === 'undefined') throw new Error('MediaRecorder is not available in this browser.');
    const mime = pickMime(candidates);
    if (!mime) throw new Error('This browser supports none of the recording formats: ' + candidates.join(', '));
    this.chunks = [];
    this.bytes = 0;
    this.fatal = null;
    this.mime = mime;
    this.onUpdate = opts.onUpdate;
    this.onError = opts.onError;
    this.startedAt = performance.now();
    let rec: MediaRecorder;
    try {
      rec = new MediaRecorder(stream, { mimeType: mime });
    } catch {
      rec = new MediaRecorder(stream);
      this.mime = rec.mimeType || mime;
    }
    this.recorder = rec;
    rec.ondataavailable = (e) => {
      if (e.data && e.data.size > 0) {
        this.chunks.push(e.data);
        this.bytes += e.data.size;
        this.onUpdate?.({ bytes: this.bytes, elapsedSec: (performance.now() - this.startedAt) / 1000 });
      }
    };
    rec.onerror = (e) => {
      const err = (e as unknown as { error?: { message?: string } }).error;
      this.fatal = err?.message || 'Recording stopped because of a recorder error.';
      this.onError?.(this.fatal);
    };
    rec.onstop = () => {
      const durationSec = (performance.now() - this.startedAt) / 1000;
      const blob = new Blob(this.chunks, { type: this.mime });
      this.chunks = [];
      this.recorder = null;
      this.stopTimer();
      this.resolveStop?.({ blob, mime: this.mime, durationSec, size: blob.size });
      this.resolveStop = null;
    };
    rec.start(opts.timesliceMs ?? 1000);
    this.timer = setInterval(() => {
      if (this.recording) {
        this.onUpdate?.({ bytes: this.bytes, elapsedSec: (performance.now() - this.startedAt) / 1000 });
      }
    }, 1000);
    return this.mime;
  }

  private stopTimer(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  stop(): Promise<RecordingResult> {
    if (!this.recorder || this.recorder.state === 'inactive') {
      return Promise.reject(new Error('The recorder is not running.'));
    }
    if (this.stopPromise) return this.stopPromise;
    this.stopPromise = new Promise<RecordingResult>((resolve, reject) => {
      this.resolveStop = resolve;
      try {
        this.recorder?.stop();
      } catch (err) {
        this.stopTimer();
        this.recorder = null;
        this.stopPromise = null;
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
    return this.stopPromise.finally(() => {
      this.stopPromise = null;
    });
  }
}
