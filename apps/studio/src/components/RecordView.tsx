import { useEffect, useState } from 'react';
import { studio, useStudio } from '../useStudio';
import { formatBytes, formatTime } from '../lib/format';
import type { RecKey } from '../studio/types';
import { Badge, Empty, Note, Panel } from './ui';

function useTick(active: boolean) {
  const [, setN] = useState(0);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => setN((n) => n + 1), 500);
    return () => clearInterval(t);
  }, [active]);
}

const ITEMS: { key: RecKey; title: string; desc: string }[] = [
  { key: 'master', title: 'Final stereo mix', desc: 'Processed main L/R after EQ, dynamics and the master fader. Saved as WebM/Opus.' },
  { key: 'raw', title: 'Original input', desc: 'Pre-processing signal straight from the audio device. Live input only.' },
  { key: 'channels', title: 'Input channels', desc: 'One mono file per input channel, post-fader.' },
  { key: 'video', title: 'Program video', desc: 'Program canvas (scenes, cameras, overlays) with the stereo mix. Saved as WebM.' },
];

function RecorderCard(props: { item: { key: RecKey; title: string; desc: string } }) {
  const s = useStudio();
  const { key, title, desc } = props.item;
  const r = s.recorders[key];
  useTick(r.active);
  const elapsed = r.active && r.startedAtMs ? (Date.now() - r.startedAtMs) / 1000 : 0;
  return (
    <div className={`rec-card ${r.active ? 'rec-on' : ''}`}>
      <div className="rec-head">
        <strong>{title}</strong>
        {r.active ? <Badge tone="live">REC {formatTime(elapsed)}</Badge> : r.error ? <Badge tone="err">ERROR</Badge> : <Badge tone="muted">IDLE</Badge>}
      </div>
      <p className="muted small">{desc}</p>
      {r.active && <p className="mono small">{formatBytes(r.bytes)} written · recording to this computer</p>}
      {r.error && <Note tone="warn">{r.error}</Note>}
      <div className="btn-row">
        {!r.active ? (
          <button className="btn btn-primary btn-mini" onClick={() => void studio.startRecording(key)}>Start recording</button>
        ) : (
          <button className="btn btn-danger btn-mini" onClick={() => void studio.stopRecording(key)}>Stop and save</button>
        )}
      </div>
    </div>
  );
}

export function RecordView() {
  const s = useStudio();
  const anyActive = Object.values(s.recorders).some((r) => r.active);
  useTick(anyActive);
  const pct = s.storage.quota > 0 ? Math.min(100, (s.storage.usage / s.storage.quota) * 100) : 0;
  const running = s.audio.status === 'running';

  return (
    <div className="view-grid">
      <Panel
        title="Local recording"
        right={<Badge tone={anyActive ? 'live' : 'muted'}>{anyActive ? 'RECORDING' : 'IDLE'}</Badge>}
      >
        {!running && <Note tone="warn">The audio engine is stopped. Start it in the Audio tab before recording audio. Video recording works without audio, but the files will have no sound.</Note>}
        <div className="rec-grid">
          {ITEMS.map((item) => (
            <RecorderCard key={item.key} item={item} />
          ))}
          <div className="rec-card">
            <div className="rec-head">
              <strong>Podcast episode</strong>
              {s.recorders.podcast.active ? <Badge tone="live">REC</Badge> : <Badge tone="muted">IDLE</Badge>}
            </div>
            <p className="muted small">Independent podcast recording with markers and editing. Open the Podcast tab.</p>
            <button className="btn btn-mini" onClick={() => studio.setTab('podcast')}>Open Podcast tab</button>
          </div>
        </div>
        <Note>
          Every file is written on this computer first. Recording continues if the internet, the backend, a phone camera or any
          streaming destination fails. Files are named with the event name, date and time, for example
          2026-12-30_0930_sunday-service_master-mix.webm.
        </Note>
        <div className="storage">
          <div className="storage-head">
            <span className="muted small">Local storage used by this browser</span>
            <span className="mono small">{formatBytes(s.storage.usage)} {s.storage.quota > 0 ? `/ ${formatBytes(s.storage.quota)}` : ''}</span>
          </div>
          <div className="storage-track"><div className="storage-fill" style={{ width: `${pct}%` }} /></div>
          {pct > 85 && <Note tone="warn">Storage is almost full. Download and remove old recordings before the event.</Note>}
        </div>
      </Panel>

      <Panel title="Recording library" right={<Badge tone="muted">{s.recordings.length}</Badge>}>
        {s.recordings.length === 0 ? (
          <Empty>No recordings yet. Finished recordings appear here for download or removal. They are stored in this browser (IndexedDB).</Empty>
        ) : (
          <div className="rec-list">
            {s.recordings.map((rec) => (
              <div className="rec-row" key={rec.id}>
                <div className="rec-row-main">
                  <span className="mono small rec-name">{rec.name}</span>
                  <span className="muted small">
                    {rec.category} · {formatTime(rec.durationSec)} · {formatBytes(rec.size)} · {new Date(rec.createdAt).toLocaleString()}
                  </span>
                  {rec.note && <span className="muted small">{rec.note}</span>}
                </div>
                <div className="row-actions">
                  <button className="btn btn-mini btn-primary" onClick={() => void studio.downloadRecording(rec.id)} disabled={!rec.hasBlob}>Download</button>
                  <button className="btn btn-mini btn-danger" onClick={() => void studio.deleteRecording(rec.id)}>Delete</button>
                </div>
              </div>
            ))}
          </div>
        )}
        <Note>
          Recovery: recordings are saved when a recording stops. If the browser closes while recording, the partial file cannot be
          recovered in this build. Keep the Studio tab open during an event.
        </Note>
      </Panel>
    </div>
  );
}
