import { useState } from 'react';
import { studio, useStudio } from '../useStudio';
import { PLATFORM_PRESETS } from '../streaming/presets';
import { maskKey, RTMP_UNAVAILABLE_NOTE, SIMULATED_NOTE, summarizeDestinations, type DestinationState, type StreamStatus, type StreamTransport } from '../streaming/state';
import { Badge, Empty, Note, Panel, type BadgeTone } from './ui';

const STATUS_TONE: Record<StreamStatus, BadgeTone> = {
  idle: 'muted',
  connecting: 'warn',
  live: 'live',
  reconnecting: 'warn',
  error: 'err',
  stopped: 'muted',
};
const STATUS_LABEL: Record<StreamStatus, string> = {
  idle: 'Idle',
  connecting: 'Connecting',
  live: 'Live',
  reconnecting: 'Reconnecting',
  error: 'Error',
  stopped: 'Stopped',
};

function DestinationCard(props: { dest: DestinationState }) {
  const d = props.dest;
  const [showKey, setShowKey] = useState(false);
  const active = d.status === 'live' || d.status === 'connecting' || d.status === 'reconnecting';
  const patch = (p: Partial<DestinationState>) => studio.updateDestination(d.id, p);
  return (
    <div className={`dest-card dest-${d.status}`}>
      <div className="dest-head">
        <div className="dest-title">
          <strong>{d.name}</strong>
          <Badge tone={STATUS_TONE[d.status]}>{STATUS_LABEL[d.status]}</Badge>
          {d.simulated && <Badge tone="sim">SIMULATED</Badge>}
        </div>
        <div className="dest-stats">
          {d.status === 'live' ? (
            <span className="mono">{d.simulated ? `target ${d.targetBitrateKbps}` : `${d.bitrateKbps}`} kbps</span>
          ) : (
            <span className="muted small">target {d.targetBitrateKbps} kbps</span>
          )}
          {d.attempts > 0 && <span className="muted small">retries: {d.attempts}</span>}
        </div>
      </div>
      {d.status === 'live' && d.simulated && <Note tone="warn">{SIMULATED_NOTE}</Note>}
      {d.error && d.status !== 'live' && <Note tone="warn">{d.error}</Note>}

      <div className="grid-2">
        <label className="field">
          <span>Transport</span>
          <select value={d.transport} onChange={(e) => patch({ transport: e.target.value as StreamTransport })}>
            <option value="rtmp">RTMP / RTMPS (needs relay)</option>
            <option value="whip">WHIP endpoint (WebRTC, direct)</option>
            <option value="test">Test mode (simulated, sends nothing)</option>
          </select>
        </label>
        <label className="field">
          <span>Target bitrate</span>
          <select value={d.targetBitrateKbps} onChange={(e) => patch({ targetBitrateKbps: Number(e.target.value) })}>
            {[2500, 4000, 5000, 6000, 8000, 9000].map((b) => (
              <option key={b} value={b}>{b} kbps</option>
            ))}
          </select>
        </label>
      </div>
      <label className="field">
        <span>{d.transport === 'whip' ? 'WHIP endpoint URL' : 'Ingest URL (from the platform dashboard)'}</span>
        <input
          type="url"
          value={d.ingestUrl}
          placeholder={d.transport === 'whip' ? 'https://relay.example.com/whip' : 'rtmps://...'}
          onChange={(e) => patch({ ingestUrl: e.target.value })}
          spellCheck={false}
        />
      </label>
      <label className="field">
        <span>{d.transport === 'whip' ? 'Bearer token (optional)' : 'Stream key'}</span>
        <div className="inline-add">
          <input
            type={showKey ? 'text' : 'password'}
            value={showKey ? d.streamKey : maskKey(d.streamKey)}
            placeholder="Paste the stream key"
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => {
              setShowKey(true);
              patch({ streamKey: e.target.value });
            }}
            onFocus={() => setShowKey(true)}
            onBlur={() => setShowKey(false)}
          />
        </div>
      </label>
      <div className="dest-foot">
        <label className="toggle">
          <input type="checkbox" checked={d.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
          <span>Enabled</span>
        </label>
        <div className="btn-row">
          {!active ? (
            <button className={`btn btn-mini ${d.transport === 'test' ? '' : 'btn-primary'}`} onClick={() => void studio.startDestination(d.id)}>
              Start
            </button>
          ) : (
            <button className="btn btn-mini btn-danger" onClick={() => void studio.stopDestination(d.id)}>Stop</button>
          )}
          <button className="btn btn-mini" onClick={() => void studio.restartDestination(d.id)} disabled={!active}>Restart</button>
          <button className="btn btn-mini" onClick={() => void studio.removeDestination(d.id)} disabled={active}>Remove</button>
        </div>
      </div>
      {d.transport === 'rtmp' && <p className="muted small">{RTMP_UNAVAILABLE_NOTE}</p>}
      {d.transport === 'whip' && (
        <p className="muted small">
          Sends the program to a WHIP ingestion relay over WebRTC. The relay is responsible for pushing RTMP to the platform.
          Stream keys stay in memory and are not written to disk.
        </p>
      )}
    </div>
  );
}

export function StreamView() {
  const s = useStudio();
  const [platform, setPlatform] = useState('youtube');
  const summary = summarizeDestinations(s.streams);
  const enabled = s.streams.filter((d) => d.enabled).length;

  return (
    <div className="view-grid">
      <Panel
        title="Streaming destinations"
        right={<Badge tone={summary.live > 0 ? 'live' : 'muted'}>{summary.live} live / {summary.total}</Badge>}
      >
        <div className="form-row">
          <label className="field grow">
            <span>Add a destination</span>
            <select value={platform} onChange={(e) => setPlatform(e.target.value)}>
              {PLATFORM_PRESETS.map((p) => (
                <option key={p.id} value={p.id}>{p.name}</option>
              ))}
            </select>
          </label>
          <button className="btn btn-primary" onClick={() => studio.addDestination(platform)}>Add destination</button>
        </div>
        <p className="muted small">{PLATFORM_PRESETS.find((p) => p.id === platform)?.note}</p>

        <div className="summary-row">
          <div><span className="muted small">Live now</span><strong>{summary.live}{summary.simulatedLive > 0 ? ` (${summary.simulatedLive} simulated)` : ''}</strong></div>
          <div><span className="muted small">Live bitrate</span><strong>{summary.liveBitrateKbps} kbps</strong></div>
          <div><span className="muted small">Target uplink</span><strong>{summary.targetBitrateKbps} kbps</strong></div>
          <div><span className="muted small">Errors</span><strong className={summary.error > 0 ? 'text-err' : ''}>{summary.error}</strong></div>
        </div>
        <Note tone="warn">
          Seven destinations at 6 Mbps each need about 42 Mbps of steady upload bandwidth. Check your uplink before an event,
          and remember that every platform must receive its own encoded stream. Each destination has its own status, bitrate,
          retries, restart and stop control; one failing destination does not stop the others.
        </Note>
        <div className="btn-row">
          <button className="btn btn-primary" onClick={() => void studio.startAllEnabled()} disabled={enabled === 0}>Start all enabled</button>
          <button className="btn btn-danger" onClick={() => void studio.stopAllStreams()} disabled={summary.live + summary.connecting === 0}>Stop all</button>
        </div>
      </Panel>

      <Panel title="Destinations" right={<Badge tone="muted">{s.streams.length}</Badge>}>
        {s.streams.length === 0 ? (
          <Empty>No destinations yet. Add YouTube, Facebook, TikTok, Instagram, Twitch, LinkedIn, X, a custom RTMP server, or a WHIP endpoint. Up to 12 destinations can run side by side.</Empty>
        ) : (
          <div className="dest-list">
            {s.streams.map((d) => (
              <DestinationCard key={d.id} dest={d} />
            ))}
          </div>
        )}
        <Note>
          This browser build can send directly only over WHIP (WebRTC). RTMP/RTMPS push to the named platforms needs a relay or
          the native desktop engine, which is not included in this build. Test mode is clearly marked as a simulation and sends
          no data. Stream keys are kept in memory only and are never shown in full.
        </Note>
      </Panel>
    </div>
  );
}
