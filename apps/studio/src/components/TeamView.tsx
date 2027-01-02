import { useState } from 'react';
import { studio, useStudio } from '../useStudio';
import {
  INVITE_TTL_HOURS, ROLE_LABELS, eventPhase, findInvitationByCode, isInvitationUsable, inviteLink,
  type EventConfig, type Invitation, type Member, type RegisteredDevice, type Role,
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

function MemberRow(props: { member: Member; isOwner: boolean; canEdit: boolean }) {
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
        {editing && props.canEdit && (
          <div className="member-edit">
            <RolePicker value={roles} onChange={setRoles} />
            <div className="btn-row">
              <button
                className="btn btn-mini btn-primary"
                onClick={() => {
                  void studio.setMemberRoles(m.id, roles);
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
      {props.canEdit && (
        <div className="row-actions">
          <button className="btn btn-mini" onClick={() => { setRoles(m.roles); setEditing(!editing); }}>Change roles</button>
          <button className="btn btn-mini btn-danger" onClick={() => void studio.removeMemberById(m.id)}>Remove</button>
        </div>
      )}
    </div>
  );
}

function InvitationRow(props: { inv: Invitation; isCloud: boolean; canManage: boolean }) {
  const inv = props.inv;
  const [name, setName] = useState('');
  const expired = !isInvitationUsable(inv);
  const link = inv.code ? inviteLink(inv.code, window.location.origin) : '';
  return (
    <div className="inv-row">
      <div className="member-main">
        <strong>{inv.email}</strong>
        <span className="muted small">
          {inv.roles.map((r) => ROLE_LABELS[r]).join(', ')} · expires {new Date(inv.expiresAt).toLocaleString()}
        </span>
        {inv.code ? (
          <>
            <code className="code-line">Code: {inv.code}</code>
            <code className="code-line">Link: {link}</code>
          </>
        ) : (
          <span className="muted small">Code ends with {inv.codeHint || '????'}. The full code is shown only when the invitation is created.</span>
        )}
        <div className="badge-row">
          {inv.status === 'pending' && !expired && <Badge tone="ok">PENDING</Badge>}
          {inv.status === 'pending' && expired && <Badge tone="warn">EXPIRED</Badge>}
          {inv.status === 'revoked' && <Badge tone="err">REVOKED</Badge>}
          {inv.status === 'accepted' && <Badge tone="info">ACCEPTED</Badge>}
        </div>
      </div>
      <div className="inv-actions">
        {inv.status === 'pending' && !expired && props.canManage && (
          <>
            {inv.code && (
              <button className="btn btn-mini" onClick={() => void navigator.clipboard?.writeText(link).then(() => studio.notify('Invitation link copied.'), () => studio.notify('Copy failed. Select the link text and copy it.', 'warn'))}>
                Copy link
              </button>
            )}
            {!props.isCloud && inv.code && (
              <div className="inline-add">
                <input placeholder="Member name" value={name} onChange={(e) => setName(e.target.value)} />
                <button className="btn btn-mini" onClick={() => studio.acceptInvitationLocal(inv.id, name)}>Accept here</button>
              </div>
            )}
            <button className="btn btn-mini btn-danger" onClick={() => void studio.revokeInvitation(inv.id)}>Revoke</button>
          </>
        )}
      </div>
    </div>
  );
}

function CloudPanel() {
  const s = useStudio();
  const cloud = s.cloud;
  const [authMode, setAuthMode] = useState<'signin' | 'register'>('signin');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [newWorkspace, setNewWorkspace] = useState('');

  const submitAuth = () => {
    if (authMode === 'signin') void studio.cloudSignIn(email, password);
    else void studio.cloudRegister(name, email, password);
  };

  return (
    <div className="stack">
      <Note>
        Cloud mode signs in to the LumaCast API (Cloudflare Worker + D1). The server stores accounts, workspaces, roles,
        invitations, devices and events, and it enforces every role rule. The API must be deployed and its address must
        allow this page origin in <code>ALLOWED_ORIGINS</code>.
      </Note>
      <label className="field">
        <span>Cloud API address</span>
        <input
          value={cloud.apiUrl}
          onChange={(e) => studio.setCloudApiUrl(e.target.value)}
          placeholder="https://lumacast-api.your-name.workers.dev"
          disabled={cloud.busy}
        />
      </label>

      {!cloud.signedIn ? (
        <>
          {cloud.pendingInvite && (
            <Note tone="info">
              Invitation code <strong>{cloud.pendingInvite}</strong> is waiting. Sign in or create an account with the invited email
              address. The invitation is accepted after sign-in.
            </Note>
          )}
          <div className="btn-row">
            <button className={`btn btn-mini ${authMode === 'signin' ? 'btn-primary' : ''}`} onClick={() => setAuthMode('signin')}>Sign in</button>
            <button className={`btn btn-mini ${authMode === 'register' ? 'btn-primary' : ''}`} onClick={() => setAuthMode('register')}>Create account</button>
          </div>
          <div className="grid-2">
            {authMode === 'register' && (
              <label className="field">
                <span>Your name</span>
                <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ada Obi" autoComplete="name" />
              </label>
            )}
            <label className="field">
              <span>Email</span>
              <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" autoComplete="email" />
            </label>
            <label className="field">
              <span>Password (at least 10 characters)</span>
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete={authMode === 'register' ? 'new-password' : 'current-password'}
                onKeyDown={(e) => { if (e.key === 'Enter') submitAuth(); }}
              />
            </label>
          </div>
          <div className="btn-row">
            <button className="btn btn-primary" onClick={submitAuth} disabled={cloud.busy}>
              {cloud.busy ? 'Contacting the server…' : authMode === 'signin' ? 'Sign in to cloud mode' : 'Create account and sign in'}
            </button>
          </div>
          {cloud.error && <Note tone="warn">{cloud.error}</Note>}
        </>
      ) : (
        <>
          <div className="form-row">
            <div className="grow">
              <strong>{cloud.account?.name}</strong>
              <div className="muted small">{cloud.account?.email}</div>
            </div>
            <button className="btn btn-mini" onClick={() => void studio.cloudRefresh()} disabled={cloud.busy}>Sync now</button>
            <button className="btn btn-mini btn-danger" onClick={() => void studio.cloudSignOut()} disabled={cloud.busy}>Sign out</button>
          </div>
          {cloud.error && <Note tone="warn">{cloud.error}</Note>}
          {cloud.syncedAt && <span className="muted small">Last sync: {new Date(cloud.syncedAt).toLocaleString()}</span>}
          <span className="muted small">Workspace and events refresh every 15 seconds while this window is visible.</span>

          {cloud.workspaces.length > 0 && (
            <label className="field">
              <span>Your workspaces</span>
              <select
                value={cloud.workspaceId ?? ''}
                onChange={(e) => { if (e.target.value) void studio.cloudSelectWorkspace(e.target.value); }}
                disabled={cloud.busy}
              >
                {cloud.workspaces.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name} · {w.roles.map((r) => ROLE_LABELS[r]).join(', ')}{w.isOwner ? ' · owner' : ''}
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="form-row">
            <label className="field grow">
              <span>Create a new workspace</span>
              <input value={newWorkspace} onChange={(e) => setNewWorkspace(e.target.value)} placeholder="Grace Studio" />
            </label>
            <button
              className="btn"
              disabled={cloud.busy}
              onClick={() => {
                void studio.cloudCreateWorkspace(newWorkspace);
                setNewWorkspace('');
              }}
            >
              Create workspace
            </button>
          </div>
        </>
      )}

      <div className="form-row">
        <label className="field grow">
          <span>Invitation code</span>
          <input value={inviteCode} onChange={(e) => setInviteCode(e.target.value.toUpperCase())} placeholder="12-character code" />
        </label>
        <button
          className="btn"
          disabled={cloud.busy}
          onClick={() => {
            const code = inviteCode.trim();
            if (!cloud.signedIn) {
              studio.setPendingInvite(code);
              studio.notify('Sign in with the invited email address to accept the invitation.', 'info');
            } else {
              void studio.cloudAcceptInvite(code);
            }
            setInviteCode('');
          }}
        >
          Accept code
        </button>
      </div>
      {!cloud.signedIn && cloud.pendingInvite && (
        <button className="btn btn-mini" onClick={() => studio.setPendingInvite(null)}>Clear waiting invitation</button>
      )}
    </div>
  );
}

function LocalInviteBanner() {
  const s = useStudio();
  const ws = s.workspace;
  const [name, setName] = useState('');
  const code = s.cloud.pendingInvite;
  if (!code || s.cloud.mode !== 'local' || !ws) return null;
  const inv = findInvitationByCode(ws, code);
  return (
    <Note tone={inv ? 'info' : 'warn'}>
      {inv ? (
        <>
          Invitation for <strong>{inv.email}</strong> ({inv.roles.map((r) => ROLE_LABELS[r]).join(', ')}) from the invite link.{' '}
          <span className="inline-add">
            <input placeholder="Member name" value={name} onChange={(e) => setName(e.target.value)} />
            <button
              className="btn btn-mini btn-primary"
              onClick={() => {
                void studio.acceptInvitationCode(code, name);
                setName('');
              }}
            >
              Accept invitation
            </button>
          </span>
        </>
      ) : (
        <>
          Invitation code <strong>{code}</strong> was not found in this local workspace. Cloud invitations need cloud mode.{' '}
          <button className="btn btn-mini" onClick={() => studio.setPendingInvite(null)}>Dismiss</button>
        </>
      )}
    </Note>
  );
}

function EventForm() {
  const s = useStudio();
  const canSchedule = studio.can('manage-events');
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

  if (!canSchedule) {
    return <Note tone="warn">Your role cannot schedule or change events. Ask a Studio Owner or Administrator.</Note>;
  }

  const toggleScene = (id: string, on: boolean) => setScenes(on ? [...scenes, id] : scenes.filter((x) => x !== id));

  const create = () => {
    if (!name.trim()) return setError('Enter an event name.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return setError('Enter a valid date and time.');
    void studio.addEvent({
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
      <button className="btn btn-primary" onClick={create} disabled={s.cloud.busy}>Schedule event</button>
    </div>
  );
}

export function TeamView() {
  const s = useStudio();
  const ws = s.workspace;
  const cloud = s.cloud;
  const isCloud = cloud.mode === 'cloud';
  const [wsName, setWsName] = useState('Grace Studio');
  const [ownerName, setOwnerName] = useState('');
  const [ownerEmail, setOwnerEmail] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRoles, setInviteRoles] = useState<Role[]>(['remote-monitor']);
  const [deviceName, setDeviceName] = useState('');
  const [deviceKind, setDeviceKind] = useState<RegisteredDevice['kind']>('camera');

  const modePanel = (
    <Panel
      title="Workspace mode"
      right={
        isCloud ? (
          <Badge tone={cloud.signedIn ? 'ok' : 'warn'}>{cloud.signedIn ? 'CLOUD · SIGNED IN' : 'CLOUD · SIGNED OUT'}</Badge>
        ) : (
          <Badge tone="muted">LOCAL · OFFLINE</Badge>
        )
      }
    >
      <div className="btn-row">
        <button className={`btn btn-mini ${!isCloud ? 'btn-primary' : ''}`} onClick={() => studio.setWorkspaceMode('local')} disabled={cloud.busy}>
          Local mode (this computer)
        </button>
        <button className={`btn btn-mini ${isCloud ? 'btn-primary' : ''}`} onClick={() => studio.setWorkspaceMode('cloud')} disabled={cloud.busy}>
          Cloud mode (API)
        </button>
      </div>
      {isCloud ? (
        <CloudPanel />
      ) : (
        <Note>
          Local mode keeps the workspace, roster, invitations, devices and events in this browser only. It works with no network
          and no account. It is the offline fallback when the cloud API is not available.
        </Note>
      )}
    </Panel>
  );

  if (!ws) {
    return (
      <div className="view-grid">
        {modePanel}
        {isCloud ? (
          <Panel title="Cloud workspace">
            <p className="muted small">
              {cloud.signedIn
                ? 'Your account is not in a workspace yet. Create a workspace above, or accept an invitation code from your team.'
                : 'Sign in or create an account above. Your workspaces from the server load after sign-in.'}
            </p>
            <button className="btn" onClick={() => studio.setWorkspaceMode('local')}>Use local mode instead</button>
          </Panel>
        ) : (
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
            <button className="btn btn-primary" onClick={() => void studio.createWorkspaceNow(wsName, ownerName, ownerEmail)}>Create workspace as Studio Owner</button>
            <Note tone="warn">
              Local workspace mode: the workspace, team roster, invitations and events are stored in this browser. Accounts with
              passwords, email delivery of invitations, QR scanning and permissions enforced by a server need cloud mode with a
              deployed API. Invitations here can be accepted on this computer only.
            </Note>
          </Panel>
        )}
      </div>
    );
  }

  const owner = ws.members.find((m) => m.id === ws.ownerId);
  const summary = cloud.workspaces.find((w) => w.id === cloud.workspaceId);
  const viewerIsOwner = isCloud ? Boolean(summary?.isOwner) : true;
  const myRoles: Role[] = isCloud ? (ws.myRoles ?? summary?.roles ?? []) : ['owner'];
  const canManageTeam = studio.can('manage-team');
  const canRegisterDevice = canManageTeam || studio.can('contribute-camera');
  const canManageEvents = studio.can('manage-events');

  return (
    <div className="view-grid">
      {modePanel}
      <Panel
        title={`Workspace: ${ws.name}`}
        right={
          <div className="badge-row">
            {isCloud && <Badge tone="ok">CLOUD · SERVER ENFORCED</Badge>}
            <Badge tone="info">STUDIO OWNER: {owner?.name ?? '—'}</Badge>
          </div>
        }
      >
        {isCloud ? (
          <Note>
            Cloud workspace synced from the server. Your roles: {myRoles.map((r) => ROLE_LABELS[r]).join(', ') || 'none'}. The server checks
            your roles for every change. The buttons here also follow your roles, but the server is the authority.
          </Note>
        ) : (
          <Note tone="warn">
            Local workspace mode on this computer. Role rules are enforced here for the local roster only. Switch to cloud mode
            for accounts, shared data and server-enforced roles.
          </Note>
        )}
        <LocalInviteBanner />
        <h3 className="sub">Members ({ws.members.length})</h3>
        <div className="member-list">
          {ws.members.map((m) => {
            const isOwner = m.id === ws.ownerId;
            const canEdit = canManageTeam && !isOwner && (viewerIsOwner || !m.roles.includes('admin'));
            return <MemberRow key={m.id} member={m} isOwner={isOwner} canEdit={canEdit} />;
          })}
        </div>
        <h3 className="sub">Invite a member</h3>
        {canManageTeam ? (
          <>
            <div className="form-row">
              <label className="field grow">
                <span>Email</span>
                <input type="email" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} placeholder="name@example.com" />
              </label>
              <button
                className="btn btn-primary"
                disabled={cloud.busy}
                onClick={() => {
                  void Promise.resolve(studio.inviteMember(inviteEmail, inviteRoles)).then((inv) => {
                    if (inv) setInviteEmail('');
                  });
                }}
              >
                Create invitation
              </button>
            </div>
            <RolePicker value={inviteRoles} onChange={setInviteRoles} />
            <p className="muted small">
              Invitations expire after {INVITE_TTL_HOURS} hours. The code and secure link can be shared by email, chat or as a QR code.
              {isCloud ? ' The server stores only a hash of the code and shows the full code once.' : ''}
            </p>
          </>
        ) : (
          <Note tone="warn">Your role cannot invite or change members. Ask a Studio Owner or Administrator.</Note>
        )}
        <h3 className="sub">Invitations ({ws.invitations.length})</h3>
        {ws.invitations.length === 0 ? (
          <Empty>No invitations yet.</Empty>
        ) : (
          <div className="inv-list">
            {[...ws.invitations].reverse().map((inv) => (
              <InvitationRow key={inv.id} inv={inv} isCloud={isCloud} canManage={canManageTeam} />
            ))}
          </div>
        )}

        <h3 className="sub">Registered devices ({ws.devices.length})</h3>
        {canRegisterDevice ? (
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
              disabled={cloud.busy}
              onClick={() => {
                void studio.registerDeviceNow(deviceName, deviceKind);
                setDeviceName('');
              }}
            >
              Register device
            </button>
          </div>
        ) : (
          <Note tone="warn">Your role cannot register devices.</Note>
        )}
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
                {!d.revoked && canManageTeam && (
                  <button className="btn btn-mini btn-danger" onClick={() => void studio.revokeDeviceById(d.id)}>Revoke</button>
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
                      {!!ev.sharedScenes?.length && <button className="btn btn-mini" title="Refresh shared text layers on this device" onClick={() => studio.importEventScenes(ev.id)}>Sync text scenes</button>}
                      {canManageEvents && (
                        <button className="btn btn-mini" onClick={() => studio.publishEventScenes(ev.id)}>Publish text scenes</button>
                      )}
                      {canManageEvents && (
                        <button className="btn btn-mini btn-danger" onClick={() => void studio.deleteEvent(ev.id)}>Delete</button>
                      )}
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
