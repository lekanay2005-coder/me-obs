import { describe, expect, it } from 'vitest';
import {
  can, canManageRoles, hashPassword, isInviteUsable, isValidPassword, isRole, newInviteCode, newToken, parseRoles,
  rolesForInvitation, sanitizeRoles, sha256Hex, verifyPassword,
} from '../src/rules';

describe('rbac', () => {
  it('grants permissions per role only', () => {
    expect(can(['owner'], 'manage-workspace')).toBe(true);
    expect(can(['admin'], 'manage-team')).toBe(true);
    expect(can(['admin'], 'manage-workspace')).toBe(false);
    expect(can(['audio-engineer'], 'control-audio')).toBe(true);
    expect(can(['audio-engineer'], 'control-streams')).toBe(false);
    expect(can(['streaming-operator'], 'control-streams')).toBe(true);
    expect(can(['camera-contributor'], 'contribute-camera')).toBe(true);
    expect(can(['camera-contributor'], 'view-monitor')).toBe(false);
    expect(can(['remote-monitor'], 'view-monitor')).toBe(true);
    expect(can([], 'view-monitor')).toBe(false);
  });

  it('does not let a role grant owner or escalate', () => {
    expect(rolesForInvitation(['owner', 'audio-engineer'])).toEqual(['audio-engineer']);
    expect(rolesForInvitation(['owner'])).toEqual(['remote-monitor']);
    expect(rolesForInvitation('not-an-array')).toEqual(['remote-monitor']);
    expect(sanitizeRoles(['owner', 'admin', 'bogus', 'admin'], false)).toEqual(['admin']);
    expect(sanitizeRoles(['owner', 'admin'], true)).toEqual(['owner', 'admin']);
    expect(isRole('owner')).toBe(true);
    expect(isRole('superuser')).toBe(false);
    expect(parseRoles('["remote-monitor","nope"]')).toEqual(['remote-monitor']);
    expect(parseRoles('broken')).toEqual([]);
  });

  it('limits role assignment by actor', () => {
    expect(canManageRoles(['owner'], ['admin'])).toBe(true);
    expect(canManageRoles(['admin'], ['audio-engineer'])).toBe(true);
    expect(canManageRoles(['admin'], ['admin'])).toBe(false);
    expect(canManageRoles(['admin'], ['owner'])).toBe(false);
    expect(canManageRoles(['audio-engineer'], ['audio-engineer'])).toBe(false);
    expect(canManageRoles(['owner'], [])).toBe(false);
  });
});

describe('invitations', () => {
  const now = new Date('2026-12-30T12:00:00Z');
  it('accepts only pending, unexpired invitations', () => {
    expect(isInviteUsable({ status: 'pending', expires_at: '2026-12-31T12:00:00Z' }, now)).toBe(true);
    expect(isInviteUsable({ status: 'pending', expires_at: '2026-12-29T12:00:00Z' }, now)).toBe(false);
    expect(isInviteUsable({ status: 'revoked', expires_at: '2026-12-31T12:00:00Z' }, now)).toBe(false);
    expect(isInviteUsable({ status: 'accepted', expires_at: '2026-12-31T12:00:00Z' }, now)).toBe(false);
  });

  it('generates unguessable codes and tokens', () => {
    const codes = new Set(Array.from({ length: 50 }, () => newInviteCode()));
    expect(codes.size).toBe(50);
    for (const c of codes) expect(c).toMatch(/^[0-9A-F]{12}$/);
    const t = newToken(32);
    expect(t.length).toBeGreaterThanOrEqual(42);
    expect(t).not.toMatch(/[+/=]/);
    expect(newToken(32)).not.toBe(t);
  });

  it('hashes codes so the database never stores the plain code', async () => {
    const code = newInviteCode();
    const hash = await sha256Hex(code);
    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(await sha256Hex(code.toLowerCase())).not.toBe(hash);
    expect(hash).not.toContain(code);
  });
});

describe('passwords', () => {
  it('hashes and verifies with a random salt', async () => {
    const a = await hashPassword('correct horse battery');
    const b = await hashPassword('correct horse battery');
    expect(a.salt).not.toBe(b.salt);
    expect(a.hash).not.toBe(b.hash);
    expect(await verifyPassword('correct horse battery', a.salt, a.hash)).toBe(true);
    expect(await verifyPassword('wrong password!!', a.salt, a.hash)).toBe(false);
    expect(await verifyPassword('correct horse battery', b.salt, a.hash)).toBe(false);
  });

  it('rejects short passwords', () => {
    expect(isValidPassword('short')).toBe(false);
    expect(isValidPassword('long-enough-password')).toBe(true);
    expect(isValidPassword(12345678901 as unknown as string)).toBe(false);
  });
});
