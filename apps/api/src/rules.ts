// Pure rules shared by the API routes: roles, permissions, invitations, password hashing.
// The same role table exists in apps/studio/src/workspace/logic.ts for the offline UI.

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

export const ALL_ROLES: Role[] = [
  'owner',
  'admin',
  'audio-engineer',
  'video-engineer',
  'streaming-operator',
  'camera-contributor',
  'remote-monitor',
];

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

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ALL_ROLES as string[]).includes(value);
}

export function can(roles: Role[], perm: Permission): boolean {
  return roles.some((r) => ROLE_PERMISSIONS[r]?.includes(perm));
}

export function isOwner(roles: Role[]): boolean {
  return roles.includes('owner');
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizeEmail(email));
}

/** Clean a role list for storage. Unknown roles are dropped. */
export function sanitizeRoles(input: unknown, allowOwner: boolean): Role[] {
  if (!Array.isArray(input)) return [];
  const out: Role[] = [];
  for (const r of input) {
    if (!isRole(r)) continue;
    if (r === 'owner' && !allowOwner) continue;
    if (!out.includes(r)) out.push(r);
  }
  return out;
}

/** Invitations never grant the owner role; fall back to remote-monitor when nothing valid remains. */
export function rolesForInvitation(input: unknown): Role[] {
  const roles = sanitizeRoles(input, false);
  return roles.length > 0 ? roles : ['remote-monitor'];
}

/** A member's roles can only be changed by someone whose roles cover every new role (owner/admin manage team). */
export function canManageRoles(actor: Role[], next: Role[]): boolean {
  if (!can(actor, 'manage-team')) return false;
  if (next.length === 0) return false;
  if (next.includes('owner')) return false;
  if (isOwner(actor)) return true;
  // Administrators cannot create another administrator or change an owner/admin (checked by caller).
  return next.every((r) => r !== 'admin');
}

export function inviteLink(code: string, origin: string): string {
  return `${origin.replace(/\/+$/, '')}/?invite=${encodeURIComponent(code)}`;
}

export function isInviteUsable(inv: { status: string; expires_at: string }, now = new Date()): boolean {
  return inv.status === 'pending' && new Date(inv.expires_at).getTime() > now.getTime();
}

// ---------------------------------------------------------------- crypto helpers (WebCrypto)

const enc = new TextEncoder();

export function bytesToBase64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

export function base64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

export function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function randomBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  crypto.getRandomValues(b);
  return b;
}

/** URL-safe random token (used for session tokens and invitation codes). */
export function newToken(bytes = 32): string {
  return bytesToBase64(randomBytes(bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function newInviteCode(): string {
  return bytesToHex(randomBytes(6)).toUpperCase();
}

export function newId(prefix: string): string {
  return `${prefix}_${bytesToHex(randomBytes(12))}`;
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(value));
  return bytesToHex(new Uint8Array(digest));
}

const PBKDF2_ITERATIONS = 100_000;

export async function hashPassword(password: string, saltB64?: string): Promise<{ hash: string; salt: string }> {
  const salt = saltB64 ? base64ToBytes(saltB64) : randomBytes(16);
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt as unknown as BufferSource, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    key,
    256,
  );
  return { hash: bytesToBase64(new Uint8Array(bits)), salt: bytesToBase64(salt) };
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifyPassword(password: string, saltB64: string, expectedHashB64: string): Promise<boolean> {
  const { hash } = await hashPassword(password, saltB64);
  return constantTimeEqual(hash, expectedHashB64);
}

export function isValidPassword(password: string): boolean {
  return typeof password === 'string' && password.length >= 10 && password.length <= 200;
}

export function parseRoles(json: string): Role[] {
  try {
    const parsed = JSON.parse(json);
    return sanitizeRoles(parsed, true);
  } catch {
    return [];
  }
}
