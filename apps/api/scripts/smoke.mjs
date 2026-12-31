// Local API smoke test: runs the real Worker with `wrangler dev --local` against a
// fresh local D1 database, then checks the main auth, workspace, invitation, role,
// device and event routes (save, update, delete, role change, device register/revoke,
// invitation revoke) over HTTP. No Cloudflare account or network access is needed.
//
// Run with: npm run api:smoke

import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
function findWranglerBin(startDir) {
  // Wrangler may be installed in the workspace root (npm workspaces hoist it).
  let dir = startDir;
  while (true) {
    const candidate = join(dir, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) throw new Error('wrangler is not installed. Run npm install first.');
    dir = parent;
  }
}

const wranglerBin = findWranglerBin(apiDir);
const persistenceDir = mkdtempSync(join(tmpdir(), 'lumacast-smoke-'));
const stamp = `${Date.now()}${Math.floor(Math.random() * 1000)}`;

function freePort() {
  return new Promise((resolvePort, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolvePort(port));
    });
  });
}

function runWrangler(args, options = {}) {
  return execFileSync(process.execPath, [wranglerBin, ...args], {
    cwd: apiDir,
    stdio: options.stdio ?? 'pipe',
    encoding: 'utf8',
  });
}

function migrateLocal() {
  runWrangler(
    ['d1', 'execute', 'lumacast', '--local', '--persist-to', persistenceDir, '--file=migrations/0001_init.sql'],
    { stdio: 'pipe' },
  );
}

async function waitForHealth(base, child, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'no response yet';
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw new Error(`wrangler dev exited early with code ${child.exitCode}`);
    try {
      const res = await fetch(`${base}/api/health`);
      if (res.ok) return;
      lastError = `HTTP ${res.status}`;
    } catch (error) {
      lastError = error.message;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`wrangler dev did not become ready: ${lastError}`);
}

async function main() {
  const port = await freePort();
  console.log('Starting wrangler dev with local D1...');
  const base = `http://127.0.0.1:${port}`;

  migrateLocal();

  let devOutput = '';
  const child = spawn(
    process.execPath,
    [wranglerBin, 'dev', '--local', '--ip', '127.0.0.1', '--port', String(port), '--persist-to', persistenceDir],
    { cwd: apiDir, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  child.stdout.on('data', (d) => { devOutput += d; });
  child.stderr.on('data', (d) => { devOutput += d; });

  const results = [];
  const failures = [];
  const check = async (name, fn) => {
    try {
      await fn();
      results.push(`PASS  ${name}`);
      console.log(`PASS  ${name}`);
    } catch (error) {
      failures.push(name);
      results.push(`FAIL  ${name}: ${error.message}`);
      console.log(`FAIL  ${name}: ${error.message}`);
    }
  };

  const api = async (method, path, body, token) => {
    const headers = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (token) headers.authorization = `Bearer ${token}`;
    const res = await fetch(`${base}${path}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    let data = null;
    try { data = await res.json(); } catch { /* empty body */ }
    return { status: res.status, data };
  };

  const expect = (cond, message, extra) => {
    if (!cond) {
      const detail = extra === undefined ? '' : ` -> ${JSON.stringify(extra)}`;
      throw new Error(`${message}${detail}`);
    }
  };

  try {
    await waitForHealth(base, child);

    const ownerEmail = `owner-${stamp}@smoke.test`;
    const monitorEmail = `monitor-${stamp}@smoke.test`;
    const password = 'smoke-password-123';
    let ownerId = '';
    let monitorId = '';
    let ownerToken = '';
    let monitorToken = '';
    let workspaceId = '';
    let inviteCode = '';
    let eventId = '';
    let deviceId = '';

    await check('health responds', async () => {
      const r = await api('GET', '/api/health');
      expect(r.status === 200 && r.data?.ok === true, `expected ok health, got ${r.status}`, r.data);
    });

    await check('register owner', async () => {
      const r = await api('POST', '/api/auth/register', { name: 'Owner', email: ownerEmail, password });
      expect(r.status === 201, `expected 201, got ${r.status}`, r.data);
      expect(typeof r.data?.token === 'string' && r.data.token.length > 10, 'missing token', r.data);
      ownerToken = r.data.token;
      ownerId = r.data.account?.id;
    });

    await check('create workspace', async () => {
      const r = await api('POST', '/api/workspaces', { name: 'Smoke Studio' }, ownerToken);
      expect(r.status === 201, `expected 201, got ${r.status}`, r.data);
      expect(Array.isArray(r.data?.workspace?.roles) && r.data.workspace.roles.includes('owner'), 'workspace roles missing owner', r.data);
      workspaceId = r.data.workspace.id;
    });

    await check('owner invites monitor', async () => {
      const r = await api('POST', `/api/workspaces/${workspaceId}/invitations`, { email: monitorEmail, roles: ['remote-monitor'] }, ownerToken);
      expect(r.status === 201, `expected 201, got ${r.status}`, r.data);
      expect(typeof r.data?.invitation?.code === 'string' && r.data.invitation.code.length > 0, 'invite code missing', r.data);
      expect(r.data.invitation.roles.includes('remote-monitor'), 'invite roles wrong', r.data.invitation);
      inviteCode = r.data.invitation.code;
    });

    await check('register monitor and accept invite', async () => {
      const reg = await api('POST', '/api/auth/register', { name: 'Monitor', email: monitorEmail, password });
      expect(reg.status === 201, `register expected 201, got ${reg.status}`, reg.data);
      monitorToken = reg.data.token;
      monitorId = reg.data.account?.id;
      const r = await api('POST', '/api/invitations/accept', { code: inviteCode }, monitorToken);
      expect(r.status === 200, `accept expected 200, got ${r.status}`, r.data);
      expect(r.data?.workspaceId === workspaceId, 'accepted workspace id mismatch', r.data);
      expect(r.data?.roles?.includes('remote-monitor'), 'accepted roles wrong', r.data);
    });

    await check('monitor is blocked from inviting (403)', async () => {
      const r = await api('POST', `/api/workspaces/${workspaceId}/invitations`, { email: `blocked-${stamp}@smoke.test`, roles: ['remote-monitor'] }, monitorToken);
      expect(r.status === 403, `expected 403, got ${r.status}`, r.data);
    });

    await check('monitor is blocked from saving an event (403)', async () => {
      const r = await api('PUT', `/api/workspaces/${workspaceId}/events/new`, { name: 'Blocked Event' }, monitorToken);
      expect(r.status === 403, `expected 403, got ${r.status}`, r.data);
    });

    await check('owner saves an event', async () => {
      const r = await api('PUT', `/api/workspaces/${workspaceId}/events/new`, { name: 'Smoke Service', date: '2027-01-03' }, ownerToken);
      expect(r.status === 201, `expected 201, got ${r.status}`, r.data);
      expect(typeof r.data?.event?.id === 'string' && r.data.event.id.startsWith('evt_'), 'event id missing', r.data);
      expect(r.data.event.name === 'Smoke Service', 'event name mismatch', r.data);
      eventId = r.data.event.id;
    });

    await check('monitor reads workspace with server roles and event', async () => {
      const r = await api('GET', `/api/workspaces/${workspaceId}`, undefined, monitorToken);
      expect(r.status === 200, `expected 200, got ${r.status}`, r.data);
      expect(r.data?.workspace?.myRoles?.includes('remote-monitor'), 'myRoles missing remote-monitor', r.data?.workspace);
      expect(r.data?.members?.length === 2, `expected 2 members, got ${r.data?.members?.length}`, r.data?.members);
      expect(r.data?.invitations?.length === 0, 'monitor must not see invitations', r.data?.invitations);
      expect(r.data?.events?.length === 1 && r.data.events[0].name === 'Smoke Service', 'saved event not listed', r.data?.events);
    });

    await check('used invite code is rejected (409 or 410)', async () => {
      const r = await api('POST', '/api/invitations/accept', { code: inviteCode }, monitorToken);
      expect(r.status === 409 || r.status === 410, `expected 409 or 410, got ${r.status}`, r.data);
    });

    await check('monitor is blocked from updating the event (403)', async () => {
      const r = await api('PUT', `/api/workspaces/${workspaceId}/events/${eventId}`, { name: 'Hacked Event' }, monitorToken);
      expect(r.status === 403, `expected 403, got ${r.status}`, r.data);
    });

    await check('owner updates the event', async () => {
      const r = await api('PUT', `/api/workspaces/${workspaceId}/events/${eventId}`, { name: 'Smoke Service Updated', date: '2027-01-04' }, ownerToken);
      expect(r.status === 200, `expected 200, got ${r.status}`, r.data);
      expect(r.data?.event?.id === eventId, 'event id changed', r.data);
      expect(r.data?.event?.name === 'Smoke Service Updated', 'event name not updated', r.data);
    });

    await check('updated event is listed', async () => {
      const r = await api('GET', `/api/workspaces/${workspaceId}`, undefined, ownerToken);
      expect(r.status === 200, `expected 200, got ${r.status}`, r.data);
      const evt = r.data?.events?.find((e) => e.id === eventId);
      expect(evt?.name === 'Smoke Service Updated', 'updated event not listed', r.data?.events);
      expect(evt?.date === '2027-01-04', 'updated event date not saved', evt);
    });

    await check('monitor is blocked from deleting the event (403)', async () => {
      const r = await api('DELETE', `/api/workspaces/${workspaceId}/events/${eventId}`, undefined, monitorToken);
      expect(r.status === 403, `expected 403, got ${r.status}`, r.data);
    });

    await check('owner deletes the event', async () => {
      const r = await api('DELETE', `/api/workspaces/${workspaceId}/events/${eventId}`, undefined, ownerToken);
      expect(r.status === 200 && r.data?.ok === true, `expected 200 ok, got ${r.status}`, r.data);
      const list = await api('GET', `/api/workspaces/${workspaceId}`, undefined, ownerToken);
      expect(list.data?.events?.length === 0, 'deleted event still listed', list.data?.events);
    });

    await check('deleting a missing event fails (404)', async () => {
      const r = await api('DELETE', `/api/workspaces/${workspaceId}/events/${eventId}`, undefined, ownerToken);
      expect(r.status === 404, `expected 404, got ${r.status}`, r.data);
    });

    await check('monitor is blocked from changing roles (403)', async () => {
      const r = await api('PATCH', `/api/workspaces/${workspaceId}/members/${monitorId}`, { roles: ['admin'] }, monitorToken);
      expect(r.status === 403, `expected 403, got ${r.status}`, r.data);
    });

    await check('owner role cannot be changed (403)', async () => {
      const r = await api('PATCH', `/api/workspaces/${workspaceId}/members/${ownerId}`, { roles: ['admin'] }, ownerToken);
      expect(r.status === 403, `expected 403, got ${r.status}`, r.data);
    });

    await check('owner changes member role', async () => {
      const r = await api('PATCH', `/api/workspaces/${workspaceId}/members/${monitorId}`, { roles: ['audio-engineer'] }, ownerToken);
      expect(r.status === 200, `expected 200, got ${r.status}`, r.data);
      expect(Array.isArray(r.data?.roles) && r.data.roles.includes('audio-engineer'), 'new roles missing', r.data);
      const view = await api('GET', `/api/workspaces/${workspaceId}`, undefined, monitorToken);
      expect(view.data?.workspace?.myRoles?.includes('audio-engineer'), 'myRoles not updated', view.data?.workspace);
      expect(!view.data?.workspace?.myRoles?.includes('remote-monitor'), 'old role still present', view.data?.workspace);
    });

    await check('owner registers a device', async () => {
      const r = await api('POST', `/api/workspaces/${workspaceId}/devices`, { name: 'Stage Camera', kind: 'camera' }, ownerToken);
      expect(r.status === 201, `expected 201, got ${r.status}`, r.data);
      expect(typeof r.data?.device?.id === 'string' && r.data.device.id.startsWith('dev_'), 'device id missing', r.data);
      expect(r.data.device.revoked === 0, 'new device must not be revoked', r.data.device);
      deviceId = r.data.device.id;
    });

    await check('member without device permission is blocked (403)', async () => {
      const r = await api('POST', `/api/workspaces/${workspaceId}/devices`, { name: 'Extra Camera', kind: 'camera' }, monitorToken);
      expect(r.status === 403, `expected 403, got ${r.status}`, r.data);
    });

    await check('non-owner is blocked from revoking a device (403)', async () => {
      const r = await api('DELETE', `/api/workspaces/${workspaceId}/devices/${deviceId}`, undefined, monitorToken);
      expect(r.status === 403, `expected 403, got ${r.status}`, r.data);
    });

    await check('owner revokes the device', async () => {
      const r = await api('DELETE', `/api/workspaces/${workspaceId}/devices/${deviceId}`, undefined, ownerToken);
      expect(r.status === 200 && r.data?.ok === true, `expected 200 ok, got ${r.status}`, r.data);
      const view = await api('GET', `/api/workspaces/${workspaceId}`, undefined, ownerToken);
      const dev = view.data?.devices?.find((d) => d.id === deviceId);
      expect(dev && dev.revoked === 1, 'device not marked revoked', view.data?.devices);
    });

    const revokedEmail = `revoked-${stamp}@smoke.test`;
    let revokedInviteId = '';
    let revokedInviteCode = '';

    await check('owner creates a second invitation', async () => {
      const r = await api('POST', `/api/workspaces/${workspaceId}/invitations`, { email: revokedEmail, roles: ['remote-monitor'] }, ownerToken);
      expect(r.status === 201, `expected 201, got ${r.status}`, r.data);
      expect(typeof r.data?.invitation?.id === 'string', 'invitation id missing', r.data);
      revokedInviteId = r.data.invitation.id;
      revokedInviteCode = r.data.invitation.code;
    });

    await check('non-owner is blocked from revoking an invitation (403)', async () => {
      const r = await api('DELETE', `/api/workspaces/${workspaceId}/invitations/${revokedInviteId}`, undefined, monitorToken);
      expect(r.status === 403, `expected 403, got ${r.status}`, r.data);
    });

    await check('owner revokes the invitation', async () => {
      const r = await api('DELETE', `/api/workspaces/${workspaceId}/invitations/${revokedInviteId}`, undefined, ownerToken);
      expect(r.status === 200 && r.data?.ok === true, `expected 200 ok, got ${r.status}`, r.data);
      const view = await api('GET', `/api/workspaces/${workspaceId}`, undefined, ownerToken);
      const inv = view.data?.invitations?.find((i) => i.id === revokedInviteId);
      expect(inv?.status === 'revoked', 'invitation not marked revoked', view.data?.invitations);
    });

    await check('revoked invite code is rejected (410)', async () => {
      const reg = await api('POST', '/api/auth/register', { name: 'Revoked', email: revokedEmail, password });
      expect(reg.status === 201, `register expected 201, got ${reg.status}`, reg.data);
      const r = await api('POST', '/api/invitations/accept', { code: revokedInviteCode }, reg.data.token);
      expect(r.status === 410, `expected 410, got ${r.status}`, r.data);
    });
  } catch (error) {
    failures.push('setup');
    console.log(`FAIL  setup: ${error.message}`);
    if (devOutput.trim()) {
      const tail = devOutput.trim().split('\n').slice(-15).join('\n');
      console.log(`--- wrangler dev output (tail) ---\n${tail}`);
    }
  } finally {
    child.kill('SIGTERM');
    await new Promise((r) => {
      const timer = setTimeout(() => { child.kill('SIGKILL'); r(); }, 3000);
      child.once('exit', () => { clearTimeout(timer); r(); });
    });
    rmSync(persistenceDir, { recursive: true, force: true });
  }

  console.log(`\n${results.length - failures.length} passed, ${failures.length} failed`);
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error) => {
  console.error(`Smoke test crashed: ${error.stack ?? error.message}`);
  process.exitCode = 1;
});
