import { useEffect, useRef, useState } from 'react';
import { BIBLE_BOOKS, alignPassages } from '@lumacast/bible';
import { studio, useStudio } from '../useStudio';
import { Badge, Empty, Note, Panel, Slider, Toggle } from './ui';

const SCRIPTURE_BACKGROUNDS: { label: string; value: string }[] = [
  { label: 'Dark translucent', value: 'rgba(6, 10, 18, 0.86)' },
  { label: 'Solid dark', value: '#05080e' },
  { label: 'Deep blue', value: 'rgba(8, 24, 58, 0.92)' },
  { label: 'Dark red', value: 'rgba(46, 10, 12, 0.9)' },
];

const IMPORT_EXAMPLE = `{
  "id": "yoruba-example",
  "name": "Yoruba Bible (authorised edition)",
  "language": "Yoruba",
  "license": "Your permission / licence text",
  "source": "Where you got the text",
  "books": [
    { "id": "JHN", "name": "John", "chapters": [["Verse 1 ...", "Verse 2 ..."]] }
  ]
}`;

export function BibleView() {
  const s = useStudio();
  const b = s.bible;
  const [navBook, setNavBook] = useState(b.bookId);
  const [navChapter, setNavChapter] = useState(String(b.chapter));
  const fileInput = useRef<HTMLInputElement>(null);

  useEffect(() => {
    setNavBook(b.bookId);
    setNavChapter(String(b.chapter));
  }, [b.bookId, b.chapter]);

  const primaryMeta = b.translations.find((t) => t.id === b.translationId);
  const compareMeta = b.compareId && b.compareId !== b.translationId ? b.translations.find((t) => t.id === b.compareId) : undefined;
  const chapterVerses = b.passage?.chapterVerses ?? [];
  const bookName = b.passage?.bookName ?? BIBLE_BOOKS.find((x) => x.id === b.bookId)?.name ?? b.bookId;
  const imported = b.translations.filter((t) => t.origin === 'imported');
  const aligned = alignPassages(b.passage, b.comparePassage);

  const goChapter = (book: string, chapter: number) => {
    if (!Number.isInteger(chapter) || chapter < 1) return;
    void studio.openChapter(book, chapter);
  };

  return (
    <div className="view-grid">
      <div className="stack">
        <Panel
          title="Search scripture"
          right={<Badge tone={b.loading ? 'warn' : 'info'}>{b.loading ? 'LOADING' : (primaryMeta?.origin === 'online' ? 'ONLINE' : 'LOCAL')}</Badge>}
        >
          <div className="form-row">
            <label className="field grow">
              <span>Reference or words</span>
              <input
                value={b.query}
                placeholder="John 3:16 · Psalms 23 · love"
                onChange={(e) => studio.setBibleQuery(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void studio.bibleSearch();
                }}
              />
            </label>
            <button className="btn btn-primary" onClick={() => void studio.bibleSearch()} disabled={b.loading}>Search</button>
          </div>
          <div className="grid-2">
            <label className="field">
              <span>Bible translation</span>
              <select value={b.translationId} onChange={(e) => void studio.setBibleTranslation(e.target.value)}>
                {b.translations.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} {t.origin === 'bundled' ? '(bundled)' : t.origin === 'imported' ? '(imported)' : '(online)'}
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Compare with</span>
              <select value={b.compareId} onChange={(e) => void studio.setBibleCompare(e.target.value)}>
                <option value="">No comparison</option>
                {b.translations.filter((t) => t.id !== b.translationId).map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name} {t.origin === 'bundled' ? '(bundled)' : t.origin === 'imported' ? '(imported)' : '(online)'}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {primaryMeta && (
            <p className="muted small">
              {primaryMeta.name} · {primaryMeta.origin === 'bundled' ? 'bundled public-domain file, works offline' : primaryMeta.origin === 'imported' ? 'imported dataset, works offline' : 'online public-domain provider (bible-api.com), needs internet and loads one chapter at a time'} · Licence: {primaryMeta.license}
            </p>
          )}
          {b.licenseNote && <Note>{b.licenseNote}</Note>}
          {compareMeta && (
            <p className="muted small">
              Comparison: {compareMeta.name} · Licence: {compareMeta.license}. Both verses are drawn in the overlay.
            </p>
          )}
          {b.error && <Note tone="warn">{b.error}</Note>}

          {b.hits.length > 0 && (
            <>
              <h3 className="sub">Text search results ({b.hits.length})</h3>
              <div className="verse-list">
                {b.hits.map((hit) => (
                  <button
                    key={`${hit.bookId}-${hit.chapter}-${hit.verse}`}
                    className="hit-row"
                    onClick={() => {
                      studio.setBibleQuery(hit.reference);
                      void studio.bibleSearch(hit.reference);
                    }}
                  >
                    <strong>{hit.reference}</strong>
                    <span className="muted small">{hit.text}</span>
                  </button>
                ))}
              </div>
            </>
          )}

          <h3 className="sub">Recent searches</h3>
          {b.recent.length === 0 ? (
            <Empty>No recent searches yet.</Empty>
          ) : (
            <div className="chip-row">
              {b.recent.map((r) => (
                <button
                  key={r}
                  className="chip"
                  onClick={() => {
                    studio.setBibleQuery(r);
                    void studio.bibleSearch(r);
                  }}
                >
                  {r}
                </button>
              ))}
              <button className="btn btn-mini" onClick={() => studio.clearRecentSearches()}>Clear</button>
            </div>
          )}
        </Panel>

        <Panel title="Chapter" right={<Badge tone="muted">{bookName} {b.chapter}</Badge>}>
          <div className="form-row">
            <label className="field">
              <span>Book</span>
              <select value={navBook} onChange={(e) => setNavBook(e.target.value)}>
                {BIBLE_BOOKS.map((bk) => (
                  <option key={bk.id} value={bk.id}>{bk.name}</option>
                ))}
              </select>
            </label>
            <label className="field chapter-input">
              <span>Chapter</span>
              <input
                type="number"
                min={1}
                max={150}
                value={navChapter}
                onChange={(e) => setNavChapter(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') goChapter(navBook, Number(navChapter));
                }}
              />
            </label>
            <div className="btn-row">
              <button className="btn" onClick={() => goChapter(navBook, Number(navChapter))} disabled={b.loading}>Open chapter</button>
              <button className="btn btn-mini" disabled={b.chapter <= 1 || b.loading} onClick={() => goChapter(b.bookId, b.chapter - 1)}>Previous</button>
              <button className="btn btn-mini" disabled={b.loading} onClick={() => goChapter(b.bookId, b.chapter + 1)}>Next</button>
            </div>
          </div>
          <div className="btn-row">
            <button className="btn btn-mini" onClick={() => goChapter(b.bookId, b.chapter)} disabled={b.loading || !b.passage}>Select whole chapter</button>
            <span className="muted small">
              {b.selected.length > 0 ? `${b.selected.length} verse${b.selected.length === 1 ? '' : 's'} selected` : 'Whole chapter shown'}
            </span>
          </div>
          {chapterVerses.length === 0 ? (
            <Empty>No chapter loaded. Search a reference such as John 3:16, or open a chapter above.</Empty>
          ) : (
            <div className="verse-list">
              {chapterVerses.map((v) => (
                <label key={v.verse} className={`verse-row ${b.selected.includes(v.verse) ? 'verse-picked' : ''}`}>
                  <input
                    type="checkbox"
                    checked={b.selected.includes(v.verse)}
                    onChange={(e) => studio.selectVerse(v.verse, e.target.checked)}
                  />
                  <span className="verse-num">{v.verse}</span>
                  <span>{v.text}</span>
                </label>
              ))}
            </div>
          )}
          <p className="muted small">
            Tick verses to show only those verses. Untick every box, or press “Select whole chapter”, to show the full chapter.
          </p>
        </Panel>
      </div>

      <div className="stack">
        <Panel
          title="Passage preview"
          right={
            <div className="btn-row">
              {b.preview && <Badge tone="info">ON PREVIEW</Badge>}
              {b.live && <Badge tone="live">ON PROGRAM</Badge>}
            </div>
          }
        >
          {!b.passage ? (
            <Empty>Search a verse to see it here.</Empty>
          ) : (
            <>
              <h3 className="passage-ref">{b.passage.reference}</h3>
              <p className="muted small">
                {b.passage.translationName} · Licence: {b.passage.license}
                {compareMeta ? ` · compared with ${compareMeta.name}` : ''}
              </p>
              {b.comparePassage ? (
                <div className="passage-compare">
                  {aligned.map((row) => (
                    <div key={row.verse} className="compare-pair">
                      <p className="passage-text">
                        <sup>{row.verse}</sup> {row.primary}
                      </p>
                      <p className="compare-text">
                        <sup>{row.verse}</sup> {row.other ?? '— not in this translation —'}
                      </p>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="passage-text">
                  {b.passage.verses.map((v) => (
                    <p key={v.verse}>
                      <sup>{v.verse}</sup> {v.text}
                    </p>
                  ))}
                </div>
              )}
            </>
          )}

          <div className="btn-row">
            <button className="btn btn-primary" onClick={() => studio.previewScripture()} disabled={!b.passage}>Send to preview</button>
            <button className="btn btn-primary" onClick={() => studio.takeScriptureLive()} disabled={!b.preview && !b.passage}>Take live</button>
            <button className="btn" onClick={() => studio.previewLiveScripture()} disabled={!b.passage && !b.live}>Re-preview program verse</button>
            <button className="btn" onClick={() => studio.removePreviewScripture()} disabled={!b.preview}>Remove from preview</button>
            <button className="btn btn-danger" onClick={() => studio.removeLiveScripture()} disabled={!b.live || b.live.fadeOutAtMs !== null}>Remove from program</button>
          </div>
          <div className="btn-row">
            <button className="btn btn-mini" onClick={() => studio.addScriptureFavorite()} disabled={!b.passage}>Save to favourites</button>
            <button className="btn btn-mini" onClick={() => studio.addPassageToEventList()} disabled={!b.passage}>Add to event verse list</button>
          </div>
          <Note>
            “Send to preview” shows the verse on the preview canvas only. “Take live” moves it to the program canvas, so it
            appears in recorded video and in streams that use the program output. “Remove from program” fades it out.
            Switching translations or ticking another verse updates the preview; press “Take live” again to update a verse
            that is already live.
          </Note>
        </Panel>

        <Panel title="Scripture overlay style">
          <div className="grid-2">
            <label className="field">
              <span>Template</span>
              <select value={b.template} onChange={(e) => studio.setScriptureTemplate(e.target.value as typeof b.template)}>
                <option value="lower-third">Lower-third verse</option>
                <option value="full-screen">Full-screen scripture</option>
              </select>
            </label>
            <label className="field">
              <span>Alignment (full-screen)</span>
              <select value={b.style.align} onChange={(e) => studio.setScriptureStyle({ align: e.target.value as 'left' | 'center' })}>
                <option value="left">Left</option>
                <option value="center">Center</option>
              </select>
            </label>
            <label className="field">
              <span>Text colour</span>
              <input type="color" value={b.style.color} onChange={(e) => studio.setScriptureStyle({ color: e.target.value })} />
            </label>
            <label className="field">
              <span>Accent colour</span>
              <input type="color" value={b.style.accent} onChange={(e) => studio.setScriptureStyle({ accent: e.target.value })} />
            </label>
          </div>
          <label className="field">
            <span>Background</span>
            <select value={b.style.background} onChange={(e) => studio.setScriptureStyle({ background: e.target.value })}>
              {!SCRIPTURE_BACKGROUNDS.some((x) => x.value === b.style.background) && <option value={b.style.background}>Current</option>}
              {SCRIPTURE_BACKGROUNDS.map((x) => (
                <option key={x.value} value={x.value}>{x.label}</option>
              ))}
            </select>
          </label>
          <Slider label="Font size (1080p)" value={b.style.fontSizePx} min={28} max={120} step={2} unit=" px" onChange={(v) => studio.setScriptureStyle({ fontSizePx: v })} />
          <Slider label="Fade in / out" value={b.style.fadeMs} min={0} max={2000} step={50} unit=" ms" onChange={(v) => studio.setScriptureStyle({ fadeMs: v })} />
          <div className="btn-row">
            <Toggle label="Show reference heading" checked={b.style.showHeading} onChange={(v) => studio.setScriptureStyle({ showHeading: v })} />
            <Toggle label="Show verse numbers" checked={b.style.showNumbers} onChange={(v) => studio.setScriptureStyle({ showNumbers: v })} />
            <Toggle label="Show translation label" checked={b.style.showTranslation} onChange={(v) => studio.setScriptureStyle({ showTranslation: v })} />
          </div>
        </Panel>

        <Panel title="Saved verses" right={<Badge tone="muted">{b.favorites.length + b.eventList.length}</Badge>}>
          <h3 className="sub">Favourites ({b.favorites.length})</h3>
          {b.favorites.length === 0 ? (
            <Empty>No favourite verses yet.</Empty>
          ) : (
            <div className="member-list">
              {b.favorites.map((f) => (
                <div className="row-item" key={f.id}>
                  <button className="row-name" title="Open this verse" onClick={() => void studio.openSavedScripture(f)}>
                    {f.reference} <span className="muted small">· {f.translationName}</span>
                  </button>
                  <button className="btn btn-mini btn-danger" onClick={() => studio.removeScriptureFavorite(f.id)}>Remove</button>
                </div>
              ))}
            </div>
          )}
          <h3 className="sub">Event verse list ({b.eventList.length})</h3>
          {b.eventList.length === 0 ? (
            <Empty>No event verses yet. Open a passage and press “Add to event verse list”.</Empty>
          ) : (
            <div className="member-list">
              {b.eventList.map((f) => (
                <div className="row-item" key={f.id}>
                  <button className="row-name" title="Open this verse" onClick={() => void studio.openSavedScripture(f)}>
                    {f.reference} <span className="muted small">· {f.translationName}</span>
                  </button>
                  <button className="btn btn-mini btn-danger" onClick={() => studio.removeFromEventList(f.id)}>Remove</button>
                </div>
              ))}
            </div>
          )}
        </Panel>

        <Panel title="Bible data and imports" right={<Badge tone="muted">{b.importedCount} imported</Badge>}>
          <Note>
            The studio ships with two bundled public-domain translations: World English Bible and King James Version.
            Four more public-domain English translations can be loaded one chapter at a time from bible-api.com. No
            Yoruba translation is bundled: the owner must supply Bible data they are allowed to use. Import a JSON file in
            the format below (the licence and source fields are required). Imported files stay on this computer in
            IndexedDB and work offline. This project does not grant rights to any Bible text.
          </Note>
          <div className="btn-row">
            <button className="btn btn-primary" onClick={() => fileInput.current?.click()}>Import Bible JSON file…</button>
            <input
              ref={fileInput}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void studio.importBibleFile(f);
                e.target.value = '';
              }}
            />
          </div>
          {imported.length > 0 && (
            <div className="member-list">
              {imported.map((t) => (
                <div className="row-item" key={t.id}>
                  <div className="member-main">
                    <strong>{t.name}</strong>
                    <span className="muted small">{t.id} · {t.language} · {t.license}</span>
                  </div>
                  <button className="btn btn-mini btn-danger" onClick={() => void studio.removeImportedTranslation(t.id)}>Remove</button>
                </div>
              ))}
            </div>
          )}
          <pre className="code-block">{IMPORT_EXAMPLE}</pre>
          <p className="muted small">
            A bare books array (abbrev, name, chapters) is accepted only if the file also carries id, name and licence
            fields. Book ids are GEN, EXO, … JHN, … REV; common abbreviations and full names are mapped automatically.
            The refreshed bundled files can be rebuilt with <code>python3 scripts/fetch-public-domain-bibles.py</code>.
          </p>
        </Panel>
      </div>
    </div>
  );
}
