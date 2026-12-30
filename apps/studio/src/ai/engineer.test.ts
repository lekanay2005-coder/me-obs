import { describe, expect, it } from 'vitest';
import { AutoEngineer } from './engineer';
import type { AnalysisFrame, BandName, ParamView } from '../audio/types';

function bands(shares: Partial<Record<BandName, number>>): Record<BandName, number> {
  const out = {
    sub: 0.001, bass: 0.001, lowMid: 0.001, mid: 0.001, presence: 0.001, high: 0.001, air: 0.001,
  } as Record<BandName, number>;
  for (const k of Object.keys(shares) as BandName[]) out[k] = shares[k] as number;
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

const BASE: ParamView = {
  inputGainDb: 0,
  hpfHz: 40,
  eqLowDb: 0,
  eqLowMidDb: 0,
  eqMidDb: 0,
  eqPresenceDb: 0,
  eqHighDb: 0,
  gateThresholdDb: -60,
  compThresholdDb: -18,
  compRatio: 2,
  compMakeupDb: 0,
};

function makeEngine(mode: 'off' | 'assistant' | 'auto' = 'assistant') {
  const params: ParamView = { ...BASE };
  const engine = new AutoEngineer({
    getParams: () => ({ ...params }),
    applyParam: (p, v) => {
      params[p] = v;
    },
  });
  engine.setMode(mode);
  return { engine, params };
}

const clipping = (time: number) =>
  frame({ timeMs: time * 1000, peakDb: -0.05, clip: 10, bands: bands({ bass: 0.2, lowMid: 0.2, mid: 0.3, presence: 0.15, high: 0.1 }) });
const weakPresence = (time: number) =>
  frame({ timeMs: time * 1000, bands: bands({ bass: 0.2, lowMid: 0.2, mid: 0.45, presence: 0.03, high: 0.1 }) });

describe('AutoEngineer - assistant mode', () => {
  it('reports findings but changes nothing until the operator applies them', () => {
    const { engine, params } = makeEngine('assistant');
    const findings = engine.ingest(clipping(1));
    expect(findings.some((f) => f.kind === 'clipping')).toBe(true);
    expect(params.inputGainDb).toBe(0);
    expect(engine.snapshot().applied).toHaveLength(0);

    const applied = engine.applyFinding(findings.find((f) => f.kind === 'clipping')!);
    expect(applied).toBe(true);
    expect(params.inputGainDb).toBe(-1);
    expect(engine.snapshot().applied).toHaveLength(1);
    expect(engine.snapshot().applied[0].source).toBe('manual');
  });

  it('undoes the last change', () => {
    const { engine, params } = makeEngine('assistant');
    const findings = engine.ingest(weakPresence(1));
    engine.applyFinding(findings.find((f) => f.kind === 'weak-presence')!);
    engine.applyFinding(findings.find((f) => f.kind === 'weak-presence')!);
    expect(params.eqPresenceDb).toBe(1);
    engine.undoLast();
    expect(params.eqPresenceDb).toBe(0.5);
    engine.undoLast();
    expect(params.eqPresenceDb).toBe(0);
  });

  it('does not apply anything while mode is off', () => {
    const { engine, params } = makeEngine('off');
    expect(engine.ingest(clipping(1))).toEqual([]);
    expect(params.inputGainDb).toBe(0);
  });
});

describe('AutoEngineer - auto mode bounds', () => {
  it('reduces input gain gradually and respects the cooldown', () => {
    const { engine, params } = makeEngine('auto');
    engine.ingest(clipping(1));
    expect(params.inputGainDb).toBe(-1);
    engine.ingest(clipping(1.2));
    expect(params.inputGainDb).toBe(-1); // cooldown
    engine.ingest(clipping(2.6));
    expect(params.inputGainDb).toBe(-2);
  });

  it('never lowers the input gain more than 12 dB below baseline', () => {
    const { engine, params } = makeEngine('auto');
    for (let t = 0; t < 60; t += 1.6) engine.ingest(clipping(t));
    expect(params.inputGainDb).toBe(-12);
  });

  it('never raises the input gain automatically or manually', () => {
    const { engine, params } = makeEngine('auto');
    expect(engine.applyAdjustment('manual', { param: 'inputGainDb', delta: 3 }, 'boost')).toBe(false);
    expect(params.inputGainDb).toBe(0);
  });

  it('raises presence EQ in 0.5 dB steps and stops at +6 dB from baseline', () => {
    const { engine, params } = makeEngine('auto');
    let changes = 0;
    for (let t = 0; t < 200; t += 0.8) {
      const before = params.eqPresenceDb;
      engine.ingest(weakPresence(t));
      if (params.eqPresenceDb !== before) changes++;
    }
    expect(params.eqPresenceDb).toBe(6);
    expect(changes).toBe(12);
  });

  it('does nothing when bypass is on', () => {
    const { engine, params } = makeEngine('auto');
    engine.setBypass(true);
    engine.ingest(clipping(1));
    expect(params.inputGainDb).toBe(0);
    engine.setBypass(false);
    engine.ingest(clipping(3));
    expect(params.inputGainDb).toBe(-1);
  });

  it('undoAll restores every changed parameter to its original value', () => {
    const { engine, params } = makeEngine('auto');
    for (let t = 0; t < 12; t += 1.6) engine.ingest(clipping(t));
    for (let t = 20; t < 30; t += 0.8) engine.ingest(weakPresence(t));
    expect(params.inputGainDb).toBeLessThan(0);
    expect(params.eqPresenceDb).toBeGreaterThan(0);
    const n = engine.undoAll();
    expect(n).toBeGreaterThan(1);
    expect(params.inputGainDb).toBe(0);
    expect(params.eqPresenceDb).toBe(0);
    expect(engine.snapshot().applied).toHaveLength(0);
  });

  it('records a history entry for each automatic change', () => {
    const { engine } = makeEngine('auto');
    engine.ingest(clipping(1));
    engine.ingest(clipping(2.6));
    const applied = engine.snapshot().applied;
    expect(applied).toHaveLength(2);
    expect(applied[0]).toMatchObject({ kind: 'clipping', param: 'inputGainDb', before: 0, after: -1, source: 'auto' });
    expect(applied[1]).toMatchObject({ before: -1, after: -2 });
  });

  it('resetBaseline makes the current values the new reference', () => {
    const { engine, params } = makeEngine('auto');
    for (let t = 0; t < 20; t += 1.6) engine.ingest(clipping(t));
    const current = params.inputGainDb;
    engine.resetBaseline();
    expect(engine.snapshot().baseline.inputGainDb).toBe(current);
    for (let t = 40; t < 120; t += 1.6) engine.ingest(clipping(t));
    expect(params.inputGainDb).toBe(current - 12);
  });

  it('notifies subscribers with a consistent snapshot', () => {
    const { engine } = makeEngine('auto');
    const seen: number[] = [];
    engine.subscribe((s) => seen.push(s.applied.length));
    engine.ingest(clipping(1));
    engine.ingest(clipping(2.6));
    expect(seen).toEqual([1, 2]);
  });
});
