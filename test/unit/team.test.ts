/** The Add person form's rules (A05). */
import { describe, expect, it } from 'vitest';
import { checkInvite } from '../../src/modules/staff/domain';

const ok = { name: '  Meera   Iyer ', email: ' Meera@NaiView.com ', roles: ['moderator', 'senior_moderator'] };

describe('checkInvite', () => {
  it('tidies the name and address and keeps roles in the desk’s order', () => {
    expect(checkInvite({ ...ok, roles: ['senior_moderator', 'moderator', 'moderator'] }, 'naiview.com')).toEqual({
      ok: true,
      name: 'Meera Iyer',
      email: 'meera@naiview.com',
      roles: ['moderator', 'senior_moderator'],
    });
  });

  it('refuses personal and look-alike addresses', () => {
    for (const email of ['meera@gmail.com', 'meera@naiview.com.evil.example', 'meera@sub.naiview.com', 'meera', '@naiview.com']) {
      const r = checkInvite({ ...ok, email }, 'naiview.com');
      expect(r.ok, email).toBe(false);
    }
  });

  it('needs a real name and known roles', () => {
    const r = checkInvite({ name: '1', email: 'a@naiview.com', roles: ['moderator', 'root'] }, 'naiview.com');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.field)).toEqual(['name', 'roles']);
    expect(checkInvite({ ...ok, name: 'M'.repeat(61) }, 'naiview.com').ok).toBe(false);
    expect(checkInvite({ ...ok, roles: [] }, 'naiview.com').ok).toBe(false);
  });
});
