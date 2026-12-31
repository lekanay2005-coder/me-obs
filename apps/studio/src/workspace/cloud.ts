// Client for the LumaCast Cloudflare API (Cloud account, workspace sync, roles, invitations, events).
// The server is the authority for roles and permissions. This module only calls it and maps replies
// into the studio's data types. Network errors use status 0 so callers can fall back to local mode.

import { createEvent, type EventConfig, type Invitation, type Member, type RegisteredDevice, type Role, type Workspace } from './logic';

export interface CloudAccount {
  id: string;
  email: string;
  name: string;
}

export interface CloudWorkspaceSummary {
  id: string;
  name: string;
  isOwner: boolean;
  roles: Role[];
}

export interface CloudInvitation {
  id: string;
  email: string;
  roles: Role[];
  code?: string;
  code_hint?: string;
  created_at?: string;
  expires_at: string;
  status: 'pending' | 'accepted' | 'revoked';
}

export interface CloudDevice {
  id: string;
  name: string;
  kind: 'desktop' | 'camera' | 'audio';
  owner_account_id: string | null;
  registered_at: string;
  revoked: number | boolean;
}

export interface CloudWorkspacePayload {
  workspace: { id: string; name: string; owner_id: string; created_at?: string; myRoles: Role[]; isOwner: boolean };
  members: { account_id: string; roles: Role[]; joined_at: string; name: string; email: string }[];
  invitations: CloudInvitation[];
  devices: CloudDevice[];
  events: (Partial<EventConfig> & { id: string; updatedAt?: string })[];
}

export interface CloudMe {
  account: CloudAccount;
  workspaces: CloudWorkspaceSummary[];
}

export type CloudEventInput = Omit<EventConfig, 'id'> & { id?: string };

export class CloudApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message);
    this.name = 'CloudApiError';
  }
}

/** True when the API could not be reached (no HTTP response). */
export function isOfflineError(err: unknown): boolean {
  return err instanceof CloudApiError && err.status === 0;
}

/** Map a cloud workspace reply into the studio's Workspace and event list. */
export function mapCloudWorkspace(payload: CloudWorkspacePayload): { workspace: Workspace; events: EventConfig[] } {
  const ws = payload.workspace;
  const members: Member[] = (payload.members ?? []).map((m) => ({
    id: m.account_id,
    name: m.name,
    email: m.email,
    roles: m.roles,
    status: 'active',
    joinedAt: m.joined_at,
  }));
  const invitations: Invitation[] = (payload.invitations ?? []).map((i) => ({
    id: i.id,
    email: i.email,
    roles: i.roles,
    code: i.code ?? '',
    codeHint: i.code_hint,
    createdAt: i.created_at ?? '',
    expiresAt: i.expires_at,
    status: i.status,
  }));
  const devices: RegisteredDevice[] = (payload.devices ?? []).map((d) => ({
    id: d.id,
    name: d.name,
    kind: d.kind,
    ownerMemberId: d.owner_account_id,
    registeredAt: d.registered_at,
    revoked: Boolean(d.revoked),
    lastSeenAt: null,
  }));
  const events = (payload.events ?? []).map((raw) => {
    const ev = createEvent({
      ...raw,
      name: typeof raw.name === 'string' && raw.name.trim() ? raw.name : 'Untitled event',
      date: typeof raw.date === 'string' ? raw.date : '',
      time: typeof raw.time === 'string' ? raw.time : '00:00',
      id: raw.id,
    });
    return ev;
  });
  return {
    workspace: {
      id: ws.id,
      name: ws.name,
      ownerId: ws.owner_id,
      createdAt: ws.created_at ?? '',
      members,
      invitations,
      devices,
      myRoles: ws.myRoles,
    },
    events,
  };
}

export class CloudApi {
  private readonly base: string;

  constructor(
    apiUrl: string,
    private readonly token: string | null = null,
    private readonly fetchImpl: typeof fetch = (...args) => fetch(...args),
  ) {
    this.base = apiUrl.trim().replace(/\/+$/, '');
  }

  private async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = {};
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    let res: Response;
    try {
      res = await this.fetchImpl(`${this.base}/api${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch {
      throw new CloudApiError(0, 'Cannot reach the cloud API. Check the API address and your connection.');
    }
    const data = (await res.json().catch(() => null)) as (T & { error?: string }) | null;
    if (!res.ok) throw new CloudApiError(res.status, data?.error ?? `The server returned an error (${res.status}).`);
    return data as T;
  }

  register(name: string, email: string, password: string) {
    return this.request<{ token: string; account: CloudAccount }>('POST', '/auth/register', { name, email, password });
  }

  login(email: string, password: string) {
    return this.request<{ token: string; account: CloudAccount }>('POST', '/auth/login', { email, password });
  }

  logout() {
    return this.request<{ ok: true }>('POST', '/auth/logout');
  }

  me() {
    return this.request<CloudMe>('GET', '/me');
  }

  createWorkspace(name: string) {
    return this.request<{ workspace: CloudWorkspaceSummary }>('POST', '/workspaces', { name });
  }

  getWorkspace(id: string) {
    return this.request<CloudWorkspacePayload>('GET', `/workspaces/${encodeURIComponent(id)}`);
  }

  createInvitation(id: string, email: string, roles: Role[], ttlHours?: number) {
    return this.request<{ invitation: { id: string; email: string; roles: Role[]; code: string; expiresAt: string; status: 'pending' } }>(
      'POST',
      `/workspaces/${encodeURIComponent(id)}/invitations`,
      { email, roles, ttlHours },
    );
  }

  revokeInvitation(id: string, invitationId: string) {
    return this.request<{ ok: true }>('DELETE', `/workspaces/${encodeURIComponent(id)}/invitations/${encodeURIComponent(invitationId)}`);
  }

  acceptInvitation(code: string) {
    return this.request<{ workspaceId: string; roles: Role[] }>('POST', '/invitations/accept', { code });
  }

  changeRoles(id: string, memberId: string, roles: Role[]) {
    return this.request<{ ok: true; roles: Role[] }>('PATCH', `/workspaces/${encodeURIComponent(id)}/members/${encodeURIComponent(memberId)}`, { roles });
  }

  removeMember(id: string, memberId: string) {
    return this.request<{ ok: true }>('DELETE', `/workspaces/${encodeURIComponent(id)}/members/${encodeURIComponent(memberId)}`);
  }

  registerDevice(id: string, name: string, kind: RegisteredDevice['kind']) {
    return this.request<{ device: CloudDevice }>('POST', `/workspaces/${encodeURIComponent(id)}/devices`, { name, kind });
  }

  revokeDevice(id: string, deviceId: string) {
    return this.request<{ ok: true }>('DELETE', `/workspaces/${encodeURIComponent(id)}/devices/${encodeURIComponent(deviceId)}`);
  }

  putEvent(id: string, eventId: string, event: CloudEventInput) {
    return this.request<{ event: EventConfig & { id: string } }>('PUT', `/workspaces/${encodeURIComponent(id)}/events/${encodeURIComponent(eventId)}`, event);
  }

  deleteEvent(id: string, eventId: string) {
    return this.request<{ ok: true }>('DELETE', `/workspaces/${encodeURIComponent(id)}/events/${encodeURIComponent(eventId)}`);
  }
}
