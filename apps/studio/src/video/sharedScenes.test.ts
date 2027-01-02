import { describe, expect, it } from 'vitest';
import { createSource, createTextSource, type Scene } from './scenes';
import { importSharedScenes, readSharedScenes, snapshotTextScenes } from './sharedScenes';

const scenes: Scene[] = [{ id: 's1', name: 'Opening', sources: [
  createTextSource('t1', 'Title', 'Welcome'), createSource('camera', 'Camera', { deviceId: 'local-camera' }),
] }];

describe('shared scene layouts', () => {
  it('publishes text layers without local device selections', () => {
    const snapshot = snapshotTextScenes(scenes);
    expect(snapshot[0].sources).toHaveLength(1);
    expect(JSON.stringify(snapshot)).not.toContain('local-camera');
    expect(readSharedScenes(snapshot)).toEqual(snapshot);
    expect(readSharedScenes([null, {}, { id: 'x', name: 'x', sources: [null] }])).toHaveLength(1);
  });

  it('refreshes shared text without duplicating scenes or removing local media', () => {
    const snapshot = snapshotTextScenes(scenes);
    const imported = importSharedScenes([], snapshot, 'event1');
    imported[0].sources.push(createSource('camera', 'Local camera'));
    snapshot[0].sources[0].text!.text = 'Updated';
    const refreshed = importSharedScenes(imported, snapshot, 'event1');
    expect(refreshed).toHaveLength(1);
    expect(refreshed[0].sources.some((source) => source.type === 'camera')).toBe(true);
    expect(refreshed[0].sources.find((source) => source.type === 'text')?.text?.text).toBe('Updated');
  });
});
