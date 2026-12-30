import { describe, expect, it } from 'vitest';
import { bandInfo, evaluateAudio } from './analysis';
import type { AnalysisFrame, BandName } from '../audio/types';
import { BAND_NAMES } from '../audio/types';

function bands(shares: Partial<Record<BandName, number>>): Record<BandName, number> {
  const out = {
    sub: 0.001, bass: 0.001, lowMid: 0.001, mid: 0.001, presence: 0.001, high: 0.001, air: 0.001,
  } as Record<BandName, number>;
  for (const k of BAND_NAMES) if (shares[k] !== undefined) out[k] = shares[k] as number;
  return out;
}

function frame(over: Partial<AnalysisFrame> = {}): AnalysisFrame {
  return {
    timeMs: 0,
    peakDb: -6,
    rmsDb: -20,
    rmsL: -20,
    rmsR: -20,
    peakL: -6,
    peakR: -6,
    clip: 0,
    noiseFloorDb: -80,
    bands: bands({ bass: 0.2, lowMid: 0.2, mid: 0.3, presence: 0.15, high: 0.1, air: 0.03 }),
    centroid: 1500,
    flatness: 0.2,
    dominantFreq: 400,
    dominance: 0.05,
    ...over,
  };
}

const kinds = (f: Finding[]) => f.map((x) => x.kind);
type Finding = ReturnType<typeof evaluateAudio>[number];

describe('bandInfo', () => {
  it('computes shares that sum to one', () => {
    const info = bandInfo(frame({ bands: bands({ bass: 0.5, mid: 0.25, high: 0.25 }) }));
    const sum = BAND_NAMES.reduce((a, n) => a + info.share[n], 0);
    expect(sum).toBeCloseTo(1, 6);
    expect(info.share.bass).toBeGreaterThan(0.49);
    expect(info.relDb.bass).toBeCloseTo(10 * Math.log10(0.5), 1);
  });
});

describe('evaluateAudio', () => {
  it('reports no-signal for silence', () => {
    const f = evaluateAudio(frame({ rmsDb: -90, peakDb: -90, rmsL: -90, rmsR: -90, peakL: -90, peakR: -90 }), []);
    expect(kinds(f)).toEqual(['no-signal']);
  });

  it('has no findings for a balanced signal', () => {
    expect(evaluateAudio(frame(), [])).toEqual([]);
  });

  it('detects clipping and suggests less input gain', () => {
    const f = evaluateAudio(frame({ peakDb: -0.05, clip: 14 }), []);
    const clip = f.find((x) => x.kind === 'clipping');
    expect(clip).toBeDefined();
    expect(clip!.severity).toBe('critical');
    expect(clip!.action).toEqual({ param: 'inputGainDb', delta: -1 });
    expect(clip!.message).toMatch(/clipping/i);
  });

  it('detects rumble and raises the high-pass filter', () => {
    const f = evaluateAudio(frame({ bands: bands({ sub: 0.15, bass: 0.2, lowMid: 0.2, mid: 0.25, presence: 0.15, high: 0.05 }) }), []);
    const r = f.find((x) => x.kind === 'rumble');
    expect(r?.action?.param).toBe('hpfHz');
    expect(r!.action!.delta).toBeGreaterThan(0);
  });

  it('detects excessive bass', () => {
    const f = evaluateAudio(frame({ bands: bands({ bass: 0.5, lowMid: 0.1, mid: 0.25, presence: 0.1, high: 0.05 }) }), []);
    expect(kinds(f)).toContain('excessive-bass');
    expect(f.find((x) => x.kind === 'excessive-bass')!.action).toEqual({ param: 'eqLowDb', delta: -0.5 });
  });

  it('detects weak bass', () => {
    const f = evaluateAudio(frame({ bands: bands({ bass: 0.03, lowMid: 0.2, mid: 0.4, presence: 0.2, high: 0.1 }) }), []);
    expect(kinds(f)).toContain('weak-bass');
    expect(f.find((x) => x.kind === 'weak-bass')!.action?.delta).toBeGreaterThan(0);
  });

  it('detects muddy midrange', () => {
    const f = evaluateAudio(frame({ bands: bands({ bass: 0.2, lowMid: 0.4, mid: 0.22, presence: 0.08, high: 0.06 }) }), []);
    expect(kinds(f)).toContain('muddy-midrange');
    expect(f.find((x) => x.kind === 'muddy-midrange')!.action).toEqual({ param: 'eqLowMidDb', delta: -0.5 });
  });

  it('detects harsh treble', () => {
    const f = evaluateAudio(frame({ bands: bands({ bass: 0.15, lowMid: 0.1, mid: 0.1, presence: 0.4, high: 0.15, air: 0.05 }) }), []);
    expect(kinds(f)).toContain('harsh-treble');
    expect(f.find((x) => x.kind === 'harsh-treble')!.action).toEqual({ param: 'eqPresenceDb', delta: -0.5 });
  });

  it('detects weak vocal presence', () => {
    const f = evaluateAudio(frame({ bands: bands({ bass: 0.2, lowMid: 0.2, mid: 0.45, presence: 0.03, high: 0.1 }) }), []);
    const w = f.find((x) => x.kind === 'weak-presence');
    expect(w).toBeDefined();
    expect(w!.action).toEqual({ param: 'eqPresenceDb', delta: 0.5 });
    expect(w!.message).toMatch(/presence is weak/i);
  });

  it('detects elevated background noise', () => {
    const f = evaluateAudio(frame({ rmsDb: -25, noiseFloorDb: -48 }), []);
    const n = f.find((x) => x.kind === 'excessive-noise');
    expect(n).toBeDefined();
    expect(n!.action?.param).toBe('gateThresholdDb');
    expect(n!.action?.enableGate).toBe(true);
  });

  it('does not flag noise when the signal to noise ratio is good', () => {
    const f = evaluateAudio(frame({ rmsDb: -20, noiseFloorDb: -70 }), []);
    expect(kinds(f)).not.toContain('excessive-noise');
  });

  it('detects uneven loudness from history', () => {
    const history: AnalysisFrame[] = [];
    for (let i = 0; i < 10; i++) history.push(frame({ timeMs: i * 1000, rmsDb: i % 2 === 0 ? -30 : -18 }));
    const f = evaluateAudio(frame({ timeMs: 11000, rmsDb: -22 }), history);
    const u = f.find((x) => x.kind === 'uneven-loudness');
    expect(u).toBeDefined();
    expect(u!.action?.param).toBe('compRatio');
  });

  it('does not flag uneven loudness with steady levels', () => {
    const history = Array.from({ length: 10 }, (_, i) => frame({ timeMs: i * 1000, rmsDb: -20 + (i % 2) }));
    expect(kinds(evaluateAudio(frame({ timeMs: 11000, rmsDb: -20 }), history))).not.toContain('uneven-loudness');
  });

  it('warns about possible feedback with no automatic EQ action', () => {
    const history = [frame({ dominance: 0.2 }), frame({ dominance: 0.22 })];
    const f = evaluateAudio(
      frame({ bands: bands({ bass: 0.15, lowMid: 0.2, mid: 0.3, presence: 0.2, high: 0.1 }), dominance: 0.5, flatness: 0.02, dominantFreq: 1200 }),
      history,
    );
    const fb = f.find((x) => x.kind === 'feedback');
    expect(fb).toBeDefined();
    expect(fb!.action).toBeUndefined();
    expect(fb!.message).toMatch(/1200 Hz/);
  });

  it('detects poor speech clarity', () => {
    const f = evaluateAudio(
      frame({ centroid: 600, bands: bands({ bass: 0.2, lowMid: 0.2, mid: 0.3, presence: 0.07, high: 0.15, air: 0.07 }) }),
      [],
    );
    expect(kinds(f)).toContain('poor-clarity');
  });

  it('orders findings by severity', () => {
    const f = evaluateAudio(
      frame({ peakDb: -0.1, clip: 3, rmsDb: -25, noiseFloorDb: -48, bands: bands({ bass: 0.2, lowMid: 0.2, mid: 0.3, presence: 0.03, high: 0.1, sub: 0.15 }) }),
      [],
    );
    expect(f[0].severity).toBe('critical');
    const severities = f.map((x) => x.severity);
    const order = { critical: 0, warning: 1, info: 2 } as const;
    for (let i = 1; i < severities.length; i++) {
      expect(order[severities[i]]).toBeGreaterThanOrEqual(order[severities[i - 1]]);
    }
  });
});
