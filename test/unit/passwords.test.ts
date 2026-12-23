/** Password storage, the leak check and the rules (section 43). */
import { describe, expect, it } from 'vitest';
import { checkNewPassword } from '../../src/modules/identity/domain';
import { hashPassword, pwnedPasswords, verifyPassword } from '../../src/platform/password';

const person = { email: 'meera.iyer@kirantraders.example', name: 'Meera Iyer', company: 'Kiran Traders' };

describe('hashPassword and verifyPassword', () => {
  it('stores Argon2id with its own salt, and checks only the right password', () => {
    const a = hashPassword('mango kite river forty two');
    const b = hashPassword('mango kite river forty two');
    expect(a).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$[\w-]{22}\$[\w-]{43}$/);
    expect(a).not.toBe(b);
    expect(verifyPassword('mango kite river forty two', a)).toBe(true);
    expect(verifyPassword('mango kite river forty tw0', a)).toBe(false);
    expect(verifyPassword('mango kite river forty two', null)).toBe(false);
    expect(verifyPassword('mango kite river forty two', 'plain text')).toBe(false);
  });

  it('treats the same letters typed two ways as one password', () => {
    const composed = 'café on the hill at seven';
    const decomposed = 'cafe\u0301 on the hill at seven';
    expect(verifyPassword(decomposed, hashPassword(composed))).toBe(true);
  });
});

describe('pwnedPasswords', () => {
  // SHA-1 of "password password" starts 0E7BB; the API gets only those 5 characters.
  const fake = (body: string, status = 200) => {
    const asked: string[] = [];
    const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
      asked.push(`${String(url)} ${JSON.stringify(init?.headers)}`);
      return new Response(body, { status });
    }) as typeof fetch;
    return { asked, check: pwnedPasswords(fetcher) };
  };

  it('sends only the first 5 characters of the hash, with padding, and finds a match', async () => {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode('password password')));
    const hex = [...digest].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase();
    const { asked, check } = fake(`0000000000000000000000000000000000A:0\r\n${hex.slice(5)}:73\r\n`);
    expect(await check.leaked('password password')).toBe(true);
    expect(asked[0]).toBe(`https://api.pwnedpasswords.com/range/${hex.slice(0, 5)} {"Add-Padding":"true"}`);
    expect(asked[0]).not.toContain(hex.slice(5));
  });

  it('ignores padding rows, and says it couldn’t check when the service fails', async () => {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-1', new TextEncoder().encode('a long unusual phrase')));
    const rest = [...digest].map((x) => x.toString(16).padStart(2, '0')).join('').toUpperCase().slice(5);
    expect(await fake(`${rest}:0\r\n`).check.leaked('a long unusual phrase')).toBe(false);
    expect(await fake('', 503).check.leaked('a long unusual phrase')).toBeNull();
    expect(await pwnedPasswords((async () => { throw new Error('offline'); }) as typeof fetch).leaked('x')).toBeNull();
  });
});

describe('checkNewPassword', () => {
  it('needs 15 to 128 characters, counted as people see them', () => {
    expect(checkNewPassword('', person)).toBe('Enter a password.');
    expect(checkNewPassword('fourteen chars', person)).toContain('at least 15');
    expect(checkNewPassword('fifteen chars!!', person)).toBeNull();
    expect(checkNewPassword('🙂'.repeat(15), person)).toBeNull();
    expect(checkNewPassword('a'.repeat(129), person)).toContain('128 characters or fewer');
  });

  it('refuses the person’s name, email, company and NaiView, even with the spaces taken out', () => {
    for (const pw of ['meera likes long walks', 'my iyer family password', 'kiran traders forever more', 'kirantraders forever more', 'Naiview is my favourite']) {
      expect(checkNewPassword(pw, person), pw).toContain('Leave out your name');
    }
    expect(checkNewPassword('blue tram over the old bridge', person)).toBeNull();
  });
});
