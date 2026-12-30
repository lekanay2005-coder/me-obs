// Offline podcast post-production in the browser: trim, enhance, normalise loudness, export WAV.

import { clamp } from '../lib/format';
import { gainToTargetLufs, measureIntegratedLufs } from '../lib/loudness';
import { encodeWavBlob } from '../lib/wav';
import { resolveTrim } from './podcast';

export interface RenderOptions {
  durationSec: number;
  trimStartSec: number;
  trimEndSec: number;
  enhance: boolean;
  targetLufs: number;
}

export interface RenderResult {
  wav: Blob;
  lufsBefore: number;
  lufsAfter: number;
  gainDb: number;
  durationSec: number;
}

function bufferChannels(buf: AudioBuffer): Float32Array[] {
  const out: Float32Array[] = [];
  for (let c = 0; c < buf.numberOfChannels; c++) out.push(buf.getChannelData(c));
  return out;
}

/** Decode, trim, optionally enhance (HPF, gentle de-mud, presence lift, compression), normalise, export WAV. */
export async function renderEpisode(blob: Blob, opts: RenderOptions): Promise<RenderResult> {
  const Ctor: typeof AudioContext = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) throw new Error('Web Audio is not available in this browser.');
  const decodeCtx = new Ctor({ sampleRate: 48000 });
  let decoded: AudioBuffer;
  try {
    decoded = await decodeCtx.decodeAudioData(await blob.arrayBuffer());
  } catch {
    throw new Error('This recording could not be decoded for editing. Try re-recording, or export the original file instead.');
  } finally {
    await decodeCtx.close().catch(() => undefined);
  }
  const sr = decoded.sampleRate;
  const total = decoded.duration;
  const trim = resolveTrim(opts, total);
  const len = Math.max(1, Math.round((trim.endSec - trim.startSec) * sr));

  // 1. Dry trimmed signal for measurement.
  const dry = new OfflineAudioContext(decoded.numberOfChannels, len, sr);
  const drySrc = dry.createBufferSource();
  drySrc.buffer = decoded;
  drySrc.connect(dry.destination);
  drySrc.start(0, trim.startSec, trim.endSec - trim.startSec);
  const dryBuf = await dry.startRendering();
  const lufsBefore = measureIntegratedLufs(bufferChannels(dryBuf), sr);
  const gain = gainToTargetLufs(lufsBefore, opts.targetLufs);

  // 2. Enhance chain + loudness gain.
  const ctx = new OfflineAudioContext(2, len, sr);
  const src = ctx.createBufferSource();
  src.buffer = decoded;
  let node: AudioNode = src;
  if (opts.enhance) {
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 80;
    hp.Q.value = 0.707;
    node.connect(hp);
    node = hp;
    const demud = ctx.createBiquadFilter();
    demud.type = 'peaking';
    demud.frequency.value = 300;
    demud.Q.value = 1;
    demud.gain.value = -1.5;
    node.connect(demud);
    node = demud;
    const presence = ctx.createBiquadFilter();
    presence.type = 'peaking';
    presence.frequency.value = 3200;
    presence.Q.value = 1;
    presence.gain.value = 2;
    node.connect(presence);
    node = presence;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -20;
    comp.knee.value = 12;
    comp.ratio.value = 3;
    comp.attack.value = 0.005;
    comp.release.value = 0.2;
    node.connect(comp);
    node = comp;
  }
  const g = ctx.createGain();
  g.gain.value = gain;
  node.connect(g);
  g.connect(ctx.destination);
  src.start(0, trim.startSec, trim.endSec - trim.startSec);
  const rendered = await ctx.startRendering();

  // Soft limiter so normalisation cannot produce hard digital clipping.
  const softLimit = (x: number) => (x > 0.98 ? 0.98 + (x - 0.98) * 0.2 : x < -0.98 ? -0.98 + (x + 0.98) * 0.2 : x);

  let channels: Float32Array[] = [];
  for (let c = 0; c < rendered.numberOfChannels; c++) {
    const data = rendered.getChannelData(c);
    const copy = new Float32Array(data.length);
    for (let i = 0; i < data.length; i++) copy[i] = softLimit(data[i]);
    channels.push(copy);
  }
  // One residual gain pass: enhancement and compression change loudness, so measure again and trim.
  let lufsAfter = measureIntegratedLufs(channels, sr);
  let totalGain = gain;
  if (Number.isFinite(lufsAfter) && Math.abs(opts.targetLufs - lufsAfter) > 0.3) {
    const residual = clamp(gainToTargetLufs(lufsAfter, opts.targetLufs), 0.25, 4);
    channels = channels.map((ch) => {
      const out = new Float32Array(ch.length);
      for (let i = 0; i < ch.length; i++) out[i] = softLimit(ch[i] * residual);
      return out;
    });
    totalGain *= residual;
    lufsAfter = measureIntegratedLufs(channels, sr);
  }
  const wav = encodeWavBlob(channels, sr);
  return {
    wav,
    lufsBefore: Number.isFinite(lufsBefore) ? Math.round(lufsBefore * 10) / 10 : -Infinity,
    lufsAfter: Number.isFinite(lufsAfter) ? Math.round(lufsAfter * 10) / 10 : -Infinity,
    gainDb: Math.round(clamp(20 * Math.log10(totalGain), -24, 24) * 10) / 10,
    durationSec: len / sr,
  };
}
