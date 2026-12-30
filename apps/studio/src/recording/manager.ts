// Local-first recording library (IndexedDB). Recordings never depend on the network.

import { idbAll, idbDelete, idbPut } from '../lib/storage';
import { uid } from '../lib/id';

export type RecordingCategory = 'master-mix' | 'original-input' | 'channel' | 'podcast' | 'program-video';

export interface StoredRecording {
  id: string;
  name: string;
  category: RecordingCategory;
  eventName: string;
  mime: string;
  size: number;
  durationSec: number;
  createdAt: string;
  blob: Blob;
  note?: string;
}

export interface NewRecording {
  name: string;
  category: RecordingCategory;
  eventName: string;
  mime: string;
  durationSec: number;
  blob: Blob;
  note?: string;
}

export async function saveRecording(input: NewRecording): Promise<StoredRecording> {
  const rec: StoredRecording = {
    id: uid('rec'),
    name: input.name,
    category: input.category,
    eventName: input.eventName,
    mime: input.mime,
    size: input.blob.size,
    durationSec: input.durationSec,
    createdAt: new Date().toISOString(),
    blob: input.blob,
    note: input.note,
  };
  await idbPut('recordings', rec);
  return rec;
}

export interface RecordingMeta extends Omit<StoredRecording, 'blob'> {
  hasBlob: boolean;
}

export async function listRecordings(): Promise<RecordingMeta[]> {
  const all = await idbAll<StoredRecording>('recordings');
  return all
    .map(({ blob, ...meta }) => ({ ...meta, hasBlob: !!blob && blob.size > 0 }))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getRecordingBlob(id: string): Promise<Blob | null> {
  const all = await idbAll<StoredRecording>('recordings');
  return all.find((r) => r.id === id)?.blob ?? null;
}

export async function deleteRecording(id: string): Promise<void> {
  await idbDelete('recordings', id);
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
