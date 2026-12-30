// Streaming destination model and pure state helpers (no browser APIs, fully testable).

import { uid } from '../lib/id';
import { findPreset } from './presets';

export type StreamStatus = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'error' | 'stopped';
export type StreamTransport = 'whip' | 'rtmp' | 'test';

export interface DestinationConfig {
  id: string;
  platformId: string;
  name: string;
  ingestUrl: string;
  /** Kept in memory and never rendered in full. */
  streamKey: string;
  transport: StreamTransport;
  enabled: boolean;
  targetBitrateKbps: number;
}

export interface DestinationState extends DestinationConfig {
  status: StreamStatus;
  /** Measured bitrate for WHIP, target bitrate for simulated destinations. */
  bitrateKbps: number;
  error: string | null;
  attempts: number;
  liveSinceMs: number | null;
  /** True when no data leaves the computer (test transport). */
  simulated: boolean;
}

export const MAX_DESTINATIONS = 12;

export function createDestination(platformId: string, over: Partial<DestinationConfig> = {}): DestinationConfig {
  const preset = findPreset(platformId) ?? findPreset('custom-rtmp')!;
  return {
    id: uid('dst'),
    platformId: preset.id,
    name: preset.name,
    ingestUrl: preset.ingest,
    streamKey: '',
    transport: preset.transport,
    enabled: true,
    targetBitrateKbps: 6000,
    ...over,
  };
}

export function initialState(cfg: DestinationConfig): DestinationState {
  return {
    ...cfg,
    status: 'idle',
    bitrateKbps: 0,
    error: null,
    attempts: 0,
    liveSinceMs: null,
    simulated: cfg.transport === 'test',
  };
}

/** Delay before reconnect attempt n (1-based): 1 s, 2 s, 4 s ... capped at 15 s. */
export function nextAttemptDelayMs(attempt: number): number {
  const n = Math.max(1, Math.floor(attempt));
  return Math.min(15000, 1000 * Math.pow(2, n - 1));
}

export const SIMULATED_NOTE = 'Test mode: no data is sent to any service. This is a simulation.';
export const RTMP_UNAVAILABLE_NOTE =
  'RTMP/RTMPS push needs the native desktop relay, which is not part of this browser build. Use a WHIP endpoint or Test mode (simulated).';

export interface ValidationResult {
  ok: boolean;
  error: string | null;
}

/** Check whether a destination can start with its current settings. */
export function validateDestination(cfg: DestinationConfig): ValidationResult {
  if (!cfg.enabled) return { ok: false, error: 'This destination is disabled.' };
  if (cfg.transport === 'test') return { ok: true, error: null };
  if (cfg.transport === 'whip') {
    let url: URL;
    try {
      url = new URL(cfg.ingestUrl);
    } catch {
      return { ok: false, error: 'Enter a valid WHIP endpoint URL (https://...).' };
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      return { ok: false, error: 'The WHIP endpoint must be an http(s) URL.' };
    }
    return { ok: true, error: null };
  }
  // rtmp
  if (!cfg.ingestUrl.trim()) return { ok: false, error: 'Enter the RTMP ingest URL from the platform dashboard.' };
  if (!cfg.streamKey.trim()) return { ok: false, error: 'Enter the stream key.' };
  return { ok: false, error: RTMP_UNAVAILABLE_NOTE };
}

export interface StreamSummary {
  total: number;
  live: number;
  simulatedLive: number;
  connecting: number;
  error: number;
  liveBitrateKbps: number;
  targetBitrateKbps: number;
}

export function summarizeDestinations(states: DestinationState[]): StreamSummary {
  const s: StreamSummary = {
    total: states.length,
    live: 0,
    simulatedLive: 0,
    connecting: 0,
    error: 0,
    liveBitrateKbps: 0,
    targetBitrateKbps: 0,
  };
  for (const d of states) {
    if (d.status === 'live') {
      s.live += 1;
      if (d.simulated) s.simulatedLive += 1;
      s.liveBitrateKbps += d.bitrateKbps;
    } else if (d.status === 'connecting' || d.status === 'reconnecting') s.connecting += 1;
    else if (d.status === 'error') s.error += 1;
    if (d.enabled) s.targetBitrateKbps += d.targetBitrateKbps;
  }
  return s;
}

/** Show only the last four characters of a secret. */
export function maskKey(key: string): string {
  if (!key) return '';
  if (key.length <= 4) return '••••';
  return '••••••••' + key.slice(-4);
}
