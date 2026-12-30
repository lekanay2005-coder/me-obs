// Bible scripture library - pure logic shared by the studio and tests.
//
// Data is not hardcoded. A dataset is loaded from a provider adapter (bundled public-domain file,
// online public-domain API or an operator-imported authorised file). Only the book list and
// reference grammar live here.

export interface BibleBook {
  /** Canonical book id, for example GEN, PSA, JHN, 1CO. */
  id: string;
  name: string;
  /** chapters[chapterIndex - 1][verseIndex - 1] = verse text. */
  chapters: string[][];
}

export interface BibleTranslationMeta {
  id: string;
  name: string;
  language: string;
  languageCode: string;
  /** Licence string from the data source. Shown in the interface. */
  license: string;
  source: string;
}

export interface BibleDataset {
  id: string;
  name: string;
  language: string;
  languageCode: string;
  license: string;
  source: string;
  books: BibleBook[];
}

export interface VerseRef {
  bookId: string;
  chapter: number;
  /** 1-based verse number. */
  verse: number;
}

export interface PassageVerse {
  verse: number;
  text: string;
}

export interface ScripturePassage {
  translationId: string;
  translationName: string;
  license: string;
  bookId: string;
  bookName: string;
  chapter: number;
  verseStart: number;
  verseEnd: number;
  verses: PassageVerse[];
  /** For example "John 3:16" or "John 3:16-18" or "Psalm 23". */
  reference: string;
  /** Full chapter text (all verses) when the caller needs chapter display. */
  chapterVerses?: PassageVerse[];
}

/** Canonical Protestant canon: id, display name and common abbreviations. */
export const BIBLE_BOOKS: { id: string; name: string; aliases: string[] }[] = [
  { id: 'GEN', name: 'Genesis', aliases: ['gen', 'ge', 'gn'] },
  { id: 'EXO', name: 'Exodus', aliases: ['exo', 'ex', 'exod'] },
  { id: 'LEV', name: 'Leviticus', aliases: ['lev', 'le', 'lv'] },
  { id: 'NUM', name: 'Numbers', aliases: ['num', 'nu', 'nm', 'nb'] },
  { id: 'DEU', name: 'Deuteronomy', aliases: ['deu', 'dt', 'deut'] },
  { id: 'JOS', name: 'Joshua', aliases: ['jos', 'josh'] },
  { id: 'JDG', name: 'Judges', aliases: ['jdg', 'judg', 'jg'] },
  { id: 'RUT', name: 'Ruth', aliases: ['rut', 'ru', 'rth'] },
  { id: '1SA', name: '1 Samuel', aliases: ['1sa', '1sam', '1sm', '1samuel'] },
  { id: '2SA', name: '2 Samuel', aliases: ['2sa', '2sam', '2sm', '2samuel'] },
  { id: '1KI', name: '1 Kings', aliases: ['1ki', '1kgs', '1kg', '1kings'] },
  { id: '2KI', name: '2 Kings', aliases: ['2ki', '2kgs', '2kg', '2kings'] },
  { id: '1CH', name: '1 Chronicles', aliases: ['1ch', '1chr', '1chron'] },
  { id: '2CH', name: '2 Chronicles', aliases: ['2ch', '2chr', '2chron'] },
  { id: 'EZR', name: 'Ezra', aliases: ['ezr', 'ez'] },
  { id: 'NEH', name: 'Nehemiah', aliases: ['neh', 'ne'] },
  { id: 'EST', name: 'Esther', aliases: ['est', 'es'] },
  { id: 'JOB', name: 'Job', aliases: ['job', 'jb'] },
  { id: 'PSA', name: 'Psalms', aliases: ['psa', 'ps', 'psalm', 'pss'] },
  { id: 'PRO', name: 'Proverbs', aliases: ['pro', 'pr', 'prov'] },
  { id: 'ECC', name: 'Ecclesiastes', aliases: ['ecc', 'ec', 'eccl'] },
  { id: 'SNG', name: 'Song of Solomon', aliases: ['sng', 'song', 'sos', 'so', 'ss', 'canticles', 'songofsolomon', 'songs'] },
  { id: 'ISA', name: 'Isaiah', aliases: ['isa', 'is'] },
  { id: 'JER', name: 'Jeremiah', aliases: ['jer', 'je', 'jr'] },
  { id: 'LAM', name: 'Lamentations', aliases: ['lam', 'la'] },
  { id: 'EZK', name: 'Ezekiel', aliases: ['ezk', 'eze', 'ezek'] },
  { id: 'DAN', name: 'Daniel', aliases: ['dan', 'da', 'dn'] },
  { id: 'HOS', name: 'Hosea', aliases: ['hos', 'ho'] },
  { id: 'JOL', name: 'Joel', aliases: ['jol', 'joe', 'jl'] },
  { id: 'AMO', name: 'Amos', aliases: ['amo', 'am'] },
  { id: 'OBA', name: 'Obadiah', aliases: ['oba', 'ob', 'obad'] },
  { id: 'JON', name: 'Jonah', aliases: ['jon', 'jnh'] },
  { id: 'MIC', name: 'Micah', aliases: ['mic', 'mi', 'mica'] },
  { id: 'NAM', name: 'Nahum', aliases: ['nam', 'na', 'nah'] },
  { id: 'HAB', name: 'Habakkuk', aliases: ['hab', 'hb'] },
  { id: 'ZEP', name: 'Zephaniah', aliases: ['zep', 'zeph', 'zp'] },
  { id: 'HAG', name: 'Haggai', aliases: ['hag', 'hg'] },
  { id: 'ZEC', name: 'Zechariah', aliases: ['zec', 'zech', 'zc'] },
  { id: 'MAL', name: 'Malachi', aliases: ['mal', 'ml'] },
  { id: 'MAT', name: 'Matthew', aliases: ['mat', 'matt', 'mt'] },
  { id: 'MRK', name: 'Mark', aliases: ['mrk', 'mark', 'mk', 'mr'] },
  { id: 'LUK', name: 'Luke', aliases: ['luk', 'luke', 'lk'] },
  { id: 'JHN', name: 'John', aliases: ['jhn', 'john', 'jn', 'joh'] },
  { id: 'ACT', name: 'Acts', aliases: ['act', 'acts', 'ac'] },
  { id: 'ROM', name: 'Romans', aliases: ['rom', 'ro', 'rm'] },
  { id: '1CO', name: '1 Corinthians', aliases: ['1co', '1cor', '1corinthians'] },
  { id: '2CO', name: '2 Corinthians', aliases: ['2co', '2cor', '2corinthians'] },
  { id: 'GAL', name: 'Galatians', aliases: ['gal', 'ga'] },
  { id: 'EPH', name: 'Ephesians', aliases: ['eph', 'ephes'] },
  { id: 'PHP', name: 'Philippians', aliases: ['php', 'phil', 'philip'] },
  { id: 'COL', name: 'Colossians', aliases: ['col', 'colos'] },
  { id: '1TH', name: '1 Thessalonians', aliases: ['1th', '1thess', '1thes'] },
  { id: '2TH', name: '2 Thessalonians', aliases: ['2th', '2thess', '2thes'] },
  { id: '1TI', name: '1 Timothy', aliases: ['1ti', '1tim', '1tm'] },
  { id: '2TI', name: '2 Timothy', aliases: ['2ti', '2tim', '2tm'] },
  { id: 'TIT', name: 'Titus', aliases: ['tit', 'ti'] },
  { id: 'PHM', name: 'Philemon', aliases: ['phm', 'philem', 'pm'] },
  { id: 'HEB', name: 'Hebrews', aliases: ['heb', 'he'] },
  { id: 'JAS', name: 'James', aliases: ['jas', 'james', 'jm'] },
  { id: '1PE', name: '1 Peter', aliases: ['1pe', '1pet', '1pt', '1peter'] },
  { id: '2PE', name: '2 Peter', aliases: ['2pe', '2pet', '2pt', '2peter'] },
  { id: '1JN', name: '1 John', aliases: ['1jn', '1john', '1jo'] },
  { id: '2JN', name: '2 John', aliases: ['2jn', '2john', '2jo'] },
  { id: '3JN', name: '3 John', aliases: ['3jn', '3john', '3jo'] },
  { id: 'JUD', name: 'Jude', aliases: ['jud', 'jude', 'jd'] },
  { id: 'REV', name: 'Revelation', aliases: ['rev', 'revelation', 're', 'rv', 'apocalypse'] },
];

const BOOK_BY_ID = new Map(BIBLE_BOOKS.map((b) => [b.id, b]));
const BOOK_BY_ALIAS = new Map<string, string>();
for (const book of BIBLE_BOOKS) {
  BOOK_BY_ALIAS.set(book.id.toLowerCase(), book.id);
  BOOK_BY_ALIAS.set(normalizeBookKey(book.name), book.id);
  for (const alias of book.aliases) BOOK_BY_ALIAS.set(alias, book.id);
}

export function bookIdFromName(name: string): string | null {
  return BOOK_BY_ALIAS.get(normalizeBookKey(name)) ?? null;
}

export function canonicalBookName(bookId: string): string {
  return BOOK_BY_ID.get(bookId.toUpperCase())?.name ?? bookId;
}

export function normalizeBookKey(value: string): string {
  // "1 John", "1. John", "1John" -> "1john"; "II John" -> "2john".
  // A single leading "i" is left alone so that "Isaiah" (isa) does not become "1sa".
  let v = value.trim().toLowerCase().replace(/[.\u2019']/g, '').replace(/\s+/g, '');
  if (/^i{2,3}(?=[a-z])/.test(v)) v = v.replace(/^i{2,3}/, (m) => String(m.length));
  return v;
}

export interface ParsedReference {
  ok: boolean;
  bookId: string | null;
  bookQuery: string;
  chapter: number | null;
  verseStart: number | null;
  verseEnd: number | null;
  error: string | null;
}

/**
 * Parse a human reference. Accepted forms:
 *   "John", "John 3", "John 3:16", "John 3:16-18", "1 John 2:3-5", "Ps 23:1", "JHN 3:16",
 *   "John 3.16", "I Corinthians 13:4".
 */
export function parseReference(input: string): ParsedReference {
  const raw = input.trim();
  const empty: ParsedReference = { ok: false, bookId: null, bookQuery: '', chapter: null, verseStart: null, verseEnd: null, error: 'Type a Bible reference such as John 3:16.' };
  if (!raw) return empty;
  // Book part: optional leading number, then letters/spaces/dots. Chapter/verse part after it.
  // Roman numerals (I, II, III) need a space after them so that words like "Isaiah" stay whole.
  const m = /^((?:[1-3]\s*|I{1,3}\s+))?([A-Za-z][A-Za-z.\s]*?)(?:\s*(\d+)(?:\s*[:.]\s*(\d+)(?:\s*[-–—]\s*(\d+))?)?)?$/.exec(raw);
  if (!m) return { ...empty, error: 'That reference is not valid. Use a form like John 3:16.' };
  const prefix = (m[1] ?? '').trim();
  const numberPrefix = prefix ? (/^I{1,3}$/i.test(prefix) ? String(prefix.length) : prefix) : '';
  const bookQuery = `${numberPrefix ? `${numberPrefix} ` : ''}${m[2].trim()}`;
  const bookId = bookIdFromName(bookQuery);
  if (!bookId) {
    return { ok: false, bookId: null, bookQuery, chapter: m[3] ? Number(m[3]) : null, verseStart: m[4] ? Number(m[4]) : null, verseEnd: m[5] ? Number(m[5]) : null, error: `Unknown Bible book: "${bookQuery}".` };
  }
  const chapter = m[3] !== undefined ? Number(m[3]) : null;
  const verseStart = m[4] !== undefined ? Number(m[4]) : null;
  const verseEnd = m[5] !== undefined ? Number(m[5]) : verseStart;
  if (chapter !== null && chapter < 1) return { ok: false, bookId, bookQuery, chapter, verseStart, verseEnd, error: 'Chapter numbers start at 1.' };
  if (verseStart !== null && verseStart < 1) return { ok: false, bookId, bookQuery, chapter, verseStart, verseEnd, error: 'Verse numbers start at 1.' };
  if (verseStart !== null && verseEnd !== null && verseEnd < verseStart) return { ok: false, bookId, bookQuery, chapter, verseStart, verseEnd, error: 'The verse range must end after it starts.' };
  return { ok: true, bookId, bookQuery, chapter, verseStart, verseEnd, error: null };
}

export function formatReference(bookName: string, chapter?: number | null, verseStart?: number | null, verseEnd?: number | null): string {
  if (chapter === null || chapter === undefined) return bookName;
  if (verseStart === null || verseStart === undefined) return `${bookName} ${chapter}`;
  if (verseEnd !== null && verseEnd !== undefined && verseEnd !== verseStart) return `${bookName} ${chapter}:${verseStart}-${verseEnd}`;
  return `${bookName} ${chapter}:${verseStart}`;
}

export interface ChapterResult {
  bookId: string;
  bookName: string;
  chapter: number;
  verses: PassageVerse[];
}

/** Return one chapter from a loaded dataset, or null when the book/chapter does not exist. */
export function getChapter(dataset: Pick<BibleDataset, 'books'>, bookId: string, chapter: number): ChapterResult | null {
  const book = dataset.books.find((b) => b.id.toLowerCase() === bookId.toLowerCase()) ?? dataset.books.find((b) => bookIdFromName(b.name) === bookId.toUpperCase());
  if (!book) return null;
  if (!Number.isInteger(chapter) || chapter < 1 || chapter > book.chapters.length) return null;
  const verses = book.chapters[chapter - 1].map((text, i) => ({ verse: i + 1, text }));
  return { bookId: book.id, bookName: book.name, chapter, verses };
}

/** Build a passage for a parsed reference (or for the whole chapter when no verse is given). */
export function buildPassage(
  meta: Pick<BibleTranslationMeta, 'id' | 'name' | 'license'>,
  dataset: Pick<BibleDataset, 'books'>,
  ref: { bookId: string; chapter: number; verseStart?: number | null; verseEnd?: number | null },
): { passage: ScripturePassage | null; error: string | null } {
  const ch = getChapter(dataset, ref.bookId, ref.chapter);
  if (!ch) return { passage: null, error: 'That book or chapter is not in this translation.' };
  const start = ref.verseStart ?? 1;
  const end = ref.verseEnd ?? (ref.verseStart ? ref.verseStart : ch.verses.length);
  if (start > ch.verses.length) return { passage: null, error: `${ch.bookName} ${ch.chapter} has ${ch.verses.length} verses.` };
  const clampedEnd = Math.min(Math.max(end, start), ch.verses.length);
  const verses = ch.verses.slice(start - 1, clampedEnd);
  return {
    passage: {
      translationId: meta.id,
      translationName: meta.name,
      license: meta.license,
      bookId: ch.bookId,
      bookName: ch.bookName,
      chapter: ch.chapter,
      verseStart: start,
      verseEnd: clampedEnd,
      verses,
      reference: ref.verseStart == null ? formatReference(ch.bookName, ch.chapter) : formatReference(ch.bookName, ch.chapter, start, clampedEnd),
      chapterVerses: ch.verses,
    },
    error: null,
  };
}

/** Align two translations by verse number for comparison display. */
export function alignPassages(primary: ScripturePassage | null, other: ScripturePassage | null): { verse: number; primary: string | null; other: string | null }[] {
  if (!primary) return [];
  const map = new Map<number, string>();
  for (const v of other?.verses ?? []) map.set(v.verse, v.text);
  return primary.verses.map((v) => ({ verse: v.verse, primary: v.text, other: map.get(v.verse) ?? null }));
}

export interface SearchHit {
  bookId: string;
  bookName: string;
  chapter: number;
  verse: number;
  text: string;
  reference: string;
}

/** Case-insensitive text search inside a loaded translation. */
export function searchVerses(dataset: Pick<BibleDataset, 'books'>, query: string, limit = 50): SearchHit[] {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) return [];
  const hits: SearchHit[] = [];
  for (const book of dataset.books) {
    for (let c = 0; c < book.chapters.length; c++) {
      const chapter = book.chapters[c];
      for (let v = 0; v < chapter.length; v++) {
        const text = chapter[v];
        if (text.toLowerCase().includes(needle)) {
          hits.push({ bookId: book.id, bookName: book.name, chapter: c + 1, verse: v + 1, text, reference: formatReference(book.name, c + 1, v + 1) });
          if (hits.length >= limit) return hits;
        }
      }
    }
  }
  return hits;
}

/**
 * Validate and normalise an imported dataset. Accepts:
 *   - LumaCast format: { id, name, license, language?, books: [{ id|abbrev, name, chapters: [[verse...]] }] }
 *   - A bare books array (thiagobodruk/bible JSON). `fallbackMeta` then supplies id/name/license.
 * The operator is responsible for having the right to use and store the text.
 */
export function validateDataset(input: unknown, fallbackMeta?: Partial<BibleTranslationMeta>): { dataset: BibleDataset | null; error: string | null } {
  let raw: unknown = input;
  let meta: Partial<BibleTranslationMeta> = { ...fallbackMeta };
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const obj = raw as Record<string, unknown>;
    meta = {
      id: typeof obj.id === 'string' ? obj.id : meta.id,
      name: typeof obj.name === 'string' ? obj.name : meta.name,
      language: typeof obj.language === 'string' ? obj.language : meta.language,
      languageCode: typeof obj.languageCode === 'string' ? obj.languageCode : typeof obj.language_code === 'string' ? obj.language_code : meta.languageCode,
      license: typeof obj.license === 'string' ? obj.license : meta.license,
      source: typeof obj.source === 'string' ? obj.source : meta.source,
    };
    raw = obj.books;
  }
  if (!Array.isArray(raw) || raw.length === 0) return { dataset: null, error: 'The file has no Bible books. Expected a JSON object with a "books" array.' };
  const id = (meta.id ?? '').trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  const name = (meta.name ?? '').trim();
  const license = (meta.license ?? '').trim();
  if (!id) return { dataset: null, error: 'The dataset needs an id, for example "kjv" or "yoruba-oycb".' };
  if (!name) return { dataset: null, error: 'The dataset needs a name, for example "Yoruba Contemporary Bible".' };
  if (!license) return { dataset: null, error: 'The dataset needs a license field. Record the permission that allows you to use this text.' };
  const books: BibleBook[] = [];
  const seen = new Set<string>();
  for (const [i, item] of raw.entries()) {
    if (!item || typeof item !== 'object') return { dataset: null, error: `Book ${i + 1} is not an object.` };
    const b = item as Record<string, unknown>;
    const rawName = typeof b.name === 'string' ? b.name.trim() : '';
    const rawId = typeof b.id === 'string' ? b.id : typeof b.abbrev === 'string' ? b.abbrev : '';
    if (!rawName && !rawId) return { dataset: null, error: `Book ${i + 1} needs an id and a name.` };
    const bookId = (bookIdFromName(rawId) ?? bookIdFromName(rawName) ?? rawId.trim().toUpperCase()).trim();
    if (!bookId) return { dataset: null, error: `Book ${i + 1} has no usable id.` };
    if (seen.has(bookId)) return { dataset: null, error: `Book id "${bookId}" appears more than once.` };
    if (!Array.isArray(b.chapters)) return { dataset: null, error: `Book "${rawName || bookId}" has no chapters array.` };
    const chapters: string[][] = [];
    for (const [ci, ch] of b.chapters.entries()) {
      if (!Array.isArray(ch)) return { dataset: null, error: `Book "${rawName || bookId}" chapter ${ci + 1} is not an array of verses.` };
      const verses: string[] = [];
      for (const v of ch) {
        if (typeof v === 'string') verses.push(v.replace(/\s+/g, ' ').trim());
        else if (v && typeof v === 'object' && typeof (v as { verse?: unknown }).verse === 'string') verses.push((v as { verse: string }).verse.replace(/\s+/g, ' ').trim());
        else return { dataset: null, error: `Book "${rawName || bookId}" chapter ${ci + 1} has a verse that is not text.` };
      }
      chapters.push(verses);
    }
    if (chapters.length === 0) return { dataset: null, error: `Book "${rawName || bookId}" has no chapters.` };
    seen.add(bookId);
    books.push({ id: bookId, name: rawName || canonicalBookName(bookId), chapters });
  }
  return {
    dataset: {
      id,
      name,
      language: (meta.language ?? '').trim() || 'Unknown',
      languageCode: (meta.languageCode ?? '').trim(),
      license,
      source: (meta.source ?? '').trim() || 'Imported by the operator',
      books,
    },
    error: null,
  };
}

/** Metadata view for the UI. */
export function datasetMeta(dataset: BibleDataset): BibleTranslationMeta {
  return { id: dataset.id, name: dataset.name, language: dataset.language, languageCode: dataset.languageCode, license: dataset.license, source: dataset.source };
}
