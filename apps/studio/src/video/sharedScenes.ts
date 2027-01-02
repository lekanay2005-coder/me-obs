import { createTextSource, type Scene } from './scenes';

/** Copy portable text layers only. Device selections and local media stay on their device. */
export function snapshotTextScenes(scenes: Scene[]): Scene[] {
  return scenes.slice(0, 50).map((scene) => ({
    id: scene.id, name: scene.name,
    sources: scene.sources.filter((source) => source.type === 'text' && source.text).slice(0, 50).map((source) =>
      createTextSource(source.id, source.name, source.text!.text, {
        x: source.x, y: source.y, w: source.w, h: source.h, opacity: source.opacity,
        visible: source.visible, fit: source.fit, text: { ...source.text! },
      })),
  }));
}

/** Read portable layouts from workspace data or local storage. */
export function readSharedScenes(value: unknown): Scene[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 50).flatMap((item: unknown) => {
    if (!item || typeof item !== 'object') return [];
    const scene = item as Partial<Scene>;
    if (typeof scene.id !== 'string' || typeof scene.name !== 'string' || !Array.isArray(scene.sources)) return [];
    const sources = scene.sources.slice(0, 50).flatMap((source) => {
      if (!source || source.type !== 'text' || typeof source.id !== 'string' || typeof source.name !== 'string' ||
        !source.text || typeof source.text.text !== 'string') return [];
      const unit = (n: number, fallback: number) => Number.isFinite(n) ? Math.min(1, Math.max(0, n)) : fallback;
      return [createTextSource(source.id, source.name, source.text.text, {
        x: unit(source.x, 0), y: unit(source.y, 0), w: unit(source.w, 1), h: unit(source.h, 1),
        opacity: unit(source.opacity, 1), visible: source.visible !== false,
        text: { text: source.text.text, fontSize: Number.isFinite(source.text.fontSize) ? Math.max(12, Math.min(300, source.text.fontSize)) : 64,
          color: typeof source.text.color === 'string' ? source.text.color : '#ffffff',
          background: typeof source.text.background === 'string' ? source.text.background : 'transparent',
          align: source.text.align === 'left' || source.text.align === 'right' ? source.text.align : 'center', bold: source.text.bold !== false },
      })];
    });
    return [{ id: scene.id, name: scene.name, sources }];
  });
}

/** Import or refresh shared text layers, retaining locally attached media. */
export function importSharedScenes(existing: Scene[], shared: Scene[], eventId: string): Scene[] {
  const incoming = snapshotTextScenes(shared).map((scene) => ({
    ...scene, id: `shared_${eventId}_${scene.id}`,
    sources: scene.sources.map((source) => ({ ...source, id: `shared_${eventId}_${source.id}` })),
  }));
  const byId = new Map(incoming.map((scene) => [scene.id, scene]));
  const updated = existing.map((scene) => {
    const replacement = byId.get(scene.id);
    if (!replacement) return scene;
    byId.delete(scene.id);
    return { ...replacement, sources: [...scene.sources.filter((source) => source.type !== 'text'), ...replacement.sources] };
  });
  return [...updated, ...byId.values()];
}
