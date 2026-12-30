// Scene and source model with pure editing operations (OBS-style production model).

import { uid } from '../lib/id';

export type SourceType = 'camera' | 'screen' | 'image' | 'video' | 'text' | 'browser';

export interface TextProps {
  text: string;
  /** Font size in pixels relative to a 1080p frame. */
  fontSize: number;
  color: string;
  background: string;
  align: 'left' | 'center' | 'right';
  bold: boolean;
}

export interface Source {
  id: string;
  name: string;
  type: SourceType;
  visible: boolean;
  /** Normalized rectangle (0..1) inside the program frame. */
  x: number;
  y: number;
  w: number;
  h: number;
  opacity: number;
  fit: 'cover' | 'contain';
  /** Camera: preferred device id ('' = default camera). */
  deviceId?: string;
  /** Browser source URL. */
  url?: string;
  /** Text overlay settings. */
  text?: TextProps;
}

export interface Scene {
  id: string;
  name: string;
  sources: Source[];
}

export type TransitionType = 'cut' | 'fade';

function textProps(text: string, over: Partial<TextProps> = {}): TextProps {
  return {
    text,
    fontSize: 64,
    color: '#ffffff',
    background: 'rgba(8, 12, 20, 0.62)',
    align: 'center',
    bold: true,
    ...over,
  };
}

export function createTextSource(id: string, name: string, text: string, over: Partial<Source> = {}): Source {
  return {
    id,
    name,
    type: 'text',
    visible: true,
    x: 0.1,
    y: 0.76,
    w: 0.8,
    h: 0.16,
    opacity: 1,
    fit: 'contain',
    text: textProps(text),
    ...over,
  };
}

export function createSource(type: SourceType, name: string, over: Partial<Source> = {}): Source {
  const base: Source = {
    id: uid('src'),
    name,
    type,
    visible: true,
    x: 0.04,
    y: 0.04,
    w: 0.92,
    h: 0.92,
    opacity: 1,
    fit: 'cover',
  };
  if (type === 'text') {
    const s = { ...base, ...over, text: over.text ?? textProps(name) };
    return s;
  }
  return { ...base, ...over };
}

export function createScene(name: string, id?: string): Scene {
  return { id: id ?? uid('scene'), name, sources: [] };
}

/** Default scene set for a typical church or event production. Text only: no camera starts without consent. */
export function defaultScenes(): Scene[] {
  return [
    { ...createScene('Opening'), sources: [createTextSource('src_welcome', 'Welcome', 'Welcome', { y: 0.4, h: 0.2, text: textProps('Welcome', { fontSize: 96 }) })] },
    { ...createScene('Worship'), sources: [createTextSource('src_worship', 'Worship title', 'Worship', { y: 0.82, h: 0.12, text: textProps('Worship', { fontSize: 48, background: 'rgba(8, 12, 20, 0.45)' }) })] },
    { ...createScene('Sermon'), sources: [createTextSource('src_sermon', 'Speaker lower third', 'Sermon', { y: 0.82, h: 0.12, text: textProps('Sermon', { fontSize: 48, align: 'left', background: 'rgba(8, 12, 20, 0.65)' }) })] },
    { ...createScene('Announcement'), sources: [createTextSource('src_announce', 'Announcement', 'Announcements', { y: 0.4, h: 0.2, text: textProps('Announcements', { fontSize: 84 }) })] },
    { ...createScene('Closing'), sources: [createTextSource('src_closing', 'Thank you', 'Thank you', { y: 0.4, h: 0.2, text: textProps('Thank you', { fontSize: 96 }) })] },
  ];
}

export function addScene(scenes: Scene[], name: string): { scenes: Scene[]; scene: Scene } {
  const trimmed = name.trim() || 'Scene';
  const scene = createScene(trimmed);
  return { scenes: [...scenes, scene], scene };
}

export function renameScene(scenes: Scene[], sceneId: string, name: string): Scene[] {
  const trimmed = name.trim();
  if (!trimmed) return scenes;
  return scenes.map((s) => (s.id === sceneId ? { ...s, name: trimmed } : s));
}

export function duplicateScene(scenes: Scene[], sceneId: string): { scenes: Scene[]; scene: Scene | null } {
  const index = scenes.findIndex((s) => s.id === sceneId);
  if (index < 0) return { scenes, scene: null };
  const original = scenes[index];
  const copy: Scene = {
    id: uid('scene'),
    name: `${original.name} copy`,
    sources: original.sources.map((src) => ({
      ...src,
      id: uid('src'),
      text: src.text ? { ...src.text } : undefined,
    })),
  };
  const next = [...scenes];
  next.splice(index + 1, 0, copy);
  return { scenes: next, scene: copy };
}

/** Delete a scene. The last remaining scene cannot be deleted. */
export function deleteScene(scenes: Scene[], sceneId: string): { scenes: Scene[]; removedSourceIds: string[] } {
  if (scenes.length <= 1) return { scenes, removedSourceIds: [] };
  const target = scenes.find((s) => s.id === sceneId);
  if (!target) return { scenes, removedSourceIds: [] };
  return {
    scenes: scenes.filter((s) => s.id !== sceneId),
    removedSourceIds: target.sources.map((src) => src.id),
  };
}

export function addSource(scene: Scene, source: Source): Scene {
  return { ...scene, sources: [...scene.sources, source] };
}

export function updateSource(scene: Scene, sourceId: string, patch: Partial<Source>): Scene {
  return {
    ...scene,
    sources: scene.sources.map((src) => (src.id === sourceId ? { ...src, ...patch, text: patch.text ? { ...src.text, ...patch.text } : src.text } : src)),
  };
}

export function removeSource(scene: Scene, sourceId: string): Scene {
  return { ...scene, sources: scene.sources.filter((src) => src.id !== sourceId) };
}

/** Move a source one step up (-1) or down (+1) in the draw order (later = on top). */
export function moveSource(scene: Scene, sourceId: string, direction: -1 | 1): Scene {
  const idx = scene.sources.findIndex((s) => s.id === sourceId);
  const target = idx + direction;
  if (idx < 0 || target < 0 || target >= scene.sources.length) return scene;
  const sources = [...scene.sources];
  [sources[idx], sources[target]] = [sources[target], sources[idx]];
  return { ...scene, sources };
}

/** Clamp a source rectangle to sane bounds. */
export function normalizeRect(x: number, y: number, w: number, h: number): { x: number; y: number; w: number; h: number } {
  const cw = Math.min(1, Math.max(0.02, w));
  const ch = Math.min(1, Math.max(0.02, h));
  return {
    x: Math.min(1 - cw, Math.max(0, x)),
    y: Math.min(1 - ch, Math.max(0, y)),
    w: cw,
    h: ch,
  };
}
