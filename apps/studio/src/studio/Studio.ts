// Studio service: orchestrates audio, AI, scenes, recording, streaming, podcast and workspace.
// The UI subscribes to immutable snapshots. Audio and local recording never depend on the network.

import { AudioEngine, type MasterMeter } from '../audio/engine';
import { AutoEngineer, type EngineerMode } from '../ai/engineer';
import type { AnalysisFrame, ParamView } from '../audio/types';
import {
  CAPTION_LANGUAGES, DEFAULT_CAPTION_STYLE, applyRecognitionEvent, clearTrack, closeStaleInterims,
  correctSegment as correctCaptionSegment, formatSrt, formatVtt, removeSegment as removeCaptionSegment,
  type CaptionLanguageId, type CaptionMode, type CaptionSegment, type CaptionStyle, type RecognitionEvent,
} from '@lumacast/captions';
import {
  canonicalBookName, formatReference, getChapter, parseReference, searchVerses,
  type BibleDataset, type PassageVerse, type ScripturePassage,
} from '@lumacast/bible';
import { BUNDLED_TRANSLATIONS, ONLINE_TRANSLATIONS, datasetMeta, fetchBundledDataset, fetchOnlineChapter, parseImportedDataset, type TranslationEntry } from '../bible/library';
import { browserSpeechSupported, createRecognizer, type CaptionRecognizer, type CaptionSourceId } from '../captions/speech';
import { DEFAULT_SCRIPTURE_STYLE, drawOverlays, type LiveScripture, type OverlayDrawSpec, type ScriptureStyle, type ScriptureTemplate } from '../video/overlays';
import { uid } from '../lib/id';
import { normalizeRect, addScene as addSceneOp, createSource, createTextSource, defaultScenes, deleteScene as deleteSceneOp, duplicateScene as duplicateSceneOp, moveSource as moveSourceOp, removeSource as removeSourceOp, renameScene as renameSceneOp, updateSource as updateSourceOp, type Scene, type Source, type TransitionType } from '../video/scenes';
import { MediaRegistry } from '../video/media';
import { drawProgramFrame } from '../video/compositor';
import { importSharedScenes, readSharedScenes, snapshotTextScenes } from '../video/sharedScenes';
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
  acceptInvitation, can as canDo, changeMemberRoles, createEvent, createInvitation, createWorkspace, findInvitationByCode, registerDevice,
  removeMember, revokeDevice, type EventConfig, type Invitation, type Member, type Permission, type RegisteredDevice, type Role, type Workspace,
} from '../workspace/logic';
import { CloudApi, CloudApiError, isOfflineError, mapCloudWorkspace, type CloudAccount } from '../workspace/cloud';
import type { CaptionState, AudioMode, CloudState, Notice, PodcastState, RecKey, RecorderMap, RecorderStatus, SavedScripture, ScriptureState, StudioState, TabId, WorkspaceMode } from './types';

const SETTINGS_KEY = 'lumacast.settings.v1';
const WORKSPACE_KEY = 'lumacast.workspace.v1';
const EVENTS_KEY = 'lumacast.events.v1';
const CAPTIONS_KEY = 'lumacast.captions.v1';
const BIBLE_KEY = 'lumacast.bible.v1';
const CLOUD_KEY = 'lumacast.cloud.v1';
const SHARED_SCENES_KEY = 'lumacast.shared-scenes.v1';

interface SavedCaptionPrefs {
  enabled?: boolean;
  showInPreview?: boolean;
  language?: CaptionLanguageId;
  mode?: CaptionMode;
  style?: Partial<CaptionStyle>;
  source?: CaptionSourceId;
  httpUrl?: string;
  segments?: CaptionSegment[];
}

interface SavedBiblePrefs {
  translationId?: string;
  compareId?: string;
  template?: ScriptureTemplate;
  style?: Partial<ScriptureStyle>;
  favorites?: SavedScripture[];
  recent?: string[];
  eventList?: SavedScripture[];
  bookId?: string;
  chapter?: number;
}

interface StoredBibleRow {
  id: string;
  dataset: BibleDataset;
}

interface SavedCloud {
  mode?: WorkspaceMode;
  apiUrl?: string;
  token?: string;
  workspaceId?: string;
  account?: CloudAccount;
}

function inviteCodeFromUrl(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const code = new URLSearchParams(window.location.search).get('invite');
    return code && code.trim() ? code.trim().toUpperCase() : null;
  } catch {
    return null;
  }
}

function defaultApiUrl(): string {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env;
  return (env?.VITE_LUMACAST_API_URL ?? '').trim();
}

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
  private captionRecognizer: CaptionRecognizer | null = null;
  private captionTick: ReturnType<typeof setInterval> | null = null;
  /** HTTP recognizer bearer token. Held in memory only; never saved, logged or shown again. */
  private captionHttpToken = '';
  private bibleDatasets = new Map<string, BibleDataset>();
  private onlineChapters = new Map<string, PassageVerse[]>();
  private scriptureFadeTimer: ReturnType<typeof setTimeout> | null = null;
  /** Cloud session token. Kept only for the configured API and removed on sign-out. */
  private cloudToken = '';
  private backgroundSyncPending = false;

  constructor() {
    this.audio.onInputEnded(() => { void this.handleInputEnded(); });
    const scenes = [...defaultScenes(), ...readSharedScenes(loadJson<unknown>(SHARED_SCENES_KEY, []))];
    const settings = loadJson<Settings>(SETTINGS_KEY, {});
    const capPrefs = loadJson<SavedCaptionPrefs>(CAPTIONS_KEY, {});
    const bibPrefs = loadJson<SavedBiblePrefs>(BIBLE_KEY, {});
    const cloudPrefs = loadJson<SavedCloud>(CLOUD_KEY, {});
    this.cloudToken = cloudPrefs.token ?? '';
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
      captions: {
        enabled: capPrefs.enabled ?? false,
        showInPreview: capPrefs.showInPreview ?? true,
        language: capPrefs.language && CAPTION_LANGUAGES[capPrefs.language] ? capPrefs.language : 'yo',
        mode: capPrefs.mode === 'translate' ? 'translate' : 'verbatim',
        style: { ...DEFAULT_CAPTION_STYLE, ...(capPrefs.style ?? {}) },
        source: capPrefs.source === 'http' || capPrefs.source === 'simulated' ? capPrefs.source : 'browser',
        httpUrl: capPrefs.httpUrl ?? 'http://127.0.0.1:8080/inference',
        httpHasToken: false,
        listening: false,
        status: null,
        limitation: null,
        segments: Array.isArray(capPrefs.segments) ? capPrefs.segments.slice(-500) : [],
        sessionStartMs: null,
        browserSupported: browserSpeechSupported(),
        error: null,
      },
      bible: {
        translations: [...BUNDLED_TRANSLATIONS, ...ONLINE_TRANSLATIONS],
        importedCount: 0,
        translationId: bibPrefs.translationId ?? 'web',
        compareId: bibPrefs.compareId ?? '',
        query: '',
        bookId: bibPrefs.bookId ?? 'JHN',
        chapter: bibPrefs.chapter ?? 3,
        selected: bibPrefs.bookId ? [] : [16],
        passage: null,
        comparePassage: null,
        preview: null,
        live: null,
        template: bibPrefs.template === 'full-screen' ? 'full-screen' : 'lower-third',
        style: { ...DEFAULT_SCRIPTURE_STYLE, ...(bibPrefs.style ?? {}) },
        favorites: Array.isArray(bibPrefs.favorites) ? bibPrefs.favorites : [],
        recent: Array.isArray(bibPrefs.recent) ? bibPrefs.recent.slice(0, 12) : [],
        eventList: Array.isArray(bibPrefs.eventList) ? bibPrefs.eventList : [],
        hits: [],
        loading: false,
        error: null,
        loadedIds: [],
        licenseNote: null,
      },
      workspace: null,
      events: [],
      cloud: {
        mode: cloudPrefs.mode === 'cloud' ? 'cloud' : 'local',
        apiUrl: cloudPrefs.apiUrl ?? defaultApiUrl(),
        signedIn: Boolean(this.cloudToken),
        account: cloudPrefs.account ?? null,
        workspaces: [],
        workspaceId: cloudPrefs.workspaceId ?? null,
        pendingInvite: inviteCodeFromUrl(),
        busy: false,
        error: null,
        syncedAt: null,
      },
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
    if (p.scenes) saveJson(SHARED_SCENES_KEY, snapshotTextScenes(p.scenes.filter((scene) => scene.id.startsWith('shared_'))));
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
    const cloudMode = this.state.cloud.mode === 'cloud';
    const localWorkspace = cloudMode ? null : loadJson<Workspace | null>(WORKSPACE_KEY, null);
    const localEvents = cloudMode ? [] : loadJson<EventConfig[]>(EVENTS_KEY, []);
    this.setState({ hardware, profileId, workspace: localWorkspace, events: localEvents, programSize: sizeFor(profileId) });
    await this.refreshDevices();
    navigator.mediaDevices?.addEventListener('devicechange', () => { void this.refreshDevices(); });
    window.setInterval(() => { void this.refreshVisibleWorkspace(); }, 15000);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.refreshVisibleWorkspace();
    });
    await this.refreshRecordings();
    await this.refreshEpisodes();
    await this.refreshStorage();
    await this.loadBibleOnBoot();
    if (cloudMode) await this.bootCloud();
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

  private async handleInputEnded(): Promise<void> {
    await this.stopAudio();
    const error = 'Audio input disconnected. Reconnect the device, select it again and restart the engine.';
    this.setState((s) => ({ audio: { ...s.audio, status: 'error', error } }));
    this.notify(error, 'error');
    await this.refreshDevices();
  }

  setChannelRoute(index: number, sourceChannel: number): void {
    if (this.audio.setChannelRoute(index, sourceChannel)) this.syncAudioState();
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
    drawOverlays(ctx, canvas.width, canvas.height, this.getOverlaySpec('program', performance.now()));
  }

  /** Overlay drawing spec for the preview or program canvas (scripture + captions). */
  getOverlaySpec(kind: 'preview' | 'program', nowMs: number): OverlayDrawSpec {
    const b = this.state.bible;
    const c = this.state.captions;
    return {
      scripture: kind === 'program' ? b.live : b.preview,
      scriptureStyle: b.style,
      nowMs,
      captionsEnabled: kind === 'preview' ? c.enabled && c.showInPreview : c.enabled,
      captions: c.segments,
      captionStyle: c.style,
      captionNowMs: c.listening && c.sessionStartMs !== null ? nowMs - c.sessionStartMs : Number.MAX_SAFE_INTEGER,
    };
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

  // ---------------------------------------------------------------- live captions

  private setCaption(patch: Partial<CaptionState>): void {
    this.setState((s) => ({ captions: { ...s.captions, ...patch } }));
  }

  private saveCaptions(): void {
    const c = this.state.captions;
    saveJson(CAPTIONS_KEY, {
      enabled: c.enabled,
      showInPreview: c.showInPreview,
      language: c.language,
      mode: c.mode,
      style: c.style,
      source: c.source,
      httpUrl: c.httpUrl,
      segments: c.segments.slice(-200),
    } satisfies SavedCaptionPrefs);
  }

  setCaptionEnabled(enabled: boolean): void {
    this.setCaption({ enabled });
    this.saveCaptions();
  }

  setCaptionShowInPreview(showInPreview: boolean): void {
    this.setCaption({ showInPreview });
    this.saveCaptions();
  }

  setCaptionLanguage(language: CaptionLanguageId): void {
    if (!CAPTION_LANGUAGES[language]) return;
    this.stopCaptionsIfListening('Language changed. Press Start listening to continue in the new language.');
    this.setCaption({ language, limitation: null, error: null });
    this.saveCaptions();
  }

  setCaptionMode(mode: CaptionMode): void {
    this.stopCaptionsIfListening('Caption mode changed. Press Start listening to continue.');
    this.setCaption({ mode, limitation: null, error: null });
    this.saveCaptions();
  }

  setCaptionSource(source: CaptionSourceId): void {
    this.stopCaptionsIfListening('Caption source changed. Press Start listening to continue.');
    this.setCaption({ source, limitation: null, error: null });
    this.saveCaptions();
  }

  setCaptionHttpUrl(httpUrl: string): void {
    this.setCaption({ httpUrl });
    this.saveCaptions();
  }

  /** Store a bearer token in memory only for the HTTP recognizer. It is never saved or logged. */
  setCaptionHttpToken(token: string): void {
    this.captionHttpToken = token.trim();
    this.setCaption({ httpHasToken: this.captionHttpToken.length > 0 });
  }

  setCaptionStyle(patch: Partial<CaptionStyle>): void {
    this.setCaption({ style: { ...this.state.captions.style, ...patch } });
    this.saveCaptions();
  }

  private stopCaptionsIfListening(message: string): void {
    if (this.state.captions.listening) {
      this.stopCaptions();
      this.notify(message, 'info');
    }
  }

  async startCaptions(): Promise<void> {
    if (this.state.captions.listening) return;
    const c = this.state.captions;
    const sessionStart = performance.now();
    const rec: CaptionRecognizer = createRecognizer(
      c.source,
      { language: c.language, mode: c.mode, httpUrl: c.httpUrl, httpToken: this.captionHttpToken, chunkMs: 3000 },
      {
        onEvent: (ev) => { if (this.captionRecognizer === rec) this.onCaptionEvent(ev); },
        onStatus: (status) => {
          if (this.captionRecognizer === rec && this.state.captions.listening) this.setCaption({ status });
        },
        onError: (message, fatal) => {
          if (this.captionRecognizer !== rec) return;
          this.setCaption({ limitation: message, error: message });
          this.notify(message, fatal ? 'error' : 'warn');
          if (fatal) this.stopCaptions();
        },
      },
    );
    this.captionRecognizer = rec;
    this.setCaption({ listening: true, sessionStartMs: sessionStart, status: 'Starting…', limitation: null, error: null });
    this.captionTick = setInterval(() => {
      const cc = this.state.captions;
      if (!cc.listening || cc.sessionStartMs === null) return;
      const next = closeStaleInterims(cc.segments, performance.now() - cc.sessionStartMs, 1500);
      if (next !== cc.segments) {
        this.setCaption({ segments: next });
        this.saveCaptions();
      }
    }, 400);
    try {
      await rec.start();
    } catch (err) {
      if (this.captionRecognizer !== rec) return;
      const message = err instanceof Error ? err.message : String(err);
      this.captionRecognizer = null;
      if (this.captionTick) {
        clearInterval(this.captionTick);
        this.captionTick = null;
      }
      this.setCaption({ listening: false, sessionStartMs: null, status: null, limitation: message, error: message });
      this.notify(message, 'error');
    }
  }

  stopCaptions(): void {
    const rec = this.captionRecognizer;
    this.captionRecognizer = null;
    if (rec) {
      try {
        rec.stop();
      } catch {
        /* recognizer already stopped */
      }
    }
    this.finishCaptionSession();
  }

  private finishCaptionSession(): void {
    this.captionRecognizer = null;
    if (this.captionTick) {
      clearInterval(this.captionTick);
      this.captionTick = null;
    }
    const c = this.state.captions;
    if (!c.listening) return;
    const segments = closeStaleInterims(c.segments, Number.MAX_SAFE_INTEGER, 0);
    this.setCaption({ listening: false, status: 'Stopped', sessionStartMs: null, segments });
    this.saveCaptions();
    this.notify('Caption listening stopped.');
  }

  private onCaptionEvent(event: RecognitionEvent): void {
    if (event.kind === 'end') {
      this.finishCaptionSession();
      return;
    }
    if (event.kind === 'error') {
      this.setCaption({ limitation: event.message, error: event.message });
      this.notify(event.message, event.fatal ? 'error' : 'warn');
      if (event.fatal) this.stopCaptions();
      return;
    }
    const c = this.state.captions;
    if (!c.listening) return;
    const segments = applyRecognitionEvent(c.segments, event, { language: c.language, mode: c.mode });
    if (segments === c.segments) return;
    const trimmed = segments.length > 500 ? segments.slice(-500) : segments;
    const patch: Partial<CaptionState> = { segments: trimmed };
    if (event.kind === 'final' && c.mode === 'translate' && !event.translation) {
      patch.limitation = 'The recognizer did not return a translation. Captions stay in the recognised language and are marked "not translated".';
    }
    this.setCaption(patch);
    this.saveCaptions();
  }

  editCaption(id: string, text: string): void {
    const next = correctCaptionSegment(this.state.captions.segments, id, text);
    this.setCaption({ segments: next });
    this.saveCaptions();
  }

  deleteCaption(id: string): void {
    this.setCaption({ segments: removeCaptionSegment(this.state.captions.segments, id) });
    this.saveCaptions();
  }

  clearCaptions(): void {
    if (this.state.captions.listening) {
      this.notify('Stop listening before clearing the captions.', 'warn');
      return;
    }
    this.setCaption({ segments: clearTrack(), error: null });
    this.saveCaptions();
  }

  exportCaptions(format: 'srt' | 'vtt'): void {
    const c = this.state.captions;
    const cues = c.segments.filter((s) => s.final && s.text.trim()).length;
    if (cues === 0) {
      this.notify('No finished captions to export yet. Let the recogniser finish a sentence first.', 'warn');
      return;
    }
    const content = format === 'srt' ? formatSrt(c.segments) : formatVtt(c.segments);
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const blob = new Blob([content], { type: format === 'srt' ? 'application/x-subrip;charset=utf-8' : 'text/vtt;charset=utf-8' });
    downloadBlob(blob, `captions-${c.language}-${stamp}.${format}`);
    this.notify(`Exported ${format === 'srt' ? 'SubRip (.srt)' : 'WebVTT (.vtt)'} captions: ${cues} cue${cues === 1 ? '' : 's'}.`);
  }

  // ---------------------------------------------------------------- Bible scripture library

  private setBible(patch: Partial<ScriptureState>): void {
    this.setState((s) => ({ bible: { ...s.bible, ...patch } }));
  }

  private saveBiblePrefs(): void {
    const b = this.state.bible;
    saveJson(BIBLE_KEY, {
      translationId: b.translationId,
      compareId: b.compareId,
      template: b.template,
      style: b.style,
      favorites: b.favorites,
      recent: b.recent,
      eventList: b.eventList,
      bookId: b.bookId,
      chapter: b.chapter,
    } satisfies SavedBiblePrefs);
  }

  private bibleMeta(id: string): TranslationEntry | undefined {
    return this.state.bible.translations.find((t) => t.id === id);
  }

  /** Load a bundled dataset into memory (once). Imported datasets are loaded at boot. */
  private async ensureDataset(id: string): Promise<BibleDataset | null> {
    const cached = this.bibleDatasets.get(id);
    if (cached) return cached;
    const entry = this.bibleMeta(id);
    if (!entry || entry.origin !== 'bundled' || !entry.path) return null;
    try {
      const ds = await fetchBundledDataset(entry.path);
      this.bibleDatasets.set(id, ds);
      const loadedIds = this.state.bible.loadedIds.includes(id) ? this.state.bible.loadedIds : [...this.state.bible.loadedIds, id];
      this.setBible({ loadedIds });
      return ds;
    } catch (err) {
      this.setBible({ error: err instanceof Error ? err.message : String(err) });
      return null;
    }
  }

  /** Chapter verses from a bundled, imported or online translation. */
  private async getChapterVerses(id: string, bookId: string, chapter: number): Promise<{ verses: PassageVerse[]; bookName: string; error: string | null }> {
    const entry = this.bibleMeta(id);
    const bookName = canonicalBookName(bookId);
    if (!entry) return { verses: [], bookName, error: 'That Bible translation is not available.' };
    let ds = this.bibleDatasets.get(id);
    if (!ds && entry.origin === 'bundled') ds = (await this.ensureDataset(id)) ?? undefined;
    if (ds) {
      const ch = getChapter(ds, bookId, chapter);
      if (!ch) return { verses: [], bookName, error: `${bookName} ${chapter} is not in ${ds.name}.` };
      return { verses: ch.verses, bookName: ch.bookName, error: null };
    }
    if (entry.origin === 'online') {
      const key = `${id}:${bookId}:${chapter}`;
      let verses = this.onlineChapters.get(key);
      if (!verses) {
        const fetched = await fetchOnlineChapter(id, bookId, chapter);
        if (!fetched) {
          return { verses: [], bookName, error: `Could not load ${bookName} ${chapter} from the online provider (${entry.name}). Check the internet connection or choose a bundled translation.` };
        }
        verses = fetched;
        this.onlineChapters.set(key, verses);
      }
      return { verses, bookName, error: null };
    }
    return { verses: [], bookName, error: `${entry.name} is not loaded on this computer. Import the dataset again.` };
  }

  /** Build a passage from chapter verses and chosen verse numbers (empty = whole chapter). */
  private buildPassageFromChapter(
    entry: TranslationEntry,
    bookId: string,
    bookName: string,
    chapter: number,
    allVerses: PassageVerse[],
    chosen: number[],
  ): ScripturePassage | null {
    const sorted = [...new Set(chosen)].filter((v) => Number.isInteger(v) && v >= 1 && v <= allVerses.length).sort((a, b) => a - b);
    if (sorted.length === 0 && allVerses.length === 0) return null;
    const verses = sorted.length > 0 ? sorted.map((n) => allVerses[n - 1]).filter(Boolean) : allVerses.slice();
    if (verses.length === 0) return null;
    const contiguous = sorted.length > 0 && sorted[sorted.length - 1] - sorted[0] === sorted.length - 1;
    const reference = sorted.length === 0
      ? formatReference(bookName, chapter)
      : contiguous
        ? formatReference(bookName, chapter, sorted[0], sorted[sorted.length - 1])
        : `${bookName} ${chapter}:${sorted.join(', ')}`;
    return {
      translationId: entry.id,
      translationName: entry.name,
      license: entry.license,
      bookId,
      bookName,
      chapter,
      verseStart: sorted[0] ?? 1,
      verseEnd: sorted[sorted.length - 1] ?? allVerses.length,
      verses,
      reference,
      chapterVerses: allVerses.slice(),
    };
  }

  /** Load a chapter (and optional verse range) in the selected translation(s). */
  async openChapter(bookId: string, chapter: number, verseStart?: number, verseEnd?: number): Promise<void> {
    const start = verseStart ?? null;
    const end = verseEnd ?? verseStart ?? null;
    this.setBible({ loading: true, error: null, hits: [] });
    try {
      const b = this.state.bible;
      const id = b.translationId;
      await this.ensureDataset(id);
      const entry = this.bibleMeta(id);
      if (!entry) {
        this.setBible({ loading: false, error: 'That Bible translation is not available.', passage: null, comparePassage: null, hits: [] });
        return;
      }
      const prim = await this.getChapterVerses(id, bookId, chapter);
      if (prim.error) {
        this.setBible({ loading: false, error: prim.error, passage: null, comparePassage: null, hits: [] });
        return;
      }
      const chosen = start !== null ? Array.from({ length: Math.max(1, (end ?? start) - start + 1) }, (_, i) => start + i) : [];
      const passage = this.buildPassageFromChapter(entry, bookId, prim.bookName, chapter, prim.verses, chosen);
      if (!passage) {
        this.setBible({ loading: false, error: 'No verses are available for that selection.', passage: null, comparePassage: null, hits: [] });
        return;
      }
      let comparePassage: ScripturePassage | null = null;
      const cid = b.compareId;
      if (cid && cid !== id) {
        await this.ensureDataset(cid);
        const centry = this.bibleMeta(cid);
        if (centry) {
          const cm = await this.getChapterVerses(cid, bookId, chapter);
          if (!cm.error) comparePassage = this.buildPassageFromChapter(centry, bookId, cm.bookName, chapter, cm.verses, chosen);
        }
      }
      this.setBible({
        loading: false,
        error: null,
        bookId,
        chapter,
        selected: chosen.filter((v) => v >= 1 && v <= prim.verses.length),
        passage,
        comparePassage,
      });
      this.saveBiblePrefs();
    } catch (err) {
      this.setBible({ loading: false, error: err instanceof Error ? err.message : String(err), passage: null, comparePassage: null, hits: [] });
    }
  }

  setBibleQuery(query: string): void {
    this.setBible({ query });
  }

  /** Search: a reference (John 3:16) opens the passage; other text runs a keyword search. */
  async bibleSearch(rawQuery?: string): Promise<void> {
    const query = (rawQuery ?? this.state.bible.query).trim();
    const parsed = parseReference(query);
    if (parsed.ok && parsed.bookId) {
      this.recordRecent(query);
      this.setBible({ query });
      if (parsed.chapter === null) await this.openChapter(parsed.bookId, 1);
      else await this.openChapter(parsed.bookId, parsed.chapter, parsed.verseStart ?? undefined, parsed.verseEnd ?? undefined);
      if (this.state.bible.error === null && parsed.chapter !== null && parsed.verseStart !== null) {
        this.setBible({ query: `${this.state.bible.passage?.reference ?? query}` });
      }
      return;
    }
    // Not a reference: keyword search in the loaded primary translation.
    if (query.length < 2) {
      this.setBible({ error: parsed.error ?? 'Type a reference or at least two letters to search.', hits: [] });
      return;
    }
    const id = this.state.bible.translationId;
    const entry = this.bibleMeta(id);
    await this.ensureDataset(id);
    const ds = this.bibleDatasets.get(id);
    if (!ds) {
      this.setBible({ hits: [], error: entry?.origin === 'online' ? 'Keyword search needs a bundled or imported translation. Choose WEB, KJV or an imported dataset.' : parsed.error ?? 'Search needs a loaded translation.' });
      return;
    }
    const hits = searchVerses(ds, query, 50);
    this.recordRecent(query);
    this.setBible({ hits, error: hits.length === 0 ? `No verses in ${entry?.name ?? 'this translation'} contain “${query}”.` : null });
  }

  private recordRecent(query: string): void {
    const q = query.trim();
    if (!q) return;
    const recent = [q, ...this.state.bible.recent.filter((r) => r.toLowerCase() !== q.toLowerCase())].slice(0, 12);
    this.setBible({ recent });
    this.saveBiblePrefs();
  }

  async setBibleTranslation(id: string): Promise<void> {
    if (id === this.state.bible.translationId || !this.bibleMeta(id)) return;
    // A translation cannot be compared with itself.
    const compareId = this.state.bible.compareId === id ? '' : this.state.bible.compareId;
    this.setBible({ translationId: id, compareId, licenseNote: null });
    this.saveBiblePrefs();
    const b = this.state.bible;
    const sel = b.selected;
    await this.openChapter(b.bookId, b.chapter, sel.length ? Math.min(...sel) : undefined, sel.length ? Math.max(...sel) : undefined);
  }

  async setBibleCompare(id: string): Promise<void> {
    if (id === this.state.bible.translationId) {
      this.notify('Choose a different translation for comparison.', 'warn');
      return;
    }
    this.setBible({ compareId: id });
    this.saveBiblePrefs();
    const b = this.state.bible;
    const sel = b.selected;
    await this.openChapter(b.bookId, b.chapter, sel.length ? Math.min(...sel) : undefined, sel.length ? Math.max(...sel) : undefined);
  }

  /** Tick or untick a verse in the current chapter selection. */
  selectVerse(verse: number, checked: boolean): void {
    const b = this.state.bible;
    const sel = checked ? [...new Set([...b.selected, verse])].sort((a, x) => a - x) : b.selected.filter((v) => v !== verse);
    const entry = this.bibleMeta(b.translationId);
    if (!entry || !b.passage?.chapterVerses) return;
    const passage = this.buildPassageFromChapter(entry, b.bookId, b.passage.bookName, b.chapter, b.passage.chapterVerses, sel);
    if (!passage) return;
    const centry = b.compareId ? this.bibleMeta(b.compareId) : undefined;
    const comparePassage = centry && b.comparePassage?.chapterVerses
      ? this.buildPassageFromChapter(centry, b.bookId, b.comparePassage.bookName, b.chapter, b.comparePassage.chapterVerses, sel)
      : b.comparePassage;
    this.setBible({ selected: sel, passage, comparePassage });
  }

  private savedFromPassage(passage: ScripturePassage): SavedScripture {
    return {
      id: uid('verse'),
      reference: passage.reference,
      translationId: passage.translationId,
      translationName: passage.translationName,
      text: passage.verses.map((v) => `${v.verse}. ${v.text}`).join(' '),
      addedAt: Date.now(),
    };
  }

  addScriptureFavorite(): void {
    const p = this.state.bible.passage;
    if (!p) {
      this.notify('Open a verse first.', 'warn');
      return;
    }
    if (this.state.bible.favorites.some((f) => f.reference === p.reference && f.translationId === p.translationId)) {
      this.notify('This verse is already in your favourites.', 'warn');
      return;
    }
    const favorites = [this.savedFromPassage(p), ...this.state.bible.favorites].slice(0, 80);
    this.setBible({ favorites });
    this.saveBiblePrefs();
    this.notify(`Saved “${p.reference}” (${p.translationName}) to favourites.`);
  }

  removeScriptureFavorite(id: string): void {
    this.setBible({ favorites: this.state.bible.favorites.filter((f) => f.id !== id) });
    this.saveBiblePrefs();
  }

  addPassageToEventList(): void {
    const p = this.state.bible.passage;
    if (!p) {
      this.notify('Open a verse first.', 'warn');
      return;
    }
    if (this.state.bible.eventList.some((f) => f.reference === p.reference && f.translationId === p.translationId)) {
      this.notify('This verse is already in the event verse list.', 'warn');
      return;
    }
    const eventList = [...this.state.bible.eventList, this.savedFromPassage(p)];
    this.setBible({ eventList });
    this.saveBiblePrefs();
    this.notify(`Added “${p.reference}” to the event verse list.`);
  }

  removeFromEventList(id: string): void {
    this.setBible({ eventList: this.state.bible.eventList.filter((f) => f.id !== id) });
    this.saveBiblePrefs();
  }

  clearRecentSearches(): void {
    this.setBible({ recent: [] });
    this.saveBiblePrefs();
  }

  /** Load a saved verse from favourites, recent or the event list in the given translation. */
  async openSavedScripture(item: { reference: string; translationId: string }): Promise<void> {
    this.setBible({ query: item.reference });
    if (this.bibleMeta(item.translationId) && item.translationId !== this.state.bible.translationId) {
      await this.setBibleTranslation(item.translationId);
    }
    await this.bibleSearch(item.reference);
  }

  previewScripture(): void {
    const b = this.state.bible;
    if (!b.passage) {
      this.notify('Search and open a verse first.', 'warn');
      return;
    }
    const preview: LiveScripture = {
      passage: b.passage,
      comparePassage: b.comparePassage,
      template: b.template,
      startedAtMs: performance.now(),
      fadeOutAtMs: null,
    };
    this.setBible({ preview });
    this.notify(`“${b.passage.reference}” is on the production preview (${b.template === 'lower-third' ? 'lower third' : 'full screen'}). It is not live yet.`);
  }

  previewLiveScripture(): void {
    const b = this.state.bible;
    const passage = b.passage ?? b.live?.passage ?? null;
    if (!passage) {
      this.notify('Search and open a verse first.', 'warn');
      return;
    }
    this.setBible({
      preview: {
        passage,
        comparePassage: b.passage ? b.comparePassage : b.live?.comparePassage ?? null,
        template: b.template,
        startedAtMs: performance.now(),
        fadeOutAtMs: null,
      },
    });
  }

  removePreviewScripture(): void {
    this.setBible({ preview: null });
  }

  takeScriptureLive(): void {
    const b = this.state.bible;
    const source = b.preview ?? (b.passage ? { passage: b.passage, comparePassage: b.comparePassage } : null);
    if (!source) {
      this.notify('Search and open a verse first, then preview it.', 'warn');
      return;
    }
    if (this.scriptureFadeTimer) {
      clearTimeout(this.scriptureFadeTimer);
      this.scriptureFadeTimer = null;
    }
    const live: LiveScripture = {
      passage: source.passage,
      comparePassage: source.comparePassage,
      template: b.template,
      startedAtMs: performance.now(),
      fadeOutAtMs: null,
    };
    this.setBible({ preview: null, live });
    this.notify(`“${source.passage.reference}” (${source.passage.translationName}) is live on the program output.`);
  }

  removeLiveScripture(): void {
    const live = this.state.bible.live;
    if (!live || live.fadeOutAtMs !== null) return;
    this.setBible({ live: { ...live, fadeOutAtMs: performance.now() } });
    const ms = Math.max(1, this.state.bible.style.fadeMs) + 80;
    this.scriptureFadeTimer = setTimeout(() => {
      this.scriptureFadeTimer = null;
      this.setBible({ live: null });
    }, ms);
    this.notify('Scripture is fading out of the program output.');
  }

  setScriptureTemplate(template: ScriptureTemplate): void {
    const b = this.state.bible;
    this.setBible({
      template,
      preview: b.preview ? { ...b.preview, template } : null,
      live: b.live ? { ...b.live, template } : null,
    });
    this.saveBiblePrefs();
  }

  setScriptureStyle(patch: Partial<ScriptureStyle>): void {
    this.setBible({ style: { ...this.state.bible.style, ...patch } });
    this.saveBiblePrefs();
  }

  /** Import an authorised Bible dataset file and keep it on this computer for offline use. */
  async importBibleFile(file: File): Promise<void> {
    if (file.size > 25 * 1024 * 1024) {
      this.notify('The Bible file is larger than the 25 MB import limit.', 'error');
      return;
    }
    try {
      const raw: unknown = JSON.parse(await file.text());
      const fallbackId = file.name.replace(/\.[^.]+$/, '').toLowerCase().replace(/[^a-z0-9_-]/g, '-');
      const { dataset, error } = parseImportedDataset(raw, { id: fallbackId, name: '', license: '' });
      if (!dataset) {
        this.notify(`Import failed: ${error}`, 'error');
        return;
      }
      const existing = this.state.bible.translations.find((t) => t.id === dataset.id);
      if (existing && existing.origin !== 'imported') {
        this.notify(`Import failed: the id “${dataset.id}” belongs to a built-in translation. Use a different id in the file.`, 'error');
        return;
      }
      await idbPut('bibles', { id: dataset.id, dataset } satisfies StoredBibleRow);
      this.bibleDatasets.set(dataset.id, dataset);
      const entry: TranslationEntry = { ...datasetMeta(dataset), origin: 'imported' };
      const translations = existing
        ? this.state.bible.translations.map((t) => (t.id === dataset.id ? entry : t))
        : [...this.state.bible.translations, entry];
      const loadedIds = this.state.bible.loadedIds.includes(dataset.id) ? this.state.bible.loadedIds : [...this.state.bible.loadedIds, dataset.id];
      const compareId = this.state.bible.compareId === dataset.id ? '' : this.state.bible.compareId;
      this.setBible({
        translations,
        loadedIds,
        importedCount: translations.filter((t) => t.origin === 'imported').length,
        translationId: dataset.id,
        compareId,
        error: null,
        licenseNote: `Imported dataset: ${dataset.name}. Licence recorded by the operator: ${dataset.license}. Source: ${dataset.source}.`,
      });
      this.saveBiblePrefs();
      const b = this.state.bible;
      const sel = b.selected;
      await this.openChapter(b.bookId, b.chapter, sel.length ? Math.min(...sel) : undefined, sel.length ? Math.max(...sel) : undefined);
      // The imported text may not contain the current chapter. Open its first book instead.
      if (this.state.bible.error && dataset.books.length > 0) {
        const first = dataset.books[0];
        await this.openChapter(first.id, 1);
      }
      this.notify(`Imported “${dataset.name}” (${dataset.books.length} books, licence: ${dataset.license}). It is stored on this computer and works offline.`);
    } catch (err) {
      this.notify(`Import failed: ${err instanceof Error ? err.message : String(err)}`, 'error');
    }
  }

  async removeImportedTranslation(id: string): Promise<void> {
    const entry = this.bibleMeta(id);
    if (!entry || entry.origin !== 'imported') return;
    try {
      await idbDelete('bibles', id);
    } catch {
      /* storage may be blocked */
    }
    this.bibleDatasets.delete(id);
    const translations = this.state.bible.translations.filter((t) => t.id !== id);
    const loadedIds = this.state.bible.loadedIds.filter((x) => x !== id);
    const b = this.state.bible;
    this.setBible({
      translations,
      loadedIds,
      importedCount: translations.filter((t) => t.origin === 'imported').length,
      translationId: b.translationId === id ? 'web' : b.translationId,
      compareId: b.compareId === id ? '' : b.compareId,
      licenseNote: null,
    });
    if (this.state.bible.compareId === this.state.bible.translationId) this.setBible({ compareId: '' });
    this.saveBiblePrefs();
    const nb = this.state.bible;
    await this.openChapter(nb.bookId, nb.chapter, nb.selected.length ? Math.min(...nb.selected) : undefined, nb.selected.length ? Math.max(...nb.selected) : undefined);
    this.notify(`Removed the imported dataset “${entry.name}”.`);
  }

  private async loadBibleOnBoot(): Promise<void> {
    try {
      let translations = this.state.bible.translations;
      const loadedIds = [...this.state.bible.loadedIds];
      try {
        const rows = await idbAll<StoredBibleRow>('bibles');
        for (const row of rows) {
          const ds = row?.dataset;
          if (!ds || typeof ds.id !== 'string' || !Array.isArray(ds.books)) continue;
          this.bibleDatasets.set(ds.id, ds);
          const entry: TranslationEntry = { ...datasetMeta(ds), origin: 'imported' };
          translations = translations.some((t) => t.id === entry.id) ? translations.map((t) => (t.id === entry.id ? entry : t)) : [...translations, entry];
          if (!loadedIds.includes(ds.id)) loadedIds.push(ds.id);
        }
      } catch {
        /* storage may be blocked; continue with bundled translations */
      }
      this.setBible({ translations, loadedIds, importedCount: translations.filter((t) => t.origin === 'imported').length });
      if (!this.bibleMeta(this.state.bible.translationId)) {
        this.setBible({ translationId: 'web', compareId: '' });
      } else if (this.state.bible.compareId === this.state.bible.translationId) {
        this.setBible({ compareId: '' });
      }
      const b = this.state.bible;
      const sel = b.selected;
      await this.openChapter(b.bookId, b.chapter, sel.length ? Math.min(...sel) : undefined, sel.length ? Math.max(...sel) : undefined);
    } catch {
      this.setBible({ error: 'The Bible library could not load on start-up. Open the Bible tab to try again.' });
    }
  }

  // ---------------------------------------------------------------- workspace, team, events

  private persistLocalWorkspace(ws: Workspace | null, events = this.state.events): void {
    if (ws) saveJson(WORKSPACE_KEY, ws);
    saveJson(EVENTS_KEY, events);
    this.setState({ workspace: ws, events });
  }

  private saveCloud(): void {
    const c = this.state.cloud;
    saveJson(CLOUD_KEY, {
      mode: c.mode,
      apiUrl: c.apiUrl,
      token: this.cloudToken || undefined,
      workspaceId: c.workspaceId ?? undefined,
      account: c.account ?? undefined,
    } satisfies SavedCloud);
  }

  private setCloud(patch: Partial<CloudState>): void {
    this.setState((s) => ({ cloud: { ...s.cloud, ...patch } }));
  }

  private ensureApiUrl(): boolean {
    if (this.state.cloud.apiUrl.trim()) return true;
    this.setCloud({ error: 'Enter the cloud API address.' });
    this.notify('Enter the cloud API address (for example https://your-worker.workers.dev).', 'warn');
    return false;
  }

  private cloudApi(): CloudApi {
    return new CloudApi(this.state.cloud.apiUrl, this.cloudToken || null);
  }

  /** Run one API call with busy and error state. Returns null when the call fails. */
  private async runCloud<T>(work: () => Promise<T>): Promise<T | null> {
    this.setCloud({ busy: true, error: null });
    try {
      const res = await work();
      this.setCloud({ busy: false, error: null });
      return res;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.setCloud({ busy: false, error: message });
      this.notify(message, 'error');
      if (err instanceof CloudApiError && err.status === 401) this.clearCloudSession();
      return null;
    }
  }

  private clearCloudSession(): void {
    this.cloudToken = '';
    this.setState((s) => ({
      workspace: s.cloud.mode === 'cloud' ? null : s.workspace,
      events: s.cloud.mode === 'cloud' ? [] : s.events,
      cloud: { ...s.cloud, signedIn: false, account: null, workspaces: [], workspaceId: null, busy: false },
    }));
    this.saveCloud();
  }

  /** True when the current mode and roles allow the action. Cloud mode uses the roles from the server. */
  can(perm: Permission): boolean {
    if (this.state.cloud.mode !== 'cloud') return true;
    const roles = this.state.workspace?.myRoles;
    return roles ? canDo(roles, perm) : false;
  }

  setWorkspaceMode(mode: WorkspaceMode): void {
    if (mode === this.state.cloud.mode) return;
    if (mode === 'local') {
      const ws = loadJson<Workspace | null>(WORKSPACE_KEY, null);
      const events = loadJson<EventConfig[]>(EVENTS_KEY, []);
      this.setState((s) => ({ workspace: ws, events, cloud: { ...s.cloud, mode: 'local', error: null } }));
      this.saveCloud();
      this.notify('Local mode: workspace, invitations and events stay in this browser.');
      return;
    }
    this.setState((s) => ({ workspace: null, events: [], cloud: { ...s.cloud, mode: 'cloud', error: null } }));
    this.saveCloud();
    if (this.cloudToken) void this.cloudLoadSession();
  }

  setCloudApiUrl(url: string): void {
    this.setCloud({ apiUrl: url.trim() });
    this.saveCloud();
  }

  /** Remember an invitation code from an invite link until the user signs in. */
  setPendingInvite(code: string | null): void {
    this.setCloud({ pendingInvite: code && code.trim() ? code.trim().toUpperCase() : null });
  }

  private async bootCloud(): Promise<void> {
    if (!this.cloudToken) return;
    if (!this.ensureApiUrl()) return;
    try {
      const me = await this.cloudApi().me();
      this.setCloud({ signedIn: true, account: me.account, workspaces: me.workspaces, error: null });
      await this.cloudAfterSignIn();
    } catch (err) {
      if (isOfflineError(err)) {
        // Offline fallback: keep using the local workspace on this computer.
        const ws = loadJson<Workspace | null>(WORKSPACE_KEY, null);
        const events = loadJson<EventConfig[]>(EVENTS_KEY, []);
        this.setState((s) => ({ workspace: ws, events, cloud: { ...s.cloud, mode: 'local', busy: false, error: null } }));
        this.saveCloud();
        this.notify('The cloud API is not reachable. Studio switched to local mode. Your cloud sign-in is kept for later.', 'warn');
      } else if (err instanceof CloudApiError && err.status === 401) {
        this.clearCloudSession();
        this.notify('Your cloud session ended. Sign in again in Team & Events.', 'warn');
      } else {
        const message = err instanceof Error ? err.message : String(err);
        this.setCloud({ error: message });
        this.notify(message, 'error');
      }
    }
  }

  private async cloudLoadSession(): Promise<void> {
    if (!this.ensureApiUrl()) return;
    const me = await this.runCloud(() => this.cloudApi().me());
    if (!me) return;
    this.setCloud({ signedIn: true, account: me.account, workspaces: me.workspaces });
    await this.cloudAfterSignIn();
  }

  /** After sign-in: accept a pending invitation, then load the best workspace. */
  private async cloudAfterSignIn(): Promise<void> {
    const pending = this.state.cloud.pendingInvite;
    if (pending && this.cloudToken) {
      const res = await this.runCloud(() => this.cloudApi().acceptInvitation(pending));
      if (res) {
        this.setCloud({ pendingInvite: null, workspaceId: res.workspaceId });
        this.notify(`Invitation accepted. You joined as ${res.roles.join(', ')}.`);
      }
    }
    await this.cloudReloadWorkspaces();
  }

  /** Reload the workspace list, then load the chosen workspace from the server. */
  private async cloudReloadWorkspaces(preferId?: string): Promise<void> {
    const me = await this.runCloud(() => this.cloudApi().me());
    if (!me) return;
    this.setCloud({ account: me.account, workspaces: me.workspaces });
    const wanted = preferId ?? this.state.cloud.workspaceId ?? undefined;
    const pick = me.workspaces.find((w) => w.id === wanted) ?? me.workspaces[0] ?? null;
    if (!pick) {
      this.setState((s) => ({ workspace: null, events: [], cloud: { ...s.cloud, workspaceId: null } }));
      this.saveCloud();
      return;
    }
    await this.cloudSelectWorkspace(pick.id);
  }

  async cloudSignIn(email: string, password: string): Promise<void> {
    if (!this.ensureApiUrl()) return;
    const res = await this.runCloud(() => new CloudApi(this.state.cloud.apiUrl).login(email, password));
    if (!res) return;
    this.cloudToken = res.token;
    this.setState((s) => ({ cloud: { ...s.cloud, mode: 'cloud', signedIn: true, account: res.account, error: null } }));
    this.saveCloud();
    this.notify(`Signed in as ${res.account.email}.`);
    await this.cloudAfterSignIn();
  }

  async cloudRegister(name: string, email: string, password: string): Promise<void> {
    if (!this.ensureApiUrl()) return;
    const res = await this.runCloud(() => new CloudApi(this.state.cloud.apiUrl).register(name, email, password));
    if (!res) return;
    this.cloudToken = res.token;
    this.setState((s) => ({ cloud: { ...s.cloud, mode: 'cloud', signedIn: true, account: res.account, error: null } }));
    this.saveCloud();
    this.notify(`Account created for ${res.account.email}.`);
    await this.cloudAfterSignIn();
  }

  async cloudSignOut(): Promise<void> {
    if (this.cloudToken) {
      try {
        await this.cloudApi().logout();
      } catch {
        /* the local session is cleared even when the server cannot be reached */
      }
    }
    this.clearCloudSession();
    this.saveCloud();
    this.notify('Signed out. Cloud workspace data is no longer shown.');
  }

  async cloudSelectWorkspace(id: string): Promise<void> {
    if (!this.ensureApiUrl()) return;
    const payload = await this.runCloud(() => this.cloudApi().getWorkspace(id));
    if (!payload) return;
    const mapped = mapCloudWorkspace(payload);
    this.setState((s) => ({
      workspace: mapped.workspace,
      events: mapped.events,
      cloud: { ...s.cloud, workspaceId: id, signedIn: true, error: null, syncedAt: Date.now() },
    }));
    this.saveCloud();
  }

  async cloudRefresh(): Promise<void> {
    if (!this.state.cloud.signedIn) return;
    if (!this.ensureApiUrl()) return;
    await this.cloudReloadWorkspaces(this.state.cloud.workspaceId ?? undefined);
    if (!this.state.cloud.error) this.notify('Workspace synced from the server.');
  }

  /** Refresh shared workspace and event data while the studio is visible. */
  private async refreshVisibleWorkspace(): Promise<void> {
    const cloud = this.state.cloud;
    const workspace = this.state.workspace;
    if (document.visibilityState !== 'visible' || cloud.mode !== 'cloud' || !cloud.signedIn ||
      !cloud.workspaceId || cloud.busy || this.backgroundSyncPending) return;
    this.backgroundSyncPending = true;
    try {
      const payload = await this.cloudApi().getWorkspace(cloud.workspaceId);
      if (this.state.cloud.mode !== 'cloud' || !this.state.cloud.signedIn ||
        this.state.cloud.workspaceId !== cloud.workspaceId || this.state.cloud.busy || this.state.workspace !== workspace) return;
      const mapped = mapCloudWorkspace(payload);
      const invitations = mapped.workspace.invitations.map((inv) => ({
        ...inv, code: inv.code || workspace?.invitations.find((old) => old.id === inv.id)?.code || '',
      }));
      this.setState((s) => ({ workspace: { ...mapped.workspace, invitations }, events: mapped.events,
        cloud: { ...s.cloud, syncedAt: Date.now(), error: null } }));
    } catch {
      // Keep the last successful workspace visible while the connection is unavailable.
    } finally {
      this.backgroundSyncPending = false;
    }
  }

  async cloudCreateWorkspace(name: string): Promise<void> {
    const clean = name.trim();
    if (!clean) {
      this.notify('Enter a studio name.', 'warn');
      return;
    }
    if (!this.ensureApiUrl()) return;
    const res = await this.runCloud(() => this.cloudApi().createWorkspace(clean));
    if (!res) return;
    this.notify(`Workspace "${res.workspace.name}" created on the server. You are the Studio Owner.`);
    await this.cloudReloadWorkspaces(res.workspace.id);
  }

  async cloudAcceptInvite(code: string): Promise<boolean> {
    const clean = code.trim().toUpperCase();
    if (!clean) return false;
    if (!this.ensureApiUrl()) return false;
    if (!this.state.cloud.signedIn || !this.cloudToken) {
      this.setCloud({ pendingInvite: clean });
      this.notify('Sign in or create an account with the invited email address to accept this invitation.', 'info');
      return false;
    }
    const res = await this.runCloud(() => this.cloudApi().acceptInvitation(clean));
    if (!res) return false;
    this.setCloud({ pendingInvite: null, workspaceId: res.workspaceId });
    this.saveCloud();
    this.notify(`Invitation accepted. You joined as ${res.roles.join(', ')}.`);
    await this.cloudReloadWorkspaces(res.workspaceId);
    return true;
  }

  /** Reload the selected cloud workspace. The optional patch keeps data that the list endpoint hides (the plain invite code). */
  private async syncCloudWorkspace(patch?: (ws: Workspace) => Workspace): Promise<void> {
    const c = this.state.cloud;
    if (c.mode !== 'cloud' || !c.workspaceId || !this.cloudToken) return;
    const payload = await this.runCloud(() => this.cloudApi().getWorkspace(c.workspaceId!));
    if (!payload) return;
    const mapped = mapCloudWorkspace(payload);
    const ws = patch ? patch(mapped.workspace) : mapped.workspace;
    this.setState((s) => ({
      workspace: ws,
      events: mapped.events,
      cloud: { ...s.cloud, syncedAt: Date.now(), signedIn: true, error: null },
    }));
    this.saveCloud();
  }

  createWorkspaceNow(name: string, ownerName: string, ownerEmail: string): Promise<void> | void {
    if (this.state.cloud.mode === 'cloud') return this.cloudCreateWorkspace(name);
    if (this.state.workspace) {
      this.notify('A local workspace already exists.', 'warn');
      return;
    }
    const ws = createWorkspace(name, ownerName, ownerEmail);
    this.persistLocalWorkspace(ws);
    this.notify(`Workspace "${ws.name}" created. You are the Studio Owner.`);
  }

  inviteMember(email: string, roles: Role[]): Promise<Invitation | null> | Invitation | null {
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
    if (this.state.cloud.mode === 'cloud') {
      if (!this.can('manage-team')) {
        this.notify('Your role does not allow invitations.', 'warn');
        return null;
      }
      return this.inviteMemberCloud(ws, email, roles);
    }
    const inv = createInvitation(email, roles);
    this.persistLocalWorkspace({ ...ws, invitations: [...ws.invitations, inv] });
    this.notify(`Invitation created for ${inv.email}. It expires in 24 hours.`);
    return inv;
  }

  private async inviteMemberCloud(ws: Workspace, email: string, roles: Role[]): Promise<Invitation | null> {
    if (!this.ensureApiUrl()) return null;
    const res = await this.runCloud(() => this.cloudApi().createInvitation(ws.id, email.trim(), roles));
    if (!res) return null;
    const inv: Invitation = {
      id: res.invitation.id,
      email: res.invitation.email,
      roles: res.invitation.roles,
      code: res.invitation.code,
      createdAt: new Date().toISOString(),
      expiresAt: res.invitation.expiresAt,
      status: 'pending',
    };
    await this.syncCloudWorkspace((w) => ({
      ...w,
      invitations: w.invitations.some((i) => i.id === inv.id)
        ? w.invitations.map((i) => (i.id === inv.id ? { ...i, code: inv.code } : i))
        : [...w.invitations, inv],
    }));
    this.notify(`Invitation created for ${inv.email}. The code is shown once.`);
    return inv;
  }

  revokeInvitation(id: string): Promise<void> | void {
    const ws = this.state.workspace;
    if (!ws) return;
    if (this.state.cloud.mode === 'cloud') {
      if (!this.can('manage-team')) {
        this.notify('Your role does not allow this action.', 'warn');
        return;
      }
      return this.revokeInvitationCloud(ws, id);
    }
    this.persistLocalWorkspace({ ...ws, invitations: ws.invitations.map((i) => (i.id === id ? { ...i, status: 'revoked' as const } : i)) });
    this.notify('Invitation revoked.');
  }

  private async revokeInvitationCloud(ws: Workspace, id: string): Promise<void> {
    if (!this.ensureApiUrl()) return;
    const res = await this.runCloud(() => this.cloudApi().revokeInvitation(ws.id, id));
    if (!res) return;
    await this.syncCloudWorkspace();
    this.notify('Invitation revoked.');
  }

  acceptInvitationLocal(id: string, name: string): void {
    const ws = this.state.workspace;
    if (!ws) return;
    const res = acceptInvitation(ws, id, name);
    if (res.error) {
      this.notify(res.error, 'warn');
      return;
    }
    this.persistLocalWorkspace(res.workspace);
    const inv = ws.invitations.find((i) => i.id === id);
    if (inv && this.state.cloud.pendingInvite === inv.code.toUpperCase()) this.setCloud({ pendingInvite: null });
    this.notify(`${res.member?.name} joined as ${res.member?.roles.join(', ')}.`);
  }

  /** Accept an invitation by its code. Cloud mode calls the server; local mode uses this browser's roster. */
  async acceptInvitationCode(code: string, name: string): Promise<void> {
    const clean = code.trim().toUpperCase();
    if (!clean) {
      this.notify('Enter the invitation code.', 'warn');
      return;
    }
    if (this.state.cloud.mode === 'cloud') {
      await this.cloudAcceptInvite(clean);
      return;
    }
    const ws = this.state.workspace;
    if (!ws) {
      this.notify('Create or open a local workspace before accepting an invitation.', 'warn');
      return;
    }
    const inv = findInvitationByCode(ws, clean);
    if (!inv) {
      this.notify('No open invitation in this local workspace has that code.', 'warn');
      return;
    }
    this.acceptInvitationLocal(inv.id, name);
  }

  removeMemberById(id: string): Promise<void> | void {
    const ws = this.state.workspace;
    if (!ws) return;
    if (this.state.cloud.mode === 'cloud') {
      if (!this.can('manage-team')) {
        this.notify('Your role does not allow removing members.', 'warn');
        return;
      }
      return this.removeMemberCloud(ws, id);
    }
    const res = removeMember(ws, id);
    if (res.error) {
      this.notify(res.error, 'warn');
      return;
    }
    this.persistLocalWorkspace(res.workspace);
    this.notify('Member removed and their registered devices revoked.');
  }

  private async removeMemberCloud(ws: Workspace, id: string): Promise<void> {
    if (!this.ensureApiUrl()) return;
    const res = await this.runCloud(() => this.cloudApi().removeMember(ws.id, id));
    if (!res) return;
    await this.syncCloudWorkspace();
    this.notify('Member removed and their registered devices revoked.');
  }

  setMemberRoles(id: string, roles: Role[]): Promise<void> | void {
    const ws = this.state.workspace;
    if (!ws) return;
    if (this.state.cloud.mode === 'cloud') {
      if (!this.can('manage-team')) {
        this.notify('Your role does not allow changing roles.', 'warn');
        return;
      }
      return this.setMemberRolesCloud(ws, id, roles);
    }
    const res = changeMemberRoles(ws, id, roles);
    if (res.error) {
      this.notify(res.error, 'warn');
      return;
    }
    this.persistLocalWorkspace(res.workspace);
  }

  private async setMemberRolesCloud(ws: Workspace, id: string, roles: Role[]): Promise<void> {
    if (!this.ensureApiUrl()) return;
    const res = await this.runCloud(() => this.cloudApi().changeRoles(ws.id, id, roles));
    if (!res) return;
    await this.syncCloudWorkspace();
    this.notify('Member roles updated.');
  }

  registerDeviceNow(name: string, kind: RegisteredDevice['kind']): Promise<void> | void {
    const ws = this.state.workspace;
    if (!ws) return;
    if (this.state.cloud.mode === 'cloud') {
      if (!this.can('manage-team') && !this.can('contribute-camera')) {
        this.notify('Your role does not allow registering devices.', 'warn');
        return;
      }
      return this.registerDeviceCloud(ws, name, kind);
    }
    const res = registerDevice(ws, name, kind, ws.ownerId);
    this.persistLocalWorkspace(res.workspace);
    this.notify(`Device "${res.device.name}" registered. It stays registered between sign-outs until it is revoked.`);
  }

  private async registerDeviceCloud(ws: Workspace, name: string, kind: RegisteredDevice['kind']): Promise<void> {
    if (!this.ensureApiUrl()) return;
    const res = await this.runCloud(() => this.cloudApi().registerDevice(ws.id, name.trim(), kind));
    if (!res) return;
    await this.syncCloudWorkspace();
    this.notify(`Device "${res.device.name}" registered on the server.`);
  }

  revokeDeviceById(id: string): Promise<void> | void {
    const ws = this.state.workspace;
    if (!ws) return;
    if (this.state.cloud.mode === 'cloud') {
      if (!this.can('manage-team')) {
        this.notify('Your role does not allow revoking devices.', 'warn');
        return;
      }
      return this.revokeDeviceCloud(ws, id);
    }
    this.persistLocalWorkspace(revokeDevice(ws, id));
    this.notify('Device revoked. It will not reconnect to this workspace.');
  }

  private async revokeDeviceCloud(ws: Workspace, id: string): Promise<void> {
    if (!this.ensureApiUrl()) return;
    const res = await this.runCloud(() => this.cloudApi().revokeDevice(ws.id, id));
    if (!res) return;
    await this.syncCloudWorkspace();
    this.notify('Device revoked on the server.');
  }

  addEvent(partial: Partial<EventConfig> & { name: string; date: string; time: string }): Promise<EventConfig | null> | EventConfig {
    if (this.state.cloud.mode === 'cloud') {
      const ws = this.state.workspace;
      if (!ws) return Promise.resolve(null);
      if (!this.can('manage-events')) {
        this.notify('Your role does not allow scheduling events.', 'warn');
        return Promise.resolve(null);
      }
      return this.addEventCloud(ws, partial);
    }
    const ev = createEvent({ ...partial, studio: this.state.workspace?.name ?? '' });
    this.persistLocalWorkspace(this.state.workspace, [...this.state.events, ev]);
    this.notify(`Event "${ev.name}" scheduled.`);
    return ev;
  }

  private async addEventCloud(ws: Workspace, partial: Partial<EventConfig> & { name: string; date: string; time: string }): Promise<EventConfig | null> {
    if (!this.ensureApiUrl()) return null;
    const ev = createEvent({ ...partial, studio: ws.name });
    const res = await this.runCloud(() => this.cloudApi().putEvent(ws.id, 'new', ev));
    if (!res) return null;
    const saved: EventConfig = { ...ev, ...res.event, id: res.event.id ?? ev.id };
    await this.syncCloudWorkspace();
    this.setState((s) => ({ events: s.events.some((e) => e.id === saved.id) ? s.events : [...s.events, saved] }));
    this.notify(`Event "${ev.name}" saved to the workspace.`);
    return saved;
  }

  updateEvent(id: string, patch: Partial<EventConfig>): Promise<void> | void {
    if (this.state.cloud.mode === 'cloud') {
      const ws = this.state.workspace;
      if (!ws) return;
      if (!this.can('manage-events')) {
        this.notify('Your role does not allow changing events.', 'warn');
        return;
      }
      return this.updateEventCloud(ws, id, patch);
    }
    this.persistLocalWorkspace(this.state.workspace, this.state.events.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  }

  private async updateEventCloud(ws: Workspace, id: string, patch: Partial<EventConfig>): Promise<void> {
    const current = this.state.events.find((e) => e.id === id);
    if (!current) return;
    if (!this.ensureApiUrl()) return;
    const next: EventConfig = { ...current, ...patch, id };
    const res = await this.runCloud(() => this.cloudApi().putEvent(ws.id, id, next));
    if (!res) return;
    await this.syncCloudWorkspace();
    this.setState((s) => ({ events: s.events.map((e) => (e.id === id ? { ...e, ...patch } : e)) }));
  }

  deleteEvent(id: string): Promise<void> | void {
    if (this.state.cloud.mode === 'cloud') {
      const ws = this.state.workspace;
      if (!ws) return;
      if (!this.can('manage-events')) {
        this.notify('Your role does not allow deleting events.', 'warn');
        return;
      }
      return this.deleteEventCloud(ws, id);
    }
    this.persistLocalWorkspace(this.state.workspace, this.state.events.filter((e) => e.id !== id));
  }

  private async deleteEventCloud(ws: Workspace, id: string): Promise<void> {
    if (!this.ensureApiUrl()) return;
    const res = await this.runCloud(() => this.cloudApi().deleteEvent(ws.id, id));
    if (!res) return;
    await this.syncCloudWorkspace();
    this.setState((s) => ({ events: s.events.filter((e) => e.id !== id) }));
    this.notify('Event deleted.');
  }

  /** Apply an event's saved settings to the local session. Never starts cameras or microphones by itself. */
  publishEventScenes(id: string): void {
    void this.updateEvent(id, { sharedScenes: snapshotTextScenes(this.state.scenes) });
  }

  importEventScenes(id: string): void {
    const shared = readSharedScenes(this.state.events.find((event) => event.id === id)?.sharedScenes);
    if (!shared?.length) return;
    const scenes = importSharedScenes(this.state.scenes, shared, id);
    this.setState({ scenes });
    this.notify(`Synced ${shared.length} shared text scene layouts. Local media was retained.`);
  }

  applyEvent(id: string): void {
    const ev = this.state.events.find((e) => e.id === id);
    if (!ev) return;
    const scene = this.state.scenes.find((s) => ev.scenes.includes(s.id));
    const preview = scene?.id ?? this.state.scenes[0]?.id ?? this.state.previewSceneId;
    this.engineer.setMode(ev.aiMode);
    this.saveSettings();
    this.setCaption({
      language: ev.captionLanguage ?? this.state.captions.language,
      mode: ev.captionMode ?? this.state.captions.mode,
    });
    this.saveCaptions();
    this.setState((s) => ({ selectedAudioDevice: ev.audioDevice || s.selectedAudioDevice, previewSceneId: preview }));
    this.saveSettings();
    const memberCount = this.state.workspace?.members.length ?? 0;
    this.notify(`Event "${ev.name}" loaded: AI mode, caption language and mode, preview scene and audio device are set. Microphones, cameras and streaming are never started automatically. Notification would go to ${memberCount} member${memberCount === 1 ? '' : 's'} at the scheduled time.`, 'info');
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
