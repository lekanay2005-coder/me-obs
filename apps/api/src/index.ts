// LumaCast Studio backend: Cloudflare Worker + D1.
// Enforces authentication, role permissions, invitation expiry, device registration and audit logs.
// Audio processing and local recording stay on the desktop/browser and never depend on this Worker.

import {
  can, canManageRoles, hashPassword, isInviteUsable, isOwner, isValidEmail, isValidPassword, newId, newInviteCode,
  newToken, normalizeEmail, parseRoles, randomBytes, bytesToBase64, rolesForInvitation, sanitizeRoles, sha256Hex,
  verifyPassword, type Role,
} from './rules';

export interface Env {
  DB: D1Database;
  ALLOWED_ORIGINS?: string;
}

interface AccountRow {
  id: string;
  email: string;
  name: string;
}

interface SessionRow extends AccountRow {
  expires_at: string;
}

const SESSION_DAYS = 30;
const MAX_INVITE_TTL_HOURS = 168;

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get('Origin') ?? '';
  const allowed = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const allowOrigin = allowed.includes('*') ? '*' : allowed.includes(origin) ? origin : '';
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    Vary: 'Origin',
  };
  if (allowOrigin) headers['Access-Control-Allow-Origin'] = allowOrigin;
  return headers;
}

function json(req: Request, env: Env, data: unknown, status = 200, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...corsHeaders(req, env), ...extra },
  });
}

function fail(req: Request, env: Env, message: string, status = 400): Response {
  return json(req, env, { error: message }, status);
}

async function readJson<T>(req: Request): Promise<T | null> {
  try {
    return (await req.json()) as T;
  } catch {
    return null;
  }
}

async function authenticate(req: Request, env: Env): Promise<{ account: AccountRow; tokenHash: string } | null> {
  const header = req.headers.get('Authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) return null;
  const tokenHash = await sha256Hex(match[1].trim());
  const row = await env.DB.prepare(
    'SELECT s.expires_at, a.id, a.email, a.name FROM sessions s JOIN accounts a ON a.id = s.account_id WHERE s.token_hash = ?',
  )
    .bind(tokenHash)
    .first<SessionRow>();
  if (!row || new Date(row.expires_at).getTime() <= Date.now()) return null;
  return { account: { id: row.id, email: row.email, name: row.name }, tokenHash };
}

async function rolesIn(env: Env, workspaceId: string, accountId: string): Promise<Role[] | null> {
  const row = await env.DB.prepare('SELECT roles FROM members WHERE workspace_id = ? AND account_id = ?')
    .bind(workspaceId, accountId)
    .first<{ roles: string }>();
  return row ? parseRoles(row.roles) : null;
}

async function audit(env: Env, workspaceId: string | null, accountId: string | null, action: string, detail = ''): Promise<void> {
  await env.DB.prepare('INSERT INTO audit_logs (workspace_id, account_id, action, detail, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(workspaceId, accountId, action, detail, new Date().toISOString())
    .run();
}

async function createSession(env: Env, accountId: string): Promise<string> {
  const token = newToken(32);
  const tokenHash = await sha256Hex(token);
  const now = new Date();
  const expires = new Date(now.getTime() + SESSION_DAYS * 24 * 3600 * 1000);
  await env.DB.prepare('INSERT INTO sessions (token_hash, account_id, created_at, expires_at) VALUES (?, ?, ?, ?)')
    .bind(tokenHash, accountId, now.toISOString(), expires.toISOString())
    .run();
  return token;
}

interface MemberContext {
  account: AccountRow;
  workspaceId: string;
  roles: Role[];
}

type Guard = { ok: true; ctx: MemberContext } | { ok: false; response: Response };

async function requireMember(req: Request, env: Env, workspaceId: string, perm?: Parameters<typeof can>[1]): Promise<Guard> {
  const auth = await authenticate(req, env);
  if (!auth) return { ok: false, response: fail(req, env, 'Sign in first.', 401) };
  const roles = await rolesIn(env, workspaceId, auth.account.id);
  if (!roles) return { ok: false, response: fail(req, env, 'You are not a member of this workspace.', 403) };
  if (perm && !can(roles, perm)) return { ok: false, response: fail(req, env, 'Your role does not allow this action.', 403) };
  return { ok: true, ctx: { account: auth.account, workspaceId, roles } };
}

async function handleRegister(req: Request, env: Env): Promise<Response> {
  const body = await readJson<{ name?: string; email?: string; password?: string }>(req);
  if (!body || !isValidEmail(body.email ?? '')) return fail(req, env, 'Enter a valid email address.');
  if (!isValidPassword(body.password ?? '')) return fail(req, env, 'Use a password of at least 10 characters.');
  const email = normalizeEmail(body.email!);
  const existing = await env.DB.prepare('SELECT id FROM accounts WHERE email = ?').bind(email).first();
  if (existing) return fail(req, env, 'An account with this email already exists.', 409);
  const { hash, salt } = await hashPassword(body.password!);
  const id = newId('acc');
  const now = new Date().toISOString();
  await env.DB.prepare('INSERT INTO accounts (id, email, name, password_hash, password_salt, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .bind(id, email, (body.name ?? '').trim() || email.split('@')[0], hash, salt, now)
    .run();
  await audit(env, null, id, 'account.register', email);
  const token = await createSession(env, id);
  return json(req, env, { token, account: { id, email, name: (body.name ?? '').trim() || email.split('@')[0] } }, 201);
}

async function handleLogin(req: Request, env: Env): Promise<Response> {
  const body = await readJson<{ email?: string; password?: string }>(req);
  if (!body?.email || !body.password) return fail(req, env, 'Enter your email and password.');
  const email = normalizeEmail(body.email);
  const row = await env.DB.prepare('SELECT id, email, name, password_hash, password_salt FROM accounts WHERE email = ?')
    .bind(email)
    .first<AccountRow & { password_hash: string; password_salt: string }>();
  // Always run a hash to keep timing similar for unknown emails.
  const ok = row
    ? await verifyPassword(body.password, row.password_salt, row.password_hash)
    : (await verifyPassword(body.password, bytesToBase64(randomBytes(16)), 'AAAA')).valueOf();
  if (!row || !ok) return fail(req, env, 'Email or password is not correct.', 401);
  const token = await createSession(env, row.id);
  await audit(env, null, row.id, 'account.login', row.email);
  return json(req, env, { token, account: { id: row.id, email: row.email, name: row.name } });
}

async function handleMe(req: Request, env: Env): Promise<Response> {
  const auth = await authenticate(req, env);
  if (!auth) return fail(req, env, 'Sign in first.', 401);
  const { results } = await env.DB.prepare(
    'SELECT w.id, w.name, w.owner_id, m.roles FROM members m JOIN workspaces w ON w.id = m.workspace_id WHERE m.account_id = ? ORDER BY w.created_at',
  )
    .bind(auth.account.id)
    .all<{ id: string; name: string; owner_id: string; roles: string }>();
  return json(req, env, {
    account: auth.account,
    workspaces: (results ?? []).map((w) => ({ id: w.id, name: w.name, isOwner: w.owner_id === auth.account.id, roles: parseRoles(w.roles) })),
  });
}

async function handleCreateWorkspace(req: Request, env: Env): Promise<Response> {
  const auth = await authenticate(req, env);
  if (!auth) return fail(req, env, 'Sign in first.', 401);
  const body = await readJson<{ name?: string }>(req);
  const name = (body?.name ?? '').trim();
  if (!name) return fail(req, env, 'Enter a studio name.');
  const id = newId('ws');
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO workspaces (id, name, owner_id, created_at) VALUES (?, ?, ?, ?)').bind(id, name, auth.account.id, now),
    env.DB.prepare('INSERT INTO members (workspace_id, account_id, roles, joined_at) VALUES (?, ?, ?, ?)').bind(id, auth.account.id, JSON.stringify(['owner']), now),
  ]);
  await audit(env, id, auth.account.id, 'workspace.create', name);
  return json(req, env, { workspace: { id, name, isOwner: true, roles: ['owner'] } }, 201);
}

async function handleGetWorkspace(req: Request, env: Env, wid: string): Promise<Response> {
  const guard = await requireMember(req, env, wid);
  if (!guard.ok) return guard.response;
  const { account, roles } = guard.ctx;
  const ws = await env.DB.prepare('SELECT id, name, owner_id, created_at FROM workspaces WHERE id = ?').bind(wid).first<{ id: string; name: string; owner_id: string; created_at: string }>();
  if (!ws) return fail(req, env, 'Workspace not found.', 404);
  const members = await env.DB.prepare(
    'SELECT m.account_id, m.roles, m.joined_at, a.name, a.email FROM members m JOIN accounts a ON a.id = m.account_id WHERE m.workspace_id = ? ORDER BY m.joined_at',
  )
    .bind(wid)
    .all<{ account_id: string; roles: string; joined_at: string; name: string; email: string }>();
  const devices = await env.DB.prepare('SELECT id, name, kind, owner_account_id, registered_at, revoked FROM devices WHERE workspace_id = ? ORDER BY registered_at')
    .bind(wid)
    .all();
  const events = await env.DB.prepare('SELECT id, data, updated_at FROM events WHERE workspace_id = ? ORDER BY updated_at')
    .bind(wid)
    .all<{ id: string; data: string; updated_at: string }>();
  let invitations: unknown[] = [];
  if (can(roles, 'manage-team')) {
    const inv = await env.DB.prepare('SELECT id, email, roles, code_hint, created_by, created_at, expires_at, status FROM invitations WHERE workspace_id = ? ORDER BY created_at DESC')
      .bind(wid)
      .all();
    invitations = (inv.results ?? []).map((i) => {
      const row = i as { roles: string };
      return { ...i, roles: parseRoles(row.roles) };
    });
  }
  return json(req, env, {
    workspace: { ...ws, myRoles: roles, isOwner: ws.owner_id === account.id },
    members: (members.results ?? []).map((m) => ({ ...m, roles: parseRoles(m.roles) })),
    invitations,
    devices: devices.results ?? [],
    events: (events.results ?? []).map((e) => {
      try {
        return { id: e.id, updatedAt: e.updated_at, ...(JSON.parse(e.data) as Record<string, unknown>) };
      } catch {
        return { id: e.id, updatedAt: e.updated_at };
      }
    }),
  });
}

async function handleCreateInvitation(req: Request, env: Env, wid: string): Promise<Response> {
  const guard = await requireMember(req, env, wid, 'manage-team');
  if (!guard.ok) return guard.response;
  const body = await readJson<{ email?: string; roles?: unknown; ttlHours?: number }>(req);
  if (!body || !isValidEmail(body.email ?? '')) return fail(req, env, 'Enter a valid email address.');
  const email = normalizeEmail(body.email!);
  const roles = rolesForInvitation(body.roles);
  const ttl = Math.min(MAX_INVITE_TTL_HOURS, Math.max(1, Math.round(body.ttlHours ?? 24)));
  const now = new Date();
  const expires = new Date(now.getTime() + ttl * 3600 * 1000);
  const id = newId('inv');
  const code = newInviteCode();
  const codeHash = await sha256Hex(code);
  await env.DB.prepare(
    'INSERT INTO invitations (id, workspace_id, email, roles, code_hash, code_hint, created_by, created_at, expires_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
  )
    .bind(id, wid, email, JSON.stringify(roles), codeHash, code.slice(-4), guard.ctx.account.id, now.toISOString(), expires.toISOString(), 'pending')
    .run();
  await audit(env, wid, guard.ctx.account.id, 'invitation.create', `${email} as ${roles.join(', ')}`);
  // The plain code is returned exactly once. Only its hash is stored.
  return json(req, env, { invitation: { id, email, roles, code, expiresAt: expires.toISOString(), status: 'pending' } }, 201);
}

async function handleAcceptInvitation(req: Request, env: Env): Promise<Response> {
  const auth = await authenticate(req, env);
  if (!auth) return fail(req, env, 'Sign in first.', 401);
  const body = await readJson<{ code?: string }>(req);
  const code = (body?.code ?? '').trim().toUpperCase();
  if (!code) return fail(req, env, 'Enter the invitation code.');
  const codeHash = await sha256Hex(code);
  const inv = await env.DB.prepare('SELECT id, workspace_id, email, roles, status, expires_at FROM invitations WHERE code_hash = ?')
    .bind(codeHash)
    .first<{ id: string; workspace_id: string; email: string; roles: string; status: string; expires_at: string }>();
  if (!inv) return fail(req, env, 'This invitation code is not valid.', 404);
  if (!isInviteUsable(inv)) return fail(req, env, 'This invitation has expired or was revoked.', 410);
  if (inv.email !== auth.account.email) return fail(req, env, 'This invitation was sent to a different email address.', 403);
  const existing = await rolesIn(env, inv.workspace_id, auth.account.id);
  if (existing) return fail(req, env, 'You are already a member of this workspace.', 409);
  const roles = rolesForInvitation(JSON.parse(inv.roles));
  const now = new Date().toISOString();
  await env.DB.batch([
    env.DB.prepare('INSERT INTO members (workspace_id, account_id, roles, joined_at) VALUES (?, ?, ?, ?)').bind(inv.workspace_id, auth.account.id, JSON.stringify(roles), now),
    env.DB.prepare("UPDATE invitations SET status = 'accepted' WHERE id = ?").bind(inv.id),
  ]);
  await audit(env, inv.workspace_id, auth.account.id, 'invitation.accept', inv.email);
  return json(req, env, { workspaceId: inv.workspace_id, roles });
}

async function handleRevokeInvitation(req: Request, env: Env, wid: string, id: string): Promise<Response> {
  const guard = await requireMember(req, env, wid, 'manage-team');
  if (!guard.ok) return guard.response;
  const res = await env.DB.prepare("UPDATE invitations SET status = 'revoked' WHERE id = ? AND workspace_id = ? AND status = 'pending'").bind(id, wid).run();
  if (!res.meta.changes) return fail(req, env, 'Invitation not found or already used.', 404);
  await audit(env, wid, guard.ctx.account.id, 'invitation.revoke', id);
  return json(req, env, { ok: true });
}

async function handleChangeRoles(req: Request, env: Env, wid: string, memberId: string): Promise<Response> {
  const guard = await requireMember(req, env, wid, 'manage-team');
  if (!guard.ok) return guard.response;
  const body = await readJson<{ roles?: unknown }>(req);
  const roles = sanitizeRoles(body?.roles, false);
  if (roles.length === 0) return fail(req, env, 'Choose at least one role.');
  const target = await rolesIn(env, wid, memberId);
  if (!target) return fail(req, env, 'Member not found.', 404);
  if (isOwner(target)) return fail(req, env, 'The Studio Owner role cannot be changed.', 403);
  if (!isOwner(guard.ctx.roles) && target.includes('admin')) return fail(req, env, 'Only the Studio Owner can change an administrator.', 403);
  if (!canManageRoles(guard.ctx.roles, roles)) return fail(req, env, 'Your role cannot assign these roles.', 403);
  await env.DB.prepare('UPDATE members SET roles = ? WHERE workspace_id = ? AND account_id = ?').bind(JSON.stringify(roles), wid, memberId).run();
  await audit(env, wid, guard.ctx.account.id, 'member.roles', `${memberId} -> ${roles.join(', ')}`);
  return json(req, env, { ok: true, roles });
}

async function handleRemoveMember(req: Request, env: Env, wid: string, memberId: string): Promise<Response> {
  const guard = await requireMember(req, env, wid, 'manage-team');
  if (!guard.ok) return guard.response;
  const target = await rolesIn(env, wid, memberId);
  if (!target) return fail(req, env, 'Member not found.', 404);
  if (isOwner(target)) return fail(req, env, 'The Studio Owner cannot be removed.', 403);
  if (!isOwner(guard.ctx.roles) && target.includes('admin')) return fail(req, env, 'Only the Studio Owner can remove an administrator.', 403);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM members WHERE workspace_id = ? AND account_id = ?').bind(wid, memberId),
    env.DB.prepare('UPDATE devices SET revoked = 1 WHERE workspace_id = ? AND owner_account_id = ?').bind(wid, memberId),
  ]);
  await audit(env, wid, guard.ctx.account.id, 'member.remove', memberId);
  return json(req, env, { ok: true });
}

async function handleRegisterDevice(req: Request, env: Env, wid: string): Promise<Response> {
  const guard = await requireMember(req, env, wid);
  if (!guard.ok) return guard.response;
  if (!can(guard.ctx.roles, 'manage-team') && !can(guard.ctx.roles, 'contribute-camera')) {
    return fail(req, env, 'Your role cannot register devices.', 403);
  }
  const body = await readJson<{ name?: string; kind?: string }>(req);
  const kind = body?.kind === 'desktop' || body?.kind === 'camera' || body?.kind === 'audio' ? body.kind : null;
  if (!kind) return fail(req, env, 'Device kind must be desktop, camera or audio.');
  const id = newId('dev');
  const now = new Date().toISOString();
  await env.DB.prepare('INSERT INTO devices (id, workspace_id, name, kind, owner_account_id, registered_at, revoked) VALUES (?, ?, ?, ?, ?, ?, 0)')
    .bind(id, wid, (body?.name ?? '').trim() || `${kind} device`, kind, guard.ctx.account.id, now)
    .run();
  await audit(env, wid, guard.ctx.account.id, 'device.register', `${kind}: ${(body?.name ?? '').trim()}`);
  return json(req, env, { device: { id, name: (body?.name ?? '').trim() || `${kind} device`, kind, owner_account_id: guard.ctx.account.id, registered_at: now, revoked: 0 } }, 201);
}

async function handleRevokeDevice(req: Request, env: Env, wid: string, id: string): Promise<Response> {
  const guard = await requireMember(req, env, wid, 'manage-team');
  if (!guard.ok) return guard.response;
  const res = await env.DB.prepare('UPDATE devices SET revoked = 1 WHERE id = ? AND workspace_id = ?').bind(id, wid).run();
  if (!res.meta.changes) return fail(req, env, 'Device not found.', 404);
  await audit(env, wid, guard.ctx.account.id, 'device.revoke', id);
  return json(req, env, { ok: true });
}

async function handlePutEvent(req: Request, env: Env, wid: string, eventId: string): Promise<Response> {
  const guard = await requireMember(req, env, wid, 'manage-events');
  if (!guard.ok) return guard.response;
  const body = await readJson<Record<string, unknown>>(req);
  if (!body || typeof body.name !== 'string' || !body.name.trim()) return fail(req, env, 'The event needs a name.');
  if (eventId !== 'new') {
    // Never let an event id from another workspace be overwritten through this route.
    const existing = await env.DB.prepare('SELECT workspace_id FROM events WHERE id = ?').bind(eventId).first<{ workspace_id: string }>();
    if (existing && existing.workspace_id !== wid) return fail(req, env, 'Event not found.', 404);
  }
  const id = eventId === 'new' ? newId('evt') : eventId;
  const data = JSON.stringify({ ...body, id, updatedBy: guard.ctx.account.id });
  await env.DB.prepare(
    'INSERT INTO events (id, workspace_id, data, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at',
  )
    .bind(id, wid, data, new Date().toISOString())
    .run();
  await audit(env, wid, guard.ctx.account.id, 'event.save', `${id} ${String(body.name)}`);
  return json(req, env, { event: { ...body, id } }, eventId === 'new' ? 201 : 200);
}

async function handleDeleteEvent(req: Request, env: Env, wid: string, eventId: string): Promise<Response> {
  const guard = await requireMember(req, env, wid, 'manage-events');
  if (!guard.ok) return guard.response;
  const res = await env.DB.prepare('DELETE FROM events WHERE id = ? AND workspace_id = ?').bind(eventId, wid).run();
  if (!res.meta.changes) return fail(req, env, 'Event not found.', 404);
  await audit(env, wid, guard.ctx.account.id, 'event.delete', eventId);
  return json(req, env, { ok: true });
}

async function handleAudit(req: Request, env: Env, wid: string): Promise<Response> {
  const guard = await requireMember(req, env, wid, 'manage-team');
  if (!guard.ok) return guard.response;
  const { results } = await env.DB.prepare('SELECT id, account_id, action, detail, created_at FROM audit_logs WHERE workspace_id = ? ORDER BY id DESC LIMIT 100')
    .bind(wid)
    .all();
  return json(req, env, { logs: results ?? [] });
}

async function route(req: Request, env: Env): Promise<Response> {
  const url = new URL(req.url);
  const path = url.pathname.replace(/\/+$/, '') || '/';
  const method = req.method.toUpperCase();
  let m: RegExpExecArray | null;

  if (path === '/api/health') return json(req, env, { ok: true, service: 'lumacast-api' });
  if (method === 'POST' && path === '/api/auth/register') return handleRegister(req, env);
  if (method === 'POST' && path === '/api/auth/login') return handleLogin(req, env);
  if (method === 'POST' && path === '/api/auth/logout') {
    const auth = await authenticate(req, env);
    if (!auth) return fail(req, env, 'Sign in first.', 401);
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(auth.tokenHash).run();
    await audit(env, null, auth.account.id, 'account.logout');
    return json(req, env, { ok: true });
  }
  if (method === 'GET' && path === '/api/me') return handleMe(req, env);
  if (method === 'POST' && path === '/api/workspaces') return handleCreateWorkspace(req, env);
  if (method === 'POST' && path === '/api/invitations/accept') return handleAcceptInvitation(req, env);

  if ((m = /^\/api\/workspaces\/([^/]+)$/.exec(path)) && method === 'GET') return handleGetWorkspace(req, env, m[1]);
  if ((m = /^\/api\/workspaces\/([^/]+)\/invitations$/.exec(path)) && method === 'POST') return handleCreateInvitation(req, env, m[1]);
  if ((m = /^\/api\/workspaces\/([^/]+)\/invitations\/([^/]+)$/.exec(path)) && method === 'DELETE') return handleRevokeInvitation(req, env, m[1], m[2]);
  if ((m = /^\/api\/workspaces\/([^/]+)\/members\/([^/]+)$/.exec(path))) {
    if (method === 'PATCH') return handleChangeRoles(req, env, m[1], m[2]);
    if (method === 'DELETE') return handleRemoveMember(req, env, m[1], m[2]);
  }
  if ((m = /^\/api\/workspaces\/([^/]+)\/devices$/.exec(path)) && method === 'POST') return handleRegisterDevice(req, env, m[1]);
  if ((m = /^\/api\/workspaces\/([^/]+)\/devices\/([^/]+)$/.exec(path)) && method === 'DELETE') return handleRevokeDevice(req, env, m[1], m[2]);
  if ((m = /^\/api\/workspaces\/([^/]+)\/events\/([^/]+)$/.exec(path))) {
    if (method === 'PUT') return handlePutEvent(req, env, m[1], m[2]);
    if (method === 'DELETE') return handleDeleteEvent(req, env, m[1], m[2]);
  }
  if ((m = /^\/api\/workspaces\/([^/]+)\/audit$/.exec(path)) && method === 'GET') return handleAudit(req, env, m[1]);

  return fail(req, env, 'Not found.', 404);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: corsHeaders(req, env) });
    try {
      const res = await route(req, env);
      // Ensure CORS headers exist on every response, including errors.
      const headers = new Headers(res.headers);
      for (const [k, v] of Object.entries(corsHeaders(req, env))) if (!headers.has(k)) headers.set(k, v);
      return new Response(res.body, { status: res.status, headers });
    } catch (err) {
      console.error('Unhandled error', err instanceof Error ? err.message : String(err));
      return fail(req, env, 'The server could not complete the request.', 500);
    }
  },
};
