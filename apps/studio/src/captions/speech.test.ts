import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpRecognizer } from './speech';

afterEach(() => vi.unstubAllGlobals());

describe('HTTP caption capture lifecycle', () => {
  it('releases microphone tracks if stopped while permission is pending', async () => {
    const stop = vi.fn();
    let grant!: (stream: { getTracks: () => { stop: () => void }[] }) => void;
    const permission = new Promise<{ getTracks: () => { stop: () => void }[] }>((resolve) => { grant = resolve; });
    vi.stubGlobal('navigator', { mediaDevices: { getUserMedia: () => permission } });
    vi.stubGlobal('MediaRecorder', { isTypeSupported: () => true });
    const callbacks = { onEvent: vi.fn(), onStatus: vi.fn(), onError: vi.fn() };
    const rec = new HttpRecognizer({ language: 'yo', mode: 'verbatim', httpUrl: 'http://localhost/inference' }, callbacks);
    const starting = rec.start();
    rec.stop();
    grant({ getTracks: () => [{ stop }] });
    await starting;
    expect(stop).toHaveBeenCalledOnce();
    expect(callbacks.onStatus).not.toHaveBeenCalled();
    expect(callbacks.onError).not.toHaveBeenCalled();
  });
});
