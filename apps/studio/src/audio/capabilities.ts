/** Capture capabilities reported by an engine after opening a source. */
export interface AudioCapabilities {
  backend: 'browser' | 'native';
  inputChannels: number;
  sampleRate: number;
  /** Browser settings may omit the channel count. */
  channelCountSource: 'reported' | 'assumed' | 'generated' | 'enumerated';
}

/** Backend-independent capture lifecycle used by the studio. */
export interface CaptureEngine<Input, Settings> {
  readonly capabilities: AudioCapabilities | null;
  open(input: Input, settings: Settings): Promise<void>;
  close(): Promise<void>;
  onInputEnded(listener: () => void): () => void;
}

/** Map each mixer strip to a zero-based capture channel. Duplicate routes are allowed. */
export function defaultChannelRoutes(count: number): number[] {
  if (!Number.isInteger(count) || count < 0 || count > 32) throw new RangeError('Invalid channel count');
  return Array.from({ length: count }, (_, index) => index);
}

export function validChannelRoute(channel: number, inputChannels: number): boolean {
  return Number.isInteger(channel) && channel >= 0 && channel < inputChannels;
}

/** Subscribe to unexpected input termination. Intentional shutdown removes the listener first. */
export function watchInputEnded(track: EventTarget, listener: () => void): () => void {
  track.addEventListener('ended', listener);
  return () => track.removeEventListener('ended', listener);
}
