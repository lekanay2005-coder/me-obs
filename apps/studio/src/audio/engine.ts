// Audio engine: input capture, per-channel processing chain, metering and output taps.
//
// Signal flow:
//   source -> rawAnalyser -> inputGain -> splitter -> [per channel strip:
//     input -> HPF -> LPF -> EQ(low, low-mid, mid, presence, high) -> gate -> compressor
//     -> makeup -> volume -> pan] -> masterSum -> limiter -> masterMeter -> masterGain
//   masterGain -> monitor (speakers) | master recording tap | podcast tap | streaming taps
//
// The XR18 (or any USB mixer) appears as a normal audio input. Browsers usually expose stereo
// from such devices; full 18-channel capture needs the native (Rust/CPAL) engine.

import type { AdjustableParam, AnalysisFrame, BandName, ParamView } from './types';
import type { Profile } from '../profiles';
import { clamp } from '../lib/format';
import { defaultChannelRoutes, validChannelRoute, watchInputEnded, type AudioCapabilities, type CaptureEngine } from './capabilities';

export const DEFAULT_PARAMS: ParamView = {
  inputGainDb: 0,
  hpfHz: 40,
  eqLowDb: 0,
  eqLowMidDb: 0,
  eqMidDb: 0,
  eqPresenceDb: 0,
  eqHighDb: 0,
  gateThresholdDb: -55,
  compThresholdDb: -18,
  compRatio: 2.5,
  compMakeupDb: 0,
};

export interface StripView {
  index: number;
  sourceChannel: number;
  params: ParamView;
  volumeDb: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  /** True when the strip is silenced by mute or by another strip's solo. */
  silent: boolean;
}

export interface MasterMeter {
  peakL: number;
  peakR: number;
  rmsL: number;
  rmsR: number;
  clip: number;
}

export type InputSelection = { mode: 'live'; deviceId?: string } | { mode: 'test' };

interface StripNodes {
  input: GainNode;
  hpf: BiquadFilterNode;
  lpf: BiquadFilterNode;
  eqLow: BiquadFilterNode;
  eqLowMid: BiquadFilterNode;
  eqMid: BiquadFilterNode;
  eqPresence: BiquadFilterNode;
  eqHigh: BiquadFilterNode;
  gate: AudioWorkletNode;
  comp: DynamicsCompressorNode;
  makeup: GainNode;
  volume: GainNode;
  pan: StereoPannerNode;
  out: GainNode;
}

interface Strip {
  index: number;
  sourceChannel: number;
  params: ParamView;
  volumeDb: number;
  pan: number;
  mute: boolean;
  solo: boolean;
  nodes: StripNodes;
  channelTap: MediaStreamAudioDestinationNode | null;
}

const RAMP = 0.03;

function toFrame(d: Record<string, unknown>): AnalysisFrame {
  const bandsIn = (d.bands ?? {}) as Record<string, number>;
  const bands = {} as Record<BandName, number>;
  for (const k of ['sub', 'bass', 'lowMid', 'mid', 'presence', 'high', 'air'] as BandName[]) {
    bands[k] = Number(bandsIn[k]) || 0;
  }
  const dom = (d.dominant ?? {}) as { freq?: number; dominance?: number };
  return {
    timeMs: Math.round((Number(d.time) || 0) * 1000),
    peakDb: Number(d.peakDb) || -120,
    rmsDb: Number(d.rmsDb) || -120,
    rmsL: Number(d.rmsL) || -120,
    rmsR: Number(d.rmsR) || -120,
    peakL: Number(d.peakL) || -120,
    peakR: Number(d.peakR) || -120,
    clip: Number(d.clip) || 0,
    noiseFloorDb: Number(d.noiseFloorDb) || -120,
    bands,
    centroid: Number(d.centroid) || 0,
    flatness: Number(d.flatness) || 0,
    dominantFreq: Number(d.dominantFreq ?? dom.freq) || 0,
    dominance: Number(d.dominance ?? dom.dominance) || 0,
  };
}

export class AudioEngine implements CaptureEngine<InputSelection, Profile> {
  ctx: AudioContext | null = null;
  private mode: 'live' | 'test' | null = null;
  private sourceStream: MediaStream | null = null;
  private sourceNode: AudioNode | null = null;
  private testNodes: { out: GainNode; stop: () => void } | null = null;
  private rawAnalyser: AudioWorkletNode | null = null;
  private inputGain: GainNode | null = null;
  private splitter: ChannelSplitterNode | null = null;
  private strips: Strip[] = [];
  private masterSum: GainNode | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private softClip: WaveShaperNode | null = null;
  private masterMeterNode: AudioWorkletNode | null = null;
  private masterGain: GainNode | null = null;
  private monitorGain: GainNode | null = null;
  private masterDest: MediaStreamAudioDestinationNode | null = null;
  private rawDest: MediaStreamAudioDestinationNode | null = null;
  private podcastGain: GainNode | null = null;
  private podcastDest: MediaStreamAudioDestinationNode | null = null;
  inputGainDb = 0;
  masterVolumeDb = 0;
  monitoring = false;
  channelCount = 0;
  sampleRate = 48000;
  private frameListeners = new Set<(f: AnalysisFrame) => void>();
  private meterListeners = new Set<(m: MasterMeter) => void>();
  private profile: Profile | null = null;
  capabilities: AudioCapabilities | null = null;
  private endedListeners = new Set<() => void>();
  private detachEnded: (() => void) | null = null;

  onInputEnded(cb: () => void): () => void {
    this.endedListeners.add(cb);
    return () => this.endedListeners.delete(cb);
  }

  onFrame(cb: (f: AnalysisFrame) => void): () => void {
    this.frameListeners.add(cb);
    return () => this.frameListeners.delete(cb);
  }

  onMeter(cb: (m: MasterMeter) => void): () => void {
    this.meterListeners.add(cb);
    return () => this.meterListeners.delete(cb);
  }

  get running(): boolean {
    return this.ctx !== null && this.ctx.state !== 'closed';
  }

  get currentMode(): 'live' | 'test' | null {
    return this.mode;
  }

  async open(input: InputSelection, profile: Profile): Promise<void> {
    await this.close();
    if (!navigator.mediaDevices?.getUserMedia && input.mode === 'live') {
      throw new Error('This browser does not support microphone capture (mediaDevices API missing).');
    }
    const Ctor: typeof AudioContext = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) throw new Error('Web Audio is not available in this browser.');
    const ctx = new Ctor({ sampleRate: profile.sampleRate, latencyHint: 'interactive' });
    this.ctx = ctx;
    this.profile = profile;
    this.sampleRate = ctx.sampleRate;

    try {
      if (!ctx.audioWorklet) throw new Error('AudioWorklet is not available. Use a modern browser over HTTPS or localhost.');
      await ctx.audioWorklet.addModule('/worklets/studio-analyser.js');
      await ctx.audioWorklet.addModule('/worklets/gate-processor.js');

      let channels = 2;
      if (input.mode === 'live') {
        const constraints: MediaStreamConstraints = {
          audio: {
            deviceId: input.deviceId ? { exact: input.deviceId } : undefined,
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
            channelCount: { ideal: profile.maxChannels },
          },
          video: false,
        };
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        this.sourceStream = stream;
        const track = stream.getAudioTracks()[0];
        if (!track) throw new Error('The selected input gave no audio track.');
        const settings = track.getSettings() as MediaTrackSettings & { channelCount?: number };
        channels = clamp(Math.round(settings.channelCount || 2), 1, profile.maxChannels);
        this.capabilities = { backend: 'browser', inputChannels: channels, sampleRate: ctx.sampleRate,
          channelCountSource: settings.channelCount ? 'reported' : 'assumed' };
        this.sourceNode = ctx.createMediaStreamSource(stream);
        this.mode = 'live';
      } else {
        channels = 2;
        this.capabilities = { backend: 'browser', inputChannels: channels, sampleRate: ctx.sampleRate, channelCountSource: 'generated' };
        this.testNodes = this.buildTestSignal(ctx);
        this.sourceNode = this.testNodes.out;
        this.mode = 'test';
      }
      this.channelCount = channels;

      const srcNode = this.sourceNode;
      if (!srcNode) throw new Error('The audio source did not start.');
      this.rawAnalyser = new AudioWorkletNode(ctx, 'studio-analyser', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
        processorOptions: { label: 'raw' },
      });
      this.rawAnalyser.port.onmessage = (e) => {
        const frame = toFrame(e.data);
        for (const cb of this.frameListeners) cb(frame);
      };

      this.inputGain = ctx.createGain();
      this.inputGain.gain.value = Math.pow(10, this.inputGainDb / 20);
      srcNode.connect(this.rawAnalyser);
      // Analyse a separate branch so the stereo analyser cannot downmix capture before routing.
      const analysisSink = ctx.createGain();
      analysisSink.gain.value = 0;
      this.rawAnalyser.connect(analysisSink);
      analysisSink.connect(ctx.destination);
      srcNode.connect(this.inputGain);

      if (this.mode === 'live') {
        this.rawDest = ctx.createMediaStreamDestination();
        srcNode.connect(this.rawDest);
      }

      this.splitter = ctx.createChannelSplitter(channels);
      this.inputGain.connect(this.splitter);

      this.masterSum = ctx.createGain();
      this.masterSum.channelCount = 2;
      this.masterSum.channelCountMode = 'explicit';
      this.masterSum.channelInterpretation = 'speakers';

      this.strips = [];
      for (const i of defaultChannelRoutes(channels)) {
        const strip = this.createStrip(ctx, i);
        this.splitter.connect(strip.nodes.input, i);
        strip.nodes.out.connect(this.masterSum);
        this.strips.push(strip);
      }

      this.limiter = ctx.createDynamicsCompressor();
      this.limiter.threshold.value = -4;
      this.limiter.knee.value = 0;
      this.limiter.ratio.value = 20;
      this.limiter.attack.value = 0.001;
      this.limiter.release.value = 0.08;

      // Hard safety ceiling at about -1 dBFS (0.89 linear). Inputs above +-1 clamp to the curve end.
      this.softClip = ctx.createWaveShaper();
      const curve = new Float32Array(2049);
      for (let i = 0; i < curve.length; i++) {
        const x = (i / (curve.length - 1)) * 2 - 1;
        curve[i] = (0.89 * Math.tanh(1.8 * x)) / Math.tanh(1.8);
      }
      this.softClip.curve = curve;
      this.softClip.oversample = '2x';

      this.masterMeterNode = new AudioWorkletNode(ctx, 'studio-analyser', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2],
        processorOptions: { label: 'master' },
      });
      this.masterMeterNode.port.onmessage = (e) => {
        const d = e.data as Record<string, number>;
        const m: MasterMeter = {
          peakL: Number(d.peakL) || -120,
          peakR: Number(d.peakR) || -120,
          rmsL: Number(d.rmsL) || -120,
          rmsR: Number(d.rmsR) || -120,
          clip: Number(d.clip) || 0,
        };
        for (const cb of this.meterListeners) cb(m);
      };

      this.masterGain = ctx.createGain();
      this.masterGain.gain.value = Math.pow(10, this.masterVolumeDb / 20);
      this.monitorGain = ctx.createGain();
      this.monitorGain.gain.value = this.monitoring ? 1 : 0;

      this.masterDest = ctx.createMediaStreamDestination();

      this.masterSum.connect(this.limiter);
      this.limiter.connect(this.softClip);
      this.softClip.connect(this.masterMeterNode);
      this.masterMeterNode.connect(this.masterGain);
      this.masterGain.connect(this.monitorGain);
      this.monitorGain.connect(ctx.destination);
      this.masterGain.connect(this.masterDest);

      // Independent podcast bus: same mix, own fader, own recorder, no network dependency.
      this.podcastGain = ctx.createGain();
      this.podcastGain.gain.value = 1;
      this.podcastDest = ctx.createMediaStreamDestination();
      this.masterGain.connect(this.podcastGain);
      this.podcastGain.connect(this.podcastDest);

      if (ctx.state === 'suspended') await ctx.resume();
      if (this.sourceStream) {
        const stream = this.sourceStream;
        const track = stream.getAudioTracks()[0];
        if (!track || track.readyState === 'ended') throw new Error('The audio input disconnected while starting.');
        this.detachEnded = watchInputEnded(track, () => {
          if (this.sourceStream === stream) for (const cb of this.endedListeners) cb();
        });
      }
      this.applyAllStrips();
    } catch (err) {
      await this.close();
      throw err;
    }
  }

  private createStrip(ctx: AudioContext, index: number): Strip {
    const nodes: StripNodes = {
      input: ctx.createGain(),
      hpf: ctx.createBiquadFilter(),
      lpf: ctx.createBiquadFilter(),
      eqLow: ctx.createBiquadFilter(),
      eqLowMid: ctx.createBiquadFilter(),
      eqMid: ctx.createBiquadFilter(),
      eqPresence: ctx.createBiquadFilter(),
      eqHigh: ctx.createBiquadFilter(),
      gate: new AudioWorkletNode(ctx, 'gate-processor', {
        numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
      }),
      comp: ctx.createDynamicsCompressor(),
      makeup: ctx.createGain(),
      volume: ctx.createGain(),
      pan: ctx.createStereoPanner(),
      out: ctx.createGain(),
    };
    nodes.hpf.type = 'highpass';
    nodes.hpf.Q.value = 0.707;
    nodes.lpf.type = 'lowpass';
    nodes.lpf.Q.value = 0.707;
    nodes.eqLow.type = 'lowshelf';
    nodes.eqLow.frequency.value = 120;
    nodes.eqLowMid.type = 'peaking';
    nodes.eqLowMid.frequency.value = 300;
    nodes.eqLowMid.Q.value = 1;
    nodes.eqMid.type = 'peaking';
    nodes.eqMid.frequency.value = 1200;
    nodes.eqMid.Q.value = 1;
    nodes.eqPresence.type = 'peaking';
    nodes.eqPresence.frequency.value = 3000;
    nodes.eqPresence.Q.value = 1;
    nodes.eqHigh.type = 'highshelf';
    nodes.eqHigh.frequency.value = 8000;
    nodes.comp.knee.value = 12;
    nodes.comp.attack.value = 0.005;
    nodes.comp.release.value = 0.18;

    nodes.input.connect(nodes.hpf);
    nodes.hpf.connect(nodes.lpf);
    nodes.lpf.connect(nodes.eqLow);
    nodes.eqLow.connect(nodes.eqLowMid);
    nodes.eqLowMid.connect(nodes.eqMid);
    nodes.eqMid.connect(nodes.eqPresence);
    nodes.eqPresence.connect(nodes.eqHigh);
    nodes.eqHigh.connect(nodes.gate);
    nodes.gate.connect(nodes.comp);
    nodes.comp.connect(nodes.makeup);
    nodes.makeup.connect(nodes.volume);
    nodes.volume.connect(nodes.pan);
    nodes.pan.connect(nodes.out);

    return {
      index,
      sourceChannel: index,
      params: { ...DEFAULT_PARAMS },
      volumeDb: 0,
      pan: 0,
      mute: false,
      solo: false,
      nodes,
      channelTap: null,
    };
  }

  private buildTestSignal(ctx: AudioContext): { out: GainNode; stop: () => void } {
    const out = ctx.createGain();
    out.gain.value = 1;
    const stoppables: { stop?: () => void; disconnect: () => void }[] = [];

    // Two seconds of brown-ish noise as a room-noise floor.
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.02 * white) / 1.02;
      data[i] = last * 3.2;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buf;
    noise.loop = true;
    const noiseGain = ctx.createGain();
    noiseGain.gain.value = 0.02;
    noise.connect(noiseGain);
    noiseGain.connect(out);
    noise.start();
    stoppables.push(noise);

    const addOsc = (type: OscillatorType, freq: number, gain: number, target: AudioParam | null = null) => {
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      const g = ctx.createGain();
      g.gain.value = gain;
      osc.connect(g);
      if (target) g.connect(target);
      else g.connect(out);
      osc.start();
      stoppables.push(osc, g);
      return { osc, g };
    };

    // Bass, voice-like tone with slow swell (peaks occasionally clip on purpose) and a presence tone.
    addOsc('sawtooth', 82, 0.2);
    const voice = addOsc('sawtooth', 220, 0.2);
    const lfo = ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.25;
    const lfoGain = ctx.createGain();
    lfoGain.gain.value = 0.3;
    lfo.connect(lfoGain);
    lfoGain.connect(voice.g.gain);
    lfo.start();
    stoppables.push(lfo, lfoGain);
    addOsc('sine', 1760, 0.03);

    return {
      out,
      stop: () => {
        for (const s of stoppables) {
          try {
            if (s.stop) s.stop();
            s.disconnect();
          } catch {
            /* already stopped */
          }
        }
        out.disconnect();
      },
    };
  }

  private ramp(param: AudioParam | undefined, value: number, constant = RAMP): void {
    if (!param || !this.ctx) return;
    const t = this.ctx.currentTime;
    param.cancelScheduledValues(t);
    param.setTargetAtTime(value, t, constant);
  }

  private applyStrip(strip: Strip): void {
    if (!this.ctx) return;
    const n = strip.nodes;
    const p = strip.params;
    this.ramp(n.hpf.frequency, clamp(p.hpfHz, 20, 400));
    this.ramp(n.lpf.frequency, clamp(18000, 2000, 20000));
    this.ramp(n.eqLow.gain, clamp(p.eqLowDb, -18, 18));
    this.ramp(n.eqLowMid.gain, clamp(p.eqLowMidDb, -18, 18));
    this.ramp(n.eqMid.gain, clamp(p.eqMidDb, -18, 18));
    this.ramp(n.eqPresence.gain, clamp(p.eqPresenceDb, -18, 18));
    this.ramp(n.eqHigh.gain, clamp(p.eqHighDb, -18, 18));

    const gateOn = this.profile?.id !== 'lite' || p.gateThresholdDb > -80;
    const gateEnabled = n.gate.parameters.get('enabled');
    if (gateEnabled) gateEnabled.value = gateOn ? 1 : 0;
    this.ramp(n.gate.parameters.get('thresholdDb'), clamp(p.gateThresholdDb, -100, 0));
    this.ramp(n.gate.parameters.get('rangeDb'), -60);

    const compOn = p.compRatio > 1.01;
    this.ramp(n.comp.threshold, compOn ? clamp(p.compThresholdDb, -100, 0) : 0, 0.05);
    this.ramp(n.comp.ratio, compOn ? clamp(p.compRatio, 1, 20) : 1, 0.05);
    this.ramp(n.makeup.gain, Math.pow(10, p.compMakeupDb / 20));

    const anySolo = this.strips.some((s) => s.solo);
    const silent = strip.mute || (anySolo && !strip.solo);
    this.ramp(n.volume.gain, silent ? 0 : Math.pow(10, strip.volumeDb / 20));
    this.ramp(n.pan.pan, clamp(strip.pan, -1, 1));
  }

  private applyAllStrips(): void {
    for (const s of this.strips) this.applyStrip(s);
  }

  /** Same parameter value on every channel strip. Used by the AI engineer. */
  setUniformParam(param: AdjustableParam, value: number): void {
    if (param === 'inputGainDb') {
      this.inputGainDb = clamp(value, -60, 24);
      this.ramp(this.inputGain?.gain, Math.pow(10, this.inputGainDb / 20), 0.08);
      return;
    }
    for (const strip of this.strips) {
      strip.params[param] = value;
      this.applyStrip(strip);
    }
  }

  setStripParam(index: number, key: keyof ParamView | 'volumeDb' | 'pan' | 'mute' | 'solo', value: number | boolean): void {
    const strip = this.strips[index];
    if (!strip) return;
    if (key === 'inputGainDb') {
      this.setUniformParam('inputGainDb', Number(value));
      return;
    }
    if (key === 'volumeDb') strip.volumeDb = Number(value);
    else if (key === 'pan') strip.pan = Number(value);
    else if (key === 'mute') strip.mute = Boolean(value);
    else if (key === 'solo') strip.solo = Boolean(value);
    else strip.params[key] = Number(value);
    if (key === 'mute' || key === 'solo') this.applyAllStrips();
    else this.applyStrip(strip);
  }

  getParamView(): ParamView {
    const p = this.strips[0]?.params ?? DEFAULT_PARAMS;
    return { ...p, inputGainDb: this.inputGainDb };
  }

  getStripViews(): StripView[] {
    const anySolo = this.strips.some((s) => s.solo);
    return this.strips.map((s) => ({
      index: s.index,
      sourceChannel: s.sourceChannel,
      params: { ...s.params, inputGainDb: this.inputGainDb },
      volumeDb: s.volumeDb,
      pan: s.pan,
      mute: s.mute,
      solo: s.solo,
      silent: s.mute || (anySolo && !s.solo),
    }));
  }

  setMasterVolumeDb(db: number): void {
    this.masterVolumeDb = clamp(db, -60, 12);
    this.ramp(this.masterGain?.gain, Math.pow(10, this.masterVolumeDb / 20), 0.05);
  }

  /** Route a strip from an available capture channel without rebuilding the graph. */
  setChannelRoute(index: number, sourceChannel: number): boolean {
    const strip = this.strips[index];
    if (!strip || !this.splitter || !validChannelRoute(sourceChannel, this.channelCount)) return false;
    if (strip.sourceChannel === sourceChannel) return true;
    this.splitter.disconnect(strip.nodes.input, strip.sourceChannel);
    this.splitter.connect(strip.nodes.input, sourceChannel);
    strip.sourceChannel = sourceChannel;
    return true;
  }

  setMonitoring(enabled: boolean): void {
    this.monitoring = enabled;
    this.ramp(this.monitorGain?.gain, enabled ? 1 : 0, 0.02);
  }

  setPodcastGainDb(db: number): void {
    this.ramp(this.podcastGain?.gain, Math.pow(10, clamp(db, -60, 12) / 20), 0.05);
  }

  /** New stereo tap of the final mix (post master fader) for a recorder or stream transport. */
  createMasterTap(): { stream: MediaStream; disconnect: () => void } | null {
    if (!this.ctx || !this.masterGain) return null;
    const dest = this.ctx.createMediaStreamDestination();
    this.masterGain.connect(dest);
    return { stream: dest.stream, disconnect: () => this.masterGain?.disconnect(dest) };
  }

  /** Original input before any processing (live input only). */
  getRawStream(): MediaStream | null {
    return this.rawDest?.stream ?? null;
  }

  /** Final stereo mix for recording. */
  getMasterStream(): MediaStream | null {
    return this.masterDest?.stream ?? null;
  }

  getPodcastStream(): MediaStream | null {
    return this.podcastDest?.stream ?? null;
  }

  /** Mono post-fader recording tap of one input channel. */
  getChannelStream(index: number): MediaStream | null {
    const strip = this.strips[index];
    if (!strip || !this.ctx) return null;
    if (!strip.channelTap) {
      strip.channelTap = this.ctx.createMediaStreamDestination();
      strip.channelTap.channelCount = 1;
      strip.nodes.volume.connect(strip.channelTap);
    }
    return strip.channelTap.stream;
  }

  async close(): Promise<void> {
    this.detachEnded?.();
    this.detachEnded = null;
    this.capabilities = null;
    try {
      this.testNodes?.stop();
    } catch {
      /* ignore */
    }
    this.testNodes = null;
    if (this.sourceStream) {
      for (const t of this.sourceStream.getTracks()) t.stop();
    }
    this.sourceStream = null;
    const ctx = this.ctx;
    this.ctx = null;
    this.mode = null;
    this.sourceNode = null;
    this.rawAnalyser = null;
    this.inputGain = null;
    this.splitter = null;
    this.strips = [];
    this.masterSum = null;
    this.limiter = null;
    this.softClip = null;
    this.masterMeterNode = null;
    this.masterGain = null;
    this.monitorGain = null;
    this.masterDest = null;
    this.rawDest = null;
    this.podcastGain = null;
    this.podcastDest = null;
    this.channelCount = 0;
    if (ctx) {
      try {
        await ctx.close();
      } catch {
        /* already closed */
      }
    }
  }
}
