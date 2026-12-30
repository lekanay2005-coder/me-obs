import { useEffect, useRef, useState } from 'react';
import { studio, useStudio } from '../useStudio';
import { drawScene } from '../video/compositor';
import { drawOverlays } from '../video/overlays';
import type { Source } from '../video/scenes';
import { Badge, Empty, Note, Panel, Slider, Toggle } from './ui';

function PreviewCanvas(props: { sceneId: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let raf = 0;
    const draw = () => {
      raf = requestAnimationFrame(draw);
      const c = ref.current;
      if (!c) return;
      const ctx = c.getContext('2d');
      if (!ctx) return;
      const scene = studio.getSnapshot().scenes.find((s) => s.id === props.sceneId);
      drawScene(ctx, c.width, c.height, scene, studio.registry);
      const now = performance.now();
      drawOverlays(ctx, c.width, c.height, studio.getOverlaySpec('preview', now));
    };
    raf = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(raf);
  }, [props.sceneId]);
  return <canvas ref={ref} width={640} height={360} className="preview-canvas" />;
}

/** Persistent program canvas. Kept mounted so recording and streaming always have an output. */
export function ProgramCanvas() {
  const ref = useRef<HTMLCanvasElement>(null);
  const { programSize } = useStudio();
  useEffect(() => {
    studio.attachProgramCanvas(ref.current);
    return () => studio.attachProgramCanvas(null);
  }, []);
  return <canvas ref={ref} width={programSize.width} height={programSize.height} className="program-canvas" />;
}

const TYPE_LABEL: Record<Source['type'], string> = {
  camera: 'Camera',
  screen: 'Screen',
  image: 'Image',
  video: 'Video',
  text: 'Text',
  browser: 'Browser',
};

function SourceProps(props: { sceneId: string; source: Source }) {
  const { sceneId, source } = props;
  const t = source.text;
  const set = (patch: Partial<Source>) => studio.updateSource(sceneId, source.id, patch);
  return (
    <div className="source-props">
      <div className="prop-head">
        <strong>{source.name}</strong>
        <span className="muted">Properties</span>
      </div>
      {source.type === 'text' && t && (
        <>
          <label className="field">
            <span>Text</span>
            <textarea rows={2} value={t.text} onChange={(e) => set({ text: { ...t, text: e.target.value } })} />
          </label>
          <Slider label="Font size" value={t.fontSize} min={20} max={140} step={2} onChange={(v) => set({ text: { ...t, fontSize: v } })} />
          <div className="grid-2">
            <label className="field">
              <span>Text colour</span>
              <input type="color" value={t.color} onChange={(e) => set({ text: { ...t, color: e.target.value } })} />
            </label>
            <label className="field">
              <span>Align</span>
              <select value={t.align} onChange={(e) => set({ text: { ...t, align: e.target.value as 'left' | 'center' | 'right' } })}>
                <option value="left">Left</option>
                <option value="center">Center</option>
                <option value="right">Right</option>
              </select>
            </label>
          </div>
          <Toggle label="Bold" checked={t.bold} onChange={(v) => set({ text: { ...t, bold: v } })} />
        </>
      )}
      {source.type === 'browser' && (
        <>
          <label className="field">
            <span>URL</span>
            <input type="url" value={source.url ?? ''} placeholder="https://example.com/overlay" onChange={(e) => set({ url: e.target.value })} />
          </label>
          <Note tone="warn">Browser sources are not drawn into the program video in this build. Most sites also block embedding.</Note>
        </>
      )}
      {(source.type === 'camera' || source.type === 'screen' || source.type === 'image' || source.type === 'video') && (
        <label className="field">
          <span>Fit</span>
          <select value={source.fit} onChange={(e) => set({ fit: e.target.value as 'cover' | 'contain' })}>
            <option value="cover">Fill frame (crop edges)</option>
            <option value="contain">Fit inside frame</option>
          </select>
        </label>
      )}
      <div className="grid-2">
        <Slider compact label="X" value={source.x} min={0} max={1} step={0.01} onChange={(v) => set({ x: v })} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider compact label="Y" value={source.y} min={0} max={1} step={0.01} onChange={(v) => set({ y: v })} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider compact label="Width" value={source.w} min={0.02} max={1} step={0.01} onChange={(v) => set({ w: v })} format={(v) => `${Math.round(v * 100)}%`} />
        <Slider compact label="Height" value={source.h} min={0.02} max={1} step={0.01} onChange={(v) => set({ h: v })} format={(v) => `${Math.round(v * 100)}%`} />
      </div>
      <Slider compact label="Opacity" value={source.opacity} min={0} max={1} step={0.01} onChange={(v) => set({ opacity: v })} format={(v) => `${Math.round(v * 100)}%`} />
    </div>
  );
}

export function ProduceView() {
  const s = useStudio();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [newScene, setNewScene] = useState('');
  const [selectedSourceId, setSelectedSourceId] = useState<string | null>(null);
  const [cameraDevice, setCameraDevice] = useState('');
  const [browserUrl, setBrowserUrl] = useState('');
  const [transition, setTransition] = useState<'cut' | 'fade'>('fade');
  const imageInput = useRef<HTMLInputElement>(null);
  const videoInput = useRef<HTMLInputElement>(null);

  const preview = s.scenes.find((sc) => sc.id === s.previewSceneId) ?? s.scenes[0];
  const program = s.scenes.find((sc) => sc.id === s.program.sceneId) ?? s.scenes[0];
  const selected = preview?.sources.find((src) => src.id === selectedSourceId) ?? null;
  const anyRec = Object.values(s.recorders).some((r) => r.active);
  const liveCount = s.streams.filter((d) => d.status === 'live').length;
  const onAir = anyRec || liveCount > 0;

  const startEdit = (id: string, name: string) => {
    setEditingId(id);
    setEditName(name);
  };
  const commitEdit = () => {
    if (editingId && editName.trim()) studio.renameScene(editingId, editName);
    setEditingId(null);
  };

  const addScene = () => {
    if (!newScene.trim()) return;
    studio.addScene(newScene);
    setNewScene('');
  };

  return (
    <div className="produce">
      <div className="produce-left">
        <Panel
          title="Scenes"
          right={<Badge tone="muted">{s.scenes.length}</Badge>}
        >
          <div className="scene-list">
            {s.scenes.map((sc) => {
              const isProgram = sc.id === program?.id;
              const isPreview = sc.id === preview?.id;
              return (
                <div key={sc.id} className={`row-item ${isPreview ? 'selected' : ''}`}>
                  {editingId === sc.id ? (
                    <input
                      className="inline-input"
                      autoFocus
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      onBlur={commitEdit}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') commitEdit();
                        if (e.key === 'Escape') setEditingId(null);
                      }}
                    />
                  ) : (
                    <button className="row-name" onClick={() => studio.setPreviewScene(sc.id)} title="Show this scene in the preview">
                      {sc.name}
                    </button>
                  )}
                  <div className="row-tags">
                    {isProgram && <Badge tone={onAir ? 'live' : 'info'}>{onAir ? 'ON AIR' : 'PGM'}</Badge>}
                    <span className="muted small">{sc.sources.length} src</span>
                  </div>
                  <div className="row-actions">
                    <button title="Rename scene" onClick={() => startEdit(sc.id, sc.name)}>✎</button>
                    <button title="Duplicate scene" onClick={() => studio.duplicateScene(sc.id)}>⧉</button>
                    <button title="Delete scene" onClick={() => studio.deleteScene(sc.id)} disabled={s.scenes.length <= 1}>✕</button>
                  </div>
                </div>
              );
            })}
          </div>
          <div className="inline-add">
            <input
              placeholder="New scene name"
              value={newScene}
              onChange={(e) => setNewScene(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') addScene();
              }}
            />
            <button className="btn" onClick={addScene}>Add scene</button>
          </div>
        </Panel>

        <Panel title={`Sources: ${preview?.name ?? '-'}`}>
          {!preview || preview.sources.length === 0 ? (
            <Empty>No sources in this scene. Add a camera, text overlay, image, video or screen capture below.</Empty>
          ) : (
            <div className="source-list">
              {preview.sources.map((src, i) => (
                <div key={src.id} className={`row-item ${selectedSourceId === src.id ? 'selected' : ''}`}>
                  <input
                    type="checkbox"
                    checked={src.visible}
                    title="Visible in the scene"
                    onChange={(e) => studio.updateSource(preview.id, src.id, { visible: e.target.checked })}
                  />
                  <button className="row-name" onClick={() => setSelectedSourceId(src.id)}>
                    {src.name}
                  </button>
                  <Badge tone="muted">{TYPE_LABEL[src.type]}</Badge>
                  <div className="row-actions">
                    <button title="Move down" disabled={i === 0} onClick={() => studio.moveSource(preview.id, src.id, -1)}>▲</button>
                    <button title="Move up" disabled={i === preview.sources.length - 1} onClick={() => studio.moveSource(preview.id, src.id, 1)}>▼</button>
                    <button title="Remove source" onClick={() => { studio.removeSource(preview.id, src.id); if (selectedSourceId === src.id) setSelectedSourceId(null); }}>✕</button>
                  </div>
                </div>
              ))}
            </div>
          )}
          <div className="add-source-grid">
            <div className="inline-add">
              <select value={cameraDevice} onChange={(e) => setCameraDevice(e.target.value)}>
                <option value="">Default camera</option>
                {s.devices.video.map((d, i) => (
                  <option key={d.deviceId || i} value={d.deviceId}>{d.label}</option>
                ))}
              </select>
              <button className="btn" onClick={() => void studio.addCameraSource(preview.id, cameraDevice || undefined)}>+ Camera</button>
            </div>
            <div className="inline-add">
              <button className="btn" onClick={() => void studio.addScreenSource(preview.id)}>+ Screen capture</button>
              <button className="btn" onClick={() => studio.addTextSource(preview.id)}>+ Text overlay</button>
            </div>
            <div className="inline-add">
              <button className="btn" onClick={() => imageInput.current?.click()}>+ Image</button>
              <button className="btn" onClick={() => videoInput.current?.click()}>+ Video file</button>
              <input
                ref={imageInput}
                type="file"
                accept="image/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) studio.addImageSource(preview.id, f);
                  e.target.value = '';
                }}
              />
              <input
                ref={videoInput}
                type="file"
                accept="video/*"
                hidden
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) studio.addVideoSource(preview.id, f);
                  e.target.value = '';
                }}
              />
            </div>
            <div className="inline-add">
              <input placeholder="Browser source URL (preview only)" value={browserUrl} onChange={(e) => setBrowserUrl(e.target.value)} />
              <button
                className="btn"
                onClick={() => {
                  studio.addBrowserSource(preview.id, browserUrl);
                  setBrowserUrl('');
                }}
              >
                + Browser
              </button>
            </div>
          </div>
          {selected && <SourceProps sceneId={preview.id} source={selected} />}
        </Panel>
      </div>

      <div className="produce-center">
        <div className="monitor">
          <div className="monitor-head">
            <span className="monitor-label">Preview</span>
            <span className="muted">{preview?.name}</span>
          </div>
          {preview && <PreviewCanvas sceneId={preview.id} />}
        </div>

        <div className="take-bar">
          <label className="field-inline">
            <span>Transition</span>
            <select value={transition} onChange={(e) => setTransition(e.target.value as 'cut' | 'fade')}>
              <option value="fade">Fade (1 s)</option>
              <option value="cut">Cut</option>
            </select>
          </label>
          <button className="btn btn-primary" disabled={!preview || preview.id === program?.id} onClick={() => preview && studio.takeScene(preview.id, transition)}>
            Take preview to program
          </button>
          <button className="btn" onClick={() => preview && studio.setPreviewScene(program?.id ?? preview.id)} disabled={!program}>
            Preview = Program
          </button>
        </div>

        <div className={`monitor ${onAir ? 'monitor-onair' : ''}`}>
          <div className="monitor-head">
            <span className="monitor-label">Program</span>
            <span className="muted">{program?.name}</span>
            {onAir ? <Badge tone="live">ON AIR</Badge> : <Badge tone="muted">OFF AIR</Badge>}
          </div>
          <div className="program-wrap">
            <ProgramCanvas />
          </div>
          <div className="muted small">
            {s.programSize.width}×{s.programSize.height} at {s.programSize.fps} fps · profile: {s.profileId}
          </div>
        </div>
      </div>
    </div>
  );
}
