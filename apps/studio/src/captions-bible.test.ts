import { describe, expect, it } from 'vitest';
import {
  CAPTION_LANGUAGES, CAPTION_LANGUAGE_IDS, activeCaption, applyRecognitionEvent, captionDisplayText, clearTrack,
  closeStaleInterims, correctSegment, formatSrt, formatTimestamp, formatVtt, removeSegment, splitCaptionText,
  type CaptionSegment,
} from '@lumacast/captions';
import {
  BIBLE_BOOKS, alignPassages, buildPassage, formatReference, getChapter, parseReference, searchVerses, validateDataset,
  type BibleDataset,
} from '@lumacast/bible';

describe('caption languages', () => {
  it('offers only Yoruba and Nigerian Pidgin', () => {
    expect(CAPTION_LANGUAGE_IDS).toEqual(['yo', 'pcm']);
    expect(Object.keys(CAPTION_LANGUAGES).sort()).toEqual(['pcm', 'yo']);
    expect(CAPTION_LANGUAGES.yo.speechLocale).toBe('yo-NG');
    expect(CAPTION_LANGUAGES.pcm.speechLocale).toBe('en-NG');
    expect(CAPTION_LANGUAGES.pcm.providerCode).toBeNull();
  });
});

describe('caption queue', () => {
  const opts = { language: 'yo' as const, mode: 'verbatim' as const };

  it('creates an interim caption and replaces it as recognition improves', () => {
    let track = applyRecognitionEvent([], { kind: 'interim', text: 'Ẹ káà', atMs: 500 }, opts);
    expect(track).toHaveLength(1);
    expect(track[0]).toMatchObject({ text: 'Ẹ káà', final: false, startMs: 500, endMs: 500, language: 'yo' });
    const id = track[0].id;
    track = applyRecognitionEvent(track, { kind: 'interim', text: 'Ẹ káàbọ̀', atMs: 900 }, opts);
    expect(track).toHaveLength(1);
    expect(track[0].id).toBe(id);
    expect(track[0]).toMatchObject({ text: 'Ẹ káàbọ̀', final: false, startMs: 500, endMs: 900, lastUpdateMs: 900 });
  });

  it('does not mutate the input track', () => {
    const empty: CaptionSegment[] = [];
    const track = applyRecognitionEvent(empty, { kind: 'interim', text: 'Hello', atMs: 100 }, { language: 'pcm', mode: 'verbatim' });
    expect(empty).toHaveLength(0);
    expect(track).toHaveLength(1);
  });

  it('finalises the open caption with the same id and timing', () => {
    let track = applyRecognitionEvent([], { kind: 'interim', text: 'How you dey', atMs: 400 }, { language: 'pcm', mode: 'verbatim' });
    const id = track[0].id;
    track = applyRecognitionEvent(track, { kind: 'final', text: 'How you dey, welcome.', atMs: 1800, confidence: 0.87 }, { language: 'pcm', mode: 'verbatim' });
    expect(track).toHaveLength(1);
    expect(track[0]).toMatchObject({ id, text: 'How you dey, welcome.', final: true, startMs: 400, endMs: 1800, confidence: 0.87, translated: false, sourceText: 'How you dey, welcome.' });
  });

  it('creates a final caption when no interim came first', () => {
    const track = applyRecognitionEvent([], { kind: 'final', text: 'Amen.', atMs: 3000 }, opts);
    expect(track).toHaveLength(1);
    expect(track[0]).toMatchObject({ final: true, startMs: 1000, endMs: 3000 });
  });

  it('drops an empty final and closes the open caption', () => {
    let track = applyRecognitionEvent([], { kind: 'interim', text: 'hm', atMs: 100 }, opts);
    track = applyRecognitionEvent(track, { kind: 'final', text: '   ', atMs: 300 }, opts);
    expect(track).toHaveLength(0);
  });

  it('uses the provider translation in translate mode and records the source text', () => {
    const translateOpts = { language: 'pcm' as const, mode: 'translate' as const };
    let track = applyRecognitionEvent([], { kind: 'interim', text: 'How you dey', atMs: 100 }, translateOpts);
    track = applyRecognitionEvent(track, { kind: 'final', text: 'How you dey', atMs: 900, translation: 'Báwo ni o wà' }, translateOpts);
    expect(track[0].text).toBe('Báwo ni o wà');
    expect(track[0].sourceText).toBe('How you dey');
    expect(track[0].translated).toBe(true);
    expect(track[0].mode).toBe('translate');
  });

  it('marks captions as not translated when translate mode has no translation', () => {
    const translateOpts = { language: 'yo' as const, mode: 'translate' as const };
    const track = applyRecognitionEvent([], { kind: 'final', text: 'Ẹ káàbọ̀', atMs: 1200 }, translateOpts);
    expect(track[0].text).toBe('Ẹ káàbọ̀');
    expect(track[0].translated).toBe(false);
  });

  it('closes unfinished captions after a pause and keeps fresh ones open', () => {
    let track = applyRecognitionEvent([], { kind: 'interim', text: 'First part', atMs: 100 }, opts);
    track = applyRecognitionEvent(track, { kind: 'final', text: 'Done sentence', atMs: 1000 }, opts);
    track = applyRecognitionEvent(track, { kind: 'interim', text: 'Still talking', atMs: 2000 }, opts);
    const fresh = closeStaleInterims(track, 2800, 1500);
    expect(fresh).toBe(track);
    const stale = closeStaleInterims(track, 4000, 1500);
    expect(stale[1]).toMatchObject({ text: 'Still talking', final: true, startMs: 2000, endMs: 2000 });
    expect(stale[0].final).toBe(true);
  });

  it('splits very long final sentences into several cues', () => {
    const long = `${'This is a long sentence about the service today and it goes on. '.repeat(4)}End.`;
    const track = applyRecognitionEvent([], { kind: 'interim', text: long, atMs: 0 }, opts);
    const final = applyRecognitionEvent(track, { kind: 'final', text: long, atMs: 8000 }, opts);
    expect(final.length).toBeGreaterThan(1);
    expect(final.every((s) => s.final && s.text.length <= 84)).toBe(true);
    expect(new Set(final.map((s) => s.id)).size).toBe(final.length);
    expect(final[final.length - 1].endMs).toBe(8000);
  });

  it('supports manual correction and deletion', () => {
    let track = applyRecognitionEvent([], { kind: 'final', text: 'Ẹ kaabo', atMs: 1000 }, opts);
    const id = track[0].id;
    track = correctSegment(track, id, '  Ẹ káàbọ̀  ');
    expect(track[0]).toMatchObject({ text: 'Ẹ káàbọ̀', edited: true, final: true });
    expect(correctSegment(track, id, '   ')).toHaveLength(0);
    track = applyRecognitionEvent(track, { kind: 'final', text: 'Second', atMs: 2000 }, opts);
    expect(removeSegment(track, track[0].id)).toHaveLength(1);
    expect(clearTrack()).toEqual([]);
  });

  it('chooses the active caption and expires finished ones after the hold time', () => {
    let track = applyRecognitionEvent([], { kind: 'interim', text: 'One', atMs: 1000 }, opts);
    track = applyRecognitionEvent(track, { kind: 'final', text: 'One', atMs: 2000 }, opts);
    track = applyRecognitionEvent(track, { kind: 'interim', text: 'Two', atMs: 2500 }, opts);
    track = applyRecognitionEvent(track, { kind: 'final', text: 'Two', atMs: 3000 }, opts);
    expect(activeCaption(track, 500)).toBeNull();
    expect(activeCaption(track, 3500)?.text).toBe('Two');
    expect(activeCaption(track, 3000 + 6000 + 1)).toBeNull();
    const interim = applyRecognitionEvent(track, { kind: 'interim', text: 'Three', atMs: 4000 }, opts);
    expect(activeCaption(interim, 999999)?.text).toBe('Three');
  });

  it('adds the speaker label only when enabled', () => {
    const track = applyRecognitionEvent([], { kind: 'final', text: 'Hello', atMs: 1000, speaker: 'Pastor' }, opts);
    expect(captionDisplayText(track[0], { showSpeaker: true })).toBe('Pastor: Hello');
    expect(captionDisplayText(track[0], { showSpeaker: false })).toBe('Hello');
  });
});

describe('caption text splitting and export', () => {
  it('splits at sentence boundaries and keeps cues under the limit', () => {
    const text = 'First sentence is here. Second sentence is a little longer than the first one. Third one ends here!';
    const cues = splitCaptionText(text, 40);
    expect(cues.length).toBeGreaterThan(1);
    expect(cues.every((c) => c.length <= 40)).toBe(true);
    expect(cues.join(' ').replace(/\s+/g, ' ')).toContain('Third one ends here!');
    expect(splitCaptionText('   ')).toEqual([]);
    expect(splitCaptionText('Short')).toEqual(['Short']);
  });

  it('formats timestamps for SRT and WebVTT', () => {
    expect(formatTimestamp(0, ',')).toBe('00:00:00,000');
    expect(formatTimestamp(3661001, ',')).toBe('01:01:01,001');
    expect(formatTimestamp(65500, '.')).toBe('00:01:05.500');
    expect(formatTimestamp(-5, '.')).toBe('00:00:00.000');
  });

  it('exports final captions as SRT in time order and skips interim and empty cues', () => {
    let track = applyRecognitionEvent([], { kind: 'final', text: 'Earlier line', atMs: 1500 }, { language: 'pcm', mode: 'verbatim' });
    track = applyRecognitionEvent(track, { kind: 'final', text: 'Later line', atMs: 5000 }, { language: 'pcm', mode: 'verbatim' });
    track = applyRecognitionEvent(track, { kind: 'interim', text: 'Not done', atMs: 6000 }, { language: 'pcm', mode: 'verbatim' });
    const srt = formatSrt(track);
    expect(srt).toContain('1\n00:00:00,000 --> 00:00:01,500\nEarlier line\n');
    expect(srt).toContain('2\n00:00:01,500 --> 00:00:05,000\nLater line\n');
    expect(srt).not.toContain('Not done');
    expect(formatSrt(track, { includeInterim: true })).toContain('Not done');
    // Sorting is stable even when segments arrive out of order.
    expect(formatSrt([...track].reverse())).toBe(srt);
  });

  it('exports WebVTT with a header and dot milliseconds', () => {
    const track = applyRecognitionEvent([], { kind: 'final', text: 'How you dey', atMs: 2500 }, { language: 'pcm', mode: 'verbatim' });
    const vtt = formatVtt(track);
    expect(vtt.startsWith('WEBVTT\n\n')).toBe(true);
    expect(vtt).toContain('00:00:00.500 --> 00:00:02.500\nHow you dey\n');
    expect(formatVtt([])).toBe('WEBVTT\n\n');
  });
});

// ---------------------------------------------------------------- Bible library

const fixture: BibleDataset = {
  id: 'web',
  name: 'World English Bible',
  language: 'English',
  languageCode: 'en',
  license: 'Public Domain',
  source: 'test fixture',
  books: [
    {
      id: 'JHN',
      name: 'John',
      chapters: [
        ['In the beginning was the Word.', 'The same was in the beginning with God.'],
        ['Chapter two verse one.'],
        ['For God so loved the world.', 'For God did not send his Son to judge the world.', 'Verse three.'],
      ],
    },
    {
      id: 'PSA',
      name: 'Psalms',
      chapters: [['The LORD is my shepherd; I shall not want.', 'He makes me lie down in green pastures.']],
    },
  ],
};

describe('Bible references', () => {
  it('parses references in common forms', () => {
    expect(parseReference('John 3:16')).toMatchObject({ ok: true, bookId: 'JHN', chapter: 3, verseStart: 16, verseEnd: 16 });
    expect(parseReference('john 3:16-18')).toMatchObject({ ok: true, bookId: 'JHN', chapter: 3, verseStart: 16, verseEnd: 18 });
    expect(parseReference('JHN 3.16')).toMatchObject({ ok: true, bookId: 'JHN', chapter: 3, verseStart: 16 });
    expect(parseReference('Ps 23:1')).toMatchObject({ ok: true, bookId: 'PSA', chapter: 23, verseStart: 1, verseEnd: 1 });
    expect(parseReference('Psalms 23')).toMatchObject({ ok: true, bookId: 'PSA', chapter: 23, verseStart: null, verseEnd: null });
    expect(parseReference('1 John 2:3-5')).toMatchObject({ ok: true, bookId: '1JN', chapter: 2, verseStart: 3, verseEnd: 5 });
    expect(parseReference('I Corinthians 13:4')).toMatchObject({ ok: true, bookId: '1CO', chapter: 13, verseStart: 4 });
    expect(parseReference('Song of Solomon 2:1')).toMatchObject({ ok: true, bookId: 'SNG', chapter: 2, verseStart: 1 });
    expect(parseReference('Isaiah 53:5')).toMatchObject({ ok: true, bookId: 'ISA', chapter: 53, verseStart: 5 });
    expect(parseReference('isa 1:1')).toMatchObject({ ok: true, bookId: 'ISA', chapter: 1, verseStart: 1 });
    expect(parseReference('II John 1:3')).toMatchObject({ ok: true, bookId: '2JN', chapter: 1, verseStart: 3 });
    expect(parseReference('John 3')).toMatchObject({ ok: true, bookId: 'JHN', chapter: 3, verseStart: null, verseEnd: null });
    expect(parseReference('John')).toMatchObject({ ok: true, bookId: 'JHN', chapter: null });
  });

  it('rejects bad references with a clear error', () => {
    expect(parseReference('')).toMatchObject({ ok: false });
    expect(parseReference('Unknown 1:1')).toMatchObject({ ok: false, bookId: null });
    expect(parseReference('John 3:18-16').ok).toBe(false);
    expect(parseReference('John 0:1').ok).toBe(false);
    expect(parseReference('!!!').ok).toBe(false);
  });

  it('covers all 66 canonical books with unique ids', () => {
    expect(BIBLE_BOOKS).toHaveLength(66);
    expect(new Set(BIBLE_BOOKS.map((b) => b.id)).size).toBe(66);
    expect(formatReference('John', 3, 16, 16)).toBe('John 3:16');
    expect(formatReference('John', 3, 16, 18)).toBe('John 3:16-18');
    expect(formatReference('John', 3)).toBe('John 3');
    expect(formatReference('John')).toBe('John');
  });
});

describe('Bible passages', () => {
  it('reads a chapter and numbers verses from 1', () => {
    const ch = getChapter(fixture, 'JHN', 3);
    expect(ch?.verses).toHaveLength(3);
    expect(ch?.verses[0]).toEqual({ verse: 1, text: 'For God so loved the world.' });
    expect(getChapter(fixture, 'JHN', 9)).toBeNull();
    expect(getChapter(fixture, 'GEN', 1)).toBeNull();
  });

  it('builds a whole-chapter passage and a verse-range passage', () => {
    const whole = buildPassage({ id: 'web', name: 'World English Bible', license: 'Public Domain' }, fixture, { bookId: 'JHN', chapter: 3 });
    expect(whole.error).toBeNull();
    expect(whole.passage).toMatchObject({ reference: 'John 3', verseStart: 1, verseEnd: 3 });
    expect(whole.passage?.verses).toHaveLength(3);
    expect(whole.passage?.chapterVerses).toHaveLength(3);

    const range = buildPassage({ id: 'web', name: 'World English Bible', license: 'Public Domain' }, fixture, { bookId: 'JHN', chapter: 3, verseStart: 1, verseEnd: 2 });
    expect(range.passage).toMatchObject({ reference: 'John 3:1-2', verseStart: 1, verseEnd: 2 });
    expect(range.passage?.verses.map((v) => v.verse)).toEqual([1, 2]);

    const single = buildPassage({ id: 'web', name: 'World English Bible', license: 'Public Domain' }, fixture, { bookId: 'JHN', chapter: 3, verseStart: 1, verseEnd: 1 });
    expect(single.passage?.reference).toBe('John 3:1');
    expect(single.passage?.verses).toHaveLength(1);
  });

  it('clamps the range end and reports missing verses', () => {
    const meta = { id: 'web', name: 'World English Bible', license: 'Public Domain' };
    const clamped = buildPassage(meta, fixture, { bookId: 'JHN', chapter: 3, verseStart: 2, verseEnd: 99 });
    expect(clamped.passage?.verseEnd).toBe(3);
    const missing = buildPassage(meta, fixture, { bookId: 'JHN', chapter: 3, verseStart: 9 });
    expect(missing.passage).toBeNull();
    expect(missing.error).toContain('3 verses');
    expect(buildPassage(meta, fixture, { bookId: 'JHN', chapter: 8 }).error).toBeTruthy();
  });

  it('aligns two translations by verse number', () => {
    const metaA = { id: 'web', name: 'WEB', license: 'Public Domain' };
    const metaB = { id: 'kjv', name: 'KJV', license: 'Public Domain' };
    const a = buildPassage(metaA, fixture, { bookId: 'JHN', chapter: 3, verseStart: 1, verseEnd: 2 }).passage;
    const shorter = { ...fixture, id: 'kjv', books: [{ id: 'JHN', name: 'John', chapters: [[], [], ['For God so loved the world.']] }] };
    const b = buildPassage(metaB, shorter, { bookId: 'JHN', chapter: 3, verseStart: 1, verseEnd: 1 }).passage;
    const rows = alignPassages(a, b);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ verse: 1, primary: 'For God so loved the world.', other: 'For God so loved the world.' });
    expect(rows[1]).toEqual({ verse: 2, primary: 'For God did not send his Son to judge the world.', other: null });
    expect(alignPassages(null, b)).toEqual([]);
  });

  it('searches verse text case-insensitively with a limit', () => {
    const hits = searchVerses(fixture, 'SHEPHERD');
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ bookId: 'PSA', chapter: 1, verse: 1, reference: 'Psalms 1:1' });
    expect(searchVerses(fixture, 'god')).toHaveLength(3);
    expect(searchVerses(fixture, 'god', 1)).toHaveLength(1);
    expect(searchVerses(fixture, 'a')).toEqual([]);
    expect(searchVerses(fixture, 'not in the text')).toEqual([]);
  });
});

describe('Bible dataset validation and import', () => {
  it('accepts a LumaCast dataset', () => {
    const { dataset, error } = validateDataset(fixture);
    expect(error).toBeNull();
    expect(dataset?.id).toBe('web');
    expect(dataset?.books).toHaveLength(2);
    expect(dataset?.license).toBe('Public Domain');
  });

  it('accepts a bare books array with fallback metadata and maps aliases to canonical ids', () => {
    const raw = [{ abbrev: 'gn', name: 'Genesis', chapters: [['Verse one.']] }, { abbrev: 'jhn', name: 'John', chapters: [['For God so loved the world.']] }];
    const { dataset, error } = validateDataset(raw, { id: 'yoruba-test', name: 'Yoruba Test Bible', license: 'Operator permission', language: 'Yoruba' });
    expect(error).toBeNull();
    expect(dataset?.books.map((b) => b.id)).toEqual(['GEN', 'JHN']);
    expect(dataset?.language).toBe('Yoruba');
    expect(dataset?.id).toBe('yoruba-test');
  });

  it('normalises verse objects and whitespace', () => {
    const { dataset } = validateDataset({ id: 'x', name: 'X', license: 'Test', books: [{ id: 'jhn', name: 'John', chapters: [[{ verse: '  One   two  ' }, 'Three']] }] });
    expect(dataset?.books[0].id).toBe('JHN');
    expect(dataset?.books[0].chapters[0]).toEqual(['One two', 'Three']);
  });

  it('rejects datasets without required metadata or valid books', () => {
    expect(validateDataset(null).dataset).toBeNull();
    expect(validateDataset({}).error).toContain('books');
    expect(validateDataset({ id: 'x', name: 'X', license: '', books: [] }).dataset).toBeNull();
    expect(validateDataset([{ abbrev: 'gn', name: 'Genesis', chapters: [['a']] }]).error).toContain('id');
    expect(validateDataset({ id: 'x', name: 'X', license: 'L', books: [{ id: 'GEN', name: 'Genesis', chapters: [] }] }).error).toContain('no chapters');
    expect(validateDataset({ id: 'x', name: 'X', license: 'L', books: [{ id: 'GEN', chapters: [['a']] }, { id: 'GEN', chapters: [['b']] }] }).error).toContain('more than once');
    expect(validateDataset({ id: 'x', name: 'X', license: 'L', books: [{ id: 'GEN', chapters: [[123]] }] }).dataset).toBeNull();
    expect(validateDataset({ id: 'x', name: 'X', license: 'L', books: [{ id: '???', name: '???', chapters: [['a']] }, { id: '???', name: '???', chapters: [['b']] }] }).dataset).toBeNull();
  });
});
