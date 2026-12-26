/** Two-step sign-in rules (J08): app codes as RFC 6238 defines them, base32 keys, backup codes, and the QR link. */
import { describe, expect, it } from 'vitest';
import { qrSvg } from '../../src/platform/qr';
import { base32, codeKind, fromBase32, hotp, makeBackupCodes, matchStep, otpauthUri, readBackupCode, showBackupCode, spacedKey, stepAt } from '../../src/modules/identity/two-step-domain';

const RFC_SECRET = new TextEncoder().encode('12345678901234567890') as Uint8Array<ArrayBuffer>;

describe('app codes', () => {
  it('match the RFC 6238 test values, as 6 digits', async () => {
    const cases: [number, string][] = [
      [59, '287082'],
      [1111111109, '081804'],
      [1111111111, '050471'],
      [1234567890, '005924'],
      [2000000000, '279037'],
      [20000000000, '353130'],
    ];
    for (const [t, code] of cases) expect(await hotp(RFC_SECRET, stepAt(t * 1000))).toBe(code);
  });

  it('take a code for now or one step either side, never older ones or one used before', async () => {
    const now = 1_766_300_000_000;
    const step = stepAt(now);
    const at = (s: number) => hotp(RFC_SECRET, s);
    expect(await matchStep(RFC_SECRET, await at(step), now, 0)).toBe(step);
    expect(await matchStep(RFC_SECRET, await at(step - 1), now, 0)).toBe(step - 1);
    expect(await matchStep(RFC_SECRET, await at(step + 1), now, 0)).toBe(step + 1);
    expect(await matchStep(RFC_SECRET, await at(step - 2), now, 0)).toBeNull();
    expect(await matchStep(RFC_SECRET, await at(step + 2), now, 0)).toBeNull();
    // The same code twice: the second time its step isn't newer than the last one taken.
    expect(await matchStep(RFC_SECRET, await at(step), now, step)).toBeNull();
    expect(await matchStep(RFC_SECRET, '12345', now, 0)).toBeNull();
    expect(await matchStep(RFC_SECRET, '12345a', now, 0)).toBeNull();
  });
});

describe('keys', () => {
  it('are RFC 4648 base32 without padding, both ways', () => {
    const vectors: [string, string][] = [
      ['', ''],
      ['f', 'MY'],
      ['fo', 'MZXQ'],
      ['foo', 'MZXW6'],
      ['foob', 'MZXW6YQ'],
      ['fooba', 'MZXW6YTB'],
      ['foobar', 'MZXW6YTBOI'],
    ];
    for (const [text, b32] of vectors) {
      expect(base32(new TextEncoder().encode(text))).toBe(b32);
      expect(new TextDecoder().decode(fromBase32(b32))).toBe(text);
    }
    expect(new TextDecoder().decode(fromBase32('mzxw 6ytb-oi'))).toBe('foobar');
    expect(() => fromBase32('MZ1W')).toThrow();
  });

  it('show in groups of four, and fit a QR code even with a long email', () => {
    const key = base32(new Uint8Array(20).fill(7));
    expect(key).toHaveLength(32);
    expect(spacedKey(key)).toMatch(/^([A-Z2-7]{4} ){7}[A-Z2-7]{4}$/);
    const uri = otpauthUri(key, 'priya.sharma@example.com');
    expect(uri).toBe(`otpauth://totp/NaiView:priya.sharma%40example.com?secret=${key}&issuer=NaiView`);
    expect(qrSvg(otpauthUri(key, `${'a'.repeat(64)}@${'b'.repeat(40)}.example`), 'QR')).not.toBeNull();
  });
});

describe('backup codes', () => {
  it('are 10 codes of 8 letters and numbers that read clearly', () => {
    const codes = makeBackupCodes();
    expect(codes).toHaveLength(10);
    expect(new Set(codes).size).toBe(10);
    for (const c of codes) expect(c).toMatch(/^[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(showBackupCode('K7Q29TMB')).toBe('K7Q2-9TMB');
  });

  it('forgive case, spaces, the dash, and O, I or L typed for 0 and 1', () => {
    expect(readBackupCode('k7q2-9tmb')).toBe('K7Q29TMB');
    expect(readBackupCode(' K7Q2 9TMB ')).toBe('K7Q29TMB');
    expect(readBackupCode('O0IL-1234')).toBe('00111234');
    expect(readBackupCode('K7Q2-9TM')).toBeNull();
    expect(readBackupCode('UUUU-UUUU')).toBeNull();
  });

  it('are told apart from app codes', () => {
    expect(codeKind('123 456')).toBe('app');
    expect(codeKind('K7Q2-9TMB')).toBe('backup');
    expect(codeKind('12345678')).toBe('backup');
    expect(codeKind('hello')).toBeNull();
    expect(codeKind('')).toBeNull();
  });
});
