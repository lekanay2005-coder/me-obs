import { useState } from 'react';
import { studio, useStudio } from '../useStudio';
import {
  INVITE_TTL_HOURS, ROLE_LABELS, eventPhase, isInvitationUsable, inviteLink, type EventConfig, type Invitation, type Member, type RegisteredDevice, type Role,
} from '../workspace/logic';
import { Badge, Empty, Note, Panel, type BadgeTone } from './ui';

const ASSIGNABLE_ROLES: Role[] = ['admin', 'audio-engineer', 'video-engineer', 'streaming-operator', 'camera-contributor', 'remote-monitor'];

function RolePicker(props: { value: Role[]; onChange: (roles: Role[]) => void }) {
  const { value, onChange } = props;
  return (
    <div className="role-picker">
      {ASSIGNABLE_ROLES.map((r) => (
        <label key={r} className="toggle small">
          <input
            type="checkbox"
            checked={value.includes(r)}
            onChange={(e) => onChange(e.target.checked ? [...value, r] : value.filter((x) => x !== r))}
          />
          <span>{ROLE_LABELS[r]}</span>
        </label>
      ))}
    </div>
  );
}

function phaseTone(phase: ReturnType<typeof eventPhase>): BadgeTone {
  switch (phase) {
    case 'in-progress': return 'live';
    case 'starting-soon': return 'warn';
    case 'upcoming': return 'info';
    default: return 'muted';
  }
}

function MemberRow(props: { member: Member; isOwner: boolean }) {
  const m = props.member;
  const [editing, setEditing] = useState(false);
  const [roles, setRoles] = useState<Role[]>(m.roles);
  return (
    <div className="member-row">
      <div className="member-main">
        <strong>{m.name}</strong>
        <span className="muted small">{m.email} · joined {new Date(m.joinedAt).toLocaleDateString()}</span>
        <div className="badge-row">
          {m.roles.map((r) => (
            <Badge key={r} tone={r === 'owner' ? 'info' : 'muted'}>{ROLE_LABELS[r]}</Badge>
          ))}
        </div>
        {editing && (
          <div className="member-edit">
            <RolePicker value={roles} onChange={setRoles} />
            <div className="btn-row">
              <button
                className="btn btn-mini btn-primary"
                onClick={() => {
                  studio.setMemberRoles(m.id, roles);
                  setEditing(false);
                }}
              >
                Save roles
              </button>
              <button className="btn btn-mini" onClick={() => setEditing(false)}>Cancel</button>
            </div>
          </div>
        )}
      </div>
      {!props.isOwner && (
        <div className="row-actions">
          <button className="btn btn-mini" onClick={() => { setRoles(m.roles); setEditing(!editing); }}>Change roles</button>
          <button className="btn btn-mini btn-danger" onClick={() => studio.removeMemberById(m.id)}>Remove</button>
        </div>
      )}
    </div>
  );
}

function InvitationRow(props: { inv: Invitation }) {
  const inv = props.inv;
  const [name, setName] = useState('');
  const expired = !isInvitationUsable(inv);
  const link = inviteLink(inv.code, window.location.origin);
  return (
    <div className="inv-row">
      <div className="member-main">
        <strong>{inv.email}</strong>
        <span className="muted small">
          {inv.roles.map((r) => ROLE_LABELS[r]).join(', ')} · expires {new Date(inv.expiresAt).toLocaleString()}
        </span>
        <code className="code-line">Code: {inv.code}</code>
        <code className="code-line">Link: {link}</code>
        <div className="badge-row">
          {inv.status === 'pending' && !expired && <Badge tone="ok">PENDING</Badge>}
          {inv.status === 'pending' && expired && <Badge tone="warn">EXPIRED</Badge>}
          {inv.status === 'revoked' && <Badge tone="err">REVOKED</Badge>}
          {inv.status === 'accepted' && <Badge tone="info">ACCEPTED</Badge>}
        </div>
      </div>
      <div className="inv-actions">
        {inv.status === 'pending' && !expired && (
          <>
            <button className="btn btn-mini" onClick={() => void navigator.clipboard?.writeText(link).then(() => studio.notify('Invitation link copied.'), () => studio.notify('Copy failed. Select the link text and copy it.', 'warn'))}>
              Copy link
            </button>
            <div className="inline-add">
              <input placeholder="Member name" value={name} onChange={(e) => setName(e.target.value)} />
              <button className="btn btn-mini" onClick={() => studio.acceptInvitationLocal(inv.id, name)}>Accept here</button>
            </div>
            <button className="btn btn-mini btn-danger" onClick={() => studio.revokeInvitation(inv.id)}>Revoke</button>
          </>
        )}
      </div>
    </div>
  );
}

function EventForm() {
  const s = useStudio();
  const [name, setName] = useState('Sunday Service');
  const [date, setDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [time, setTime] = useState('09:30');
  const [scenes, setScenes] = useState<string[]>([]);
  const [aiMode, setAiMode] = useState<'off' | 'assistant' | 'auto'>('assistant');
  const [captionLanguage, setCaptionLanguage] = useState<'yo' | 'pcm'>('yo');
  const [captionMode, setCaptionMode] = useState<'verbatim' | 'translate'>('verbatim');
  const [podcast, setPodcast] = useState(true);
  const [rec, setRec] = useState({ audioMaster: true, audioRaw: true, channels: false, video: true });
  const [error, setError] = useState<string | null>(null);

  const toggleScene = (id: string, on: boolean) => setScenes(on ? [...scenes, id] : scenes.filter((x) => x !== id));

  const create = () => {
    if (!name.trim()) return setError('Enter an event name.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return setError('Enter a valid date and time.');
    studio.addEvent({
      name: name.trim(),
      date,
      time,
      audioDevice: s.selectedAudioDevice,
      scenes,
      cameras: [],
      destinations: s.streams.filter((d) => d.enabled).map((d) => d.name),
      recording: rec,
      podcast,
      aiMode,
      captionLanguage,
      captionMode,
      scriptureRefs: s.bible.eventList.map((v) => v.reference),
    });
    setError(null);
  };

  return (
    <div className="event-form">
      <div className="grid-2">
        <label className="field">
          <span>Event name</span>
          <input value={name} onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="grid-2">
          <label className="field">
            <span>Date</span>
            <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          <label className="field">
            <span>Time</span>
            <input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          </label>
        </div>
      </div>
      <div className="field">
        <span>Scenes to prepare</span>
        <div className="check-row">
          {s.scenes.map((sc) => (
            <label key={sc.id} className="toggle small">
              <input type="checkbox" checked={scenes.includes(sc.id)} onChange={(e) => toggleScene(sc.id, e.target.checked)} />
              <span>{sc.name}</span>
            </label>
          ))}
        </div>
      </div>
      <div className="grid-2">
        <label className="field">
          <span>AI operating mode</span>
          <select value={aiMode} onChange={(e) => setAiMode(e.target.value as 'off' | 'assistant' | 'auto')}>
            <option value="off">Off</option>
            <option value="assistant">Assistant</option>
            <option value="auto">Automatic Engineer</option>
          </select>
        </label>
        <div className="grid-2">
          <label className="field">
            <span>Caption language</span>
            <select value={captionLanguage} onChange={(e) => setCaptionLanguage(e.target.value as 'yo' | 'pcm')}>
              <option value="yo">Yoruba</option>
              <option value="pcm">Nigerian Pidgin</option>
            </select>
          </label>
          <label className="field">
            <span>Caption mode</span>
            <select value={captionMode} onChange={(e) => setCaptionMode(e.target.value as 'verbatim' | 'translate')}>
              <option value="verbatim">Verbatim transcript</option>
              <option value="translate">Translate</option>
            </select>
          </label>
        </div>
        <div className="field">
          <span>Recording</span>
          <div className="check-row">
            {(['audioMaster', 'audioRaw', 'channels', 'video'] as const).map((k) => (
              <label key={k} className="toggle small">
                <input type="checkbox" checked={rec[k]} onChange={(e) => setRec({ ...rec, [k]: e.target.checked })} />
                <span>{k === 'audioMaster' ? 'Mix' : k === 'audioRaw' ? 'Original' : k === 'channels' ? 'Channels' : 'Video'}</span>
              </label>
            ))}
            <label className="toggle small">
              <input type="checkbox" checked={podcast} onChange={(e) => setPodcast(e.target.checked)} />
              <span>Podcast</span>
            </label>
          </div>
        </div>
      </div>
      {error && <Note tone="warn">{error}</Note>}
      <button className="btn btn-primary" onClick={create}>Schedule event</button>
    </div>
  );
}

export function TeamView() {
  const s = useStudio();
  const ws = s.workspace;
  const [wsName, setWsName] = useState('Grace Studio');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoles, setInviteRoles] = useState<Role[]>(['remote-monitor']);
  const [deviceName, setDeviceName] = useState('');
  const [deviceKind, setDeviceKind] = useState<RegisteredDevice['kind']>('camera');

  if (!ws) {
    return (
      <div className="view-grid">
        <Panel title="Create your studio workspace">
          <p className="muted small">
            The first person who creates the workspace becomes its <strong>Studio Owner</strong> and controls the team, devices,
            events and permissions. Everyone else joins by invitation.
          </p>
          <label className="field">
            <span>Studio name</span>
            <input value={wsName} onChange={(e) => setWsName(e.target.value)} placeholder="Grace Studio" />
          </label>
          <div className="grid-2">
            <label className="field">
              <span>Your name</span>
              <input value={ownerName} onChange={(e) => setOwnerName(e.target.value)} placeholder="Owner name" />
            </label>
            <label className="field">
              <span>Your email</span>
              <input type="email" value={ownerEmail} onChange={(e) => setOwnerEmail(e.target.value)} placeholder="owner@example.com" />
            </label>
          </div>
          <button className="btn btn-primary" onClick={() => studio.createWorkspaceNow(wsName, ownerName, ownerEmail)}>Create workspace as Studio Owner</button>
          <Note tone="warn">
            Local workspace mode: the workspace, team roster, invitations and events are stored in this browser. Accounts with
            passwords, email delivery of invitations, QR scanning and permissions enforced by a server need the cloud API, which is
            not deployed in this build. Invitations here can be accepted on this computer only.
          </Note>
        </Panel>
      </div>
    );
  }

  const owner = ws.members.find((m) => m.id === ws.ownerId);

  return (
    <div className="view-grid">
      <Panel title={`Workspace: ${ws.name}`} right={<Badge tone="info">STUDIO OWNER: {owner?.name ?? '—'}</Badge>}>
        <Note tone="warn">
          Local workspace mode on this computer. Role rules are defined in shared logic and are enforced here for the local roster.
          A server that enforces them for multiple signed-in accounts and devices is not deployed in this build.
        </Note>
        <h3 className="sub">Members ({ws.members.length})</h3>
        <div className="member-list">
          {ws.members.map((m) => (
            <MemberRow key={m.id} member={m} isOwner={m.id === ws.ownerId} />
          ))}
        </div>
        <h3 className="sub">Invite a member</h3>
        <div className="form-row">
          <label className="field grow">
            <span>Email</span>
            <input type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="name@example.com" />
          </label>
          <button
            className="btn btn-primary"
            onClick={() => {
              if (studio.inviteMember(inviteEmail, inviteRoles)) setInviteEmail('');
            }}
          >
            Create invitation
          </button>
        </div>
        <RolePicker value={inviteRoles} onChange={setInviteRoles} />
        <p className="muted small">Invitations expire after {INVITE_TTL_HOURS} hours. The code and secure link can be shared by email, chat or as a QR code.</p>
        <h3 className="sub">Invitations ({ws.invitations.length})</h3>
        {ws.invitations.length === 0 ? (
          <Empty>No invitations yet.</Empty>
        ) : (
          <div className="inv-list">
            {[...ws.invitations].reverse().map((inv) => (
              <InvitationRow key={inv.id} inv={inv} />
            ))}
          </div>
        )}

        <h3 className="sub">Registered devices ({ws.devices.length})</h3>
        <div className="form-row">
          <label className="field grow">
            <span>Device name</span>
            <input value={deviceName} onChange={(e) => setDeviceName(e.target.value)} placeholder="Front camera phone" />
          </label>
          <label className="field">
            <span>Kind</span>
            <select value={deviceKind} onChange={(e) => setDeviceKind(e.target.value as RegisteredDevice['kind'])}>
              <option value="camera">Camera</option>
              <option value="desktop">Desktop</option>
              <option value="audio">Audio</option>
            </select>
          </label>
          <button
            className="btn"
            onClick={() => {
              studio.registerDeviceNow(deviceName, deviceKind);
              setDeviceName('');
            }}
          >
            Register device
          </button>
        </div>
        {ws.devices.length > 0 && (
          <div className="member-list">
            {ws.devices.map((d) => (
              <div className="member-row" key={d.id}>
                <div className="member-main">
                  <strong>{d.name}</strong>
                  <span className="muted small">
                    {d.kind} · registered {new Date(d.registeredAt).toLocaleString()}
                  </span>
                  <div className="badge-row">{d.revoked ? <Badge tone="err">REVOKED</Badge> : <Badge tone="ok">REGISTERED</Badge>}</div>
                </div>
                {!d.revoked && (
                  <button className="btn btn-mini btn-danger" onClick={() => studio.revokeDeviceById(d.id)}>Revoke</button>
                )}
              </div>
            ))}
          </div>
        )}
        <Note>
          A registered device stays registered when a user signs out or an event ends. Only revoking the device, removing the
          member or removing the workspace ends its access. Starting an event never switches on a camera or microphone by itself:
          the device owner must start sharing.
        </Note>
      </Panel>

      <Panel title="Events" right={<Badge tone="muted">{s.events.length}</Badge>}>
        <EventForm />
        <h3 className="sub">Scheduled events</h3>
        {s.events.length === 0 ? (
          <Empty>No events yet. An event stores the name, date, time, audio device, scenes, AI mode, recording and podcast settings once, so the team can prepare quickly.</Empty>
        ) : (
          <div className="event-list">
            {[...s.events]
              .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time))
              .map((ev: EventConfig) => {
                const phase = eventPhase(ev);
                const sceneNames = ev.scenes.map((id) => s.scenes.find((sc) => sc.id === id)?.name).filter(Boolean);
                return (
                  <div className="event-row" key={ev.id}>
                    <div className="member-main">
                      <strong>{ev.name}</strong>
                      <span className="muted small">
                        {ev.date} at {ev.time} · AI: {ev.aiMode} · captions: {ev.captionLanguage === 'pcm' ? 'Pidgin' : 'Yoruba'} ({ev.captionMode === 'translate' ? 'translate' : 'verbatim'}) · {ev.podcast ? 'podcast on' : 'podcast off'} · recording: {Object.entries(ev.recording).filter(([, v]) => v).map(([k]) => k).join(', ') || 'none'}
                        {(ev.scriptureRefs?.length ?? 0) > 0 ? ` · verses: ${ev.scriptureRefs!.join(', ')}` : ''}
                      </span>
                      {sceneNames.length > 0 && <span className="muted small">Scenes: {sceneNames.join(', ')}</span>}
                      <div className="badge-row">
                        <Badge tone={phaseTone(phase)}>{phase === 'in-progress' ? 'IN PROGRESS' : phase === 'starting-soon' ? 'STARTING SOON' : phase === 'upcoming' ? 'UPCOMING' : 'ENDED'}</Badge>
                      </div>
                    </div>
                    <div className="row-actions">
                      <button className="btn btn-mini btn-primary" onClick={() => studio.applyEvent(ev.id)}>Load settings</button>
                      <button className="btn btn-mini btn-danger" onClick={() => studio.deleteEvent(ev.id)}>Delete</button>
                    </div>
                  </div>
                );
              })}
          </div>
        )}
        <Note>
          “Load settings” sets the AI mode, preview scene and audio device for the event. At the scheduled time, authorised
          members would be notified and registered devices could reconnect only after their owner agrees. Automatic camera or
          microphone start is intentionally not implemented.
        </Note>
      </Panel>
    </div>
  );
}
