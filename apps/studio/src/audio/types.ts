// Shared audio/analysis types.

export type BandName = 'sub' | 'bass' | 'lowMid' | 'mid' | 'presence' | 'high' | 'air';

export const BAND_NAMES: BandName[] = ['sub', 'bass', 'lowMid', 'mid', 'presence', 'high', 'air'];

export const BAND_LABELS: Record<BandName, string> = {
  sub: 'Sub 20-60',
  bass: 'Bass 60-250',
  lowMid: 'Low-mid 250-500',
  mid: 'Mid 500-2k',
  presence: 'Presence 2k-5k',
  high: 'High 5k-12k',
  air: 'Air 12k+',
};

/** One analysis report from the analyser worklet. Band values are linear power sums. */
export interface AnalysisFrame {
  /** Wall time of the measurement in milliseconds (AudioContext time * 1000). */
  timeMs: number;
  peakDb: number;
  rmsDb: number;
  rmsL: number;
  rmsR: number;
  peakL: number;
  peakR: number;
  /** Number of samples at or above 0.999 full scale in this report window. */
  clip: number;
  noiseFloorDb: number;
  bands: Record<BandName, number>;
  centroid: number;
  flatness: number;
  dominantFreq: number;
  /** How much of the spectrum power sits in the single dominant bin (0..1). */
  dominance: number;
}

/** The parameters the AI engineer is allowed to suggest and change. */
export interface ParamView {
  inputGainDb: number;
  hpfHz: number;
  eqLowDb: number;
  eqLowMidDb: number;
  eqMidDb: number;
  eqPresenceDb: number;
  eqHighDb: number;
  gateThresholdDb: number;
  compThresholdDb: number;
  compRatio: number;
  compMakeupDb: number;
}

export type AdjustableParam = keyof ParamView;
