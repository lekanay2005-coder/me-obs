// Podcast episode model and pure editing helpers.

import { uid } from '../lib/id';
import { clamp, sanitizeFilename } from '../lib/format';

export interface Marker {
  id: string;
  label: string;
  timeSec: number;
}

export const MARKER_LABELS = ['Opening', 'Prayer', 'Worship', 'Sermon', 'Announcement', 'Closing'];

export interface EpisodeMeta {
  id: string;
  title: string;
  showNotes: string;
  artworkDataUrl: string | null;
  createdAt: string;
  recordedAt: string;
  durationSec: number;
  mime: string;
  size: number;
  markers: Marker[];
  trimStartSec: number;
  trimEndSec: number;
  enhance: boolean;
  targetLufs: number;
  status: 'draft' | 'ready';
  lufsBefore: number | null;
  lufsAfter: number | null;
  processedSize: number | null;
  processedMime: string | null;
}

export interface StoredEpisode {
  id: string;
  meta: EpisodeMeta;
  blob: Blob;
  processedBlob: Blob | null;
}

export interface EpisodeMetaView extends EpisodeMeta {
  hasArtwork: boolean;
  hasAudio: boolean;
  hasProcessed: boolean;
}

export function createEpisodeMeta(partial: Partial<EpisodeMeta> & { durationSec: number; mime: string; size: number }): EpisodeMeta {
  const now = new Date().toISOString();
  return {
    id: uid('ep'),
    title: 'New episode',
    showNotes: '',
    artworkDataUrl: null,
    createdAt: now,
    recordedAt: now,
    markers: [],
    trimStartSec: 0,
    trimEndSec: 0,
    enhance: true,
    targetLufs: -16,
    status: 'draft',
    lufsBefore: null,
    lufsAfter: null,
    processedSize: null,
    processedMime: null,
    ...partial,
  };
}

export function addMarker(markers: Marker[], label: string, timeSec: number): Marker[] {
  const clean = label.trim() || 'Marker';
  return [...markers, { id: uid('mk'), label: clean, timeSec: Math.max(0, Math.round(timeSec * 100) / 100) }].sort(
    (a, b) => a.timeSec - b.timeSec,
  );
}

export function removeMarker(markers: Marker[], id: string): Marker[] {
  return markers.filter((m) => m.id !== id);
}

/** Clamp trim points to the episode bounds. End of 0 or less means "to the end". */
export function resolveTrim(meta: Pick<EpisodeMeta, 'trimStartSec' | 'trimEndSec'>, durationSec: number): { startSec: number; endSec: number } {
  const total = Math.max(0, durationSec);
  const start = clamp(meta.trimStartSec || 0, 0, Math.max(0, total - 0.05));
  const rawEnd = meta.trimEndSec > 0 ? meta.trimEndSec : total;
  // An end point at or before the start is treated as "to the end".
  const end = rawEnd <= start ? total : clamp(rawEnd, Math.min(total, start + 0.05), total);
  return { startSec: Math.round(start * 100) / 100, endSec: Math.round(end * 100) / 100 };
}

/** Update trim points, keeping start < end inside the episode length. */
export function setTrim(meta: EpisodeMeta, trimStartSec: number, trimEndSec: number): EpisodeMeta {
  const { startSec, endSec } = resolveTrim({ trimStartSec, trimEndSec }, meta.durationSec);
  return { ...meta, trimStartSec: startSec, trimEndSec: endSec === meta.durationSec ? 0 : endSec };
}

export interface Chapter {
  title: string;
  startSec: number;
}

/** Chapters from markers, relative to the trimmed start and limited to the trimmed range. */
export function buildChapters(markers: Marker[], trimStartSec: number, trimEndSec: number): Chapter[] {
  const start = Math.max(0, trimStartSec);
  const hasEnd = trimEndSec > start;
  return markers
    .filter((m) => m.timeSec >= start && (!hasEnd || m.timeSec <= trimEndSec))
    .map((m) => ({ title: m.label, startSec: Math.round((m.timeSec - start) * 100) / 100 }))
    .sort((a, b) => a.startSec - b.startSec);
}

export interface PublishMetadata {
  title: string;
  description: string;
  recordedAt: string;
  durationSec: number;
  explicit: false;
  language: string;
  artworkIncluded: boolean;
  audioFile: string;
  chapters: Chapter[];
  loudnessTargetLufs: number;
  distributionNote: string;
}

/** Metadata package for a manual upload to Spotify for Creators or an RSS host. */
export function buildPublishMetadata(meta: EpisodeMeta, audioFile: string): PublishMetadata {
  const trim = resolveTrim(meta, meta.durationSec);
  return {
    title: meta.title.trim() || 'Untitled episode',
    description: meta.showNotes.trim(),
    recordedAt: meta.recordedAt,
    durationSec: Math.round((trim.endSec - trim.startSec) * 100) / 100,
    explicit: false,
    language: 'en',
    artworkIncluded: !!meta.artworkDataUrl,
    audioFile,
    chapters: buildChapters(meta.markers, trim.startSec, trim.endSec),
    loudnessTargetLufs: meta.targetLufs,
    distributionNote:
      'Upload this WAV and the artwork to Spotify for Creators or your RSS host. There is no public Spotify API for episode upload; this package is for a manual or authorised RSS workflow.',
  };
}

export function buildEpisodeFilename(title: string, ext = 'wav'): string {
  return `${sanitizeFilename(title || 'episode')}-podcast.${ext.replace(/^\./, '')}`;
}

export function toEpisodeView(ep: StoredEpisode): EpisodeMetaView {
  return {
    ...ep.meta,
    hasArtwork: !!ep.meta.artworkDataUrl,
    hasAudio: !!ep.blob && ep.blob.size > 0,
    hasProcessed: !!ep.processedBlob && ep.processedBlob.size > 0,
  };
}
