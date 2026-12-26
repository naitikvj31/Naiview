/** Audit log (A08): who can read it, filters, pages, the CSV, and catching a changed or cut-off chain. */
import { desc, eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { auditLog } from '../../src/platform/db/tables';
import { audit, dailyAuditCheck } from '../../src/platform/store';
import { deskBrowser } from '../desk';
import { Browser, makeEnv, type TestEnv } from '../helpers';

let env: TestEnv;
let lead: Browser;
let member: Browser;

beforeAll(async () => {
  env = await makeEnv();
  lead = await deskBrowser(env, 'neha', 'Neha Pillai', 'trust_lead');
  member = new Browser(env);
  await member.signIn('auditee@lotus.example');
});
afterAll(() => env.close());

const page = async (path = '/audit', b = lead) => {
  const res = await b.get(path);
  return { status: res.status, html: await res.text() };
};

describe('reading the log', () => {
  it('is for trust leads and admins only, and is in their menu', async () => {
    const { status, html } = await page();
    expect(status).toBe(200);
    expect(html).toContain('href="/audit"');
    for (const [user, role] of [['meera', 'moderator'], ['sana', 'support']] as const) {
      const b = await deskBrowser(env, user, user, role);
      expect((await b.get('/audit')).status, role).toBe(403);
      expect(await (await b.get('/scam-reports')).text()).not.toContain('href="/audit"');
    }
    const admin = await deskBrowser(env, 'arjun', 'Arjun Das', 'admin');
    expect((await admin.get('/audit')).status).toBe(200);
  });

  it('shows staff by name and members only by the start of their id', async () => {
    const { html } = await page();
    expect(html).toContain('Not checked yet');
    expect(html).toContain('Neha Pillai');
    expect(html).toContain('staff.signed_in');
    expect(html).toMatch(/Member [0-9a-f]{8}/);
    expect(html).toContain('account.created');
    expect(html).not.toContain('auditee@lotus.example');
    expect(html).toMatch(/Time \(UTC\)/);
  });

  it('filters by person and by kind of action', async () => {
    const staffOnly = (await page('/audit?group=staff')).html;
    expect(staffOnly).toContain('staff.signed_in');
    expect(staffOnly).not.toContain('account.created');
    const members = (await page('/audit?who=user')).html;
    expect(members).toContain('account.created');
    expect(members).not.toContain('staff.signed_in');
    const nobody = (await page('/audit?who=system&group=safety')).html;
    expect(nobody).toContain('Nothing matches these filters.');
  });

  it('pages through long logs, 100 at a time', async () => {
    for (let i = 0; i < 120; i++) await audit(env.deps.db, { actorId: null, actorKind: 'system', action: 'listing.standing', target: `listing:test-${i}`, detail: { i } }, env.deps.now());
    const first = (await page('/audit?who=system')).html;
    expect(first.match(/listing:test-\d+/g)!.length).toBe(100);
    const older = /href="\/audit\?([^"]*before=\d+[^"]*)"/.exec(first)![1]!.replace(/&amp;/g, '&');
    const second = (await page(`/audit?${older}`)).html;
    expect(second).toContain('listing:test-0');
    expect(second).not.toContain('listing:test-119<');
  });

  it('downloads what the filters show as CSV, and logs the download', async () => {
    const res = await lead.get('/audit.csv?group=staff');
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('content-disposition')).toMatch(/^attachment; filename="naiview-audit-\d{4}-\d{2}-\d{2}\.csv"$/);
    const csv = await res.text();
    expect(csv.split('\r\n')[0]).toBe('Entry,Time (UTC),Person,Action,Target,Detail,Hash');
    expect(csv).toContain('staff.signed_in');
    expect(csv).not.toContain('account.created');
    const [last] = await env.deps.db.select().from(auditLog).orderBy(desc(auditLog.seq)).limit(1);
    expect(last!.action).toBe('audit.exported');
    expect(last!.detail).toMatchObject({ group: 'staff' });
  });
});

describe('the chain', () => {
  it('checks the whole chain on request and says it is intact', async () => {
    const res = await lead.post('/audit/check', {});
    expect(res.headers.get('location')).toBe('/audit?done=checked');
    const { html } = await page('/audit?done=checked');
    expect(html).toContain('Chain intact');
    expect(html).toMatch(/by Neha Pillai: [\d,]+ entries, none changed or missing/);
    expect(html).toContain('audit.checked');
  });

  it('checks once a day by itself', async () => {
    expect(await dailyAuditCheck(env.deps.db, env.deps.now())).toBe(0);
    expect(await dailyAuditCheck(env.deps.db, new Date(env.deps.now().getTime() + 24 * 3_600_000))).toBe(1);
  });

  it('limits Check now to a few times an hour', async () => {
    let last = '';
    for (let i = 0; i < 6; i++) last = (await lead.post('/audit/check', {})).headers.get('location') ?? '';
    expect(last).toBe('/audit?done=wait');
  });

  // Staff sessions are short, so these move the check's clock, not the desk's.
  const later = (hours: number) => new Date(env.deps.now().getTime() + hours * 3_600_000);

  it('refuses to change or delete an entry', async () => {
    const [entry] = await env.deps.db.select().from(auditLog).limit(1);
    await expect(env.deps.db.update(auditLog).set({ detail: {} }).where(eq(auditLog.seq, entry!.seq))).rejects.toThrow();
    await expect(env.deps.db.delete(auditLog).where(eq(auditLog.seq, entry!.seq))).rejects.toThrow();
    await expect(env.deps.db.execute(sql`truncate platform.audit_log`)).rejects.toThrow();
    expect((await env.deps.db.select().from(auditLog).where(eq(auditLog.seq, entry!.seq)))[0]).toEqual(entry);
  });

  // Whoever owns the tables can turn the rule off. The chain still shows what they did.
  const asOwner = async (work: () => Promise<unknown>) => {
    await env.deps.db.execute(sql`alter table platform.audit_log disable trigger audit_log_append_only`);
    try {
      await work();
    } finally {
      await env.deps.db.execute(sql`alter table platform.audit_log enable trigger audit_log_append_only`);
    }
  };

  it('catches an entry changed in the database', async () => {
    const [victim] = await env.deps.db.select().from(auditLog).where(eq(auditLog.action, 'account.created')).limit(1);
    await asOwner(() => env.deps.db.update(auditLog).set({ detail: { changed: true } }).where(eq(auditLog.seq, victim!.seq)));
    expect(await dailyAuditCheck(env.deps.db, later(72))).toBe(1);
    const { html } = await page();
    expect(html).toContain(`Chain broken at entry ${victim!.seq.toLocaleString('en-US')}`);
    await asOwner(() => env.deps.db.update(auditLog).set({ detail: victim!.detail }).where(eq(auditLog.seq, victim!.seq)));
  });

  it('catches entries cut off the end after a check', async () => {
    expect(await dailyAuditCheck(env.deps.db, later(96))).toBe(1);
    expect((await page()).html).toContain('Chain intact');
    const [newest] = await env.deps.db.select().from(auditLog).orderBy(desc(auditLog.seq)).limit(1);
    // Someone with database access removes the newest entries.
    await asOwner(() => env.deps.db.execute(sql`delete from platform.audit_log where seq >= ${newest!.seq - 1}`));
    expect(await dailyAuditCheck(env.deps.db, later(120))).toBe(1);
    expect((await page()).html).toContain(`Chain broken at entry ${newest!.seq.toLocaleString('en-US')}`);
  });
});
