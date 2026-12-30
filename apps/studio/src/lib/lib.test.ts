import { describe, expect, it } from 'vitest';
import { buildRecordingFilename, formatBytes, formatTime, sanitizeFilename } from './format';
import { encodeWavBytes } from './wav';
import { gainToTargetLufs, measureIntegratedLufs } from './loudness';
import { chooseProfile, PROFILES } from '../profiles';

describe('format helpers', () => {
  it('formats time', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(65)).toBe('1:05');
    expect(formatTime(3661)).toBe('1:01:01');
    expect(formatTime(-5)).toBe('0:00');
  });

  it('formats bytes', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(2048)).toBe('2.0 KB');
    expect(formatBytes(5 * 1024 * 1024)).toBe('5.0 MB');
  });

  it('sanitizes file names', () => {
    expect(sanitizeFilename('  Sunday Service! (Main)  ')).toBe('sunday-service-main');
    expect(sanitizeFilename('***')).toBe('untitled');
  });

  it('builds sortable recording file names', () => {
    const name = buildRecordingFilename({
      eventName: 'Sunday Service',
      kind: 'master-mix',
      ext: 'webm',
      date: new Date(2026, 11, 30, 14, 5),
    });
    expect(name).toBe('2026-12-30_1405_sunday-service_master-mix.webm');
    const ch = buildRecordingFilename({
      eventName: 'Event',
      kind: 'channel',
      index: 1,
      ext: '.wav',
      date: new Date(2026, 0, 2, 3, 4),
    });
    expect(ch).toBe('2026-01-02_0304_event_channel-2.wav');
  });
});

describe('WAV encoder', () => {
  it('writes a valid 16-bit stereo PCM header and samples', () => {
    const frames = 4800; // 0.1 s at 48 kHz
    const L = new Float32Array(frames);
    const R = new Float32Array(frames);
    L[0] = 0.5; R[0] = -0.5; L[1] = 1.5; R[1] = -1.5; // out-of-range values are clamped
    const res = encodeWavBytes([L, R], 48000);
    const view = new DataView(res.bytes.buffer);
    const str = (o: number) => String.fromCharCode(...res.bytes.slice(o, o + 4));
    expect(str(0)).toBe('RIFF');
    expect(str(8)).toBe('WAVE');
    expect(str(12)).toBe('fmt ');
    expect(str(36)).toBe('data');
    expect(view.getUint16(20, true)).toBe(1);
    expect(view.getUint16(22, true)).toBe(2);
    expect(view.getUint32(24, true)).toBe(48000);
    expect(view.getUint16(34, true)).toBe(16);
    expect(view.getUint32(40, true)).toBe(frames * 2 * 2);
    expect(res.bytes.length).toBe(44 + frames * 4);
    expect(view.getInt16(44, true)).toBe(Math.round(0.5 * 0x7fff));
    expect(view.getInt16(46, true)).toBe(Math.round(-0.5 * 0x8000));
    expect(view.getInt16(48, true)).toBe(0x7fff);
    expect(view.getInt16(50, true)).toBe(-0x8000);
    expect(res.durationSec).toBeCloseTo(0.1, 6);
  });
});

describe('loudness', () => {
  function sine(freq: number, dbfs: number, seconds: number, sr = 48000): Float32Array {
    const n = Math.round(seconds * sr);
    const out = new Float32Array(n);
    const amp = Math.pow(10, dbfs / 20);
    for (let i = 0; i < n; i++) out[i] = amp * Math.sin((2 * Math.PI * freq * i) / sr);
    return out;
  }

  it('measures stereo 1 kHz sine at -23 dBFS as about -23 LUFS (EBU reference)', () => {
    const l = sine(1000, -23, 5);
    const r = sine(1000, -23, 5);
    const lufs = measureIntegratedLufs([l, r], 48000);
    expect(lufs).toBeGreaterThan(-23.6);
    expect(lufs).toBeLessThan(-22.4);
  });

  it('measures a 997 Hz mono sine at 0 dBFS as about -3.0 LUFS', () => {
    const s = sine(997, 0, 3);
    const lufs = measureIntegratedLufs([s], 48000);
    expect(lufs).toBeGreaterThan(-4.2);
    expect(lufs).toBeLessThan(-2.2);
  });

  it('returns -Infinity for silence', () => {
    const silent = new Float32Array(48000 * 2);
    expect(measureIntegratedLufs([silent], 48000)).toBe(-Infinity);
  });

  it('computes the gain needed to reach the target', () => {
    expect(gainToTargetLufs(-23, -16)).toBeCloseTo(Math.pow(10, 7 / 20), 5);
    expect(gainToTargetLufs(-Infinity, -16)).toBe(1);
    expect(gainToTargetLufs(-40, -16)).toBeCloseTo(Math.pow(10, 24 / 20), 5);
  });
});

describe('performance profiles', () => {
  it('selects a profile from cores and memory', () => {
    expect(chooseProfile({ cores: 2, memoryGb: 2 })).toBe('lite');
    expect(chooseProfile({ cores: 4, memoryGb: 8 })).toBe('standard');
    expect(chooseProfile({ cores: 8, memoryGb: 8 })).toBe('pro');
    expect(chooseProfile({ cores: 16, memoryGb: 16 })).toBe('pro');
  });

  it('keeps 48 kHz as the production sample rate in every profile', () => {
    for (const p of Object.values(PROFILES)) expect(p.sampleRate).toBe(48000);
  });
});
