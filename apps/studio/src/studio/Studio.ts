// Studio service: orchestrates audio, AI, scenes, recording, streaming, podcast and workspace.
// The UI subscribes to immutable snapshots. Audio and local recording never depend on the network.

import { AudioEngine, type MasterMeter } from '../audio/engine';
import { AutoEngineer, type EngineerMode } from '../ai/engineer';
import type { AnalysisFrame, ParamView } from '../audio/types';
import { normalizeRect, addScene as addSceneOp, createSource, createTextSource, defaultScenes, deleteScene as deleteSceneOp, duplicateScene as duplicateSceneOp, moveSource as moveSourceOp, removeSource as removeSourceOp, renameScene as renameSceneOp, updateSource as updateSourceOp, type Scene, type Source, type TransitionType } from '../video/scenes';
import { MediaRegistry } from '../video/media';
import { drawProgramFrame } from '../video/compositor';
import { ClipRecorder, AUDIO_MIME_CANDIDATES, VIDEO_MIME_CANDIDATES, extensionForMime } from '../recording/recorder';
import { deleteRecording as deleteRecordingDb, downloadBlob, getRecordingBlob, listRecordings, saveRecording, type RecordingCategory } from '../recording/manager';
import { StreamManager } from '../streaming/manager';
import { createDestination, initialState, type DestinationState } from '../streaming/state';
import { renderEpisode } from '../podcast/process';
import { addMarker, buildEpisodeFilename, buildPublishMetadata, createEpisodeMeta, removeMarker, toEpisodeView, type EpisodeMeta, type EpisodeMetaView, type Marker, type StoredEpisode } from '../podcast/podcast';
import { buildRecordingFilename, type RecordingKindLabel } from '../lib/format';
import { describeMediaError, listDevices, probeHardware } from '../lib/hardware';
import { idbAll, idbDelete, idbPut, loadJson, saveJson, storageEstimate } from '../lib/storage';
import { chooseProfile, PROFILES, type ProfileId } from '../profiles';
import {
  acceptInvitation, changeMemberRoles, createEvent, createInvitation, createWorkspace, registerDevice,
  removeMember, revokeDevice, type EventConfig, type Invitation, type Member, type Permission, type RegisteredDevice, type Role, type Workspace,
} from '../workspace/logic';
import type { AudioMode, Notice, PodcastState, RecKey, RecorderMap, RecorderStatus, StudioState, TabId } from './types';

const SETTINGS_KEY = 'lumacast.settings.v1';
const WORKSPACE_KEY = 'lumacast.workspace.v1';
const EVENTS_KEY = 'lumacast.events.v1';

const IDLE_RECORDER: RecorderStatus = { active: false, startedAtMs: null, bytes: 0, error: null };
const IDLE_RECORDERS: RecorderMap = {
  master: { ...IDLE_RECORDER },
  raw: { ...IDLE_RECORDER },
  channels: { ...IDLE_RECORDER },
  video: { ...IDLE_RECORDER },
  podcast: { ...IDLE_RECORDER },
};

interface Tap {
  stream: MediaStream;
  disconnect: () => void;
}

interface ActiveRecorder {
  rec: ClipRecorder;
  taps: Tap[];
  stoppedByUser: boolean;
}

interface ChannelRecorder {
  index: number;
  rec: ClipRecorder;
}

interface Settings {
  profileId?: ProfileId;
  aiMode?: EngineerMode;
  aiBypass?: boolean;
  selectedAudioDevice?: string;
}

export class Studio {
  readonly audio = new AudioEngine();
  readonly registry = new MediaRegistry();
  readonly engineer: AutoEngineer;
  private streamManager: StreamManager;

  private listeners = new Set<() => void>();
  private state: StudioState;
  private programCanvas: HTMLCanvasElement | null = null;
  private aiUnsubscribe: (() => void) | null = null;
  private lastAiAtMs = -Infinity;
  private noticeSeq = 0;
  private active: Partial<Record<RecKey, ActiveRecorder>> = {};
  private channelRecorders: ChannelRecorder[] = [];
  private podcastRecorder: ActiveRecorder | null = null;
  private podcastStartedAtMs: number | null = null;
  private podcastMarkers: Marker[] = [];
  private episodeCache = new Map<string, StoredEpisode>();
  private meterListeners = new Set<(m: MasterMeter) => void>();
  private bootPromise: Promise<void> | null = null;
  private programTick = 0;

  constructor() {
    const scenes = defaultScenes();
    const settings = loadJson<Settings>(SETTINGS_KEY, {});
    const initialProfileId: ProfileId = settings.profileId && PROFILES[settings.profileId] ? settings.profileId : 'standard';
    this.state = {
      booted: false,
      profileId: initialProfileId,
      hardware: null,
      devices: { audio: [], video: [] },
      devicesPermission: 'unknown',
      selectedAudioDevice: settings.selectedAudioDevice ?? '',
      audio: { status: 'idle', mode: null, error: null, channels: 0, sampleRate: 48000, masterVolumeDb: 0, monitoring: false, podcastGainDb: 0 },
      strips: [],
      ai: {
        mode: settings.aiMode ?? 'assistant',
        bypass: settings.aiBypass ?? false,
        findings: [],
        applied: [],
        limits: {
          inputGainDb: { min: -12, max: 2, step: 1, intervalMs: 1500 },
          hpfHz: { min: 40, max: 140, step: 15, intervalMs: 2000 },
          eqDb: { range: 6, step: 0.5, intervalMs: 1500 },
          gateThresholdDb: { min: -80, max: -15, step: 3, intervalMs: 2000 },
          compThresholdDb: { range: 12, step: 2, intervalMs: 2500, min: -45, max: -6 },
          compRatio: { min: 1.5, max: 6, step: 0.25, intervalMs: 2500 },
          globalCooldownMs: 400,
        },
        baseline: this.audio.getParamView(),
        historySize: 0,
        frame: null,
        lastChangeAt: null,
      },
      scenes,
      previewSceneId: scenes[1]?.id ?? scenes[0].id,
      program: { sceneId: scenes[0].id, transition: null },
      tab: 'produce',
      recordings: [],
      recorders: { ...IDLE_RECORDERS },
      streams: [],
      podcast: { active: false, startedAtMs: null, markers: [], episodes: [], processing: false, error: null },
      workspace: null,
      events: [],
      storage: { usage: 0, quota: 0 },
      notices: [],
      programSize: sizeFor(initialProfileId),
    };

    this.engineer = new AutoEngineer({
      getParams: () => this.audio.getParamView(),
      applyParam: (param, value) => {
        this.audio.setUniformParam(param, value);
        this.syncAudioState();
      },
    });
    if (this.state.ai.mode !== 'assistant') this.engineer.setMode(this.state.ai.mode);
    if (this.state.ai.bypass) this.engineer.setBypass(true);
    this.engineer.subscribe((snap) => this.setState({ ai: snap }));

    this.streamManager = new StreamManager({
      getStream: () => this.buildProgramStream(),
      onUpdate: (id, patch) => {
        this.setState((s) => ({ streams: s.streams.map((d) => (d.id === id ? { ...d, ...patch } : d)) }));
      },
    });
  }

  // ---------------------------------------------------------------- store

  subscribe = (cb: () => void): (() => void) => {
    this.listeners.add(cb);
    return () => this.listeners.delete(cb);
  };

  getSnapshot = (): StudioState => this.state;

  private setState(patch: Partial<StudioState> | ((s: StudioState) => Partial<StudioState>)): void {
    const p = typeof patch === 'function' ? patch(this.state) : patch;
    this.state = { ...this.state, ...p };
    for (const cb of this.listeners) cb();
  }

  subscribeMeters(cb: (m: MasterMeter) => void): () => void {
    this.meterListeners.add(cb);
    return () => this.meterListeners.delete(cb);
  }

  notify(text: string, tone: Notice['tone'] = 'info'): void {
    const notice: Notice = { id: ++this.noticeSeq, text, tone };
    this.setState((s) => ({ notices: [...s.notices.slice(-2), notice] }));
  }

  dismissNotice(id: number): void {
    this.setState((s) => ({ notices: s.notices.filter((n) => n.id !== id) }));
  }

  setTab(tab: TabId): void {
    this.setState({ tab });
  }

  // ---------------------------------------------------------------- boot

  boot(): Promise<void> {
    if (!this.bootPromise) this.bootPromise = this.bootInternal();
    return this.bootPromise;
  }

  private async bootInternal(): Promise<void> {
    const hardware = await probeHardware();
    const settings = loadJson<Settings>(SETTINGS_KEY, {});
    const savedProfile = settings.profileId && PROFILES[settings.profileId] ? settings.profileId : null;
    const profileId = savedProfile ?? chooseProfile({ cores: hardware.cores, memoryGb: hardware.memoryGb });
    const workspace = loadJson<Workspace | null>(WORKSPACE_KEY, null);
    const events = loadJson<EventConfig[]>(EVENTS_KEY, []);
    this.setState({ hardware, profileId, workspace, events, programSize: sizeFor(profileId) });
    await this.refreshDevices();
    await this.refreshRecordings();
    await this.refreshEpisodes();
    await this.refreshStorage();
    this.setState({ booted: true });
  }

  private saveSettings(): void {
    const s = this.state;
    saveJson(SETTINGS_KEY, { profileId: s.profileId, aiMode: s.ai.mode, aiBypass: s.ai.bypass, selectedAudioDevice: s.selectedAudioDevice } satisfies Settings);
  }

  setProfile(id: ProfileId): void {
    if (!PROFILES[id]) return;
    this.setState({ profileId: id, programSize: sizeFor(id) });
    this.saveSettings();
    this.notify(`Performance profile set to ${PROFILES[id].label}. Audio and video changes apply the next time the engine starts.`);
  }

  // ---------------------------------------------------------------- devices

  async refreshDevices(): Promise<void> {
    try {
      const devices = await listDevices();
      this.setState({ devices });
    } catch {
      /* device enumeration can fail before permission; keep the old list */
    }
  }

  /** Ask for microphone permission once so device names become visible, then release the microphone. */
  async allowDeviceAccess(): Promise<void> {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      for (const t of stream.getTracks()) t.stop();
      this.setState({ devicesPermission: 'granted' });
      await this.refreshDevices();
      this.notify('Device access granted. Audio input names are now visible.');
    } catch (err) {
      this.setState({ devicesPermission: 'denied' });
      this.notify(describeMediaError(err), 'error');
    }
  }

  setSelectedAudioDevice(deviceId: string): void {
    this.setState({ selectedAudioDevice: deviceId });
    this.saveSettings();
  }

  // ---------------------------------------------------------------- audio

  private syncAudioState(): void {
    this.setState((s) => ({
      strips: this.audio.getStripViews(),
      audio: { ...s.audio, masterVolumeDb: this.audio.masterVolumeDb, monitoring: this.audio.monitoring, channels: this.audio.channelCount, sampleRate: this.audio.sampleRate },
    }));
  }

  async startAudio(mode: AudioMode): Promise<void> {
    if (this.state.audio.status === 'starting') return;
    this.setState((s) => ({ audio: { ...s.audio, status: 'starting', error: null } }));
    const profile = PROFILES[this.state.profileId];
    try {
      await this.audio.open(mode === 'live' ? { mode: 'live', deviceId: this.state.selectedAudioDevice || undefined } : { mode: 'test' }, profile);
      this.aiUnsubscribe?.();
      this.lastAiAtMs = -Infinity;
      this.aiUnsubscribe = this.audio.onFrame((frame: AnalysisFrame) => this.onRawFrame(frame));
      this.audio.onMeter((m) => {
        for (const cb of this.meterListeners) cb(m);
      });
      this.engineer.startSession();
      this.setState((s) => ({
        audio: { ...s.audio, status: 'running', mode, error: null, channels: this.audio.channelCount, sampleRate: this.audio.sampleRate },
        devicesPermission: mode === 'live' ? 'granted' : s.devicesPermission,
      }));
      this.syncAudioState();
      if (mode === 'live') void this.refreshDevices();
      this.notify(mode === 'live' ? `Audio engine running (${this.audio.channelCount} ch at ${Math.round(this.audio.sampleRate)} Hz).` : 'Test signal running. This is not a live microphone.', mode === 'live' ? 'info' : 'warn');
    } catch (err) {
      const message = describeMediaError(err);
      this.setState((s) => ({ audio: { ...s.audio, status: 'error', mode: null, error: message } }));
      this.notify(message, 'error');
    }
  }

  private onRawFrame(frame: AnalysisFrame): void {
    const profile = PROFILES[this.state.profileId];
    if (frame.timeMs - this.lastAiAtMs < profile.aiIntervalMs && frame.timeMs >= this.lastAiAtMs) return;
    this.lastAiAtMs = frame.timeMs;
    this.engineer.ingest(frame);
  }

  async stopAudio(): Promise<void> {
    await this.stopAllRecordings();
    this.aiUnsubscribe?.();
    this.aiUnsubscribe = null;
    await this.audio.close();
    this.setState((s) => ({ audio: { ...s.audio, status: 'idle', mode: null, channels: 0, error: null }, strips: [] }));
  }

  setStripParam(index: number, key: keyof ParamView | 'volumeDb' | 'pan' | 'mute' | 'solo', value: number | boolean): void {
    this.audio.setStripParam(index, key, value);
    this.syncAudioState();
  }

  setInputGainDb(value: number): void {
    this.audio.setUniformParam('inputGainDb', value);
    this.syncAudioState();
  }

  setMasterVolumeDb(value: number): void {
    this.audio.setMasterVolumeDb(value);
    this.setState((s) => ({ audio: { ...s.audio, masterVolumeDb: this.audio.masterVolumeDb } }));
  }

  setMonitoring(enabled: boolean): void {
    this.audio.setMonitoring(enabled);
    this.setState((s) => ({ audio: { ...s.audio, monitoring: enabled } }));
  }

  setPodcastGainDb(value: number): void {
    this.audio.setPodcastGainDb(value);
    this.setState((s) => ({ audio: { ...s.audio, podcastGainDb: value } }));
  }

  // ---------------------------------------------------------------- AI engineer

  setAiMode(mode: EngineerMode): void {
    this.engineer.setMode(mode);
    this.saveSettings();
  }

  setAiBypass(bypass: boolean): void {
    this.engineer.setBypass(bypass);
    this.saveSettings();
  }

  applyFinding(kind: string): void {
    const finding = this.state.ai.findings.find((f) => f.kind === kind);
    if (!finding) return;
    if (!finding.action) {
      this.notify('This finding has no automatic correction. Act on it manually.', 'warn');
      return;
    }
    const ok = this.engineer.applyFinding(finding);
    if (!ok) this.notify('No change was made: the limit for this parameter is reached.', 'warn');
  }

  applyAiAction(kind: 'rumble' | 'noise' | 'eq-reset'): void {
    if (kind === 'eq-reset') {
      const done = this.engineer.undoAll();
      this.notify(done > 0 ? `Reverted ${done} AI change${done === 1 ? '' : 's'}.` : 'There are no AI changes to revert.');
      return;
    }
    const finding = this.state.ai.findings.find((f) => f.kind === (kind === 'rumble' ? 'rumble' : 'excessive-noise'));
    if (finding) this.applyFinding(finding.kind);
  }

  undoAi(): void {
    const change = this.engineer.undoLast();
    this.notify(change ? `Undid: ${change.label}.` : 'Nothing to undo.');
  }

  undoAllAi(): void {
    const n = this.engineer.undoAll();
    this.notify(n > 0 ? `Reverted ${n} AI change${n === 1 ? '' : 's'}.` : 'There are no AI changes to revert.');
  }

  resetAiBaseline(): void {
    this.engineer.startSession();
    this.notify('AI engineer session reset. Current mixer values are the new baseline.');
  }

  // ---------------------------------------------------------------- scenes and program

  private updateScene(sceneId: string, fn: (s: Scene) => Scene): void {
    this.setState((s) => ({ scenes: s.scenes.map((sc) => (sc.id === sceneId ? fn(sc) : sc)) }));
  }

  addScene(name: string): void {
    const { scenes, scene } = addSceneOp(this.state.scenes, name);
    this.setState({ scenes, previewSceneId: scene.id });
  }

  renameScene(sceneId: string, name: string): void {
    this.setState((s) => ({ scenes: renameSceneOp(s.scenes, sceneId, name) }));
  }

  duplicateScene(sceneId: string): void {
    const { scenes, scene } = duplicateSceneOp(this.state.scenes, sceneId);
    if (scene) this.setState({ scenes, previewSceneId: scene.id });
  }

  deleteScene(sceneId: string): void {
    const { scenes, removedSourceIds } = deleteSceneOp(this.state.scenes, sceneId);
    if (scenes === this.state.scenes) {
      this.notify('The last scene cannot be deleted.', 'warn');
      return;
    }
    for (const sourceId of removedSourceIds) this.registry.remove(sourceId);
    // Source ids can be shared only inside one scene, so removing them is safe.
    const preview = this.state.previewSceneId === sceneId ? scenes[0].id : this.state.previewSceneId;
    const program = this.state.program.sceneId === sceneId ? { sceneId: scenes[0].id, transition: null } : { ...this.state.program, transition: null };
    this.setState({ scenes, previewSceneId: preview, program });
  }

  setPreviewScene(sceneId: string): void {
    this.setState({ previewSceneId: sceneId });
  }

  takeScene(sceneId: string, type: TransitionType = 'cut'): void {
    if (!this.state.scenes.some((s) => s.id === sceneId)) return;
    const current = this.state.program.sceneId;
    if (type === 'fade' && current !== sceneId) {
      this.setState({ program: { sceneId, transition: { fromSceneId: current, type: 'fade', startedAtMs: performance.now(), durationMs: 1000 } } });
    } else {
      this.setState({ program: { sceneId, transition: null } });
    }
  }

  private addSourceToScene(sceneId: string, source: Source): void {
    this.updateScene(sceneId, (sc) => ({ ...sc, sources: [...sc.sources, source] }));
  }

  addTextSource(sceneId: string): void {
    const n = (this.state.scenes.find((s) => s.id === sceneId)?.sources.length ?? 0) + 1;
    this.addSourceToScene(sceneId, createTextSource(createSource('text', 'Text').id, `Text ${n}`, 'New text'));
  }

  async addCameraSource(sceneId: string, deviceId?: string): Promise<void> {
    const source = createSource('camera', 'Camera');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: deviceId ? { deviceId: { exact: deviceId } } : true, audio: false });
      this.registry.attachStream(source.id, stream);
      this.addSourceToScene(sceneId, { ...source, deviceId });
      void this.refreshDevices();
    } catch (err) {
      this.notify(describeMediaError(err), 'error');
    }
  }

  async addScreenSource(sceneId: string): Promise<void> {
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) throw new Error('Screen capture is not available in this browser.');
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
      const source = createSource('screen', 'Screen capture', { fit: 'contain' });
      const track = stream.getVideoTracks()[0];
      track?.addEventListener('ended', () => {
        this.removeSource(sceneId, source.id);
        this.notify('Screen capture ended.');
      });
      this.registry.attachStream(source.id, stream);
      this.addSourceToScene(sceneId, source);
    } catch (err) {
      this.notify(describeMediaError(err), 'error');
    }
  }

  addImageSource(sceneId: string, file: File): void {
    const source = createSource('image', file.name || 'Image', { fit: 'contain' });
    this.registry.attachImage(source.id, file);
    this.addSourceToScene(sceneId, source);
  }

  addVideoSource(sceneId: string, file: File): void {
    const source = createSource('video', file.name || 'Video', { fit: 'contain' });
    this.registry.attachVideoFile(source.id, file);
    this.addSourceToScene(sceneId, source);
  }

  addBrowserSource(sceneId: string, url: string): void {
    if (!url.trim()) return;
    const source = createSource('browser', 'Browser source', { url: url.trim(), x: 0.1, y: 0.1, w: 0.8, h: 0.8 });
    this.addSourceToScene(sceneId, source);
  }

  updateSource(sceneId: string, sourceId: string, patch: Partial<Source>): void {
    const rectKeys = ['x', 'y', 'w', 'h'] as const;
    let next = patch;
    if (rectKeys.some((k) => k in patch)) {
      const cur = this.state.scenes.find((s) => s.id === sceneId)?.sources.find((src) => src.id === sourceId);
      if (cur) next = { ...patch, ...normalizeRect(patch.x ?? cur.x, patch.y ?? cur.y, patch.w ?? cur.w, patch.h ?? cur.h) };
    }
    this.updateScene(sceneId, (sc) => updateSourceOp(sc, sourceId, next));
  }

  removeSource(sceneId: string, sourceId: string): void {
    this.registry.remove(sourceId);
    this.updateScene(sceneId, (sc) => removeSourceOp(sc, sourceId));
  }

  moveSource(sceneId: string, sourceId: string, direction: -1 | 1): void {
    this.updateScene(sceneId, (sc) => moveSourceOp(sc, sourceId, direction));
  }

  attachProgramCanvas(canvas: HTMLCanvasElement | null): void {
    this.programCanvas = canvas;
    if (canvas) {
      this.stopProgramLoop();
      const tick = () => {
        this.programTick = requestAnimationFrame(tick);
        this.drawProgram();
      };
      this.programTick = requestAnimationFrame(tick);
    } else {
      this.stopProgramLoop();
    }
  }

  private stopProgramLoop(): void {
    if (this.programTick) {
      cancelAnimationFrame(this.programTick);
      this.programTick = 0;
    }
  }

  private drawProgram(): void {
    const canvas = this.programCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    drawProgramFrame(ctx, canvas.width, canvas.height, this.state.program, this.state.scenes, this.registry, performance.now());
  }

  /** Program output (video + master audio) for recording or one stream destination. */
  private buildProgramStream(): MediaStream | null {
    const canvas = this.programCanvas;
    if (!canvas) return null;
    const prof = PROFILES[this.state.profileId];
    const stream = canvas.captureStream(prof.programFps);
    // The capture stream has only video; add a fresh audio tap of the final mix.
    if (this.audio.running) {
      const tap = this.audio.createMasterTap();
      if (tap) for (const t of tap.stream.getAudioTracks()) stream.addTrack(t);
    }
    return stream;
  }

  // ---------------------------------------------------------------- recording

  private currentEventName(): string {
    const next = this.state.events.find((e) => e.name.trim());
    return next?.name || this.state.workspace?.name || 'session';
  }

  private setRecorder(kind: RecKey, patch: Partial<RecorderStatus>): void {
    this.setState((s) => ({ recorders: { ...s.recorders, [kind]: { ...s.recorders[kind], ...patch } } }));
  }

  private async refreshStorage(): Promise<void> {
    const storage = await storageEstimate();
    this.setState({ storage });
  }

  async refreshRecordings(): Promise<void> {
    try {
      this.setState({ recordings: await listRecordings() });
    } catch {
      /* storage may be blocked */
    }
  }

  private async saveClip(result: { blob: Blob; mime: string; durationSec: number }, category: RecordingCategory, index?: number, eventName?: string, note?: string): Promise<void> {
    const kindLabel: RecordingKindLabel = category;
    const name = buildRecordingFilename({ eventName: eventName ?? this.currentEventName(), kind: kindLabel, index, ext: extensionForMime(result.mime), date: new Date() });
    try {
      await saveRecording({ name, category, eventName: eventName ?? this.currentEventName(), mime: result.mime, durationSec: result.durationSec, blob: result.blob, note });
      await this.refreshRecordings();
      await this.refreshStorage();
      this.notify(`Saved recording: ${name} (${Math.round(result.blob.size / 1024)} KB).`);
    } catch (err) {
      this.notify(`Recording could not be saved locally: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  }

  async startRecording(kind: RecKey): Promise<void> {
    if (kind === 'podcast') {
      await this.startPodcast();
      return;
    }
    if (this.active[kind]) {
      this.notify('This recording is already running.', 'warn');
      return;
    }
    const run = (rec: ClipRecorder, taps: Tap[]): void => {
      this.active[kind] = { rec, taps, stoppedByUser: false };
      this.setRecorder(kind, { active: true, startedAtMs: Date.now(), bytes: 0, error: null });
    };
    const onUpdate = (u: { bytes: number }) => this.setRecorder(kind, { bytes: u.bytes });
    const onError = (message: string) => {
      this.setRecorder(kind, { error: message });
      this.notify(message, 'error');
    };
    try {
      if (kind === 'channels') {
        if (!this.audio.running) throw new Error('Start the audio engine first.');
        if (this.channelRecorders.length > 0) throw new Error('Channel recording is already running.');
        const count = this.audio.channelCount;
        if (count < 1) throw new Error('No input channels are available.');
        for (let i = 0; i < count; i++) {
          const stream = this.audio.getChannelStream(i);
          if (!stream) continue;
          const rec = new ClipRecorder();
          rec.start(stream, AUDIO_MIME_CANDIDATES, { onUpdate, onError });
          this.channelRecorders.push({ index: i, rec });
        }
        this.setRecorder('channels', { active: true, startedAtMs: Date.now(), bytes: 0, error: null });
        this.notify(`Recording ${this.channelRecorders.length} input channel${this.channelRecorders.length === 1 ? '' : 's'} (post-fader, mono).`);
        return;
      }
      if (kind === 'master') {
        const stream = this.audio.getMasterStream();
        if (!stream) throw new Error('Start the audio engine first.');
        const rec = new ClipRecorder();
        rec.start(stream, AUDIO_MIME_CANDIDATES, { onUpdate, onError });
        run(rec, []);
        this.notify('Recording the final stereo mix locally.');
        return;
      }
      if (kind === 'raw') {
        const stream = this.audio.getRawStream();
        if (!stream) throw new Error('Original input recording needs a live audio input device (not the test signal).');
        const rec = new ClipRecorder();
        rec.start(stream, AUDIO_MIME_CANDIDATES, { onUpdate, onError });
        run(rec, []);
        this.notify('Recording the original input (pre-processing) locally.');
        return;
      }
      if (kind === 'video') {
        const canvas = this.programCanvas;
        if (!canvas) throw new Error('The program output is not ready yet. Open the Produce tab and try again.');
        const prof = PROFILES[this.state.profileId];
        const stream = canvas.captureStream(prof.programFps);
        const taps: Tap[] = [];
        if (this.audio.running) {
          const tap = this.audio.createMasterTap();
          if (tap) {
            taps.push(tap);
            for (const t of tap.stream.getAudioTracks()) stream.addTrack(t);
          }
        }
        const rec = new ClipRecorder();
        rec.start(stream, VIDEO_MIME_CANDIDATES, { onUpdate, onError });
        run(rec, taps);
        this.notify(this.audio.running ? 'Recording the program video with the stereo mix locally.' : 'Recording the program video locally (no audio: the audio engine is not running).', this.audio.running ? 'info' : 'warn');
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.setRecorder(kind, { active: false, error: message, startedAtMs: null });
      this.notify(message, 'error');
    }
  }

  async stopRecording(kind: RecKey): Promise<void> {
    if (kind === 'podcast') {
      await this.stopPodcast();
      return;
    }
    if (kind === 'channels') {
      if (this.channelRecorders.length === 0) return;
      const list = this.channelRecorders;
      this.channelRecorders = [];
      this.setRecorder('channels', { active: false, startedAtMs: null, bytes: 0 });
      for (const { index, rec } of list) {
        try {
          const result = await rec.stop();
          await this.saveClip(result, 'channel', index, undefined, `Channel ${index + 1}, post-fader mono`);
        } catch (err) {
          this.notify(err instanceof Error ? err.message : String(err), 'error');
        }
      }
      return;
    }
    const entry = this.active[kind];
    if (!entry) return;
    delete this.active[kind];
    entry.stoppedByUser = true;
    this.setRecorder(kind, { active: false, startedAtMs: null, bytes: 0 });
    for (const tap of entry.taps) {
      try {
        tap.disconnect();
      } catch {
        /* ignore */
      }
    }
    try {
      const result = await entry.rec.stop();
      const category: RecordingCategory = kind === 'master' ? 'master-mix' : kind === 'raw' ? 'original-input' : 'program-video';
      await this.saveClip(result, category);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.setRecorder(kind, { error: message });
      this.notify(message, 'error');
    }
  }

  async stopAllRecordings(): Promise<void> {
    const kinds: RecKey[] = ['master', 'raw', 'channels', 'video'];
    for (const k of kinds) await this.stopRecording(k);
    if (this.podcastRecorder) await this.stopPodcast();
  }

  async deleteRecording(id: string): Promise<void> {
    await deleteRecordingDb(id);
    await this.refreshRecordings();
    await this.refreshStorage();
  }

  async downloadRecording(id: string): Promise<void> {
    const meta = this.state.recordings.find((r) => r.id === id);
    const blob = await getRecordingBlob(id);
    if (!meta || !blob) {
      this.notify('The recording file is not available.', 'error');
      return;
    }
    downloadBlob(blob, meta.name);
  }

  // ---------------------------------------------------------------- streaming

  addDestination(platformId: string): DestinationState | null {
    if (this.state.streams.length >= 12) {
      this.notify('The destination limit (12) is reached.', 'warn');
      return null;
    }
    const cfg = createDestination(platformId);
    const dest = initialState(cfg);
    this.setState((s) => ({ streams: [...s.streams, dest] }));
    return dest;
  }

  async removeDestination(id: string): Promise<void> {
    await this.streamManager.stop(id, false);
    this.setState((s) => ({ streams: s.streams.filter((d) => d.id !== id) }));
  }

  updateDestination(id: string, patch: Partial<DestinationState>): void {
    const cur = this.state.streams.find((d) => d.id === id);
    if (!cur) return;
    const connectionKeys: (keyof DestinationState)[] = ['transport', 'ingestUrl', 'streamKey', 'targetBitrateKbps', 'enabled'];
    const needsRestart = connectionKeys.some((k) => k in patch) && this.streamManager.isActive(id);
    const next: DestinationState = {
      ...cur,
      ...patch,
      ...(patch.transport ? { simulated: patch.transport === 'test' } : {}),
    };
    this.setState((s) => ({ streams: s.streams.map((d) => (d.id === id ? next : d)) }));
    if (needsRestart) {
      if (next.enabled) void this.restartDestination(id);
      else void this.stopDestination(id);
    }
  }

  async startDestination(id: string): Promise<void> {
    const dest = this.state.streams.find((d) => d.id === id);
    if (!dest) return;
    await this.streamManager.start(dest);
  }

  async stopDestination(id: string): Promise<void> {
    await this.streamManager.stop(id);
  }

  async restartDestination(id: string): Promise<void> {
    const dest = this.state.streams.find((d) => d.id === id);
    if (!dest) return;
    await this.streamManager.restart(dest);
  }

  async startAllEnabled(): Promise<void> {
    const enabled = this.state.streams.filter((d) => d.enabled);
    if (enabled.length === 0) {
      this.notify('Add and enable at least one destination.', 'warn');
      return;
    }
    await Promise.all(enabled.map((d) => this.streamManager.start(d)));
  }

  async stopAllStreams(): Promise<void> {
    await this.streamManager.stopAll();
  }

  // ---------------------------------------------------------------- podcast

  private setPodcast(patch: Partial<PodcastState>): void {
    this.setState((s) => ({ podcast: { ...s.podcast, ...patch } }));
  }

  async refreshEpisodes(): Promise<void> {
    try {
      const all = await idbAll<StoredEpisode>('episodes');
      this.episodeCache = new Map(all.map((e) => [e.id, e]));
      const episodes: EpisodeMetaView[] = all
        .map(toEpisodeView)
        .sort((a, b) => b.recordedAt.localeCompare(a.recordedAt));
      this.setPodcast({ episodes });
    } catch {
      /* storage blocked */
    }
  }

  async startPodcast(): Promise<void> {
    if (this.podcastRecorder) {
      this.notify('Podcast recording is already running.', 'warn');
      return;
    }
    const stream = this.audio.getPodcastStream();
    if (!stream) {
      this.notify('Start the audio engine first. The podcast recorder records the local audio mix and does not need the internet.', 'warn');
      return;
    }
    try {
      const rec = new ClipRecorder();
      rec.start(stream, AUDIO_MIME_CANDIDATES, {
        onUpdate: (u) => this.setRecorder('podcast', { bytes: u.bytes }),
        onError: (message) => {
          this.setPodcast({ error: message });
          this.setRecorder('podcast', { error: message });
          this.notify(message, 'error');
        },
      });
      this.podcastRecorder = { rec, taps: [], stoppedByUser: false };
      this.podcastStartedAtMs = performance.now();
      this.podcastMarkers = [];
      this.setPodcast({ active: true, startedAtMs: Date.now(), markers: [], error: null });
      this.setRecorder('podcast', { active: true, startedAtMs: Date.now(), bytes: 0, error: null });
      this.notify('Podcast recording started (local only, independent of streaming).');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.setPodcast({ error: message });
      this.notify(message, 'error');
    }
  }

  addPodcastMarker(label: string): void {
    if (!this.podcastRecorder || this.podcastStartedAtMs === null) {
      this.notify('Start the podcast recording before adding markers.', 'warn');
      return;
    }
    const elapsed = (performance.now() - this.podcastStartedAtMs) / 1000;
    this.podcastMarkers = addMarker(this.podcastMarkers, label, elapsed);
    this.setPodcast({ markers: this.podcastMarkers });
  }

  removePodcastMarker(id: string): void {
    this.podcastMarkers = removeMarker(this.podcastMarkers, id);
    this.setPodcast({ markers: this.podcastMarkers });
  }

  async stopPodcast(): Promise<void> {
    const entry = this.podcastRecorder;
    if (!entry) return;
    this.podcastRecorder = null;
    this.podcastStartedAtMs = null;
    this.setPodcast({ active: false, startedAtMs: null });
    this.setRecorder('podcast', { active: false, startedAtMs: null, bytes: 0 });
    try {
      const result = await entry.rec.stop();
      const now = new Date();
      const stamp = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      const meta = createEpisodeMeta({
        title: `Episode ${stamp}`,
        durationSec: result.durationSec,
        mime: result.mime,
        size: result.size,
        recordedAt: now.toISOString(),
        markers: this.podcastMarkers,
      });
      const stored: StoredEpisode = { id: meta.id, meta, blob: result.blob, processedBlob: null };
      await idbPut('episodes', stored);
      await this.refreshEpisodes();
      await this.refreshStorage();
      this.setPodcast({ markers: [] });
      this.notify('Podcast episode saved locally. Edit and export it in the Podcast tab.');
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.setPodcast({ error: message });
      this.notify(message, 'error');
    }
  }

  async addEpisodeArtwork(id: string, file: File): Promise<void> {
    if (!file.type.startsWith('image/')) {
      this.notify('Choose an image file for the artwork (JPG or PNG).', 'warn');
      return;
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(reader.error ?? new Error('Could not read the image.'));
      reader.readAsDataURL(file);
    });
    const stored = this.episodeCache.get(id);
    if (!stored) return;
    const next: StoredEpisode = { ...stored, meta: { ...stored.meta, artworkDataUrl: dataUrl } };
    await idbPut('episodes', next);
    await this.refreshEpisodes();
  }

  async updateEpisode(id: string, patch: Partial<Pick<EpisodeMeta, 'title' | 'showNotes' | 'trimStartSec' | 'trimEndSec' | 'enhance' | 'targetLufs'>>): Promise<void> {
    const stored = this.episodeCache.get(id);
    if (!stored) return;
    const next: StoredEpisode = { ...stored, meta: { ...stored.meta, ...patch } };
    this.episodeCache.set(id, next);
    await idbPut('episodes', next);
    await this.refreshEpisodes();
  }

  async deleteEpisode(id: string): Promise<void> {
    this.episodeCache.delete(id);
    await idbDelete('episodes', id);
    await this.refreshEpisodes();
    await this.refreshStorage();
  }

  async renderEpisodeAudio(id: string): Promise<void> {
    const stored = this.episodeCache.get(id);
    if (!stored) return;
    if (this.state.podcast.processing) return;
    this.setPodcast({ processing: true, error: null });
    try {
      const meta = stored.meta;
      const result = await renderEpisode(stored.blob, {
        durationSec: meta.durationSec,
        trimStartSec: meta.trimStartSec,
        trimEndSec: meta.trimEndSec,
        enhance: meta.enhance,
        targetLufs: meta.targetLufs,
      });
      const nextMeta: EpisodeMeta = {
        ...meta,
        status: 'ready',
        durationSec: meta.durationSec,
        lufsBefore: Number.isFinite(result.lufsBefore) ? result.lufsBefore : null,
        lufsAfter: Number.isFinite(result.lufsAfter) ? result.lufsAfter : null,
        processedSize: result.wav.size,
        processedMime: 'audio/wav',
      };
      const next: StoredEpisode = { ...stored, meta: nextMeta, processedBlob: result.wav };
      this.episodeCache.set(id, next);
      await idbPut('episodes', next);
      await this.refreshEpisodes();
      await this.refreshStorage();
      this.notify(`Episode rendered: ${result.durationSec.toFixed(1)} s, ${Number.isFinite(result.lufsAfter) ? result.lufsAfter.toFixed(1) : 'n/a'} LUFS, gain ${result.gainDb >= 0 ? '+' : ''}${result.gainDb} dB.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.setPodcast({ error: message });
      this.notify(message, 'error');
    } finally {
      this.setPodcast({ processing: false });
    }
  }

  async downloadEpisode(id: string, which: 'original' | 'processed'): Promise<void> {
    const stored = this.episodeCache.get(id);
    if (!stored) return;
    if (which === 'processed') {
      if (!stored.processedBlob) {
        this.notify('Render the episode first to create the WAV export.', 'warn');
        return;
      }
      downloadBlob(stored.processedBlob, buildEpisodeFilename(stored.meta.title, 'wav'));
    } else {
      downloadBlob(stored.blob, buildEpisodeFilename(stored.meta.title, extensionForMime(stored.meta.mime)));
    }
  }

  downloadEpisodePackage(id: string): void {
    const stored = this.episodeCache.get(id);
    if (!stored) return;
    const audioFile = buildEpisodeFilename(stored.meta.title, stored.processedBlob ? 'wav' : extensionForMime(stored.meta.mime));
    const meta = buildPublishMetadata(stored.meta, audioFile);
    const blob = new Blob([JSON.stringify(meta, null, 2)], { type: 'application/json' });
    downloadBlob(blob, buildEpisodeFilename(stored.meta.title, 'json'));
    this.notify('Publishing package downloaded (metadata, chapters, audio file name). Upload the audio and artwork manually to Spotify for Creators or your RSS host.');
  }

  // ---------------------------------------------------------------- workspace, team, events

  private persistWorkspace(ws: Workspace | null, events = this.state.events): void {
    if (ws) saveJson(WORKSPACE_KEY, ws);
    saveJson(EVENTS_KEY, events);
    this.setState({ workspace: ws, events });
  }

  /** Local single-operator session acts as the Studio Owner. Backend enforcement is a separate layer. */
  can(_perm: Permission): boolean {
    return true;
  }

  createWorkspaceNow(name: string, ownerName: string, ownerEmail: string): void {
    const ws = createWorkspace(name, ownerName, ownerEmail);
    this.persistWorkspace(ws);
    this.notify(`Workspace "${ws.name}" created. You are the Studio Owner.`);
  }

  inviteMember(email: string, roles: Role[]): Invitation | null {
    const ws = this.state.workspace;
    if (!ws) return null;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      this.notify('Enter a valid email address.', 'warn');
      return null;
    }
    if (ws.members.some((m) => m.email === email.trim().toLowerCase())) {
      this.notify('This person is already a member.', 'warn');
      return null;
    }
    const inv = createInvitation(email, roles);
    this.persistWorkspace({ ...ws, invitations: [...ws.invitations, inv] });
    this.notify(`Invitation created for ${inv.email}. It expires in 24 hours.`);
    return inv;
  }

  revokeInvitation(id: string): void {
    const ws = this.state.workspace;
    if (!ws) return;
    this.persistWorkspace({ ...ws, invitations: ws.invitations.map((i) => (i.id === id ? { ...i, status: 'revoked' as const } : i)) });
    this.notify('Invitation revoked.');
  }

  /** Local acceptance of an invitation (no backend in this build). The role rules are the same as the backend. */
  acceptInvitationLocal(id: string, name: string): void {
    const ws = this.state.workspace;
    if (!ws) return;
    const res = acceptInvitation(ws, id, name);
    if (res.error) {
      this.notify(res.error, 'warn');
      return;
    }
    this.persistWorkspace(res.workspace);
    this.notify(`${res.member?.name} joined as ${res.member?.roles.join(', ')}.`);
  }

  removeMemberById(id: string): void {
    const ws = this.state.workspace;
    if (!ws) return;
    const res = removeMember(ws, id);
    if (res.error) {
      this.notify(res.error, 'warn');
      return;
    }
    this.persistWorkspace(res.workspace);
    this.notify('Member removed and their registered devices revoked.');
  }

  setMemberRoles(id: string, roles: Role[]): void {
    const ws = this.state.workspace;
    if (!ws) return;
    const res = changeMemberRoles(ws, id, roles);
    if (res.error) {
      this.notify(res.error, 'warn');
      return;
    }
    this.persistWorkspace(res.workspace);
  }

  registerDeviceNow(name: string, kind: RegisteredDevice['kind']): void {
    const ws = this.state.workspace;
    if (!ws) return;
    const res = registerDevice(ws, name, kind, ws.ownerId);
    this.persistWorkspace(res.workspace);
    this.notify(`Device "${res.device.name}" registered. It stays registered between sign-outs until it is revoked.`);
  }

  revokeDeviceById(id: string): void {
    const ws = this.state.workspace;
    if (!ws) return;
    this.persistWorkspace(revokeDevice(ws, id));
    this.notify('Device revoked. It will not reconnect to this workspace.');
  }

  addEvent(partial: Partial<EventConfig> & { name: string; date: string; time: string }): EventConfig {
    const ev = createEvent({ ...partial, studio: this.state.workspace?.name ?? '' });
    this.persistWorkspace(this.state.workspace, [...this.state.events, ev]);
    this.notify(`Event "${ev.name}" scheduled.`);
    return ev;
  }

  updateEvent(id: string, patch: Partial<EventConfig>): void {
    this.persistWorkspace(this.state.workspace, this.state.events.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  }

  deleteEvent(id: string): void {
    this.persistWorkspace(this.state.workspace, this.state.events.filter((e) => e.id !== id));
  }

  /** Apply an event's saved settings to the local session. Never starts cameras or microphones by itself. */
  applyEvent(id: string): void {
    const ev = this.state.events.find((e) => e.id === id);
    if (!ev) return;
    const scene = this.state.scenes.find((s) => ev.scenes.includes(s.id));
    const preview = scene?.id ?? this.state.scenes[0]?.id ?? this.state.previewSceneId;
    this.engineer.setMode(ev.aiMode);
    this.saveSettings();
    this.setState((s) => ({ selectedAudioDevice: ev.audioDevice || s.selectedAudioDevice, previewSceneId: preview }));
    this.saveSettings();
    const memberCount = this.state.workspace?.members.length ?? 0;
    this.notify(`Event "${ev.name}" loaded: AI mode, preview scene and audio device are set. Microphones, cameras and streaming are never started automatically. Notification would go to ${memberCount} member${memberCount === 1 ? '' : 's'} at the scheduled time.`, 'info');
  }

  members(): Member[] {
    return this.state.workspace?.members ?? [];
  }
}

function sizeFor(profileId: ProfileId): { width: number; height: number; fps: number } {
  const p = PROFILES[profileId];
  return { width: p.programWidth, height: p.programHeight, fps: p.programFps };
}

export const studio = new Studio();
