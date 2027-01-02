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
import { InstallOptions } from './components/InstallOptions';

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

const SECTION_ICONS: Record<TabId, string> = {
  produce: 'M3 5h18v14H3z M8 5v14 M8 10h13',
  audio: 'M3 12h3l2-7 4 14 3-10 2 5h4',
  ai: 'M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z',
  stream: 'M12 12h.01 M8 8a6 6 0 0 0 0 8 M16 8a6 6 0 0 1 0 8 M5 5a10 10 0 0 0 0 14 M19 5a10 10 0 0 1 0 14',
  record: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16 M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8',
  podcast: 'M9 6a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0z M5 11v1a7 7 0 0 0 14 0v-1 M12 19v3',
  captions: 'M3 5h18v14H3z M10 10H8v4h2 M17 10h-2v4h2',
  bible: 'M3 5c4-1 7 0 9 2 2-2 5-3 9-2v14c-4-1-7 0-9 2-2-2-5-3-9-2z M12 7v14',
  team: 'M9 4a4 4 0 1 0 0 8 4 4 0 0 0 0-8 M2 20v-2c0-3 3-5 7-5s7 2 7 5v2 M17 5a4 4 0 0 1 0 8 M19 15c2 1 3 2 3 5',
};

function SectionIcon({ id }: { id: TabId }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={SECTION_ICONS[id]} /></svg>;
}

function StudioHeading({ tab, onNavigate }: { tab: TabId; onNavigate: (tab: TabId) => void }) {
  const section = TABS.find((item) => item.id === tab)!;
  return (
    <section className="studio-heading" aria-label={`${section.label} workspace`}>
      <div className="heading-art" aria-hidden="true">
        <svg viewBox="0 0 420 110" preserveAspectRatio="none">
          {Array.from({ length: 12 }, (_, i) => <path key={i} d={`M0 ${44 + i * 3} C 70 ${10 + i * 4}, 108 ${108 - i * 3}, 185 ${48 + i * 2} S 290 ${-30 + i * 7}, 420 ${35 + i * 5}`} />)}
        </svg>
      </div>
      <div className="heading-content">
        <div className="heading-kicker"><span className="signal-dot" /> Studio workspace</div>
        <h1>{tab === 'produce' ? 'Production desk' : section.label}</h1>
        <p>{tab === 'produce' ? 'Prepare scenes, preview sources and take your program live.' : 'Manage your studio tools and settings.'}</p>
      </div>
      {tab === 'produce' && <div className="heading-actions">
        <button className="btn" onClick={() => onNavigate('audio')}><SectionIcon id="audio" /> Audio</button>
        <button className="btn" onClick={() => onNavigate('record')}><SectionIcon id="record" /> Recording</button>
      </div>}
    </section>
  );
}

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
          <InstallOptions />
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
          <button key={t.id} className={`tab ${s.tab === t.id ? 'tab-on' : ''}`} aria-current={s.tab === t.id ? 'page' : undefined} aria-label={t.label} title={t.label} onClick={() => studio.setTab(t.id)}>
            <SectionIcon id={t.id} /><span className="tab-label">{t.label}</span>
            {tabBadge(t.id)}
          </button>
        ))}
      </nav>

      <main className="main">
        <StudioHeading tab={s.tab} onNavigate={(tab) => studio.setTab(tab)} />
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
