// LumaCast Studio - analysis worklet.
// Passes stereo audio through and posts measured signal statistics to the main thread:
// per-channel peak/RMS (dBFS), clip count, noise floor, 7-band spectrum, spectral centroid,
// spectral flatness and the dominant spectral peak.

const FFT_SIZE = 1024;

const BANDS = [
  ['sub', 20, 60],
  ['bass', 60, 250],
  ['lowMid', 250, 500],
  ['mid', 500, 2000],
  ['presence', 2000, 5000],
  ['high', 5000, 12000],
  ['air', 12000, 20000],
];

const toDb = (v) => (v > 1e-12 ? 20 * Math.log10(v) : -120);

function makeHann(n) {
  const w = new Float32Array(n);
  for (let i = 0; i < n; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1));
  return w;
}

function makeBitRev(n) {
  const bits = Math.log2(n);
  const rev = new Uint16Array(n);
  for (let i = 0; i < n; i++) {
    let r = 0;
    for (let b = 0; b < bits; b++) r = (r << 1) | ((i >> b) & 1);
    rev[i] = r;
  }
  return rev;
}

function fft(re, im, rev) {
  const n = re.length;
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1;
    const step = (-2 * Math.PI) / size;
    for (let i = 0; i < n; i += size) {
      for (let k = 0; k < half; k++) {
        const ang = step * k;
        const wr = Math.cos(ang), wi = Math.sin(ang);
        const a = i + k, b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

class StudioAnalyser extends AudioWorkletProcessor {
  constructor(options) {
    super();
    this.label = (options.processorOptions && options.processorOptions.label) || '';
    this.rev = makeBitRev(FFT_SIZE);
    this.window = makeHann(FFT_SIZE);
    this.bufL = new Float32Array(FFT_SIZE);
    this.bufR = new Float32Array(FFT_SIZE);
    this.fill = 0;
    this.re = new Float64Array(FFT_SIZE);
    this.im = new Float64Array(FFT_SIZE);
    this.blocks = 0;
    this.blockPeakL = 0;
    this.blockPeakR = 0;
    this.sumSqL = 0;
    this.sumSqR = 0;
    this.blockClips = 0;
    this.noiseFloorDb = -90;
    this.spec = { bands: {}, centroid: 0, flatness: 0, domFreq: 0, dom: 0 };
    this.port.onmessage = (e) => {
      if (e.data && e.data.type === 'reset-noise') this.noiseFloorDb = -90;
    };
  }

  analyseBlock() {
    const sr = sampleRate;
    const N = FFT_SIZE;
    let peakL = 0, peakR = 0, sqL = 0, sqR = 0;
    for (let i = 0; i < N; i++) {
      const l = this.bufL[i], r = this.bufR[i];
      const al = Math.abs(l), ar = Math.abs(r);
      if (al > peakL) peakL = al;
      if (ar > peakR) peakR = ar;
      sqL += l * l; sqR += r * r;
      this.re[i] = (l + r) * 0.5 * this.window[i];
      this.im[i] = 0;
    }
    fft(this.re, this.im, this.rev);

    const binHz = sr / N;
    const binCount = N / 2;
    const power = new Float64Array(binCount);
    let total = 0;
    for (let k = 1; k < binCount; k++) {
      const p = this.re[k] * this.re[k] + this.im[k] * this.im[k];
      power[k] = p;
      total += p;
    }
    const bands = {};
    for (const [name, lo, hi] of BANDS) {
      let sum = 0;
      const k0 = Math.max(1, Math.ceil(lo / binHz));
      const k1 = Math.min(binCount - 1, Math.floor(hi / binHz));
      for (let k = k0; k <= k1; k++) sum += power[k];
      bands[name] = sum;
    }
    let weighted = 0, logSum = 0, linSum = 0, flatCount = 0;
    for (let k = 1; k < binCount; k++) {
      const p = power[k];
      weighted += k * binHz * p;
      if (p > 1e-18) { logSum += Math.log(p); linSum += p; flatCount++; }
    }
    let domK = 0, domP = 0;
    for (let k = Math.max(1, Math.ceil(100 / binHz)); k < binCount; k++) {
      if (power[k] > domP) { domP = power[k]; domK = k; }
    }
    this.spec = {
      bands,
      centroid: total > 1e-15 ? weighted / total : 0,
      flatness: flatCount > 2 && linSum > 1e-18 ? Math.exp(logSum / flatCount) / (linSum / flatCount) : 0,
      domFreq: domK * binHz,
      dom: total > 1e-15 ? Math.min(1, domP / total) : 0,
    };

    const rmsDb = toDb(Math.max(Math.sqrt(sqL / N), Math.sqrt(sqR / N)));
    if (rmsDb < this.noiseFloorDb) this.noiseFloorDb = rmsDb;
    else this.noiseFloorDb += 0.05;

    this.blocks += 1;
    this.blockPeakL = Math.max(this.blockPeakL, peakL);
    this.blockPeakR = Math.max(this.blockPeakR, peakR);
    this.sumSqL += sqL / N;
    this.sumSqR += sqR / N;
  }

  post() {
    const n = Math.max(1, this.blocks);
    const rmsL = Math.sqrt(this.sumSqL / n), rmsR = Math.sqrt(this.sumSqR / n);
    const peak = Math.max(this.blockPeakL, this.blockPeakR);
    this.port.postMessage({
      label: this.label,
      time: currentTime,
      peakDb: toDb(peak),
      rmsDb: toDb(Math.max(rmsL, rmsR)),
      rmsL: toDb(rmsL),
      rmsR: toDb(rmsR),
      peakL: toDb(this.blockPeakL),
      peakR: toDb(this.blockPeakR),
      clip: this.blockClips,
      noiseFloorDb: this.noiseFloorDb,
      bands: this.spec.bands,
      centroid: this.spec.centroid,
      flatness: this.spec.flatness,
      dominantFreq: this.spec.domFreq,
      dominance: this.spec.dom,
    });
    this.blocks = 0;
    this.blockPeakL = 0;
    this.blockPeakR = 0;
    this.sumSqL = 0;
    this.sumSqR = 0;
    this.blockClips = 0;
  }

  process(inputs, outputs) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0) return true;
    const inL = input[0];
    const inR = input.length > 1 ? input[1] : input[0];
    const outL = output[0];
    const outR = output.length > 1 ? output[1] : output[0];
    const frames = inL.length;
    for (let i = 0; i < frames; i++) {
      const l = inL[i];
      const r = inR[i];
      if (outL) outL[i] = l;
      if (outR && outR !== outL) outR[i] = r;
      this.bufL[this.fill] = l;
      this.bufR[this.fill] = r;
      if (Math.abs(l) >= 0.999 || Math.abs(r) >= 0.999) this.blockClips += 1;
      this.fill++;
      if (this.fill === FFT_SIZE) {
        this.fill = 0;
        this.analyseBlock();
        if (this.blocks >= 2) this.post();
      }
    }
    return true;
  }
}

registerProcessor('studio-analyser', StudioAnalyser);
