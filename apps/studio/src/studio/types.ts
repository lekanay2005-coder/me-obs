// Studio state shape shared by the service and the React UI.

import type { CaptionLanguageId, CaptionMode, CaptionSegment, CaptionStyle } from '@lumacast/captions';
import type { SearchHit, ScripturePassage } from '@lumacast/bible';
import type { StripView } from '../audio/engine';
import type { BandName, ParamView } from '../audio/types';
import type { EngineerSnapshot } from '../ai/engineer';
import type { DeviceInfo, HardwareInfo } from '../lib/hardware';
import type { ProfileId } from '../profiles';
import type { ProgramState } from '../video/compositor';
import type { Scene } from '../video/scenes';
import type { LiveScripture, ScriptureStyle, ScriptureTemplate } from '../video/overlays';
import type { RecordingMeta } from '../recording/manager';
import type { DestinationState } from '../streaming/state';
import type { EpisodeMetaView, Marker } from '../podcast/podcast';
import type { EventConfig, Role, Workspace } from '../workspace/logic';
import type { TranslationEntry } from '../bible/library';
import type { CaptionSourceId } from '../captions/speech';

export type TabId = 'produce' | 'audio' | 'ai' | 'stream' | 'record' | 'podcast' | 'team' | 'captions' | 'bible';
export type AudioMode = 'live' | 'test';
export type RecKey = 'master' | 'raw' | 'channels' | 'video' | 'podcast';

export interface RecorderStatus {
  active: boolean;
  startedAtMs: number | null;
  bytes: number;
  error: string | null;
}

export type RecorderMap = Record<RecKey, RecorderStatus>;

export interface FrameSummary {
  rmsDb: number;
  peakDb: number;
  noiseFloorDb: number;
  clip: number;
  centroid: number;
  bands: Record<BandName, number>;
  timeMs: number;
}

export interface Notice {
  id: number;
  text: string;
  tone: 'info' | 'warn' | 'error';
}

export interface AudioState {
  status: 'idle' | 'starting' | 'running' | 'error';
  mode: AudioMode | null;
  error: string | null;
  channels: number;
  sampleRate: number;
  masterVolumeDb: number;
  monitoring: boolean;
  podcastGainDb: number;
}

export interface PodcastState {
  active: boolean;
  startedAtMs: number | null;
  markers: Marker[];
  episodes: EpisodeMetaView[];
  processing: boolean;
  error: string | null;
}

export interface CaptionState {
  /** Show captions on the program output (and in recordings made from it). */
  enabled: boolean;
  /** Also show captions on the preview canvas. */
  showInPreview: boolean;
  language: CaptionLanguageId;
  mode: CaptionMode;
  style: CaptionStyle;
  source: CaptionSourceId;
  httpUrl: string;
  /** True when a bearer token is held in memory for the HTTP recognizer. The token is never stored. */
  httpHasToken: boolean;
  listening: boolean;
  status: string | null;
  /** Last limitation or error message from the recognizer. */
  limitation: string | null;
  segments: CaptionSegment[];
  /** performance.now() at the start of the caption session; used for caption timing. */
  sessionStartMs: number | null;
  browserSupported: boolean;
  error: string | null;
}

export interface SavedScripture {
  id: string;
  reference: string;
  translationId: string;
  translationName: string;
  /** Verse text with verse numbers, ready to show or read. */
  text: string;
  addedAt: number;
}

export interface ScriptureState {
  translations: TranslationEntry[];
  importedCount: number;
  translationId: string;
  /** Second translation for comparison display, or '' for none. */
  compareId: string;
  query: string;
  bookId: string;
  chapter: number;
  /** Verse numbers selected in the current chapter (empty = whole chapter). */
  selected: number[];
  passage: ScripturePassage | null;
  comparePassage: ScripturePassage | null;
  /** Passage shown on the preview canvas, waiting for "Take live". */
  preview: LiveScripture | null;
  /** Passage shown on the program canvas and in recordings. */
  live: LiveScripture | null;
  template: ScriptureTemplate;
  style: ScriptureStyle;
  favorites: SavedScripture[];
  recent: string[];
  eventList: SavedScripture[];
  /** Keyword search results when the query is text, not a reference. */
  hits: SearchHit[];
  loading: boolean;
  error: string | null;
  /** Ids of translations whose full dataset is in memory. */
  loadedIds: string[];
  licenseNote: string | null;
}

export type WorkspaceMode = 'local' | 'cloud';

export interface CloudState {
  /** local = offline workspace on this computer. cloud = signed-in workspace from the API. */
  mode: WorkspaceMode;
  apiUrl: string;
  signedIn: boolean;
  account: { id: string; email: string; name: string } | null;
  /** Workspaces the signed-in account belongs to, as reported by the server. */
  workspaces: { id: string; name: string; isOwner: boolean; roles: Role[] }[];
  workspaceId: string | null;
  /** Invitation code from an invite link (?invite=CODE) waiting to be accepted. */
  pendingInvite: string | null;
  busy: boolean;
  /** Last error from the API. Null when the last request worked. */
  error: string | null;
  syncedAt: number | null;
}

export interface StudioState {
  booted: boolean;
  profileId: ProfileId;
  hardware: HardwareInfo | null;
  devices: { audio: DeviceInfo[]; video: DeviceInfo[] };
  devicesPermission: 'unknown' | 'granted' | 'denied';
  selectedAudioDevice: string;
  audio: AudioState;
  strips: StripView[];
  ai: EngineerSnapshot;
  scenes: Scene[];
  previewSceneId: string;
  program: ProgramState;
  tab: TabId;
  recordings: RecordingMeta[];
  recorders: RecorderMap;
  streams: DestinationState[];
  podcast: PodcastState;
  captions: CaptionState;
  bible: ScriptureState;
  workspace: Workspace | null;
  events: EventConfig[];
  cloud: CloudState;
  storage: { usage: number; quota: number };
  notices: Notice[];
  programSize: { width: number; height: number; fps: number };
}

export type { ParamView };
