/** Review invites, the rules without a database: names, emails, customer files, months and fair samples. */
import { describe, expect, it } from 'vitest';
import { checkEmail, checkWording, cleanFirstName, daytimeIn, INVITE, monthOf, MSG, parseCsv, randomSample, readCustomers, shownStatus } from '../../src/modules/invites/domain';

const D = { own: 'patangcrm.example', staff: 'naiview.com' };

describe('first names', () => {
  it('keeps letters, marks and the usual joiners, and tidies spaces', () => {
    expect(cleanFirstName('  Riya  ')).toEqual({ ok: true, value: 'Riya' });
    expect(cleanFirstName('Anne-Marie')).toEqual({ ok: true, value: 'Anne-Marie' });
    expect(cleanFirstName('D’Souza')).toEqual({ ok: true, value: 'D’Souza' });
    expect(cleanFirstName('प्रिया')).toEqual({ ok: true, value: 'प्रिया' });
  });

  it('refuses empty names, digits, links and anything too long', () => {
    expect(cleanFirstName('  ')).toEqual({ ok: false, message: MSG.nameEmpty });
    for (const bad of ['R1ya', 'riya.example/win', '<b>Riya</b>', '-Riya', 'x'.repeat(41)]) expect(cleanFirstName(bad)).toEqual({ ok: false, message: MSG.nameBad });
  });
});

describe('emails', () => {
  it('normalises a good address', () => {
    expect(checkEmail(' Riya@KiranTraders.example ', D)).toEqual({ ok: true, value: 'riya@kirantraders.example' });
  });

  it('refuses empty and broken addresses, the business’s own domain and its subdomains, and NaiView staff', () => {
    expect(checkEmail('', D)).toEqual({ ok: false, message: MSG.emailEmpty });
    expect(checkEmail('riya.kirantraders.example', D)).toEqual({ ok: false, message: MSG.emailBad });
    expect(checkEmail('arun@patangcrm.example', D)).toEqual({ ok: false, message: MSG.ownDomain('patangcrm.example') });
    expect(checkEmail('arun@sales.patangcrm.example', D)).toEqual({ ok: false, message: MSG.ownDomain('patangcrm.example') });
    expect(checkEmail('mod@naiview.com', D)).toEqual({ ok: false, message: MSG.staff });
  });

  it('lets a company with no proved domain invite any outside address', () => {
    expect(checkEmail('arun@patangcrm.example', { own: null, staff: 'naiview.com' }).ok).toBe(true);
    // A look-alike domain is someone else's, not a subdomain.
    expect(checkEmail('arun@notpatangcrm.example', D).ok).toBe(true);
  });
});

describe('CSV files', () => {
  it('reads quotes, doubled quotes, commas inside quotes, CRLF and a byte-order mark', () => {
    expect(parseCsv('\uFEFFFirst name,Email\r\n"Rao, Riya",riya@a.example\r\n"Say ""hi""",b@b.example')).toEqual([
      ['First name', 'Email'],
      ['Rao, Riya', 'riya@a.example'],
      ['Say "hi"', 'b@b.example'],
    ]);
  });

  it('takes semicolons and tabs, as spreadsheets in some languages save them', () => {
    expect(parseCsv('Riya;riya@a.example\nKabir\tkabir@b.example\n')).toEqual([
      ['Riya', 'riya@a.example'],
      ['Kabir', 'kabir@b.example'],
    ]);
  });

  it('finds the columns by header, numbers rows as a spreadsheet does, and explains each bad row', () => {
    const file = 'Email,First name,Plan\nriya@kirantraders.example,Riya,Growth\nriya.kirantraders.example,Kabir,Pro\nmeera@ankur.example,,Pro\n\nRIYA@kirantraders.example,Riya,Pro\nlead@patangcrm.example,Arun,Pro\n';
    const r = readCustomers(file, D);
    if (!r.ok) throw new Error(r.message);
    expect(r.customers).toEqual([{ row: 2, firstName: 'Riya', email: 'riya@kirantraders.example' }]);
    expect(r.problems).toEqual([
      { row: 3, message: 'the email doesn’t look right (riya.kirantraders.example).' },
      { row: 4, message: 'there’s no first name.' },
      { row: 7, message: 'that email is at patangcrm.example, your own company. People who work for you can’t review your product.' },
    ]);
    expect(r.rows).toBe(5);
    expect(r.duplicates).toBe(1);
  });

  it('uses the first word of a full-name column, and works with no header at all', () => {
    const named = readCustomers('Customer name,E-mail\nRiya Kapoor,riya@a.example\n', D);
    expect(named.ok && named.customers).toEqual([{ row: 2, firstName: 'Riya', email: 'riya@a.example' }]);
    const bare = readCustomers('Kabir Mehta,kabir@b.example\nriya@a.example,Riya Rao\n', D);
    expect(bare.ok && bare.customers.map((c) => c.firstName)).toEqual(['Kabir']);
    expect(bare.ok && bare.problems).toHaveLength(1);
  });

  it('refuses a file with no email column, no rows or too many rows', () => {
    expect(readCustomers('First name,Phone\nRiya,98\n', D)).toEqual({ ok: false, message: MSG.fileNoEmail });
    expect(readCustomers('\n\n', D)).toEqual({ ok: false, message: MSG.fileNothing });
    const big = `Email,First name\n${Array.from({ length: INVITE.rowsMax + 1 }, (_, i) => `p${i}@a.example,Pat`).join('\n')}`;
    expect(readCustomers(big, D)).toEqual({ ok: false, message: MSG.fileRows });
  });
});

describe('what the business sees', () => {
  const now = new Date('2026-12-21T06:00:00Z');
  const later = new Date('2026-12-30T00:00:00Z');
  it('shows Sent, Opened and Ended for open links, and the stored state otherwise', () => {
    expect(shownStatus({ status: 'open', expiresAt: later, openedAt: null }, now)).toBe('sent');
    expect(shownStatus({ status: 'open', expiresAt: later, openedAt: now }, now)).toBe('opened');
    expect(shownStatus({ status: 'open', expiresAt: now, openedAt: now }, now)).toBe('ended');
    expect(shownStatus({ status: 'used', expiresAt: later, openedAt: now }, now)).toBe('used');
    expect(shownStatus({ status: 'cancelled', expiresAt: later, openedAt: null }, now)).toBe('cancelled');
  });
});

describe('months and hours, worldwide', () => {
  it('starts a month at midnight UTC, the same for a whole team', () => {
    const m = monthOf(new Date('2026-12-31T19:00:00Z'));
    expect(m.start.toISOString()).toBe('2026-12-01T00:00:00.000Z');
    expect(m.next.toISOString()).toBe('2027-01-01T00:00:00.000Z');
    expect(monthOf(new Date('2027-01-01T00:00:00Z')).start.toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });

  it('sends reminders between 10 am and 7 pm in the sender’s zone', () => {
    const india = 'Asia/Kolkata';
    expect(daytimeIn(new Date('2026-12-21T04:30:00Z'), india)).toBe(true); // 10:00
    expect(daytimeIn(new Date('2026-12-21T04:29:00Z'), india)).toBe(false); // 09:59
    expect(daytimeIn(new Date('2026-12-21T13:29:00Z'), india)).toBe(true); // 18:59
    expect(daytimeIn(new Date('2026-12-21T13:30:00Z'), india)).toBe(false); // 19:00
    // New York in winter (UTC-5) and summer (UTC-4).
    expect(daytimeIn(new Date('2026-12-21T15:00:00Z'), 'America/New_York')).toBe(true); // 10:00
    expect(daytimeIn(new Date('2026-12-21T14:59:00Z'), 'America/New_York')).toBe(false); // 09:59
    expect(daytimeIn(new Date('2026-07-01T14:00:00Z'), 'America/New_York')).toBe(true); // 10:00
    expect(daytimeIn(new Date('2026-12-21T09:59:00Z'), 'UTC')).toBe(false);
    expect(daytimeIn(new Date('2026-12-21T10:00:00Z'), 'UTC')).toBe(true);
  });
});

/** A small seeded generator (mulberry32), so the sample tests give the same answer every run. */
function seeded(seed: number) {
  return (max: number) => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * max);
  };
}

describe('a fair sample', () => {
  it('picks n different people and leaves the list as it was', () => {
    const people = Array.from({ length: 52 }, (_, i) => i);
    const pick = randomSample(people, 38, seeded(7));
    expect(pick).toHaveLength(38);
    expect(new Set(pick).size).toBe(38);
    expect(people[0]).toBe(0);
    expect(people).toHaveLength(52);
  });

  it('gives the last person the same chance as the first', () => {
    const hits = [0, 0, 0, 0];
    const random = seeded(1);
    for (let i = 0; i < 4000; i++) for (const p of randomSample([0, 1, 2, 3], 1, random)) hits[p]!++;
    for (const h of hits) expect(h).toBeGreaterThan(850);
  });
});

describe('checkWording (print kit)', () => {
  it('passes honest wording, in English or Hindi', () => {
    for (const t of ['How was your experience? Review us on NaiView.', 'Tell other buyers honestly how we did.', 'NaiView पर दूसरों को अपनी सच्ची राय बताइए।']) expect(checkWording(t), t).toEqual([]);
  });
  it('catches ratings, rewards, positive-only and happy-only asks', () => {
    expect(checkWording('Leave us 5 stars!')).toHaveLength(1);
    expect(checkWording('Five-star reviews help us')).toHaveLength(1);
    expect(checkWording('Please write a positive review')).toEqual(['Ask for an honest review, not a positive one.']);
    expect(checkWording('Review us and win a prize')).toHaveLength(1);
    expect(checkWording('रिव्यू पर 10% छूट')).toHaveLength(1);
    expect(checkWording('If you are happy, review us')).toEqual(['Don’t ask only happy customers. Ask everyone the same way.']);
    expect(checkWording('   ')).toEqual(['Write the line you want to print.']);
    expect(checkWording('a'.repeat(121))).toEqual(['Keep it to 120 characters so it fits. You have 121.']);
  });
});
