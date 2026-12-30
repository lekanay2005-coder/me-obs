import { useEffect } from 'react';
import { studio, useStudio } from './useStudio';
import { PROFILES, type ProfileId } from './profiles';
import type { Notice, TabId } from './studio/types';
import { Badge } from './components/ui';
import { StereoMeter } from './components/Meter';
import { ProduceView } from './components/ProduceView';
import { AudioView } from './components/AudioView';
import { AiView } from './components/AiView';
import { StreamView } from './components/StreamView';
import { RecordView } from './components/RecordView';
import { PodcastView } from './components/PodcastView';
import { CaptionsView } from './components/CaptionsView';
import { BibleView } from './components/BibleView';
import { TeamView } from './components/TeamView';

const TABS: { id: TabId; label: string }[] = [
  { id: 'produce', label: 'Produce' },
  { id: 'audio', label: 'Audio' },
  { id: 'ai', label: 'AI Engineer' },
  { id: 'stream', label: 'Stream' },
  { id: 'record', label: 'Record' },
  { id: 'podcast', label: 'Podcast' },
  { id: 'captions', label: 'Captions' },
  { id: 'bible', label: 'Bible' },
  { id: 'team', label: 'Team & Events' },
];

function Toast(props: { notice: Notice }) {
  const { notice } = props;
  useEffect(() => {
    const t = setTimeout(() => studio.dismissNotice(notice.id), notice.tone === 'error' ? 9000 : 6000);
    return () => clearTimeout(t);
  }, [notice.id, notice.tone]);
  return (
    <div className={`toast toast-${notice.tone}`} role="status">
      <span>{notice.text}</span>
      <button className="toast-close" onClick={() => studio.dismissNotice(notice.id)} aria-label="Dismiss">✕</button>
    </div>
  );
}

export default function App() {
  const s = useStudio();
  useEffect(() => {
    void studio.boot();
  }, []);

  const engineRunning = s.audio.status === 'running';
  const isTest = s.audio.mode === 'test';
  const anyRec = Object.values(s.recorders).some((r) => r.active);
  const liveStreams = s.streams.filter((d) => d.status === 'live').length;
  const realLive = s.streams.filter((d) => d.status === 'live' && !d.simulated).length;
  const recCount = s.recorders.master.active ? 1 : 0;
  const findings = s.ai.findings.length;

  const tabBadge = (id: TabId) => {
    if (id === 'ai' && findings > 0) return <span className="tab-badge">{findings}</span>;
    if (id === 'stream' && liveStreams > 0) return <span className="tab-badge tab-badge-live">{liveStreams}</span>;
    if (id === 'record' && anyRec && !s.recorders.podcast.active) return <span className="tab-badge tab-badge-live">REC</span>;
    if (id === 'podcast' && s.recorders.podcast.active) return <span className="tab-badge tab-badge-live">REC</span>;
    if (id === 'captions' && s.captions.listening) return <span className="tab-badge tab-badge-live">LIVE</span>;
    if (id === 'bible' && s.bible.live) return <span className="tab-badge tab-badge-live">ON</span>;
    return null;
  };

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <div className="brand-mark" aria-hidden="true" />
          <div>
            <div className="brand-name">LUMACAST STUDIO</div>
            <div className="brand-sub">Live production · AI audio engineer</div>
          </div>
        </div>
        <div className="topbar-center">
          <div className="status-pills">
            {engineRunning ? (
              <Badge tone={isTest ? 'sim' : 'ok'}>{isTest ? 'ENGINE: TEST SIGNAL' : 'ENGINE: LIVE INPUT'}</Badge>
            ) : s.audio.status === 'starting' ? (
              <Badge tone="warn">ENGINE: STARTING</Badge>
            ) : s.audio.status === 'error' ? (
              <Badge tone="err">ENGINE: ERROR</Badge>
            ) : (
              <Badge tone="muted">ENGINE: STOPPED</Badge>
            )}
            {anyRec && <Badge tone="live">RECORDING</Badge>}
            {realLive > 0 && <Badge tone="live">LIVE · {realLive}</Badge>}
            {liveStreams > realLive && <Badge tone="sim">SIMULATED LIVE · {liveStreams - realLive}</Badge>}
            {s.captions.enabled && s.captions.listening && <Badge tone="live">CAPTIONS · {s.captions.language === 'yo' ? 'YORUBA' : 'PIDGIN'}</Badge>}
            {s.bible.live && <Badge tone="live">SCRIPTURE ON AIR</Badge>}
            {s.ai.mode !== 'off' && engineRunning && (
              <Badge tone={s.ai.mode === 'auto' ? 'ok' : 'info'}>{s.ai.mode === 'auto' ? 'AUTO ENGINEER' : 'AI ASSISTANT'}</Badge>
            )}
          </div>
          <div className="topbar-meter">
            <StereoMeter height={10} />
          </div>
        </div>
        <div className="topbar-right">
          <label className="profile-select" title={PROFILES[s.profileId].summary}>
            <span className="muted small">Profile</span>
            <select value={s.profileId} onChange={(e) => studio.setProfile(e.target.value as ProfileId)}>
              {(Object.keys(PROFILES) as ProfileId[]).map((id) => (
                <option key={id} value={id}>{PROFILES[id].label}</option>
              ))}
            </select>
          </label>
          {s.hardware && (
            <span className="muted small hw" title={s.hardware.browser}>
              {s.hardware.cores} cores · {s.hardware.memoryGb} GB RAM
            </span>
          )}
        </div>
      </header>

      <nav className="tabs" aria-label="Studio sections">
        {TABS.map((t) => (
          <button key={t.id} className={`tab ${s.tab === t.id ? 'tab-on' : ''}`} onClick={() => studio.setTab(t.id)}>
            {t.label}
            {tabBadge(t.id)}
          </button>
        ))}
      </nav>

      <main className="main">
        <div className={s.tab === 'produce' ? '' : 'hidden'}>
          <ProduceView />
        </div>
        {s.tab === 'audio' && <AudioView />}
        {s.tab === 'ai' && <AiView />}
        {s.tab === 'stream' && <StreamView />}
        {s.tab === 'record' && <RecordView />}
        {s.tab === 'podcast' && <PodcastView />}
        {s.tab === 'captions' && <CaptionsView />}
        {s.tab === 'bible' && <BibleView />}
        {s.tab === 'team' && <TeamView />}
        {recCount > 0 && s.tab !== 'produce' && (
          <div className="rec-hint">
            <Badge tone="live">RECORDING</Badge>
            <button className="btn btn-mini btn-danger" onClick={() => void studio.stopAllRecordings()}>Stop all recordings</button>
          </div>
        )}
        <footer className="foot">
          <span>
            {PROFILES[s.profileId].summary}
          </span>
          <span className="muted">
            Audio processing, the AI engineer and local recording run on this computer. A browser tab must stay open to keep recording and streaming.
          </span>
        </footer>
      </main>

      <div className="toasts" aria-live="polite">
        {s.notices.map((n) => (
          <Toast key={n.id} notice={n} />
        ))}
      </div>
    </div>
  );
}
