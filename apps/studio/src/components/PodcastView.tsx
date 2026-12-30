import { useEffect, useRef, useState } from 'react';
import { studio, useStudio } from '../useStudio';
import { MARKER_LABELS, type EpisodeMetaView } from '../podcast/podcast';
import { formatBytes, formatTime } from '../lib/format';
import { Badge, Empty, Note, Panel, Slider, Toggle } from './ui';

function useTick(active: boolean) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setN((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [active]);
}

function EpisodeCard(props: { ep: EpisodeMetaView }) {
  const ep = props.ep;
  const [open, setOpen] = useState(false);
  const artInput = useRef<HTMLInputElement>(null);
  const processing = useStudio().podcast.processing;
  const upd = (patch: Parameters<typeof studio.updateEpisode>[1]) => void studio.updateEpisode(ep.id, patch);
  return (
    <div className="episode">
      <div className="episode-head">
        <div className="episode-art">
          {ep.artworkDataUrl ? <img src={ep.artworkDataUrl} alt="Episode artwork" /> : <span className="muted small">No artwork</span>}
        </div>
        <div className="episode-main">
          <strong>{ep.title}</strong>
          <span className="muted small">
            {new Date(ep.recordedAt).toLocaleString()} · {formatTime(ep.durationSec)} · {formatBytes(ep.size)} · {ep.markers.length} marker{ep.markers.length === 1 ? '' : 's'}
          </span>
          <div className="badge-row">
            {ep.status === 'ready' ? <Badge tone="ok">WAV RENDERED</Badge> : <Badge tone="muted">DRAFT</Badge>}
            {ep.lufsAfter !== null && <Badge tone="info">{ep.lufsAfter} LUFS</Badge>}
          </div>
        </div>
        <div className="row-actions">
          <button className="btn btn-mini" onClick={() => setOpen(!open)}>{open ? 'Close' : 'Edit'}</button>
          <button className="btn btn-mini btn-primary" onClick={() => void studio.renderEpisodeAudio(ep.id)} disabled={processing}>{processing ? 'Rendering…' : 'Render WAV'}</button>
        </div>
      </div>
      {open && (
        <div className="episode-body">
          <label className="field">
            <span>Title</span>
            <input value={ep.title} onChange={(e) => upd({ title: e.target.value })} />
          </label>
          <label className="field">
            <span>Show notes</span>
            <textarea rows={3} value={ep.showNotes} onChange={(e) => upd({ showNotes: e.target.value })} placeholder="Summary, speaker, scripture references..." />
          </label>
          <div className="form-row">
            <label className="field">
              <span>Artwork (JPG / PNG)</span>
              <input
                ref={artInput}
                type="file"
                accept="image/*"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void studio.addEpisodeArtwork(ep.id, f);
                  e.target.value = '';
                }}
              />
            </label>
            <label className="field">
              <span>Target loudness</span>
              <select value={ep.targetLufs} onChange={(e) => upd({ targetLufs: Number(e.target.value) })}>
                <option value={-14}>-14 LUFS (streaming)</option>
                <option value={-16}>-16 LUFS (podcast)</option>
                <option value={-19}>-19 LUFS (spoken word, EBU R128)</option>
                <option value={-23}>-23 LUFS (broadcast)</option>
              </select>
            </label>
          </div>
          <div className="grid-2">
            <label className="field">
              <span>Trim start (seconds)</span>
              <input type="number" min={0} max={ep.durationSec} step={0.1} value={ep.trimStartSec} onChange={(e) => upd({ trimStartSec: Number(e.target.value) })} />
            </label>
            <label className="field">
              <span>Trim end (0 = to the end)</span>
              <input type="number" min={0} max={ep.durationSec} step={0.1} value={ep.trimEndSec} onChange={(e) => upd({ trimEndSec: Number(e.target.value) })} />
            </label>
          </div>
          <Toggle label="Speech enhancement (high-pass, de-mud, presence lift, gentle compression)" checked={ep.enhance} onChange={(v) => upd({ enhance: v })} />
          {(ep.lufsBefore !== null || ep.lufsAfter !== null) && (
            <p className="muted small">Measured loudness before: {ep.lufsBefore !== null ? `${ep.lufsBefore} LUFS` : 'n/a'} · after: {ep.lufsAfter !== null ? `${ep.lufsAfter} LUFS` : 'n/a'} · WAV size {ep.processedSize ? formatBytes(ep.processedSize) : '—'}</p>
          )}
        </div>
      )}
      <div className="episode-foot">
        <button className="btn btn-mini btn-primary" onClick={() => void studio.downloadEpisode(ep.id, 'processed')} disabled={!ep.hasProcessed}>Download WAV</button>
        <button className="btn btn-mini" onClick={() => void studio.downloadEpisode(ep.id, 'original')} disabled={!ep.hasAudio}>Download original</button>
        <button className="btn btn-mini" onClick={() => studio.downloadEpisodePackage(ep.id)} disabled={!ep.hasProcessed}>Download publish package (JSON)</button>
        <button className="btn btn-mini btn-danger" onClick={() => void studio.deleteEpisode(ep.id)}>Delete</button>
      </div>
    </div>
  );
}

export function PodcastView() {
  const s = useStudio();
  const p = s.podcast;
  const [customLabel, setCustomLabel] = useState('');
  const r = s.recorders.podcast;
  useTick(r.active);
  const elapsed = p.active && p.startedAtMs ? (Date.now() - p.startedAtMs) / 1000 : 0;
  const running = s.audio.status === 'running';

  return (
    <div className="view-grid">
      <Panel
        title="Podcast recorder"
        right={p.active ? <Badge tone="live">REC {formatTime(elapsed)}</Badge> : <Badge tone="muted">IDLE</Badge>}
      >
        {!running && <Note tone="warn">Start the audio engine in the Audio tab first. The podcast recorder records the local mix and needs no internet connection.</Note>}
        <p className="muted small">
          The podcast bus has its own gain, its own recorder and its own files. It keeps recording when streaming stops, the
          internet drops or a destination fails.
        </p>
        <div className="btn-row">
          {!p.active ? (
            <button className="btn btn-primary" onClick={() => void studio.startPodcast()} disabled={!running}>Start podcast recording</button>
          ) : (
            <button className="btn btn-danger" onClick={() => void studio.stopPodcast()}>Stop and save episode</button>
          )}
          <div className="pod-gain">
            <Slider label="Podcast bus gain" value={s.audio.podcastGainDb} min={-24} max={12} step={0.5} onChange={(v) => studio.setPodcastGainDb(v)} format={(v) => `${v > 0 ? '+' : ''}${v} dB`} />
          </div>
        </div>
        {p.error && <Note tone="warn">{p.error}</Note>}
        <div className="marker-add">
          <span className="muted small">Add marker at {formatTime(elapsed)}:</span>
          <div className="btn-row">
            {MARKER_LABELS.map((label) => (
              <button key={label} className="btn btn-mini" disabled={!p.active} onClick={() => studio.addPodcastMarker(label)}>
                {label}
              </button>
            ))}
          </div>
          <div className="inline-add">
            <input placeholder="Custom marker" value={customLabel} onChange={(e) => setCustomLabel(e.target.value)} disabled={!p.active} />
            <button
              className="btn btn-mini"
              disabled={!p.active || !customLabel.trim()}
              onClick={() => {
                studio.addPodcastMarker(customLabel);
                setCustomLabel('');
              }}
            >
              Add marker
            </button>
          </div>
        </div>
        {p.markers.length > 0 && (
          <div className="marker-list">
            {p.markers.map((m) => (
              <div className="marker-row" key={m.id}>
                <span className="mono">{formatTime(m.timeSec)}</span>
                <span>{m.label}</span>
                <button className="btn btn-mini" onClick={() => studio.removePodcastMarker(m.id)}>✕</button>
              </div>
            ))}
          </div>
        )}
        <Note>
          Markers become chapter entries in the publish package. The original recording is kept until you delete the episode.
        </Note>
        <Note tone="warn">
          Export workflow for Spotify: render the WAV, download the WAV, artwork and publish package, then upload them in Spotify
          for Creators (or your RSS host). There is no public Spotify API for episode upload, so this build does not pretend to
          publish to Spotify directly. Podcast distribution by RSS is not built in this version.
        </Note>
      </Panel>

      <Panel title="Episodes" right={<Badge tone="muted">{p.episodes.length}</Badge>}>
        {p.episodes.length === 0 ? (
          <Empty>No episodes yet. Record a podcast to create the first episode. You can then trim it, add markers and artwork, normalise loudness and export a WAV.</Empty>
        ) : (
          <div className="episode-list">
            {p.episodes.map((ep) => (
              <EpisodeCard key={ep.id} ep={ep} />
            ))}
          </div>
        )}
        <Note>
          Quality note: source separation into vocals, drums, bass and other instruments is not available in this browser build.
          Loudness is measured with an ITU-R BS.1770-style approximation, not a certified meter.
        </Note>
      </Panel>
    </div>
  );
}
