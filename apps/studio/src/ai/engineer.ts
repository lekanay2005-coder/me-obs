// AI Audio Engineer - state machine for Assistant and Automatic Engineer modes.
// Bounded, gradual, reversible corrections. Pure logic with injected clock via frame.time.

import type { AdjustableParam, AnalysisFrame, ParamView } from '../audio/types';
import { evaluateAudio, type Adjustment, type Finding, type FindingKind } from './analysis';

export type EngineerMode = 'off' | 'assistant' | 'auto';

export interface EngineerLimits {
  /** Maximum change of the input gain from baseline (dB). Auto mode only reduces it. */
  inputGainDb: { min: number; max: number; step: number; intervalMs: number };
  hpfHz: { min: number; max: number; step: number; intervalMs: number };
  /** +-range around the baseline and the step per correction for each EQ band. */
  eqDb: { range: number; step: number; intervalMs: number };
  gateThresholdDb: { min: number; max: number; step: number; intervalMs: number };
  compThresholdDb: { range: number; step: number; intervalMs: number; min: number; max: number };
  compRatio: { min: number; max: number; step: number; intervalMs: number };
  /** Minimum time between two automatic corrections of any kind. */
  globalCooldownMs: number;
}

export const DEFAULT_LIMITS: EngineerLimits = {
  inputGainDb: { min: -12, max: 2, step: 1, intervalMs: 1500 },
  hpfHz: { min: 40, max: 140, step: 15, intervalMs: 2000 },
  eqDb: { range: 6, step: 0.5, intervalMs: 1500 },
  gateThresholdDb: { min: -80, max: -15, step: 3, intervalMs: 2000 },
  compThresholdDb: { range: 12, step: 2, intervalMs: 2500, min: -45, max: -6 },
  compRatio: { min: 1.5, max: 6, step: 0.25, intervalMs: 2500 },
  globalCooldownMs: 400,
};

export interface AppliedChange {
  id: string;
  at: number;
  kind: FindingKind | 'manual';
  label: string;
  param: AdjustableParam;
  delta: number;
  before: number;
  after: number;
  source: 'auto' | 'manual';
  /** True when the change can be undone as a whole step. */
  undoable: boolean;
}

export interface EngineerSnapshot {
  mode: EngineerMode;
  bypass: boolean;
  findings: Finding[];
  applied: AppliedChange[];
  limits: EngineerLimits;
  baseline: ParamView;
  historySize: number;
  frame: AnalysisFrame | null;
  lastChangeAt: number | null;
}

export interface EngineerDeps {
  /** Read the current value of every adjustable parameter. */
  getParams: () => ParamView;
  /** Write one parameter (the engine applies it smoothly). */
  applyParam: (param: AdjustableParam, value: number) => void;
}

const EQ_PARAMS: AdjustableParam[] = ['eqLowDb', 'eqLowMidDb', 'eqMidDb', 'eqPresenceDb', 'eqHighDb'];
const EQ_KINDS: FindingKind[] = ['excessive-bass', 'weak-bass', 'muddy-midrange', 'harsh-treble', 'weak-presence', 'poor-clarity'];

let changeSeq = 0;

export class AutoEngineer {
  private mode: EngineerMode = 'assistant';
  private bypass = false;
  private history: AnalysisFrame[] = [];
  private findings: Finding[] = [];
  private applied: AppliedChange[] = [];
  private lastAppliedByKind: Record<string, number> = {};
  private lastAutoAt = -Infinity;
  private baseline: ParamView;
  private limits: EngineerLimits;
  private lastFrame: AnalysisFrame | null = null;
  private listeners = new Set<(s: EngineerSnapshot) => void>();
  private deps: EngineerDeps;
  private maxHistory = 240;
  private maxApplied = 200;

  constructor(deps: EngineerDeps, limits?: Partial<EngineerLimits>) {
    this.deps = deps;
    this.limits = mergeLimits(limits);
    this.baseline = { ...deps.getParams() };
  }

  subscribe(cb: (s: EngineerSnapshot) => void): () => void {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  }

  snapshot(): EngineerSnapshot {
    return {
      mode: this.mode,
      bypass: this.bypass,
      findings: this.findings,
      applied: this.applied,
      limits: this.limits,
      baseline: this.baseline,
      historySize: this.history.length,
      frame: this.lastFrame,
      lastChangeAt: this.applied.length ? this.applied[this.applied.length - 1].at : null,
    };
  }

  private emit(): void {
    const snap = this.snapshot();
    for (const cb of this.listeners) cb(snap);
  }

  setMode(mode: EngineerMode): void {
    this.mode = mode;
    if (mode === 'off') this.findings = [];
    this.emit();
  }

  setBypass(bypass: boolean): void {
    this.bypass = bypass;
    this.emit();
  }

  /** Forget the baseline: the current parameter values become the new reference. */
  resetBaseline(): void {
    this.baseline = { ...this.deps.getParams() };
    this.lastAppliedByKind = {};
    this.emit();
  }

  /** Clear all per-session state (history, findings, applied changes) and re-baseline. */
  startSession(): void {
    this.history = [];
    this.findings = [];
    this.applied = [];
    this.lastAppliedByKind = {};
    this.lastAutoAt = -Infinity;
    this.lastFrame = null;
    this.baseline = { ...this.deps.getParams() };
    this.emit();
  }

  /** Feed one measured frame. Returns the findings for this frame. */
  ingest(frame: AnalysisFrame): Finding[] {
    this.lastFrame = frame;
    if (this.mode === 'off') return [];
    this.history.push(frame);
    if (this.history.length > this.maxHistory) this.history.splice(0, this.history.length - this.maxHistory);

    const history = this.history.slice(0, -1);
    const findings = evaluateAudio(frame, history);
    this.findings = findings;

    if (this.mode === 'auto' && !this.bypass) {
      for (const f of findings) {
        if (!f.action) continue;
        if (!this.canAutoApply(f.kind, frame.timeMs)) continue;
        const changed = this.applyInternal(f.kind, f.action, f.message.split('.')[0], 'auto', frame.timeMs);
        if (changed) break; // one correction per frame keeps changes gradual
      }
    }
    this.emit();
    return findings;
  }

  /** Assistant mode: operator applies one finding. Returns true when a change was made. */
  applyFinding(finding: Finding, at?: number): boolean {
    if (!finding.action) return false;
    const changed = this.applyInternal(
      finding.kind,
      finding.action,
      finding.message.split('.')[0],
      'manual',
      at ?? this.lastFrame?.timeMs ?? 0,
    );
    this.emit();
    return changed;
  }

  /** Apply an arbitrary adjustment (manual change from the AI panel). */
  applyAdjustment(kind: FindingKind | 'manual', action: Adjustment, label: string, at?: number): boolean {
    const changed = this.applyInternal(kind, action, label, 'manual', at ?? this.lastFrame?.timeMs ?? 0);
    this.emit();
    return changed;
  }

  undoLast(): AppliedChange | null {
    while (this.applied.length > 0) {
      const change = this.applied.pop()!;
      if (!change.undoable) continue;
      this.deps.applyParam(change.param, change.before);
      this.emit();
      return change;
    }
    this.emit();
    return null;
  }

  undoAll(): number {
    let count = 0;
    while (this.applied.length > 0) {
      const change = this.applied.pop()!;
      if (!change.undoable) continue;
      this.deps.applyParam(change.param, change.before);
      count += 1;
    }
    this.lastAppliedByKind = {};
    this.emit();
    return count;
  }

  private canAutoApply(kind: FindingKind, time: number): boolean {
    if (!Number.isFinite(time)) return false;
    if (time - this.lastAutoAt < this.limits.globalCooldownMs) return false;
    const last = this.lastAppliedByKind[kind];
    if (last !== undefined) {
      const interval = this.intervalFor(kind);
      if (time - last < interval) return false;
    }
    return true;
  }

  private intervalFor(kind: FindingKind): number {
    const l = this.limits;
    switch (kind) {
      case 'clipping': return l.inputGainDb.intervalMs;
      case 'rumble': return l.hpfHz.intervalMs;
      case 'excessive-noise': return l.gateThresholdDb.intervalMs;
      case 'uneven-loudness': return l.compRatio.intervalMs;
      default: return l.eqDb.intervalMs;
    }
  }

  /** Compute the bounded next value for one parameter. Returns null when no change is allowed. */
  private computeNext(param: AdjustableParam, delta: number, current: ParamView): number | null {
    const l = this.limits;
    const base = this.baseline;
    const cur = current[param];
    const dir = Math.sign(delta);
    if (dir === 0) return null;
    let next: number;
    let lo: number;
    let hi: number;
    let step: number;

    switch (param) {
      case 'inputGainDb':
        // Auto corrections only ever lower the input gain (protect against clipping).
        if (dir > 0) return null;
        lo = base.inputGainDb + l.inputGainDb.min;
        hi = base.inputGainDb + l.inputGainDb.max;
        step = l.inputGainDb.step;
        break;
      case 'hpfHz':
        lo = l.hpfHz.min;
        hi = l.hpfHz.max;
        step = l.hpfHz.step;
        break;
      case 'gateThresholdDb':
        lo = l.gateThresholdDb.min;
        hi = l.gateThresholdDb.max;
        step = l.gateThresholdDb.step;
        break;
      case 'compThresholdDb':
        lo = Math.max(l.compThresholdDb.min, base.compThresholdDb - l.compThresholdDb.range);
        hi = Math.min(l.compThresholdDb.max, base.compThresholdDb + l.compThresholdDb.range);
        step = l.compThresholdDb.step;
        break;
      case 'compRatio':
        lo = l.compRatio.min;
        hi = Math.min(l.compRatio.max, base.compRatio + 3);
        step = l.compRatio.step;
        break;
      default: {
        // EQ bands
        if (!EQ_PARAMS.includes(param)) return null;
        lo = base[param] - l.eqDb.range;
        hi = base[param] + l.eqDb.range;
        step = l.eqDb.step;
        break;
      }
    }
    // Gradual: at most one step, and never more than the suggested delta.
    const mag = Math.min(step, Math.abs(delta));
    const raw = dir > 0 ? Math.min(hi, cur + mag) : Math.max(lo, cur - mag);
    next = Math.round(raw * 100) / 100;
    if (next === cur || Math.abs(next - cur) < 0.01) return null;
    return next;
  }

  private applyInternal(
    kind: FindingKind | 'manual',
    action: Adjustment,
    label: string,
    source: 'auto' | 'manual',
    at: number,
  ): boolean {
    const current = this.deps.getParams();
    const next = this.computeNext(action.param, action.delta, current);
    if (next === null) return false;
    const before = current[action.param];
    this.deps.applyParam(action.param, next);
    const change: AppliedChange = {
      id: `chg_${++changeSeq}`,
      at: Number.isFinite(at) ? at : 0,
      kind,
      label,
      param: action.param,
      delta: Math.round((next - before) * 100) / 100,
      before,
      after: next,
      source,
      undoable: true,
    };
    this.applied.push(change);
    if (this.applied.length > this.maxApplied) this.applied.splice(0, this.applied.length - this.maxApplied);
    if (source === 'auto') {
      this.lastAutoAt = at;
      this.lastAppliedByKind[kind] = at;
    }
    return true;
  }
}

function mergeLimits(partial?: Partial<EngineerLimits>): EngineerLimits {
  if (!partial) return { ...DEFAULT_LIMITS };
  return {
    inputGainDb: { ...DEFAULT_LIMITS.inputGainDb, ...partial.inputGainDb },
    hpfHz: { ...DEFAULT_LIMITS.hpfHz, ...partial.hpfHz },
    eqDb: { ...DEFAULT_LIMITS.eqDb, ...partial.eqDb },
    gateThresholdDb: { ...DEFAULT_LIMITS.gateThresholdDb, ...partial.gateThresholdDb },
    compThresholdDb: { ...DEFAULT_LIMITS.compThresholdDb, ...partial.compThresholdDb },
    compRatio: { ...DEFAULT_LIMITS.compRatio, ...partial.compRatio },
    globalCooldownMs: partial.globalCooldownMs ?? DEFAULT_LIMITS.globalCooldownMs,
  };
}

export { EQ_KINDS };
