// Loudness measurement following ITU-R BS.1770-4 (K-weighting + gated integrated loudness).
// Coefficients are the standard 48 kHz values. This is an approximation, not a certified meter.

/** Second-order IIR direct-form-I biquad. */
export function biquadFilter(input: Float32Array, b: [number, number, number], a: [number, number, number]): Float32Array {
  const out = new Float32Array(input.length);
  const a0 = a[0];
  const b0 = b[0] / a0, b1 = b[1] / a0, b2 = b[2] / a0;
  const a1 = a[1] / a0, a2 = a[2] / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
  for (let i = 0; i < input.length; i++) {
    const x0 = input[i];
    const y0 = b0 * x0 + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x0; y2 = y1; y1 = y0;
    out[i] = y0;
  }
  return out;
}

const SHELF_B: [number, number, number] = [1.53512485958697, -2.69169618940638, 1.19839281085285];
const SHELF_A: [number, number, number] = [1.0, -1.69065929318241, 0.73248077421585];
const RLB_B: [number, number, number] = [1.0, -2.0, 1.0];
const RLB_A: [number, number, number] = [1.0, -1.99004745483398, 0.99007225036621];

/** K-weight a single channel (48 kHz coefficients). */
export function kWeight(channel: Float32Array): Float32Array {
  return biquadFilter(biquadFilter(channel, SHELF_B, SHELF_A), RLB_B, RLB_A);
}

const ABS_GATE_LUFS = -70;
const REL_GATE_LU = -10;
const OFFSET = -0.691;

/**
 * Integrated loudness in LUFS for mono or stereo material, 48 kHz.
 * Uses 400 ms blocks with 75 % overlap, absolute gate at -70 LUFS and relative gate at -10 LU.
 */
export function measureIntegratedLufs(channels: Float32Array[], sampleRate = 48000): number {
  if (channels.length === 0 || channels[0].length === 0) return -Infinity;
  const weighted = channels.map(kWeight);
  const blockLen = Math.round(0.4 * sampleRate);
  const hop = Math.round(0.1 * sampleRate);
  const minLen = channels[0].length;
  const blockZ: number[] = [];
  for (let start = 0; start + blockLen <= minLen; start += hop) {
    let z = 0;
    for (const ch of weighted) {
      let sum = 0;
      for (let i = start; i < start + blockLen; i++) sum += ch[i] * ch[i];
      z += sum / blockLen;
    }
    blockZ.push(z);
  }
  if (blockZ.length === 0) {
    // Short clip: measure the whole clip as one block.
    let z = 0;
    for (const ch of weighted) {
      let sum = 0;
      for (let i = 0; i < minLen; i++) sum += ch[i] * ch[i];
      z += sum / minLen;
    }
    blockZ.push(z);
  }
  const loudness = (z: number) => OFFSET + 10 * Math.log10(z + 1e-15);
  const absGated = blockZ.filter((z) => loudness(z) > ABS_GATE_LUFS);
  if (absGated.length === 0) return -Infinity;
  const meanAbs = absGated.reduce((a, b) => a + b, 0) / absGated.length;
  const relThreshold = loudness(meanAbs) + REL_GATE_LU;
  const relGated = absGated.filter((z) => loudness(z) > relThreshold);
  const use = relGated.length > 0 ? relGated : absGated;
  const mean = use.reduce((a, b) => a + b, 0) / use.length;
  return loudness(mean);
}

/** Linear gain needed to bring the measured loudness to the target (clamped to +-24 dB). */
export function gainToTargetLufs(currentLufs: number, targetLufs: number): number {
  if (!Number.isFinite(currentLufs)) return 1;
  const db = Math.max(-24, Math.min(24, targetLufs - currentLufs));
  return Math.pow(10, db / 20);
}
