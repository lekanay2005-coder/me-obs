// Bible data-provider adapters: bundled public-domain files, an optional online public-domain API
// and operator-imported authorised datasets. No Bible text is hardcoded in the application code.

import { datasetMeta, validateDataset, type BibleDataset, type BibleTranslationMeta, type PassageVerse } from '@lumacast/bible';

export type TranslationOrigin = 'bundled' | 'online' | 'imported';

export interface TranslationEntry extends BibleTranslationMeta {
  origin: TranslationOrigin;
  /** Bundled file path relative to the site root. */
  path?: string;
}

/** Public-domain translations shipped in apps/studio/public/bible (see scripts/fetch-public-domain-bibles.py). */
export const BUNDLED_TRANSLATIONS: TranslationEntry[] = [
  {
    id: 'web',
    name: 'World English Bible (American Edition)',
    language: 'English',
    languageCode: 'en',
    license: 'Public Domain',
    source: 'thiagobodruk/bible JSON; text: World English Bible (public domain)',
    origin: 'bundled',
    path: 'bible/web.json',
  },
  {
    id: 'kjv',
    name: 'King James Version',
    language: 'English',
    languageCode: 'en',
    license: 'Public Domain (not in the United Kingdom)',
    source: 'thiagobodruk/bible JSON; text: King James Version (public domain outside the UK)',
    origin: 'bundled',
    path: 'bible/kjv.json',
  },
];

/**
 * Optional online public-domain translations from bible-api.com. The studio loads one chapter at
 * a time on demand and caches it in memory. The operator can search references but not full text
 * until the chapter (or a bundled/imported dataset) is loaded.
 */
export const ONLINE_TRANSLATIONS: TranslationEntry[] = [
  { id: 'asv', name: 'American Standard Version (1901)', language: 'English', languageCode: 'en', license: 'Public Domain', source: 'bible-api.com', origin: 'online' },
  { id: 'bbe', name: 'Bible in Basic English', language: 'English', languageCode: 'en', license: 'Public Domain', source: 'bible-api.com', origin: 'online' },
  { id: 'bsb', name: 'Berean Standard Bible', language: 'English', languageCode: 'en', license: 'Public Domain', source: 'bible-api.com', origin: 'online' },
  { id: 'darby', name: 'Darby Bible', language: 'English', languageCode: 'en', license: 'Public Domain', source: 'bible-api.com', origin: 'online' },
];

const ONLINE_BASE = 'https://bible-api.com/data';

export async function fetchBundledDataset(path: string): Promise<BibleDataset> {
  const url = `${import.meta.env.BASE_URL}${path.replace(/^\/+/, '')}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Bible dataset could not be loaded (${res.status} ${res.statusText}).`);
  const raw: unknown = await res.json();
  const { dataset, error } = validateDataset(raw);
  if (!dataset) throw new Error(error ?? 'Bible dataset is not valid.');
  return dataset;
}

/** Fetch one chapter from bible-api.com. Returns null when offline or the request fails. */
export async function fetchOnlineChapter(translationId: string, bookId: string, chapter: number, signal?: AbortSignal): Promise<PassageVerse[] | null> {
  try {
    const res = await fetch(`${ONLINE_BASE}/${encodeURIComponent(translationId)}/${encodeURIComponent(bookId)}/${chapter}`, { signal });
    if (!res.ok) return null;
    const data = (await res.json()) as { verses?: { verse?: number; text?: string }[] };
    if (!Array.isArray(data.verses)) return null;
    const verses = data.verses
      .filter((v) => typeof v.verse === 'number' && typeof v.text === 'string')
      .map((v) => ({ verse: v.verse as number, text: String(v.text).trim() }))
      .sort((a, b) => a.verse - b.verse);
    return verses.length > 0 ? verses : null;
  } catch {
    return null;
  }
}

/** Parse an operator-imported Bible file (LumaCast format or a bare books array plus metadata). */
export function parseImportedDataset(raw: unknown, fallbackMeta: Partial<BibleTranslationMeta>): { dataset: BibleDataset | null; error: string | null } {
  return validateDataset(raw, fallbackMeta);
}

export function entryMeta(entry: TranslationEntry): BibleTranslationMeta {
  return { id: entry.id, name: entry.name, language: entry.language, languageCode: entry.languageCode, license: entry.license, source: entry.source };
}

export { datasetMeta };
