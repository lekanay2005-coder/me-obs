// Studio state shape shared by the service and the React UI.

import type { StripView } from '../audio/engine';
import type { BandName, ParamView } from '../audio/types';
import type { EngineerSnapshot } from '../ai/engineer';
import type { DeviceInfo, HardwareInfo } from '../lib/hardware';
import type { ProfileId } from '../profiles';
import type { ProgramState } from '../video/compositor';
import type { Scene } from '../video/scenes';
import type { RecordingMeta } from '../recording/manager';
import type { DestinationState } from '../streaming/state';
import type { EpisodeMetaView, Marker } from '../podcast/podcast';
import type { EventConfig, Workspace } from '../workspace/logic';

export type TabId = 'produce' | 'audio' | 'ai' | 'stream' | 'record' | 'podcast' | 'team';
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
  workspace: Workspace | null;
  events: EventConfig[];
  storage: { usage: number; quota: number };
  notices: Notice[];
  programSize: { width: number; height: number; fps: number };
}

export type { ParamView };
