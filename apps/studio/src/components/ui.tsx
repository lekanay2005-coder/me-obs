import type { ReactNode } from 'react';

export type BadgeTone = 'ok' | 'warn' | 'err' | 'info' | 'muted' | 'sim' | 'live';

export function Panel(props: { title?: ReactNode; right?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <section className={`panel ${props.className ?? ''}`}>
      {(props.title || props.right) && (
        <header className="panel-head">
          <h2>{props.title}</h2>
          <div className="panel-right">{props.right}</div>
        </header>
      )}
      <div className="panel-body">{props.children}</div>
    </section>
  );
}

export function Badge(props: { tone?: BadgeTone; children: ReactNode }) {
  return <span className={`badge badge-${props.tone ?? 'muted'}`}>{props.children}</span>;
}

export function Slider(props: {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  unit?: string;
  onChange: (v: number) => void;
  disabled?: boolean;
  format?: (v: number) => string;
  compact?: boolean;
}) {
  const { label, value, min, max, step = 1, unit = '', onChange, disabled, format, compact } = props;
  return (
    <label className={`slider ${compact ? 'slider-compact' : ''}`}>
      <span className="slider-label">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        disabled={disabled}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="slider-value">{format ? format(value) : `${value}${unit}`}</span>
    </label>
  );
}

export function Toggle(props: { label: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className={`toggle ${props.disabled ? 'disabled' : ''}`}>
      <input type="checkbox" checked={props.checked} disabled={props.disabled} onChange={(e) => props.onChange(e.target.checked)} />
      <span>{props.label}</span>
    </label>
  );
}

export function Empty(props: { children: ReactNode }) {
  return <p className="empty">{props.children}</p>;
}

export function Note(props: { children: ReactNode; tone?: 'info' | 'warn' }) {
  return <p className={`note note-${props.tone ?? 'info'}`}>{props.children}</p>;
}
