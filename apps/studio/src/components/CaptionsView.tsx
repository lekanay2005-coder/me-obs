import { useEffect, useState } from 'react';
import {
  CAPTION_LANGUAGE_IDS, CAPTION_LANGUAGES, formatTimestamp,
  type CaptionAlign, type CaptionPosition, type CaptionSegment,
} from '@lumacast/captions';
import { studio, useStudio } from '../useStudio';
import { Badge, Empty, Note, Panel, Slider, Toggle } from './ui';

const BACKGROUND_PRESETS: { label: string; value: string }[] = [
  { label: 'Dark translucent', value: 'rgba(6, 10, 18, 0.78)' },
  { label: 'Solid black', value: 'rgba(0, 0, 0, 0.94)' },
  { label: 'Deep blue', value: 'rgba(10, 30, 66, 0.86)' },
  { label: 'None', value: 'transparent' },
];

function CaptionRow(props: { seg: CaptionSegment }) {
  const { seg } = props;
  const [draft, setDraft] = useState(seg.text);
  useEffect(() => {
    setDraft(seg.text);
  }, [seg.text]);
  const commit = () => {
    if (draft.trim() && draft !== seg.text) studio.editCaption(seg.id, draft);
    else if (!draft.trim()) setDraft(seg.text);
  };
  const notTranslated = seg.mode === 'translate' && !seg.translated;
  return (
    <div className="caption-row">
      <span className="muted small caption-time">
        {formatTimestamp(seg.startMs, '.')} → {formatTimestamp(seg.final ? seg.endMs : seg.lastUpdateMs, '.')}
      </span>
      <input
        className="caption-text"
        aria-label={`Caption text ${seg.id}`}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            commit();
            (e.target as HTMLInputElement).blur();
          }
          if (e.key === 'Escape') setDraft(seg.text);
        }}
        title="Edit the caption text. Press Enter or leave the field to save the correction."
      />
      <div className="caption-tags">
        {seg.final ? <Badge tone="ok">FINAL</Badge> : <Badge tone="warn">INTERIM</Badge>}
        {seg.edited && <Badge tone="info">EDITED</Badge>}
        {notTranslated && <Badge tone="warn">NOT TRANSLATED</Badge>}
        {seg.sourceText && seg.sourceText !== seg.text && (
          <span className="muted small" title={`Recognised text: ${seg.sourceText}`}>source text kept</span>
        )}
        <button className="btn btn-mini btn-danger" title="Delete this caption" onClick={() => studio.deleteCaption(seg.id)}>✕</button>
      </div>
    </div>
  );
}

export function CaptionsView() {
  const s = useStudio();
  const c = s.captions;
  const lang = CAPTION_LANGUAGES[c.language];
  const [tokenDraft, setTokenDraft] = useState('');
  const [showAll, setShowAll] = useState(false);

  const segments = showAll ? c.segments : c.segments.slice(-40);
  const finals = c.segments.filter((seg) => seg.final && seg.text.trim()).length;

  return (
    <div className="view-grid">
      <div className="stack">
        <Panel
          title="Live captions"
          right={c.listening ? <Badge tone="live">LISTENING</Badge> : <Badge tone="muted">IDLE</Badge>}
        >
          <Note>
            Languages are limited to Yoruba and Nigerian Pidgin. Captions are drawn on the preview and program canvases
            in the Produce tab, so they are part of recordings and streams made from the program output. More languages
            can be added later without changing the caption queue.
          </Note>
          <div className="grid-2">
            <label className="field">
              <span>Caption language</span>
              <select value={c.language} onChange={(e) => studio.setCaptionLanguage(e.target.value as typeof c.language)}>
                {CAPTION_LANGUAGE_IDS.map((id) => (
                  <option key={id} value={id}>{CAPTION_LANGUAGES[id].label}</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span>Mode</span>
              <select value={c.mode} onChange={(e) => studio.setCaptionMode(e.target.value as typeof c.mode)}>
                <option value="verbatim">Verbatim transcript</option>
                <option value="translate">Translate to {lang.label}</option>
              </select>
            </label>
          </div>
          <p className="muted small">{lang.note}</p>
          {c.mode === 'translate' && (
            <Note tone="warn">
              Translate mode shows a translation only when the recogniser returns one (the HTTP endpoint sets a
              <code> translation </code> field). Without it the caption stays verbatim and is marked NOT TRANSLATED. The
              browser engine does not translate.
            </Note>
          )}

          <div className="grid-2">
            <label className="field">
              <span>Recognition source</span>
              <select value={c.source} onChange={(e) => studio.setCaptionSource(e.target.value as typeof c.source)}>
                <option value="browser">Browser speech engine (Web Speech API)</option>
                <option value="http">Local or remote HTTP endpoint</option>
                <option value="simulated">Simulated transcript (demo, no microphone)</option>
              </select>
            </label>
            <div className="field">
              <span>Overlay output</span>
              <Toggle label="Show captions on program output" checked={c.enabled} onChange={(v) => studio.setCaptionEnabled(v)} />
              <Toggle label="Show captions on preview" checked={c.showInPreview} onChange={(v) => studio.setCaptionShowInPreview(v)} />
            </div>
          </div>

          {c.source === 'browser' && !c.browserSupported && (
            <Note tone="warn">
              This browser has no built-in speech recognition. Use a Chromium-based browser, an HTTP endpoint, or the
              simulated transcript.
            </Note>
          )}
          {c.source === 'simulated' && (
            <Note tone="warn">
              SIMULATED transcript: a scripted demo text. No microphone is used and no speech is recognised. Use it only
              to try the overlay, corrections and export.
            </Note>
          )}
          {c.source === 'http' && (
            <>
              <label className="field">
                <span>Transcription endpoint URL</span>
                <input
                  type="url"
                  value={c.httpUrl}
                  placeholder="http://127.0.0.1:8080/inference"
                  onChange={(e) => studio.setCaptionHttpUrl(e.target.value)}
                />
              </label>
              <div className="form-row">
                <label className="field grow">
                  <span>Bearer token (optional, kept in memory only)</span>
                  <input
                    type="password"
                    autoComplete="off"
                    value={tokenDraft}
                    placeholder={c.httpHasToken ? 'Token set for this session' : 'No token'}
                    onChange={(e) => setTokenDraft(e.target.value)}
                  />
                </label>
                <button
                  className="btn"
                  onClick={() => {
                    studio.setCaptionHttpToken(tokenDraft);
                    setTokenDraft('');
                  }}
                >
                  Use token
                </button>
                {c.httpHasToken && (
                  <button
                    className="btn"
                    onClick={() => {
                      studio.setCaptionHttpToken('');
                      setTokenDraft('');
                    }}
                  >
                    Clear token
                  </button>
                )}
              </div>
              <Note>
                Every 3 seconds a complete audio chunk (WebM/Opus) is POSTed to this URL. The endpoint must return JSON
                like <code>{'{ "text": "…", "final": true, "confidence": 0.9, "translation": "…" }'}</code>. Headers
                <code> X-Lumacast-Language </code> and <code> X-Lumacast-Mode </code> describe the request. The token is
                never saved, logged or shown in error messages. See README.md for the full contract.
              </Note>
            </>
          )}

          <div className="btn-row">
            {c.listening ? (
              <button className="btn btn-danger" onClick={() => studio.stopCaptions()}>Stop listening</button>
            ) : (
              <button className="btn btn-primary" onClick={() => void studio.startCaptions()}>Start listening</button>
            )}
            <button className="btn" onClick={() => studio.exportCaptions('srt')} disabled={finals === 0}>Export SRT</button>
            <button className="btn" onClick={() => studio.exportCaptions('vtt')} disabled={finals === 0}>Export WebVTT</button>
            <button className="btn" onClick={() => studio.clearCaptions()} disabled={c.listening || c.segments.length === 0}>Clear captions</button>
          </div>
          {c.status && <p className="muted small">Status: {c.status}</p>}
          {c.limitation && <Note tone="warn">{c.limitation}</Note>}
        </Panel>

        <Panel title="Caption style" right={<Badge tone="muted">{lang.label}</Badge>}>
          <Slider label="Font size (1080p)" value={c.style.fontSizePx} min={24} max={96} step={2} unit=" px" onChange={(v) => studio.setCaptionStyle({ fontSizePx: v })} />
          <Slider label="Maximum lines" value={c.style.maxLines} min={1} max={4} step={1} onChange={(v) => studio.setCaptionStyle({ maxLines: v })} />
          <div className="grid-2">
            <label className="field">
              <span>Position</span>
              <select value={c.style.position} onChange={(e) => studio.setCaptionStyle({ position: e.target.value as CaptionPosition })}>
                <option value="bottom">Bottom</option>
                <option value="lower-third">Lower third (above a lower-third scripture)</option>
                <option value="center">Center</option>
                <option value="top">Top</option>
              </select>
            </label>
            <label className="field">
              <span>Alignment</span>
              <select value={c.style.align} onChange={(e) => studio.setCaptionStyle({ align: e.target.value as CaptionAlign })}>
                <option value="center">Center</option>
                <option value="left">Left</option>
                <option value="right">Right</option>
              </select>
            </label>
            <label className="field">
              <span>Text colour</span>
              <input type="color" value={c.style.color} onChange={(e) => studio.setCaptionStyle({ color: e.target.value })} />
            </label>
            <label className="field">
              <span>Background</span>
              <select value={c.style.background} onChange={(e) => studio.setCaptionStyle({ background: e.target.value })}>
                {!BACKGROUND_PRESETS.some((b) => b.value === c.style.background) && (
                  <option value={c.style.background}>Current</option>
                )}
                {BACKGROUND_PRESETS.map((b) => (
                  <option key={b.value} value={b.value}>{b.label}</option>
                ))}
              </select>
            </label>
          </div>
          <div className="btn-row">
            <Toggle label="Show speaker label" checked={c.style.showSpeaker} onChange={(v) => studio.setCaptionStyle({ showSpeaker: v })} />
            <Toggle label="Show confidence and status" checked={c.style.showConfidence} onChange={(v) => studio.setCaptionStyle({ showConfidence: v })} />
          </div>
        </Panel>
      </div>

      <Panel
        title={`Caption queue (${c.segments.length})`}
        right={
          <div className="btn-row">
            <Badge tone={finals > 0 ? 'ok' : 'muted'}>{finals} final</Badge>
            <Toggle label="Show all" checked={showAll} onChange={setShowAll} />
          </div>
        }
      >
        <Note>
          Incomplete captions update as recognition improves and close after a 1.5 second pause. Edit any line to make a
          manual correction; corrected lines are saved as final. Exports include final captions only, with timestamps
          from the start of the caption session. Manual corrections are kept in this browser profile.
        </Note>
        {segments.length === 0 ? (
          <Empty>No captions yet. Press Start listening, or use the simulated transcript to try the overlay and export.</Empty>
        ) : (
          <div className="caption-list">
            {[...segments].reverse().map((seg) => (
              <CaptionRow key={seg.id} seg={seg} />
            ))}
          </div>
        )}
        <p className="muted small">
          Recognition accuracy for Yoruba and Nigerian Pidgin has not been tested with real speech in this build. Mixed
          language and noisy rooms lower accuracy. Use manual correction and the confidence display for live events.
        </p>
      </Panel>
    </div>
  );
}
