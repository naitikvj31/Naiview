import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/platform/config';
import { Keyring, randomBytes } from '../../src/platform/crypto';
import { createPgliteDb } from '../../src/platform/db/node';
import { clientIp, type Ctx } from '../../src/platform/http/context';
import { auditLog } from '../../src/platform/db/tables';
import { audit, hitLimit, verifyAuditChain } from '../../src/platform/store';
import { sql } from 'drizzle-orm';

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));

describe('configuration', () => {
  it('refuses production without real, distinct keys and https', () => {
    expect(() => loadConfig({ APP_ENV: 'production', SITE_URL: 'https://naiview.com' })).toThrow(/required/);
    const k = b64(randomBytes(32));
    expect(() => loadConfig({ APP_ENV: 'production', SITE_URL: 'https://naiview.com', HMAC_KEY: k, ENC_KEY: k })).toThrow(/different/);
    expect(() => loadConfig({ APP_ENV: 'production', SITE_URL: 'http://naiview.com', HMAC_KEY: k, ENC_KEY: b64(randomBytes(32)) })).toThrow(/https/);
    const prod = { APP_ENV: 'production', SITE_URL: 'https://naiview.com/', HMAC_KEY: k, ENC_KEY: b64(randomBytes(32)) };
    expect(() => loadConfig(prod)).toThrow(/MAIL_POSTAL_ADDRESS/);
    const mail = { ...prod, MAIL_POSTAL_ADDRESS: 'NaiView, 1 Example Road, India' };
    // The staff desk is its own https site behind Cloudflare Access, or production doesn't start.
    expect(() => loadConfig(mail)).toThrow(/ADMIN_URL/);
    expect(() => loadConfig({ ...mail, ADMIN_URL: 'https://naiview.com' })).toThrow(/different host/);
    const desk = { ...mail, ADMIN_URL: 'https://admin.naiview.com' };
    expect(() => loadConfig(desk)).toThrow(/ACCESS_TEAM_DOMAIN/);
    expect(() => loadConfig({ ...desk, ACCESS_TEAM_DOMAIN: 'evil.example.com', ACCESS_AUD: 'a'.repeat(64) })).toThrow(/Invalid configuration/);
    const access = { ...desk, ACCESS_TEAM_DOMAIN: 'naiview.cloudflareaccess.com', ACCESS_AUD: 'a'.repeat(64) };
    expect(() => loadConfig(access)).toThrow(/TURNSTILE_SITE_KEY/);
    expect(() => loadConfig({ ...access, TURNSTILE_SITE_KEY: '0x4AAAAAAAsite' })).toThrow(/go together/);
    expect(() => loadConfig({ ...access, TURNSTILE_SITE_KEY: '1x00000000000000000000AA', TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA' })).toThrow(/test keys/);
    const human = { ...access, TURNSTILE_SITE_KEY: '0x4AAAAAAAsite', TURNSTILE_SECRET_KEY: '0x4AAAAAAAsecret' };
    // Without email nobody could sign in.
    expect(() => loadConfig(human)).toThrow(/GRIEVANCE_OFFICER/);
    const officer = { ...human, GRIEVANCE_OFFICER: 'Asha Verma' };
    expect(() => loadConfig(officer)).toThrow(/SES_REGION/);
    const ok = loadConfig({ ...officer, SES_REGION: 'ap-south-1', SES_ACCESS_KEY_ID: 'AKIAEXAMPLE000000000', SES_SECRET_ACCESS_KEY: 'example0secret0key0for0tests0only0000000' });
    // Hindi waits until a person has checked the words.
    expect(ok.hindi).toBe(false);
    expect(loadConfig({ ...officer, SES_REGION: 'ap-south-1', SES_ACCESS_KEY_ID: 'AKIAEXAMPLE000000000', SES_SECRET_ACCESS_KEY: 'example0secret0key0for0tests0only0000000', HINDI: 'on' }).hindi).toBe(true);
    expect(ok.turnstile).toEqual({ siteKey: '0x4AAAAAAAsite', secret: '0x4AAAAAAAsecret' });
    expect(ok.siteUrl).toBe('https://naiview.com');
    expect(ok.grievanceOfficer).toBe('Asha Verma');
    expect(ok.secureCookies).toBe(true);
    expect(ok.access).toEqual({ teamDomain: 'naiview.cloudflareaccess.com', aud: 'a'.repeat(64) });
  });

  it('keeps Hindi on for development, and lets HINDI decide', () => {
    expect(loadConfig({ APP_ENV: 'development' }).hindi).toBe(true);
    expect(loadConfig({ APP_ENV: 'development', HINDI: '' }).hindi).toBe(true);
    expect(loadConfig({ APP_ENV: 'development', HINDI: 'off' }).hindi).toBe(false);
  });

  it('puts the desk on its own local origin when no ADMIN_URL is set', () => {
    const cfg = loadConfig({ APP_ENV: 'development', SITE_URL: 'http://localhost:8787' });
    expect(cfg.adminUrl).toBe('http://desk.localhost:8787');
    expect(cfg.access).toBeNull();
    expect(cfg.staffDomain).toBe('naiview.com');
  });
});

describe('keyring', async () => {
  const cfg = loadConfig({ APP_ENV: 'test', SITE_URL: 'http://localhost' });
  const keys = await Keyring.create(cfg.hmacKey, cfg.encKey);
  it('encrypts so the same email never looks the same twice, and decrypts back', async () => {
    const a = await keys.encrypt('riya@patangcrm.example');
    const b = await keys.encrypt('riya@patangcrm.example');
    expect(a).not.toBe(b);
    expect(await keys.decrypt(a)).toBe('riya@patangcrm.example');
  });
  it('refuses tampered ciphertext', async () => {
    const a = await keys.encrypt('secret');
    const parts = a.split('.');
    // A character in the middle: the last base64 character carries bits that decoding ignores, so changing it may change nothing.
    const c = parts[2]!;
    const tampered = [parts[0], parts[1], c.slice(0, 4) + (c[4] === 'A' ? 'B' : 'A') + c.slice(5)].join('.');
    await expect(keys.decrypt(tampered)).rejects.toThrow();
  });
  it('separates hashes by purpose', async () => {
    expect(await keys.hash('email', 'x')).toBe(await keys.hash('email', 'x'));
    expect(await keys.hash('email', 'x')).not.toBe(await keys.hash('ip', 'x'));
  });
  it('detects a changed signed value', async () => {
    const s = await keys.sign('form', 'start:123');
    expect(await keys.verify('form', 'start:123', s)).toBe(true);
    expect(await keys.verify('form', 'start:124', s)).toBe(false);
  });
});

describe('proof files', async () => {
  const mine = await Keyring.create(randomBytes(32), randomBytes(32));
  const file = new TextEncoder().encode('%PDF-1.7 invoice');

  it('gives every file its own key, and opens it only whole and with that key', async () => {
    const [a, b] = [await mine.sealFile(file), await mine.sealFile(file)];
    expect(a.sealed).not.toEqual(b.sealed);
    expect(await mine.openFile(a.sealed, a.keyBox)).toEqual(file);
    await expect(mine.openFile(a.sealed, b.keyBox)).rejects.toThrow();
    const changed = a.sealed.slice();
    changed[20]! ^= 1;
    await expect(mine.openFile(changed, a.keyBox)).rejects.toThrow();
    const other = await Keyring.create(randomBytes(32), randomBytes(32));
    await expect(other.openFile(a.sealed, a.keyBox)).rejects.toThrow();
  });
});

describe('audit log and rate limits', async () => {
  const handle = await createPgliteDb();
  const db = handle.db;
  const now = new Date('2026-12-21T06:00:00Z');

  it('refuses changes, and chains entries so a change made anyway is detected', async () => {
    await audit(db, { actorId: null, actorKind: 'system', action: 'a.one', target: 't:1', detail: { b: 2, a: 1 } }, now);
    await audit(db, { actorId: null, actorKind: 'system', action: 'a.two', target: 't:2' }, now);
    expect(await verifyAuditChain(db)).toBeNull();
    const tamper = () => db.execute(sql`update ${auditLog} set target = 't:9' where action = 'a.one'`);
    await expect(tamper()).rejects.toThrow();
    // Only the database owner can switch the rule off, and the chain still shows the change.
    await db.execute(sql`alter table platform.audit_log disable trigger audit_log_append_only`);
    try {
      await tamper();
    } finally {
      await db.execute(sql`alter table platform.audit_log enable trigger audit_log_append_only`);
    }
    expect(await verifyAuditChain(db)).not.toBeNull();
  });

  it('counts within a window and resets after it', async () => {
    const results = [];
    for (let i = 0; i < 4; i++) results.push((await hitLimit(db, 'k', 3, 60, now)).ok);
    expect(results).toEqual([true, true, true, false]);
    expect((await hitLimit(db, 'k', 3, 60, new Date(now.getTime() + 61_000))).ok).toBe(true);
  });
});

describe('client address', () => {
  const ctx = (env: string, headers: Record<string, string>) =>
    ({ req: { header: (n: string) => headers[n] }, var: { deps: { config: { env } } } }) as unknown as Ctx;

  it('uses the address Cloudflare sets', () => {
    expect(clientIp(ctx('production', { 'cf-connecting-ip': '203.0.113.7', 'x-real-ip': '1.1.1.1' }))).toBe('203.0.113.7');
  });
  it('ignores headers a visitor can forge in production', () => {
    expect(clientIp(ctx('production', { 'x-real-ip': '1.1.1.1' }))).toBe('0.0.0.0');
    expect(clientIp(ctx('production', { 'cf-connecting-ip': 'x; drop table' }))).toBe('0.0.0.0');
  });
  it('accepts a local proxy header in development', () => {
    expect(clientIp(ctx('development', { 'x-real-ip': '10.0.0.4' }))).toBe('10.0.0.4');
    expect(clientIp(ctx('development', {}))).toBe('127.0.0.1');
  });
});
