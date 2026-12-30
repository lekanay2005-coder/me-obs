// Hardware-adaptive performance profiles.

export type ProfileId = 'lite' | 'standard' | 'pro';

export interface Profile {
  id: ProfileId;
  label: string;
  summary: string;
  /** Target audio sample rate for the AudioContext. */
  sampleRate: number;
  /** How often the AI engineer evaluates the signal. */
  aiIntervalMs: number;
  programWidth: number;
  programHeight: number;
  programFps: number;
  maxCameras: number;
  videoBitrateKbps: number;
  audioBitrateKbps: number;
  /** Whether the UI shows the full per-channel mixer or only a stereo strip pair. */
  maxChannels: number;
  sourceSeparation: boolean;
}

export const PROFILES: Record<ProfileId, Profile> = {
  lite: {
    id: 'lite',
    label: 'Lite',
    summary: 'Stereo capture, local recording, basic meters, light noise gate, 720p preview. For older or low-power computers.',
    sampleRate: 48000,
    aiIntervalMs: 1200,
    programWidth: 1280,
    programHeight: 720,
    programFps: 24,
    maxCameras: 1,
    videoBitrateKbps: 2500,
    audioBitrateKbps: 128,
    maxChannels: 2,
    sourceSeparation: false,
  },
  standard: {
    id: 'standard',
    label: 'Standard',
    summary: 'Stereo or multichannel input, two cameras, full EQ/compression, live streaming, moderate AI.',
    sampleRate: 48000,
    aiIntervalMs: 800,
    programWidth: 1920,
    programHeight: 1080,
    programFps: 30,
    maxCameras: 2,
    videoBitrateKbps: 6000,
    audioBitrateKbps: 160,
    maxChannels: 4,
    sourceSeparation: false,
  },
  pro: {
    id: 'pro',
    label: 'Studio Pro',
    summary: 'Higher frame rate and bitrate, more cameras and channels, faster AI analysis, offline source separation ready.',
    sampleRate: 48000,
    aiIntervalMs: 500,
    programWidth: 1920,
    programHeight: 1080,
    programFps: 60,
    maxCameras: 4,
    videoBitrateKbps: 9000,
    audioBitrateKbps: 192,
    maxChannels: 8,
    sourceSeparation: true,
  },
};

export interface HardwareSummary {
  cores: number;
  memoryGb: number;
}

/** Pick a starting profile from available CPU cores and memory. The user can always override it. */
export function chooseProfile(hw: HardwareSummary): ProfileId {
  const cores = hw.cores || 2;
  const mem = hw.memoryGb || 2;
  if (cores >= 8 && mem >= 8) return 'pro';
  if (cores >= 4 && mem >= 4) return 'standard';
  return 'lite';
}
