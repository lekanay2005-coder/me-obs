// LumaCast Studio - noise gate worklet (stereo in, stereo out).
// Linked-stereo envelope follower with threshold (dBFS), attack, release and range (dB attenuation).

class GateProcessor extends AudioWorkletProcessor {
  static get parameterDescriptors() {
    return [
      { name: 'thresholdDb', defaultValue: -50, minValue: -100, maxValue: 0, automationRate: 'k-rate' },
      { name: 'rangeDb', defaultValue: -60, minValue: -80, maxValue: 0, automationRate: 'k-rate' },
      { name: 'attackMs', defaultValue: 3, minValue: 0.1, maxValue: 200, automationRate: 'k-rate' },
      { name: 'releaseMs', defaultValue: 120, minValue: 5, maxValue: 2000, automationRate: 'k-rate' },
      { name: 'enabled', defaultValue: 1, minValue: 0, maxValue: 1, automationRate: 'k-rate' },
    ];
  }

  constructor() {
    super();
    this.env = 0;
    this.gain = 0; // 0 = closed (rangeDb), 1 = open
    this.sr = sampleRate;
  }

  process(inputs, outputs, parameters) {
    const input = inputs[0];
    const output = outputs[0];
    if (!input || input.length === 0) return true;
    const inL = input[0];
    const inR = input.length > 1 ? input[1] : input[0];
    const outL = output[0];
    const outR = output.length > 1 ? output[1] : output[0];
    const enabled = parameters.enabled[0] > 0.5;
    const thr = Math.pow(10, parameters.thresholdDb[0] / 20);
    const range = Math.pow(10, parameters.rangeDb[0] / 20);
    const attack = Math.exp(-1 / (Math.max(0.1, parameters.attackMs[0]) * 0.001 * this.sr));
    const release = Math.exp(-1 / (Math.max(1, parameters.releaseMs[0]) * 0.001 * this.sr));
    const detectorAttack = Math.exp(-1 / (0.002 * this.sr));
    const detectorRelease = Math.exp(-1 / (0.080 * this.sr));
    const frames = inL.length;
    for (let i = 0; i < frames; i++) {
      const l = inL[i];
      const r = inR[i];
      const abs = Math.max(Math.abs(l), Math.abs(r));
      this.env = abs > this.env ? detectorAttack * this.env + (1 - detectorAttack) * abs
        : detectorRelease * this.env + (1 - detectorRelease) * abs;
      let target;
      if (!enabled) target = 1;
      else {
        // 3 dB soft knee around threshold.
        const envDb = 20 * Math.log10(this.env + 1e-12);
        const thrDb = parameters.thresholdDb[0];
        const d = envDb - thrDb;
        target = d >= 1.5 ? 1 : d <= -1.5 ? 0 : (d + 1.5) / 3;
      }
      const coeff = target > this.gain ? attack : release;
      this.gain = coeff * this.gain + (1 - coeff) * target;
      const g = range + (1 - range) * this.gain;
      if (outL) outL[i] = l * g;
      if (outR && outR !== outL) outR[i] = r * g;
    }
    return true;
  }
}

registerProcessor('gate-processor', GateProcessor);
