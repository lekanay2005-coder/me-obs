import { studio, useStudio } from '../useStudio';
import { DEFAULT_PARAMS, type StripView } from '../audio/engine';
import type { ParamView } from '../audio/types';
import { formatDb } from '../lib/format';
import { Badge, Empty, Note, Panel, Slider, Toggle } from './ui';
import { StereoMeter } from './Meter';

const CHANNEL_NAMES = ['Input 1', 'Input 2', 'Input 3', 'Input 4', 'Input 5', 'Input 6', 'Input 7', 'Input 8'];

function channelLabel(index: number, channels: number): string {
  if (channels === 2) return index === 0 ? 'Main L' : 'Main R';
  return CHANNEL_NAMES[index] ?? `Input ${index + 1}`;
}

function StripCard(props: { strip: StripView; channels: number }) {
  const { strip, channels } = props;
  const i = strip.index;
  const p = strip.params;
  const set = (key: keyof ParamView | 'volumeDb' | 'pan' | 'mute' | 'solo', value: number | boolean) => studio.setStripParam(i, key, value);
  const compOn = p.compRatio > 1.01;
  return (
    <div className={`strip ${strip.silent ? 'strip-silent' : ''}`}>
      <div className="strip-head">
        <strong>{channelLabel(i, channels)}</strong>
        <div className="strip-buttons">
          <button className={`btn btn-mini ${strip.mute ? 'btn-danger' : ''}`} onClick={() => set('mute', !strip.mute)} title="Mute this channel">Mute</button>
          <button className={`btn btn-mini ${strip.solo ? 'btn-ok' : ''}`} onClick={() => set('solo', !strip.solo)} title="Solo this channel">Solo</button>
        </div>
      </div>
      <label className="field">
        <span>Capture channel</span>
        <select value={strip.sourceChannel} onChange={(e) => studio.setChannelRoute(i, Number(e.target.value))}>
          {Array.from({ length: channels }, (_, channel) => <option key={channel} value={channel}>Channel {channel + 1}</option>)}
        </select>
      </label>
      <Slider compact label="Fader" value={strip.volumeDb} min={-40} max={12} step={0.5} onChange={(v) => set('volumeDb', v)} format={(v) => `${formatDb(v)} dB`} />
      <Slider compact label="Pan" value={strip.pan} min={-1} max={1} step={0.05} onChange={(v) => set('pan', v)} format={(v) => (v === 0 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`)} />

      <div className="strip-section">Filters</div>
      <Slider compact label="High-pass" value={p.hpfHz} min={20} max={200} step={5} onChange={(v) => set('hpfHz', v)} format={(v) => `${v} Hz`} />
      <div className="strip-section">EQ</div>
      <Slider compact label="Low 120 Hz" value={p.eqLowDb} min={-12} max={12} step={0.5} onChange={(v) => set('eqLowDb', v)} format={(v) => `${formatDb(v)} dB`} />
      <Slider compact label="Low-mid 300 Hz" value={p.eqLowMidDb} min={-12} max={12} step={0.5} onChange={(v) => set('eqLowMidDb', v)} format={(v) => `${formatDb(v)} dB`} />
      <Slider compact label="Mid 1.2 kHz" value={p.eqMidDb} min={-12} max={12} step={0.5} onChange={(v) => set('eqMidDb', v)} format={(v) => `${formatDb(v)} dB`} />
      <Slider compact label="Presence 3 kHz" value={p.eqPresenceDb} min={-12} max={12} step={0.5} onChange={(v) => set('eqPresenceDb', v)} format={(v) => `${formatDb(v)} dB`} />
      <Slider compact label="High 8 kHz" value={p.eqHighDb} min={-12} max={12} step={0.5} onChange={(v) => set('eqHighDb', v)} format={(v) => `${formatDb(v)} dB`} />

      <div className="strip-section">Noise gate</div>
      <Slider compact label="Gate threshold" value={p.gateThresholdDb} min={-80} max={-15} step={1} onChange={(v) => set('gateThresholdDb', v)} format={(v) => `${v} dB`} />
      <div className="strip-section">Compressor</div>
      <Slider compact label="Threshold" value={p.compThresholdDb} min={-45} max={-6} step={1} disabled={!compOn} onChange={(v) => set('compThresholdDb', v)} format={(v) => `${v} dB`} />
      <Slider compact label="Ratio" value={p.compRatio} min={1} max={8} step={0.1} onChange={(v) => set('compRatio', Number(v.toFixed(2)))} format={(v) => (v <= 1.01 ? 'Off' : `${v.toFixed(1)}:1`)} />
      <Slider compact label="Make-up" value={p.compMakeupDb} min={0} max={12} step={0.5} disabled={!compOn} onChange={(v) => set('compMakeupDb', v)} format={(v) => `${formatDb(v)} dB`} />
      <button
        className="btn btn-mini"
        onClick={() => {
          const d = DEFAULT_PARAMS;
          (['hpfHz', 'eqLowDb', 'eqLowMidDb', 'eqMidDb', 'eqPresenceDb', 'eqHighDb', 'gateThresholdDb', 'compThresholdDb', 'compRatio', 'compMakeupDb'] as const).forEach((k) => set(k, d[k]));
          set('volumeDb', 0);
          set('pan', 0);
        }}
      >
        Reset channel
      </button>
    </div>
  );
}

export function AudioView() {
  const s = useStudio();
  const a = s.audio;
  const running = a.status === 'running';
  const isTest = a.mode === 'test';

  return (
    <div className="view-grid">
      <Panel
        title="Audio engine"
        right={
          running ? (
            <Badge tone={isTest ? 'sim' : 'ok'}>{isTest ? 'TEST SIGNAL' : 'LIVE INPUT'}</Badge>
          ) : a.status === 'starting' ? (
            <Badge tone="warn">STARTING</Badge>
          ) : a.status === 'error' ? (
            <Badge tone="err">ERROR</Badge>
          ) : (
            <Badge tone="muted">STOPPED</Badge>
          )
        }
      >
        <div className="form-row">
          <label className="field grow">
            <span>Audio input device</span>
            <select value={s.selectedAudioDevice} onChange={(e) => studio.setSelectedAudioDevice(e.target.value)} disabled={running}>
              <option value="">System default input</option>
              {s.devices.audio.map((d, i) => (
                <option key={d.deviceId || i} value={d.deviceId}>
                  {d.isXR18 ? '★ ' : ''}{d.label}
                </option>
              ))}
            </select>
          </label>
          <button className="btn" onClick={() => void studio.allowDeviceAccess()} title="Ask the browser for microphone access so device names become visible">
            Show device names
          </button>
        </div>
        {s.devices.audio.some((d) => d.isXR18) && (
          <Note>
            Behringer XR18 detected. Select it as the input. Browsers normally expose its main stereo pair (channels 1/2)
            unless the XR18 is set to a multichannel USB mode. Full 18-channel capture needs the native desktop engine.
          </Note>
        )}
        <div className="btn-row">
          <button className="btn btn-primary" disabled={running || a.status === 'starting'} onClick={() => void studio.startAudio('live')}>
            Start live input
          </button>
          <button className="btn" disabled={running || a.status === 'starting'} onClick={() => void studio.startAudio('test')}>
            Start test signal
          </button>
          <button className="btn btn-danger" disabled={!running} onClick={() => void studio.stopAudio()}>
            Stop engine
          </button>
        </div>
        {a.error && <Note tone="warn">{a.error}</Note>}
        {isTest && (
          <Note tone="warn">
            Test signal: a generated tone mix, not a real microphone. Use it to try the mixer, the AI engineer and recording without hardware.
          </Note>
        )}
        {running && (
          <p className="muted small">
            Browser engine · {a.channels} input channel{a.channels === 1 ? '' : 's'} · {Math.round(a.sampleRate)} Hz
            {studio.audio.capabilities?.channelCountSource === 'assumed' ? ' · channel count assumed by browser' : ''}
          </p>
        )}
        <div className="meter-panel">
          <StereoMeter height={16} />
        </div>
        <div className="grid-2">
          <Slider label="Input gain" value={p_gain(s.strips)} min={-24} max={24} step={0.5} onChange={(v) => studio.setInputGainDb(v)} format={(v) => `${formatDb(v)} dB`} disabled={!running} />
          <Slider label="Master volume" value={a.masterVolumeDb} min={-40} max={12} step={0.5} onChange={(v) => studio.setMasterVolumeDb(v)} format={(v) => `${formatDb(v)} dB`} />
          <Slider label="Podcast bus gain" value={a.podcastGainDb} min={-24} max={12} step={0.5} onChange={(v) => studio.setPodcastGainDb(v)} format={(v) => `${formatDb(v)} dB`} />
          <div className="toggle-wrap">
            <Toggle label="Monitor on speakers / headphones" checked={a.monitoring} onChange={(v) => studio.setMonitoring(v)} />
            <span className="muted small">Off by default to avoid feedback with live microphones.</span>
          </div>
        </div>
        <Note>
          Monitoring is off by default. If you monitor with speakers in the same room as a live microphone, feedback is possible.
          The engine limits output at −1 dBFS to prevent clipping.
        </Note>
      </Panel>

      <Panel title="Mixer" right={<Badge tone="muted">{running ? `${s.strips.length} ch` : 'off'}</Badge>}>
        {!running ? (
          <Empty>Start the audio engine to use the mixer. Each input channel gets EQ, filters, gate, compressor, pan, mute and solo.</Empty>
        ) : (
          <div className="mixer">
            {s.strips.map((st) => (
              <StripCard key={st.index} strip={st} channels={s.strips.length} />
            ))}
          </div>
        )}
        <Note>
          Capture channel selection routes the channels exposed by the browser to each strip. Multichannel capture depends
          on the browser and device driver. The XR18 may expose only a stereo pair here. Native 18-channel capture is not available in this build.
        </Note>
      </Panel>
    </div>
  );
}

function p_gain(strips: StripView[]): number {
  return strips[0]?.params.inputGainDb ?? 0;
}
