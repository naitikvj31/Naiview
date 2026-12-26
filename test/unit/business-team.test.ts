/** A business team's rules (S11): who may change whom, the invite form, and what an invite link says. */
import { describe, expect, it } from 'vitest';
import { canChangeMember, canEditListing, canManageTeam, checkTeamInvite, inviteState } from '../../src/modules/vendors/domain';

const form = { firstName: '  Priya   Menon ', email: ' Priya@PatangCRM.example ', role: 'editor' };

describe('who runs the team', () => {
  it('lets owners and admins manage, and no one else', () => {
    expect(['owner', 'admin'].every((r) => canManageTeam(r as never))).toBe(true);
    expect(['editor', 'analyst', 'billing'].some((r) => canManageTeam(r as never))).toBe(false);
    expect(canManageTeam(null)).toBe(false);
  });

  it('never lets anyone change their own place or the owner’s', () => {
    const owner = { id: 'o', role: 'owner' as const };
    const admin = { id: 'a', role: 'admin' as const };
    const editor = { id: 'e', role: 'editor' as const };
    expect(canChangeMember(owner, admin)).toBe(true);
    expect(canChangeMember(admin, editor)).toBe(true);
    expect(canChangeMember(admin, owner)).toBe(false);
    expect(canChangeMember(admin, admin)).toBe(false);
    expect(canChangeMember(owner, owner)).toBe(false);
    expect(canChangeMember(editor, { id: 'x', role: 'analyst' })).toBe(false);
  });

  it('keeps listing edits to owners, admins and editors', () => {
    expect(canEditListing('editor')).toBe(true);
    expect(canEditListing('analyst')).toBe(false);
    expect(canEditListing('billing')).toBe(false);
  });
});

describe('checkTeamInvite', () => {
  it('tidies the name and address', () => {
    expect(checkTeamInvite(form, ['patangcrm.example'])).toEqual({ ok: true, value: { firstName: 'Priya Menon', email: 'priya@patangcrm.example', role: 'editor' } });
    expect(checkTeamInvite({ ...form, firstName: 'José' }, ['patangcrm.example']).ok).toBe(true);
    expect(checkTeamInvite({ ...form, firstName: 'प्रिया' }, ['patangcrm.example']).ok).toBe(true);
  });

  it('refuses personal, other and look-alike addresses', () => {
    for (const email of ['priya@gmail.com', 'priya@other.example', 'priya@patangcrm.example.evil.example', 'priya', '']) {
      const r = checkTeamInvite({ ...form, email }, ['patangcrm.example']);
      expect(r.ok, email).toBe(false);
    }
  });

  it('refuses the owner role, unknown roles, and names with links or digits', () => {
    for (const role of ['owner', 'boss', '']) expect(checkTeamInvite({ ...form, role }, ['patangcrm.example']).ok, role).toBe(false);
    for (const firstName of ['', 'P1', 'priya.example/x', '<b>', 'a'.repeat(41)]) expect(checkTeamInvite({ ...form, firstName }, ['patangcrm.example']).ok, firstName).toBe(false);
  });
});

describe('inviteState', () => {
  const now = new Date('2026-12-23T10:00:00Z');
  const later = new Date('2026-12-30T10:00:00Z');
  it('reads used, then expired, then cancelled', () => {
    expect(inviteState({ usedAt: null, cancelledAt: null, expiresAt: later }, now)).toBe('open');
    expect(inviteState({ usedAt: now, cancelledAt: null, expiresAt: now }, now)).toBe('used');
    expect(inviteState({ usedAt: null, cancelledAt: now, expiresAt: now }, now)).toBe('expired');
    expect(inviteState({ usedAt: null, cancelledAt: now, expiresAt: later }, now)).toBe('cancelled');
  });
});
