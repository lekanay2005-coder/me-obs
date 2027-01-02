// Workspace, roles, invitations and event scheduling. Pure logic, unit-tested.
// NOTE: this local workspace is the studio's offline data model. Real multi-account enforcement
// belongs on the backend; this module defines the same rules so the backend can share them.

import { uid } from '../lib/id';

export type Role =
  | 'owner'
  | 'admin'
  | 'audio-engineer'
  | 'video-engineer'
  | 'streaming-operator'
  | 'camera-contributor'
  | 'remote-monitor';

export type Permission =
  | 'manage-workspace'
  | 'manage-team'
  | 'manage-events'
  | 'control-audio'
  | 'control-video'
  | 'control-streams'
  | 'control-recording'
  | 'control-podcast'
  | 'control-ai'
  | 'view-monitor'
  | 'contribute-camera';

export const ROLE_LABELS: Record<Role, string> = {
  owner: 'Studio Owner',
  admin: 'Studio Administrator',
  'audio-engineer': 'Audio Engineer',
  'video-engineer': 'Video Engineer',
  'streaming-operator': 'Streaming Operator',
  'camera-contributor': 'Camera Contributor',
  'remote-monitor': 'Remote Monitor',
};

export const ROLE_PERMISSIONS: Record<Role, Permission[]> = {
  owner: [
    'manage-workspace', 'manage-team', 'manage-events', 'control-audio', 'control-video', 'control-streams',
    'control-recording', 'control-podcast', 'control-ai', 'view-monitor', 'contribute-camera',
  ],
  admin: [
    'manage-team', 'manage-events', 'control-audio', 'control-video', 'control-streams', 'control-recording',
    'control-podcast', 'control-ai', 'view-monitor', 'contribute-camera',
  ],
  'audio-engineer': ['control-audio', 'control-recording', 'control-ai', 'control-podcast', 'view-monitor'],
  'video-engineer': ['control-video', 'control-recording', 'view-monitor', 'contribute-camera'],
  'streaming-operator': ['control-streams', 'view-monitor'],
  'camera-contributor': ['contribute-camera'],
  'remote-monitor': ['view-monitor'],
};

/** True when at least one of the roles grants the permission. */
export function can(roles: Role[], perm: Permission): boolean {
  return roles.some((r) => ROLE_PERMISSIONS[r]?.includes(perm));
}

export interface Member {
  id: string;
  name: string;
  email: string;
  roles: Role[];
  status: 'active' | 'suspended';
  joinedAt: string;
}

export interface Invitation {
  id: string;
  email: string;
  roles: Role[];
  /** Expiring invitation code (included in the secure link and the QR code). Empty for cloud invitations after creation. */
  code: string;
  /** Last four characters of the code, shown in cloud invitation lists. */
  codeHint?: string;
  expiresAt: string;
  createdAt: string;
  status: 'pending' | 'accepted' | 'revoked';
}

export interface RegisteredDevice {
  id: string;
  name: string;
  kind: 'desktop' | 'camera' | 'audio';
  ownerMemberId: string | null;
  registeredAt: string;
  revoked: boolean;
  /** Last time the device was seen; null = never. */
  lastSeenAt: string | null;
}

export interface Workspace {
  id: string;
  name: string;
  ownerId: string;
  createdAt: string;
  members: Member[];
  invitations: Invitation[];
  devices: RegisteredDevice[];
  /** Roles of the signed-in account in cloud mode. The server returns them and enforces permissions. */
  myRoles?: Role[];
}

export interface RecordingPlan {
  audioMaster: boolean;
  audioRaw: boolean;
  channels: boolean;
  video: boolean;
}

export interface EventConfig {
  /** Portable text-only scene layouts published with an event. Media stays local. */
  sharedScenes?: import('../video/scenes').Scene[];
  id: string;
  name: string;
  /** Local date, YYYY-MM-DD. */
  date: string;
  /** Local time, HH:MM (24 h). */
  time: string;
  studio: string;
  audioDevice: string;
  audioChannels: string;
  scenes: string[];
  cameras: string[];
  destinations: string[];
  recording: RecordingPlan;
  podcast: boolean;
  aiMode: 'off' | 'assistant' | 'auto';
  /** Caption language and mode to prepare for the event. */
  captionLanguage?: 'yo' | 'pcm';
  captionMode?: 'verbatim' | 'translate';
  /** Bible references saved for this event, for example "John 3:16". */
  scriptureRefs?: string[];
  notes: string;
}

export const INVITE_TTL_HOURS = 24;

function randomCode(): string {
  const bytes = new Uint8Array(9);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 12).toUpperCase();
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email));
}

/** The first person to create a workspace becomes its Studio Owner. Others join by invitation. */
export function createWorkspace(name: string, ownerName: string, ownerEmail: string, now = new Date()): Workspace {
  const iso = now.toISOString();
  const owner: Member = {
    id: uid('mem'),
    name: ownerName.trim() || 'Studio Owner',
    email: normalizeEmail(ownerEmail),
    roles: ['owner'],
    status: 'active',
    joinedAt: iso,
  };
  return {
    id: uid('ws'),
    name: name.trim() || 'My Studio',
    ownerId: owner.id,
    createdAt: iso,
    members: [owner],
    invitations: [],
    devices: [],
  };
}

export function createInvitation(email: string, roles: Role[], now = new Date(), ttlHours = INVITE_TTL_HOURS): Invitation {
  const created = now.toISOString();
  const expires = new Date(now.getTime() + ttlHours * 3600 * 1000).toISOString();
  return {
    id: uid('inv'),
    email: normalizeEmail(email),
    roles: roles.length ? roles : ['remote-monitor'],
    code: randomCode(),
    createdAt: created,
    expiresAt: expires,
    status: 'pending',
  };
}

export function isInvitationExpired(inv: Pick<Invitation, 'expiresAt'>, now = new Date()): boolean {
  return new Date(inv.expiresAt).getTime() <= now.getTime();
}

/** An invitation can be accepted only while it is pending and not expired. */
export function isInvitationUsable(inv: Pick<Invitation, 'status' | 'expiresAt'>, now = new Date()): boolean {
  return inv.status === 'pending' && !isInvitationExpired(inv, now);
}

/** Find a pending local invitation by the code in an invite link. */
export function findInvitationByCode(ws: Workspace, code: string, now = new Date()): Invitation | null {
  const wanted = code.trim().toUpperCase();
  if (!wanted) return null;
  return ws.invitations.find((i) => i.code.toUpperCase() === wanted && isInvitationUsable(i, now)) ?? null;
}

export function inviteLink(code: string, origin: string): string {
  const base = origin.replace(/\/+$/, '');
  return `${base}/?invite=${encodeURIComponent(code)}`;
}

/** Accept an invitation: adds the member with the invitation's roles. Owner role is never granted by invite. */
export function acceptInvitation(
  ws: Workspace,
  invitationId: string,
  name: string,
  now = new Date(),
): { workspace: Workspace; member: Member | null; error: string | null } {
  const inv = ws.invitations.find((i) => i.id === invitationId);
  if (!inv) return { workspace: ws, member: null, error: 'Invitation not found.' };
  if (inv.status !== 'pending') return { workspace: ws, member: null, error: 'This invitation is no longer valid.' };
  if (isInvitationExpired(inv, now)) return { workspace: ws, member: null, error: 'This invitation has expired.' };
  if (ws.members.some((m) => m.email === inv.email)) {
    return { workspace: ws, member: null, error: 'A member with this email already exists.' };
  }
  const roles = inv.roles.filter((r) => r !== 'owner');
  const member: Member = {
    id: uid('mem'),
    name: name.trim() || inv.email.split('@')[0],
    email: inv.email,
    roles: roles.length ? roles : ['remote-monitor'],
    status: 'active',
    joinedAt: now.toISOString(),
  };
  return {
    workspace: {
      ...ws,
      members: [...ws.members, member],
      invitations: ws.invitations.map((i) => (i.id === invitationId ? { ...i, status: 'accepted' as const } : i)),
    },
    member,
    error: null,
  };
}

/** Remove a member. The Studio Owner cannot be removed. */
export function removeMember(ws: Workspace, memberId: string): { workspace: Workspace; error: string | null } {
  const member = ws.members.find((m) => m.id === memberId);
  if (!member) return { workspace: ws, error: 'Member not found.' };
  if (member.id === ws.ownerId || member.roles.includes('owner')) {
    return { workspace: ws, error: 'The Studio Owner cannot be removed.' };
  }
  return {
    workspace: {
      ...ws,
      members: ws.members.filter((m) => m.id !== memberId),
      devices: ws.devices.map((d) => (d.ownerMemberId === memberId ? { ...d, revoked: true } : d)),
    },
    error: null,
  };
}

export function changeMemberRoles(ws: Workspace, memberId: string, roles: Role[]): { workspace: Workspace; error: string | null } {
  const member = ws.members.find((m) => m.id === memberId);
  if (!member) return { workspace: ws, error: 'Member not found.' };
  if (member.id === ws.ownerId) return { workspace: ws, error: 'The Studio Owner role cannot be changed.' };
  const clean = roles.filter((r) => r !== 'owner');
  if (clean.length === 0) return { workspace: ws, error: 'Choose at least one role.' };
  return {
    workspace: { ...ws, members: ws.members.map((m) => (m.id === memberId ? { ...m, roles: clean } : m)) },
    error: null,
  };
}

export function registerDevice(ws: Workspace, name: string, kind: RegisteredDevice['kind'], ownerMemberId: string | null, now = new Date()): { workspace: Workspace; device: RegisteredDevice } {
  const device: RegisteredDevice = {
    id: uid('dev'),
    name: name.trim() || `${kind} device`,
    kind,
    ownerMemberId,
    registeredAt: now.toISOString(),
    revoked: false,
    lastSeenAt: now.toISOString(),
  };
  return { workspace: { ...ws, devices: [...ws.devices, device] }, device };
}

/** Revoke a device (for example disconnect a camera). Keeps the record for the audit trail. */
export function revokeDevice(ws: Workspace, deviceId: string): Workspace {
  return { ...ws, devices: ws.devices.map((d) => (d.id === deviceId ? { ...d, revoked: true } : d)) };
}

export function createEvent(partial: Partial<EventConfig> & { name: string; date: string; time: string }): EventConfig {
  return {
    id: uid('evt'),
    studio: '',
    audioDevice: '',
    audioChannels: 'stereo',
    scenes: [],
    cameras: [],
    destinations: [],
    recording: { audioMaster: true, audioRaw: true, channels: false, video: true },
    podcast: true,
    aiMode: 'assistant',
    captionLanguage: 'yo',
    captionMode: 'verbatim',
    scriptureRefs: [],
    notes: '',
    ...partial,
  };
}

/** Local start time of an event. Returns an invalid date when date or time is malformed. */
export function eventStartsAt(ev: Pick<EventConfig, 'date' | 'time'>): Date {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ev.date);
  const tm = /^(\d{2}):(\d{2})$/.exec(ev.time);
  if (!dm || !tm) return new Date(NaN);
  return new Date(Number(dm[1]), Number(dm[2]) - 1, Number(dm[3]), Number(tm[1]), Number(tm[2]), 0, 0);
}

export type EventPhase = 'upcoming' | 'starting-soon' | 'in-progress' | 'ended';

/** Simple phase from clock time (events run for a nominal two hours unless changed). */
export function eventPhase(ev: Pick<EventConfig, 'date' | 'time'>, now = new Date(), durationMinutes = 120): EventPhase {
  const start = eventStartsAt(ev).getTime();
  if (Number.isNaN(start)) return 'upcoming';
  const t = now.getTime();
  if (t < start - 15 * 60 * 1000) return 'upcoming';
  if (t < start) return 'starting-soon';
  if (t <= start + durationMinutes * 60 * 1000) return 'in-progress';
  return 'ended';
}

export function nextEvent(events: EventConfig[], now = new Date()): EventConfig | null {
  const upcoming = events
    .map((e) => ({ e, t: eventStartsAt(e).getTime() }))
    .filter((x) => !Number.isNaN(x.t) && x.t + 120 * 60 * 1000 >= now.getTime())
    .sort((a, b) => a.t - b.t);
  return upcoming[0]?.e ?? null;
}
