import { describe, expect, it } from 'vitest';
import { CloudApi, CloudApiError, isOfflineError, mapCloudWorkspace, type CloudWorkspacePayload } from './cloud';
import { can } from './logic';

function fakeFetch(responses: { status?: number; body?: unknown; throw?: boolean }[]) {
  const calls: { url: string; method: string; headers: Record<string, string>; body: string | undefined }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url: String(input), method: init?.method ?? 'GET', headers, body: typeof init?.body === 'string' ? init.body : undefined });
    const next = responses.shift();
    if (!next || next.throw) throw new Error('network down');
    const status = next.status ?? 200;
    return new Response(JSON.stringify(next.body ?? {}), { status, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;
  return { fetchImpl, calls };
}

const payload: CloudWorkspacePayload = {
  workspace: { id: 'ws_1', name: 'Grace Studio', owner_id: 'acc_owner', created_at: '2026-12-01T00:00:00Z', myRoles: ['owner'], isOwner: true },
  members: [
    { account_id: 'acc_owner', roles: ['owner'], joined_at: '2026-12-01T00:00:00Z', name: 'Ada', email: 'ada@example.com' },
    { account_id: 'acc_tech', roles: ['audio-engineer'], joined_at: '2026-12-02T00:00:00Z', name: 'Tunde', email: 'tunde@example.com' },
  ],
  invitations: [
    { id: 'inv_1', email: 'new@example.com', roles: ['remote-monitor'], code_hint: 'AB12', created_at: '2026-12-03T00:00:00Z', expires_at: '2026-12-04T00:00:00Z', status: 'pending' },
  ],
  devices: [
    { id: 'dev_1', name: 'Front camera', kind: 'camera', owner_account_id: 'acc_owner', registered_at: '2026-12-01T00:00:00Z', revoked: 0 },
  ],
  events: [
    { id: 'evt_1', name: 'Sunday Service', date: '2026-12-06', time: '09:30', scenes: ['sc_1'], captionLanguage: 'pcm', captionMode: 'verbatim', updatedAt: '2026-12-03T00:00:00Z' },
  ],
};

describe('cloud workspace mapping', () => {
  it('maps server data into the studio workspace and event types', () => {
    const { workspace, events } = mapCloudWorkspace(payload);
    expect(workspace.id).toBe('ws_1');
    expect(workspace.ownerId).toBe('acc_owner');
    expect(workspace.myRoles).toEqual(['owner']);
    expect(workspace.members.map((m) => [m.id, m.email, m.roles])).toEqual([
      ['acc_owner', 'ada@example.com', ['owner']],
      ['acc_tech', 'tunde@example.com', ['audio-engineer']],
    ]);
    // Cloud invitation lists never include the plain code, only its last four characters.
    expect(workspace.invitations[0]).toMatchObject({ id: 'inv_1', code: '', codeHint: 'AB12', status: 'pending' });
    expect(workspace.devices[0]).toMatchObject({ id: 'dev_1', ownerMemberId: 'acc_owner', revoked: false });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ id: 'evt_1', name: 'Sunday Service', date: '2026-12-06', time: '09:30', scenes: ['sc_1'], captionLanguage: 'pcm', captionMode: 'verbatim' });
    // Missing optional fields fall back to defaults.
    expect(events[0].recording).toEqual({ audioMaster: true, audioRaw: true, channels: false, video: true });
    expect(events[0].scriptureRefs).toEqual([]);
  });

  it('server roles decide the studio permissions', () => {
    const { workspace } = mapCloudWorkspace({ ...payload, workspace: { ...payload.workspace, myRoles: ['remote-monitor'], isOwner: false } });
    const roles = workspace.myRoles!;
    expect(can(roles, 'view-monitor')).toBe(true);
    expect(can(roles, 'manage-team')).toBe(false);
    expect(can(roles, 'manage-events')).toBe(false);
    expect(can(roles, 'contribute-camera')).toBe(false);
  });
});

describe('CloudApi', () => {
  it('sends the bearer token and JSON body to the right path', async () => {
    const { fetchImpl, calls } = fakeFetch([{ body: { ok: true, roles: ['audio-engineer'] } }]);
    const api = new CloudApi('https://api.example.com///', 'secret-token', fetchImpl);
    const res = await api.changeRoles('ws_1', 'acc_2', ['audio-engineer']);
    expect(res.roles).toEqual(['audio-engineer']);
    expect(calls[0].url).toBe('https://api.example.com/api/workspaces/ws_1/members/acc_2');
    expect(calls[0].method).toBe('PATCH');
    expect(calls[0].headers.Authorization).toBe('Bearer secret-token');
    expect(calls[0].headers['Content-Type']).toBe('application/json');
    expect(JSON.parse(calls[0].body!)).toEqual({ roles: ['audio-engineer'] });
  });

  it('does not send Authorization when signed out', async () => {
    const { fetchImpl, calls } = fakeFetch([{ body: { token: 't', account: { id: 'acc', email: 'a@b.co', name: 'A' } } }]);
    const api = new CloudApi('https://api.example.com', null, fetchImpl);
    await api.login('a@b.co', 'long-enough-password');
    expect(calls[0].headers.Authorization).toBeUndefined();
    expect(calls[0].url).toBe('https://api.example.com/api/auth/login');
  });

  it('turns a server error body into a CloudApiError with the server message', async () => {
    const { fetchImpl } = fakeFetch([{ status: 403, body: { error: 'Your role does not allow this action.' } }]);
    const api = new CloudApi('https://api.example.com', 'token', fetchImpl);
    await expect(api.createInvitation('ws_1', 'x@example.com', ['remote-monitor'])).rejects.toMatchObject({
      status: 403,
      message: 'Your role does not allow this action.',
    });
  });

  it('marks a network failure with status 0 so the studio can fall back to local mode', async () => {
    const { fetchImpl } = fakeFetch([{ throw: true }]);
    const api = new CloudApi('https://api.example.com', 'token', fetchImpl);
    const err = await api.me().catch((e) => e);
    expect(err).toBeInstanceOf(CloudApiError);
    expect(err.status).toBe(0);
    expect(isOfflineError(err)).toBe(true);
  });

  it('accepts an invitation code through the public endpoint', async () => {
    const { fetchImpl, calls } = fakeFetch([{ body: { workspaceId: 'ws_1', roles: ['remote-monitor'] } }]);
    const api = new CloudApi('https://api.example.com', 'token', fetchImpl);
    await api.acceptInvitation('ABC123');
    expect(calls[0].url).toBe('https://api.example.com/api/invitations/accept');
    expect(calls[0].method).toBe('POST');
    expect(JSON.parse(calls[0].body!)).toEqual({ code: 'ABC123' });
  });
});
