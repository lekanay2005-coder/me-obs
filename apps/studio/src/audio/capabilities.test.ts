import { describe, expect, it, vi } from 'vitest';
import { defaultChannelRoutes, validChannelRoute, watchInputEnded } from './capabilities';
import { AudioEngine } from './engine';

describe('capture channel routing', () => {
  it('maps all 18 XR18 channels in order without assuming that count for other devices', () => {
    expect(defaultChannelRoutes(18)).toEqual(Array.from({ length: 18 }, (_, i) => i));
    expect(defaultChannelRoutes(1)).toEqual([0]);
    expect(defaultChannelRoutes(0)).toEqual([]);
  });

  it('rejects invalid counts and routes', () => {
    for (const count of [-1, 1.5, 33, NaN]) expect(() => defaultChannelRoutes(count)).toThrow(RangeError);
    for (const channel of [-1, 18, 0.5, NaN]) expect(validChannelRoute(channel, 18)).toBe(false);
    expect(validChannelRoute(17, 18)).toBe(true);
  });

  it('detaches the ended listener on shutdown', () => {
    const track = new EventTarget();
    const listener = vi.fn();
    const detach = watchInputEnded(track, listener);
    track.dispatchEvent(new Event('ended'));
    expect(listener).toHaveBeenCalledTimes(1);
    detach();
    track.dispatchEvent(new Event('ended'));
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('reconnects only valid strip routes', () => {
    const engine = new AudioEngine();
    const splitter = { disconnect: vi.fn(), connect: vi.fn() };
    const input = {};
    const strip = { sourceChannel: 0, nodes: { input } };
    Object.assign(engine, { splitter, strips: [strip], channelCount: 18 });
    expect(engine.setChannelRoute(0, 17)).toBe(true);
    expect(splitter.disconnect).toHaveBeenCalledWith(input, 0);
    expect(splitter.connect).toHaveBeenCalledWith(input, 17);
    expect(strip.sourceChannel).toBe(17);
    expect(engine.setChannelRoute(0, 18)).toBe(false);
    expect(engine.setChannelRoute(1, 0)).toBe(false);
    expect(splitter.connect).toHaveBeenCalledTimes(1);
  });
});
