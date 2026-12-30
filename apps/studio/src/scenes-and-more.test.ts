import { describe, expect, it } from 'vitest';
import {
  addScene, addSource, createScene, createTextSource, defaultScenes, deleteScene, duplicateScene,
  moveSource, normalizeRect, removeSource, renameScene, updateSource,
} from './video/scenes';
import {
  acceptInvitation, can, changeMemberRoles, createEvent, createInvitation, createWorkspace, eventPhase,
  eventStartsAt, inviteLink, isInvitationUsable, nextEvent, registerDevice, removeMember, revokeDevice,
} from './workspace/logic';
import {
  addMarker, buildChapters, buildEpisodeFilename, buildPublishMetadata, createEpisodeMeta, removeMarker,
  resolveTrim, setTrim,
} from './podcast/podcast';
import {
  createDestination, initialState, maskKey, nextAttemptDelayMs, summarizeDestinations, validateDestination,
  RTMP_UNAVAILABLE_NOTE, SIMULATED_NOTE,
} from './streaming/state';
import { extensionForMime, pickMime } from './recording/recorder';

describe('scene operations', () => {
  it('creates, renames, duplicates and deletes scenes', () => {
    let scenes = defaultScenes();
    expect(scenes.map((s) => s.name)).toEqual(['Opening', 'Worship', 'Sermon', 'Announcement', 'Closing']);

    const added = addScene(scenes, 'Baptism');
    const withSource = { ...added.scene, sources: [createTextSource('src_a', 'Title', 'Hi')] };
    scenes = added.scenes.map((s) => (s.id === added.scene.id ? withSource : s));
    expect(scenes).toHaveLength(6);
    expect(scenes[5].name).toBe('Baptism');

    scenes = renameScene(scenes, added.scene.id, 'Baptism service');
    expect(scenes.find((s) => s.id === added.scene.id)?.name).toBe('Baptism service');
    expect(renameScene(scenes, added.scene.id, '   ')).toBe(scenes);

    const dup = duplicateScene(scenes, added.scene.id);
    expect(dup.scene?.name).toBe('Baptism service copy');
    expect(dup.scenes).toHaveLength(7);
    expect(dup.scene!.id).not.toBe(added.scene.id);
    expect(dup.scene!.sources[0].id).not.toBe(withSource.sources[0].id);

    const del = deleteScene(dup.scenes, dup.scene!.id);
    expect(del.scenes).toHaveLength(6);
    scenes = del.scenes;
    while (scenes.length > 1) scenes = deleteScene(scenes, scenes[0].id).scenes;
    expect(scenes).toHaveLength(1);
    expect(deleteScene(scenes, scenes[0].id).scenes).toHaveLength(1); // last scene cannot be deleted
  });

  it('adds, updates, reorders and removes sources', () => {
    const scene = createScene('Test');
    const text = createTextSource('src_1', 'Lower third', 'Hello');
    let s = addSource(scene, text);
    expect(s.sources).toHaveLength(1);
    s = addSource(s, createTextSource('src_2', 'Top', 'Top'));
    s = updateSource(s, 'src_1', { x: 0.2, visible: false, text: { text: 'Changed' } as never });
    expect(s.sources[0]).toMatchObject({ x: 0.2, visible: false });
    expect(s.sources[0].text).toMatchObject({ text: 'Changed', fontSize: 64 }); // partial patch keeps other text fields
    s = moveSource(s, 'src_2', -1);
    expect(s.sources.map((x) => x.id)).toEqual(['src_2', 'src_1']);
    expect(moveSource(s, 'src_2', -1)).toBe(s);
    s = removeSource(s, 'src_1');
    expect(s.sources.map((x) => x.id)).toEqual(['src_2']);
  });

  it('clamps source rectangles to the frame', () => {
    expect(normalizeRect(-1, -1, 2, 2)).toEqual({ x: 0, y: 0, w: 1, h: 1 });
    expect(normalizeRect(0.9, 0.9, 0.5, 0.5)).toEqual({ x: 0.5, y: 0.5, w: 0.5, h: 0.5 });
    expect(normalizeRect(0.5, 0.5, 0, 0)).toEqual({ x: 0.5, y: 0.5, w: 0.02, h: 0.02 });
  });
});

describe('workspace roles and invitations', () => {
  it('makes the creator the Studio Owner with all permissions', () => {
    const ws = createWorkspace('Grace Church', 'Ada', 'ADA@example.com', new Date('2026-12-01T10:00:00Z'));
    expect(ws.members).toHaveLength(1);
    expect(ws.members[0].roles).toEqual(['owner']);
    expect(ws.ownerId).toBe(ws.members[0].id);
    expect(can(ws.members[0].roles, 'manage-team')).toBe(true);
    expect(can(ws.members[0].roles, 'contribute-camera')).toBe(true);
  });

  it('enforces role permissions', () => {
    expect(can(['audio-engineer'], 'control-audio')).toBe(true);
    expect(can(['audio-engineer'], 'control-streams')).toBe(false);
    expect(can(['streaming-operator'], 'control-streams')).toBe(true);
    expect(can(['streaming-operator'], 'control-audio')).toBe(false);
    expect(can(['remote-monitor'], 'view-monitor')).toBe(true);
    expect(can(['remote-monitor'], 'control-video')).toBe(false);
    expect(can(['camera-contributor'], 'contribute-camera')).toBe(true);
    expect(can(['camera-contributor'], 'view-monitor')).toBe(false);
    expect(can(['admin'], 'manage-team')).toBe(true);
    expect(can(['admin'], 'manage-workspace')).toBe(false);
    expect(can(['video-engineer', 'remote-monitor'], 'view-monitor')).toBe(true);
    expect(can([], 'view-monitor')).toBe(false);
  });

  it('creates invitations with expiry and accepts only valid ones', () => {
    const now = new Date('2026-12-30T12:00:00Z');
    let ws = createWorkspace('Studio', 'Owner', 'owner@example.com', now);
    const inv = createInvitation('Singer@Example.com', ['audio-engineer', 'owner'], now, 2);
    expect(inv.email).toBe('singer@example.com');
    expect(inv.roles).toEqual(['audio-engineer', 'owner']);
    expect(isInvitationUsable(inv, now)).toBe(true);
    expect(isInvitationUsable(inv, new Date(now.getTime() + 3 * 3600 * 1000))).toBe(false);
    expect(inviteLink(inv.code, 'https://studio.example/')).toBe(`https://studio.example/?invite=${inv.code}`);

    ws = { ...ws, invitations: [inv] };
    const expired = acceptInvitation(ws, inv.id, 'Singer', new Date(now.getTime() + 3 * 3600 * 1000));
    expect(expired.member).toBeNull();
    expect(expired.error).toMatch(/expired/i);

    const ok = acceptInvitation(ws, inv.id, 'Singer', now);
    expect(ok.error).toBeNull();
    expect(ok.member?.roles).toEqual(['audio-engineer']); // never granted owner through an invite
    expect(ok.workspace.members).toHaveLength(2);
    expect(ok.workspace.invitations[0].status).toBe('accepted');

    // Re-using an accepted invitation fails.
    expect(acceptInvitation(ok.workspace, inv.id, 'Singer', now).error).toMatch(/no longer valid/i);
  });

  it('protects the owner, changes roles, and revokes member devices', () => {
    const now = new Date('2026-12-30T12:00:00Z');
    let ws = createWorkspace('Studio', 'Owner', 'owner@example.com', now);
    const ownerId = ws.ownerId;
    expect(removeMember(ws, ownerId).error).toMatch(/cannot be removed/i);
    expect(changeMemberRoles(ws, ownerId, ['admin']).error).toMatch(/cannot be changed/i);

    const inv = createInvitation('tech@example.com', ['remote-monitor'], now);
    ws = acceptInvitation({ ...ws, invitations: [inv] }, inv.id, 'Tech', now).workspace;
    const tech = ws.members.find((m) => m.email === 'tech@example.com')!;

    const reg = registerDevice(ws, 'Front camera', 'camera', tech.id, now);
    ws = reg.workspace;
    expect(ws.devices).toHaveLength(1);
    expect(ws.devices[0].revoked).toBe(false);

    ws = changeMemberRoles(ws, tech.id, ['video-engineer']).workspace;
    expect(ws.members.find((m) => m.id === tech.id)?.roles).toEqual(['video-engineer']);

    const removed = removeMember(ws, tech.id);
    expect(removed.error).toBeNull();
    expect(removed.workspace.members.map((m) => m.email)).toEqual(['owner@example.com']);
    expect(removed.workspace.devices[0].revoked).toBe(true);

    expect(revokeDevice(ws, ws.devices[0].id).devices[0].revoked).toBe(true);
  });
});

describe('events', () => {
  it('creates events with defaults and parses local start time', () => {
    const ev = createEvent({ name: 'Sunday Service', date: '2026-12-30', time: '09:30' });
    expect(ev.recording.audioMaster).toBe(true);
    expect(ev.podcast).toBe(true);
    expect(ev.aiMode).toBe('assistant');
    const start = eventStartsAt(ev);
    expect(start.getFullYear()).toBe(2026);
    expect(start.getMonth()).toBe(11);
    expect(start.getDate()).toBe(30);
    expect(start.getHours()).toBe(9);
    expect(start.getMinutes()).toBe(30);
    expect(Number.isNaN(eventStartsAt({ date: 'bad', time: '09:30' }).getTime())).toBe(true);
  });

  it('computes event phase and the next event', () => {
    const ev = createEvent({ name: 'Service', date: '2026-12-30', time: '10:00' });
    expect(eventPhase(ev, new Date(2026, 11, 30, 9, 0))).toBe('upcoming');
    expect(eventPhase(ev, new Date(2026, 11, 30, 9, 50))).toBe('starting-soon');
    expect(eventPhase(ev, new Date(2026, 11, 30, 10, 30))).toBe('in-progress');
    expect(eventPhase(ev, new Date(2026, 11, 30, 13, 0))).toBe('ended');
    const later = createEvent({ name: 'Evening', date: '2026-12-30', time: '18:00' });
    expect(nextEvent([later, ev], new Date(2026, 11, 30, 9, 0))?.name).toBe('Service');
    expect(nextEvent([ev], new Date(2027, 0, 5))).toBeNull();
  });
});

describe('podcast editing', () => {
  const base = createEpisodeMeta({ durationSec: 600, mime: 'audio/webm', size: 1000 });

  it('adds and removes markers in time order', () => {
    let markers = addMarker([], 'Sermon', 300);
    markers = addMarker(markers, 'Opening', 0);
    markers = addMarker(markers, 'Prayer', 120.456);
    expect(markers.map((m) => m.label)).toEqual(['Opening', 'Prayer', 'Sermon']);
    expect(markers[1].timeSec).toBe(120.46);
    markers = removeMarker(markers, markers[1].id);
    expect(markers.map((m) => m.label)).toEqual(['Opening', 'Sermon']);
  });

  it('clamps trim points inside the recording', () => {
    expect(resolveTrim({ trimStartSec: -5, trimEndSec: 0 }, 600)).toEqual({ startSec: 0, endSec: 600 });
    expect(resolveTrim({ trimStartSec: 10, trimEndSec: 5000 }, 600)).toEqual({ startSec: 10, endSec: 600 });
    expect(resolveTrim({ trimStartSec: 590, trimEndSec: 100 }, 600)).toEqual({ startSec: 590, endSec: 600 });
    const m = setTrim(base, 30, 120);
    expect(m.trimStartSec).toBe(30);
    expect(m.trimEndSec).toBe(120);
    const toEnd = setTrim(base, 0, 0);
    expect(toEnd.trimEndSec).toBe(0);
  });

  it('builds chapters relative to the trim start inside the trimmed range', () => {
    let markers = addMarker([], 'Opening', 10);
    markers = addMarker(markers, 'Sermon', 130);
    markers = addMarker(markers, 'Closing', 590);
    expect(buildChapters(markers, 20, 300)).toEqual([{ title: 'Sermon', startSec: 110 }]);
    expect(buildChapters(markers, 0, 0).map((c) => c.title)).toEqual(['Opening', 'Sermon', 'Closing']);
  });

  it('builds a publish metadata package and filename', () => {
    let meta = { ...base, title: 'Sunday Sermon: Hope!', showNotes: ' Notes ', markers: addMarker([], 'Sermon', 60) };
    meta = setTrim(meta, 30, 300);
    const metaPkg = buildPublishMetadata(meta, 'hope.wav');
    expect(metaPkg.title).toBe('Sunday Sermon: Hope!');
    expect(metaPkg.description).toBe('Notes');
    expect(metaPkg.durationSec).toBe(270);
    expect(metaPkg.chapters).toEqual([{ title: 'Sermon', startSec: 30 }]);
    expect(metaPkg.distributionNote).toMatch(/no public Spotify API/i);
    expect(buildEpisodeFilename('Sunday Sermon: Hope!')).toBe('sunday-sermon-hope-podcast.wav');
  });
});

describe('streaming destinations', () => {
  it('validates destinations per transport', () => {
    const yt = createDestination('youtube', { streamKey: 'secret-key' });
    const rtmp = validateDestination(yt);
    expect(rtmp.ok).toBe(false);
    expect(rtmp.error).toBe(RTMP_UNAVAILABLE_NOTE);

    const noKey = createDestination('youtube');
    expect(validateDestination(noKey).error).toBe('Enter the stream key.');

    const test = createDestination('youtube', { transport: 'test' });
    expect(validateDestination(test)).toEqual({ ok: true, error: null });
    expect(SIMULATED_NOTE).toMatch(/no data is sent/i);

    const whip = createDestination('custom-whip', { ingestUrl: 'https://relay.example/whip' });
    expect(validateDestination(whip).ok).toBe(true);
    expect(validateDestination({ ...whip, ingestUrl: 'not a url' }).error).toMatch(/WHIP endpoint URL/);
    expect(validateDestination({ ...whip, ingestUrl: 'ftp://x' }).error).toMatch(/http/i);
    expect(validateDestination({ ...credit(), enabled: false }).error).toMatch(/disabled/i);
  });

  function credit() {
    return createDestination('youtube', { transport: 'test' });
  }

  it('uses exponential backoff capped at 15 s', () => {
    expect([1, 2, 3, 4, 5, 9].map(nextAttemptDelayMs)).toEqual([1000, 2000, 4000, 8000, 15000, 15000]);
  });

  it('initial state is idle and the test transport is marked simulated', () => {
    const st = initialState(createDestination('twitch', { targetBitrateKbps: 6000 }));
    expect(st.status).toBe('idle');
    expect(st.simulated).toBe(false);
    expect(initialState(createDestination('twitch', { transport: 'test' })).simulated).toBe(true);
  });

  it('summarises independent destinations', () => {
    const a = { ...initialState(createDestination('youtube')), status: 'live' as const, bitrateKbps: 6000 };
    const b = { ...initialState(createDestination('twitch', { transport: 'test' })), status: 'live' as const, bitrateKbps: 5000, simulated: true };
    const c = { ...initialState(createDestination('x')), status: 'error' as const, error: 'boom' };
    const d = { ...initialState(createDestination('facebook')), status: 'reconnecting' as const, enabled: false };
    const s = summarizeDestinations([a, b, c, d]);
    expect(s).toMatchObject({ total: 4, live: 2, simulatedLive: 1, connecting: 1, error: 1, liveBitrateKbps: 11000 });
    expect(s.targetBitrateKbps).toBe(18000);
  });

  it('masks stream keys', () => {
    expect(maskKey('')).toBe('');
    expect(maskKey('abcd')).toBe('••••');
    expect(maskKey('abcd-1234-efgh-9876')).toBe('••••••••9876');
  });
});

describe('recorder helpers', () => {
  it('picks the first supported MIME type and maps extensions', () => {
    const supported = (t: string) => t === 'audio/webm' || t === 'video/webm';
    expect(pickMime(['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'], supported)).toBe('audio/webm');
    expect(pickMime(['audio/mp4'], supported)).toBeNull();
    expect(extensionForMime('video/webm;codecs=vp9,opus')).toBe('webm');
    expect(extensionForMime('audio/mp4')).toBe('m4a');
    expect(extensionForMime('audio/ogg;codecs=opus')).toBe('ogg');
  });
});
