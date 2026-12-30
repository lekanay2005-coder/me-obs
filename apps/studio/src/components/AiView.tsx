import { studio, useStudio } from '../useStudio';
import { BAND_LABELS, BAND_NAMES, type AdjustableParam } from '../audio/types';
import { bandInfo, countSeverities, type Finding, type Severity } from '../ai/analysis';
import { formatDb } from '../lib/format';
import { Badge, Empty, Note, Panel, type BadgeTone } from './ui';

const SEVERITY_TONE: Record<Severity, BadgeTone> = { critical: 'err', warning: 'warn', info: 'info' };
const SEVERITY_LABEL: Record<Severity, string> = { critical: 'Critical', warning: 'Warning', info: 'Suggestion' };

const PARAM_LABEL: Partial<Record<AdjustableParam, string>> = {
  inputGainDb: 'Input gain',
  hpfHz: 'High-pass',
  eqLowDb: 'Low shelf',
  eqLowMidDb: 'Low-mid 300 Hz',
  eqMidDb: 'Mid 1.2 kHz',
  eqPresenceDb: 'Presence 3 kHz',
  eqHighDb: 'High shelf',
  gateThresholdDb: 'Gate threshold',
  compThresholdDb: 'Compressor threshold',
  compRatio: 'Compressor ratio',
  compMakeupDb: 'Make-up gain',
};

function fmtParam(param: AdjustableParam, value: number): string {
  if (param === 'hpfHz') return `${Math.round(value)} Hz`;
  if (param === 'compRatio') return `${value.toFixed(2)}:1`;
  return `${formatDb(value)} dB`;
}

function FindingRow(props: { finding: Finding }) {
  const f = props.finding;
  return (
    <div className={`finding finding-${f.severity}`}>
      <div className="finding-top">
        <Badge tone={SEVERITY_TONE[f.severity]}>{SEVERITY_LABEL[f.severity]}</Badge>
        <span className="finding-msg">{f.message}</span>
      </div>
      <div className="finding-bottom">
        <span className="muted small">Confidence {Math.round(f.confidence * 100)}%</span>
        {f.action ? (
          <button className="btn btn-mini btn-primary" onClick={() => studio.applyFinding(f.kind)}>
            Apply {PARAM_LABEL[f.action.param] ?? f.action.param} {f.action.delta > 0 ? '+' : ''}{f.action.delta}
            {f.action.param === 'hpfHz' ? ' Hz' : f.action.param === 'compRatio' ? '' : ' dB'}
          </button>
        ) : (
          <span className="muted small">{f.kind === 'feedback' ? 'Manual action only' : 'No automatic correction'}</span>
        )}
      </div>
    </div>
  );
}

export function AiView() {
  const s = useStudio();
  const ai = s.ai;
  const running = s.audio.status === 'running';
  const frame = ai.frame;
  const counts = countSeverities(ai.findings);
  const info = frame ? bandInfo(frame) : null;
  const maxShare = info ? Math.max(0.01, ...BAND_NAMES.map((n) => info.share[n])) : 1;

  return (
    <div className="view-grid">
      <Panel
        title="AI Audio Engineer"
        right={<Badge tone={ai.mode === 'auto' ? 'ok' : ai.mode === 'assistant' ? 'info' : 'muted'}>{ai.mode === 'auto' ? 'AUTOMATIC ENGINEER' : ai.mode === 'assistant' ? 'ASSISTANT' : 'OFF'}</Badge>}
      >
        <div className="segmented">
          {(['off', 'assistant', 'auto'] as const).map((m) => (
            <button key={m} className={`seg ${ai.mode === m ? 'seg-on' : ''}`} onClick={() => studio.setAiMode(m)}>
              {m === 'off' ? 'Off' : m === 'assistant' ? 'Assistant' : 'Automatic Engineer'}
            </button>
          ))}
        </div>
        <p className="muted small">
          <strong>Assistant:</strong> analyses the signal and suggests changes; you approve each one.{' '}
          <strong>Automatic Engineer:</strong> makes small, rate-limited changes inside fixed limits, with undo, history and bypass.
        </p>
        <div className="btn-row">
          <button className={`btn ${ai.bypass ? 'btn-warn' : ''}`} onClick={() => studio.setAiBypass(!ai.bypass)} disabled={ai.mode === 'off'}>
            {ai.bypass ? 'Bypass is ON (no automatic changes)' : 'Bypass automatic changes'}
          </button>
          <button className="btn" onClick={() => studio.undoAi()} disabled={ai.applied.length === 0}>Undo last</button>
          <button className="btn" onClick={() => studio.undoAllAi()} disabled={ai.applied.length === 0}>Undo all</button>
          <button className="btn" onClick={() => studio.resetAiBaseline()}>Reset session &amp; baseline</button>
        </div>
        {!running && <Note>Start the audio engine (live input or test signal) to let the AI engineer listen. Analysis runs on this computer; no audio leaves it.</Note>}
        {running && !frame && <Note>Listening. The first analysis appears after about two seconds.</Note>}

        <div className="signal-stats">
          <div><span className="muted small">Level (RMS)</span><strong>{frame ? `${formatDb(frame.rmsDb)} dBFS` : '—'}</strong></div>
          <div><span className="muted small">Peak</span><strong className={frame && frame.peakDb >= -0.2 ? 'text-err' : ''}>{frame ? `${formatDb(frame.peakDb)} dBFS` : '—'}</strong></div>
          <div><span className="muted small">Noise floor</span><strong>{frame ? `${formatDb(frame.noiseFloorDb)} dBFS` : '—'}</strong></div>
          <div><span className="muted small">Clipped samples</span><strong className={frame && frame.clip > 0 ? 'text-err' : ''}>{frame ? frame.clip : '—'}</strong></div>
          <div><span className="muted small">Spectral centre</span><strong>{frame ? `${Math.round(frame.centroid)} Hz` : '—'}</strong></div>
        </div>

        {info && frame && (
          <div className="band-chart" aria-label="Spectrum band shares">
            {BAND_NAMES.map((name) => (
              <div className="band-row" key={name}>
                <span className="band-name">{BAND_LABELS[name]}</span>
                <div className="band-track">
                  <div className="band-fill" style={{ width: `${Math.max(2, (info.share[name] / maxShare) * 100)}%` }} />
                </div>
                <span className="band-val">{Math.round(info.share[name] * 100)}%</span>
              </div>
            ))}
          </div>
        )}
      </Panel>

      <Panel
        title="Recommendations"
        right={
          <div className="badge-row">
            {counts.critical > 0 && <Badge tone="err">{counts.critical} critical</Badge>}
            {counts.warning > 0 && <Badge tone="warn">{counts.warning} warning</Badge>}
            {counts.info > 0 && <Badge tone="info">{counts.info} suggestion</Badge>}
          </div>
        }
      >
        {ai.findings.length === 0 ? (
          <Empty>{running ? 'No problems detected in the current signal.' : 'Start the audio engine to get recommendations.'}</Empty>
        ) : (
          <div className="finding-list">
            {ai.findings.map((f) => (
              <FindingRow key={f.kind} finding={f} />
            ))}
          </div>
        )}
        <Note tone="warn">
          The AI engineer works from measurable signal conditions. It cannot always remove feedback with EQ, and it never raises
          the input gain or master volume by itself. If feedback is suspected, lower the level or move the microphone.
        </Note>
        <div className="limits">
          <div className="muted small"><strong>Automatic correction limits</strong></div>
          <ul className="small muted">
            <li>Input gain: only reduced, at most {Math.abs(ai.limits.inputGainDb.min)} dB below baseline, {ai.limits.inputGainDb.step} dB per step.</li>
            <li>EQ: at most ±{ai.limits.eqDb.range} dB from baseline, {ai.limits.eqDb.step} dB per step, one change per {ai.limits.eqDb.intervalMs / 1000} s.</li>
            <li>High-pass: {ai.limits.hpfHz.min}–{ai.limits.hpfHz.max} Hz. Gate threshold: {ai.limits.gateThresholdDb.min} to {ai.limits.gateThresholdDb.max} dB.</li>
            <li>Compressor ratio: {ai.limits.compRatio.min}–{ai.limits.compRatio.max}:1. A new change starts at most every {ai.limits.globalCooldownMs} ms.</li>
          </ul>
        </div>
      </Panel>

      <Panel title="Change history" right={<Badge tone="muted">{ai.applied.length}</Badge>}>
        {ai.applied.length === 0 ? (
          <Empty>No AI changes yet. Each change records the parameter, the old value, the new value and who made it.</Empty>
        ) : (
          <div className="change-list">
            {[...ai.applied].reverse().map((c) => (
              <div className="change-row" key={c.id}>
                <Badge tone={c.source === 'auto' ? 'ok' : 'info'}>{c.source === 'auto' ? 'AUTO' : 'YOU'}</Badge>
                <div className="change-body">
                  <span>{PARAM_LABEL[c.param] ?? c.param}: {fmtParam(c.param, c.before)} → {fmtParam(c.param, c.after)}</span>
                  <span className="muted small">{c.label}</span>
                </div>
                <span className="muted small">{Math.round(c.at / 100) / 10}s</span>
              </div>
            ))}
          </div>
        )}
        <Note>
          Before/after monitoring: use <strong>Bypass automatic changes</strong> and <strong>Undo all</strong> to compare, or reset the
          session to make the current mixer values the new baseline. Source separation of a stereo mix into vocals, drums, bass and
          other instruments is not available in this browser build.
        </Note>
      </Panel>
    </div>
  );
}
