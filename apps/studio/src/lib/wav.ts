// 16-bit PCM WAV encoder for podcast exports and offline renders.

export interface WavResult {
  bytes: Uint8Array;
  sampleRate: number;
  channels: number;
  frames: number;
  durationSec: number;
}

/** Encode interleaved 16-bit PCM. Input channels are Float32 arrays in [-1, 1]. */
export function encodeWavBytes(channels: Float32Array[], sampleRate: number): WavResult {
  const numChannels = Math.max(1, channels.length);
  const frames = channels[0]?.length ?? 0;
  const dataBytes = frames * numChannels * 2;
  const buffer = new ArrayBuffer(44 + dataBytes);
  const view = new DataView(buffer);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataBytes, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // format = PCM
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * numChannels * 2, true); // byte rate
  view.setUint16(32, numChannels * 2, true); // block align
  view.setUint16(34, 16, true); // bits per sample
  writeStr(36, 'data');
  view.setUint32(40, dataBytes, true);

  let offset = 44;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < numChannels; c++) {
      const ch = channels[c];
      let s = ch ? ch[i] : 0;
      if (!Number.isFinite(s)) s = 0;
      s = Math.max(-1, Math.min(1, s));
      view.setInt16(offset, s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff), true);
      offset += 2;
    }
  }
  return {
    bytes: new Uint8Array(buffer),
    sampleRate,
    channels: numChannels,
    frames,
    durationSec: sampleRate > 0 ? frames / sampleRate : 0,
  };
}

export function encodeWavBlob(channels: Float32Array[], sampleRate: number): Blob {
  const { bytes } = encodeWavBytes(channels, sampleRate);
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'audio/wav' });
}
