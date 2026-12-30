// AI Audio Engineer - rule-based analysis of measured signal statistics.
// Pure functions: no DOM, no audio nodes, fully unit-testable.

import type { AdjustableParam, AnalysisFrame, BandName, ParamView } from '../audio/types';
import { BAND_NAMES } from '../audio/types';

export type FindingKind =
  | 'clipping'
  | 'feedback'
  | 'rumble'
  | 'excessive-bass'
  | 'weak-bass'
  | 'muddy-midrange'
  | 'harsh-treble'
  | 'weak-presence'
  | 'excessive-noise'
  | 'uneven-loudness'
  | 'poor-clarity'
  | 'no-signal';

export type Severity = 'info' | 'warning' | 'critical';

export interface Adjustment {
  param: AdjustableParam;
  /** Suggested change in the parameter's unit. */
  delta: number;
  /** Optional flag: the action expects the noise gate to be switched on. */
  enableGate?: boolean;
}

export interface Finding {
  kind: FindingKind;
  severity: Severity;
  /** 0..1, how sure the rule is about this finding. */
  confidence: number;
  message: string;
  action?: Adjustment;
}

export interface EvaluationOptions {
  /** Signal level below which the input is treated as silence (dBFS RMS). */
  silenceThresholdDb?: number;
}

export interface BandInfo {
  /** Linear power of each band. */
  power: Record<BandName, number>;
  total: number;
  /** Share of total power, 0..1, sums to 1 (or 0 when silent). */
  share: Record<BandName, number>;
  /** Band power relative to total power, in dB. */
  relDb: Record<BandName, number>;
}

export function bandInfo(frame: AnalysisFrame): BandInfo {
  const power = {} as Record<BandName, number>;
  let total = 0;
  for (const name of BAND_NAMES) {
    const v = frame.bands[name];
    const p = Number.isFinite(v) && v > 0 ? v : 0;
    power[name] = p;
    total += p;
  }
  const share = {} as Record<BandName, number>;
  const relDb = {} as Record<BandName, number>;
  for (const name of BAND_NAMES) {
    share[name] = total > 0 ? power[name] / total : 0;
    relDb[name] = total > 0 ? 10 * Math.log10(Math.max(power[name], 1e-12) / total) : -120;
  }
  return { power, total, share, relDb };
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function stdDev(values: number[]): number {
  if (values.length < 2) return 0;
  const m = mean(values);
  return Math.sqrt(mean(values.map((v) => (v - m) ** 2)));
}

const round = (v: number, step = 1) => Math.round(v / step) * step;

/**
 * Evaluate one analysis frame together with recent history (oldest first, current frame not included).
 * Returns findings ordered by severity. Each finding may carry one bounded adjustment.
 */
export function evaluateAudio(
  frame: AnalysisFrame,
  history: AnalysisFrame[],
  opts: EvaluationOptions = {},
): Finding[] {
  const silenceDb = opts.silenceThresholdDb ?? -70;
  const findings: Finding[] = [];
  const b = bandInfo(frame);
  const { share, relDb } = b;

  if (frame.rmsDb < silenceDb && frame.peakDb < silenceDb) {
    findings.push({
      kind: 'no-signal',
      severity: 'info',
      confidence: 0.99,
      message: 'No usable signal is detected. Check the input device and the gain.',
    });
    return findings;
  }

  // 1. Clipping -------------------------------------------------------------
  if (frame.peakDb >= -0.2 || frame.clip > 0) {
    findings.push({
      kind: 'clipping',
      severity: 'critical',
      confidence: 0.95,
      message: 'The signal is clipping. Reduce the input gain.',
      action: { param: 'inputGainDb', delta: -1 },
    });
  }

  // 2. Possible feedback ----------------------------------------------------
  // A narrow, persistent spectral peak that keeps growing. EQ cannot be trusted to remove
  // feedback, so this finding has no automatic action.
  const recent = [...history.slice(-5), frame];
  if (recent.length >= 3) {
    const doms = recent.map((f) => f.dominance);
    const rising = mean(doms.slice(-2)) - mean(doms.slice(0, 2)) >= 0.06;
    const narrow = frame.dominance >= 0.35 && frame.flatness < 0.08;
    const inRange = frame.dominantFreq >= 120 && frame.dominantFreq <= 9000;
    if (narrow && rising && inRange) {
      findings.push({
        kind: 'feedback',
        severity: 'critical',
        confidence: 0.6,
        message: `Possible feedback around ${Math.round(frame.dominantFreq)} Hz. Lower the level of that range or move the microphone.`,
      });
    }
  }

  // 3. Low rumble -----------------------------------------------------------
  if (share.sub >= 0.1 && frame.rmsDb > -45) {
    findings.push({
      kind: 'rumble',
      severity: 'warning',
      confidence: 0.7,
      message: 'Unwanted low rumble is present. Raise the high-pass filter.',
      action: { param: 'hpfHz', delta: 15 },
    });
  }

  // 4. Excessive bass -------------------------------------------------------
  if (share.bass >= 0.45 && frame.rmsDb > -40) {
    findings.push({
      kind: 'excessive-bass',
      severity: 'warning',
      confidence: 0.7,
      message: 'The mix has excessive bass. Reduce the low shelf.',
      action: { param: 'eqLowDb', delta: -0.5 },
    });
  } else if (share.bass <= 0.05 && frame.rmsDb > -35) {
    // 5. Weak bass
    findings.push({
      kind: 'weak-bass',
      severity: 'info',
      confidence: 0.55,
      message: 'The bass is weak. Add a small low-shelf boost.',
      action: { param: 'eqLowDb', delta: 0.5 },
    });
  }

  // 6. Muddy midrange -------------------------------------------------------
  if (share.lowMid >= 0.3 && relDb.lowMid - relDb.presence >= 6) {
    findings.push({
      kind: 'muddy-midrange',
      severity: 'warning',
      confidence: 0.65,
      message: 'The midrange is muddy. Reduce around 300 Hz.',
      action: { param: 'eqLowMidDb', delta: -0.5 },
    });
  }

  // 7. Harsh treble ---------------------------------------------------------
  if (share.presence >= 0.3 && relDb.presence - relDb.mid >= 6) {
    findings.push({
      kind: 'harsh-treble',
      severity: 'warning',
      confidence: 0.65,
      message: 'The treble is harsh. Reduce around 3 kHz.',
      action: { param: 'eqPresenceDb', delta: -0.5 },
    });
  }

  // 8. Weak vocal presence --------------------------------------------------
  if (share.presence <= 0.05 && frame.rmsDb >= -40 && share.mid >= 0.15) {
    findings.push({
      kind: 'weak-presence',
      severity: 'info',
      confidence: 0.6,
      message: 'The vocal presence is weak. Consider a modest midrange adjustment.',
      action: { param: 'eqPresenceDb', delta: 0.5 },
    });
  }

  // 9. Excessive noise ------------------------------------------------------
  const snr = frame.rmsDb - frame.noiseFloorDb;
  if (frame.noiseFloorDb >= -55 && snr <= 25 && frame.rmsDb > -50) {
    findings.push({
      kind: 'excessive-noise',
      severity: 'warning',
      confidence: 0.6,
      message: 'The background noise is elevated. Apply moderate noise reduction.',
      action: { param: 'gateThresholdDb', delta: 3, enableGate: true },
    });
  }

  // 10. Uneven loudness -----------------------------------------------------
  if (history.length >= 8) {
    const levels = [...history.slice(-15), frame].map((f) => f.rmsDb);
    const spread = stdDev(levels);
    if (spread >= 5 && mean(levels) >= -30) {
      findings.push({
        kind: 'uneven-loudness',
        severity: 'info',
        confidence: 0.6,
        message: 'Loudness is uneven. Increase compression slightly.',
        action: { param: 'compRatio', delta: 0.25 },
      });
    }
  }

  // 11. Poor speech clarity -------------------------------------------------
  if (
    frame.rmsDb >= -35 &&
    frame.centroid > 0 &&
    frame.centroid < 800 &&
    share.presence > 0.05 &&
    share.presence <= 0.1 &&
    share.mid >= 0.25 &&
    !findings.some((f) => f.kind === 'weak-presence')
  ) {
    findings.push({
      kind: 'poor-clarity',
      severity: 'info',
      confidence: 0.5,
      message: 'Speech clarity is low. A small presence lift above 2 kHz may help.',
      action: { param: 'eqPresenceDb', delta: 0.5 },
    });
  }

  const order: Record<Severity, number> = { critical: 0, warning: 1, info: 2 };
  // Round suggested deltas for readability.
  for (const f of findings) {
    if (f.action) f.action.delta = round(f.action.delta, 0.25);
  }
  return findings.sort((a, b2) => order[a.severity] - order[b2.severity]);
}

/** Convenience: severity counts for badges. */
export function countSeverities(findings: Finding[]): Record<Severity, number> {
  const out: Record<Severity, number> = { info: 0, warning: 0, critical: 0 };
  for (const f of findings) out[f.severity] += 1;
  return out;
}

export type { ParamView };
