// Hardware and media-device discovery (browser environment).

export interface HardwareInfo {
  platform: string;
  browser: string;
  cores: number;
  memoryGb: number;
  gpu: string;
  touch: boolean;
  secureContext: boolean;
}

export interface DeviceInfo {
  deviceId: string;
  groupId: string;
  kind: 'audioinput' | 'videoinput';
  label: string;
  isXR18: boolean;
  isDefault: boolean;
}

/** Detect a Behringer X Air XR18 style USB audio interface from its device label. */
export function isXR18Label(label: string): boolean {
  return /xr\s?-?18|x\s?air|behringer/i.test(label);
}

export function describeMediaError(err: unknown): string {
  const name = (err as { name?: string } | null)?.name ?? '';
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return 'Permission was denied. Allow microphone or camera access in the browser, then try again.';
    case 'NotFoundError':
    case 'OverconstrainedError':
      return 'No device matches the request. Check that the device is connected and selected.';
    case 'NotReadableError':
      return 'The device is busy or could not be opened. Close other apps that use it and try again.';
    case 'AbortError':
      return 'The device could not be started. Try again.';
    default:
      return err instanceof Error ? err.message : String(err);
  }
}

export async function probeHardware(): Promise<HardwareInfo> {
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { platform?: string } };
  let gpu = 'Unknown';
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl') as WebGLRenderingContext | null;
    if (gl) {
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      if (ext) gpu = String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL));
      else gpu = String(gl.getParameter(gl.RENDERER));
      gpu = gpu.replace(/^ANGLE \(/, '').replace(/\)$/, '').slice(0, 80);
    }
  } catch {
    gpu = 'Unknown';
  }
  return {
    platform: nav.userAgentData?.platform || navigator.platform || 'Unknown',
    browser: navigator.userAgent.slice(0, 120),
    cores: navigator.hardwareConcurrency || 2,
    memoryGb: nav.deviceMemory ?? 4,
    gpu,
    touch: 'ontouchstart' in window || navigator.maxTouchPoints > 0,
    secureContext: window.isSecureContext,
  };
}

/**
 * List audio and video input devices. Labels are only available after the user has granted
 * device permission once (browser privacy rule).
 */
export async function listDevices(): Promise<{ audio: DeviceInfo[]; video: DeviceInfo[] }> {
  if (!navigator.mediaDevices?.enumerateDevices) return { audio: [], video: [] };
  const all = await navigator.mediaDevices.enumerateDevices();
  const audio: DeviceInfo[] = [];
  const video: DeviceInfo[] = [];
  for (const d of all) {
    if (d.kind !== 'audioinput' && d.kind !== 'videoinput') continue;
    const info: DeviceInfo = {
      deviceId: d.deviceId,
      groupId: d.groupId,
      kind: d.kind,
      label: d.label || (d.kind === 'audioinput' ? 'Audio input (permission needed for name)' : 'Camera (permission needed for name)'),
      isXR18: d.kind === 'audioinput' && isXR18Label(d.label),
      isDefault: d.deviceId === 'default',
    };
    if (d.kind === 'audioinput') audio.push(info);
    else video.push(info);
  }
  return { audio, video };
}

/** Human readable channel count note for an audio device. */
export function describeAudioDevice(dev: DeviceInfo): string {
  if (dev.isXR18) return 'Behringer XR18 - USB multichannel interface';
  if (dev.deviceId === 'default') return 'System default input';
  return 'Audio input';
}
