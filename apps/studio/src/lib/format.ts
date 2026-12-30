// Small formatting helpers shared by the UI and the recording manager.

export function formatTime(totalSeconds: number): string {
  if (!Number.isFinite(totalSeconds) || totalSeconds < 0) return '0:00';
  const s = Math.floor(totalSeconds % 60);
  const m = Math.floor((totalSeconds / 60) % 60);
  const h = Math.floor(totalSeconds / 3600);
  const ss = String(s).padStart(2, '0');
  if (h > 0) return `${h}:${String(m).padStart(2, '0')}:${ss}`;
  return `${m}:${ss}`;
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 ? v.toFixed(0) : v.toFixed(1)} ${units[i]}`;
}

export function formatDb(db: number, digits = 1): string {
  if (!Number.isFinite(db) || db <= -119) return '-inf';
  const rounded = Math.abs(db) < 0.05 ? 0 : db;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(digits)}`;
}

export function sanitizeFilename(name: string): string {
  const cleaned = name
    .normalize('NFKD')
    .replace(/[^\w\s.-]+/g, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .toLowerCase();
  return cleaned.slice(0, 60) || 'untitled';
}

export type RecordingKindLabel =
  | 'master-mix'
  | 'original-input'
  | 'channel'
  | 'podcast'
  | 'program-video';

export interface FilenameParts {
  eventName: string;
  kind: RecordingKindLabel;
  index?: number;
  ext: string;
  date: Date;
}

/** Builds a stable, sortable file name: 2026-12-30_1430_sunday-service_master-mix.webm */
export function buildRecordingFilename(parts: FilenameParts): string {
  const d = parts.date;
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}`;
  const event = sanitizeFilename(parts.eventName || 'session');
  const kind = parts.kind === 'channel' ? `channel-${(parts.index ?? 0) + 1}` : parts.kind;
  const ext = parts.ext.replace(/^\./, '').toLowerCase();
  return `${stamp}_${event}_${kind}.${ext}`;
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}
