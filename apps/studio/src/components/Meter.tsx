import { useEffect, useRef, useState } from 'react';
import { studio } from '../useStudio';
import type { MasterMeter } from '../audio/engine';

const FLOOR = -60;

function pct(db: number): number {
  if (!Number.isFinite(db)) return 0;
  return Math.max(0, Math.min(100, ((db - FLOOR) / -FLOOR) * 100));
}

function fmt(db: number): string {
  if (!Number.isFinite(db) || db <= -119) return '-∞';
  return `${db > 0 ? '+' : ''}${db.toFixed(1)}`;
}

/** Stereo level meter fed by the master analyser. Updates at about 23 Hz. */
export function StereoMeter(props: { height?: number }) {
  const [m, setM] = useState({ l: -120, r: -120, holdL: -120, holdR: -120, clipL: false, clipR: false, active: false });
  const hold = useRef({ l: -120, r: -120, clipUntil: 0 });

  useEffect(() => {
    let lastAt = 0;
    return studio.subscribeMeters((x: MasterMeter) => {
      const now = performance.now();
      const h = hold.current;
      if (now - lastAt < 45) return; // cap React updates to ~22 Hz
      lastAt = now;
      h.l = Math.max(x.peakL, h.l - 0.6);
      h.r = Math.max(x.peakR, h.r - 0.6);
      if (x.clip > 0) h.clipUntil = now + 1500;
      setM({
        l: x.rmsL,
        r: x.rmsR,
        holdL: h.l,
        holdR: h.r,
        clipL: x.peakL >= -0.1 || now < h.clipUntil,
        clipR: x.peakR >= -0.1 || now < h.clipUntil,
        active: true,
      });
    });
  }, []);

  const rows = [
    { name: 'L', v: m.l, hold: m.holdL, clip: m.clipL },
    { name: 'R', v: m.r, hold: m.holdR, clip: m.clipR },
  ];
  const height = props.height ?? 14;
  return (
    <div className={`meter ${m.active ? '' : 'meter-idle'}`} aria-label="Master output meter">
      {rows.map((row) => (
        <div className="meter-row" key={row.name}>
          <span className="meter-ch">{row.name}</span>
          <div className="meter-track" style={{ height }}>
            <div className="meter-fill" style={{ width: `${pct(row.v)}%` }} />
            <div className="meter-hold" style={{ left: `calc(${pct(row.hold)}% - 1px)` }} />
            <div className="meter-peak" style={{ left: `calc(${pct(row.hold)}% - 1px)` }} />
          </div>
          <span className={`meter-db ${row.clip ? 'clip' : ''}`}>{row.clip ? 'CLIP' : fmt(row.hold)}</span>
        </div>
      ))}
    </div>
  );
}
