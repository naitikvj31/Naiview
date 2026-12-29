/** Review invites, the rules without a database: names, emails, customer files, months and fair samples. */
import { describe, expect, it } from 'vitest';
import {
  checkEmail, checkMessage, checkShareForm, fillMessage, starterMessage, type MessageForm, checkWording, cleanFirstName, codePrefix, daytimeIn, INVITE, monthOf, MSG, randomSample, randomShareChars, readCustomers, readShareCode, SHARE_CODE, SHARE_MSG, shownStatus, sigChars,
} from '../../src/modules/invites/domain';
import { parseCsv } from '../../src/platform/text';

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

describe('review link codes', () => {
  it('start with three letters of the product, so a printed code says whose it is', () => {
    expect(codePrefix('Patang CRM')).toBe('PTN');
    expect(codePrefix('Ola')).toBe('OLL');
    expect(codePrefix('A1')).toBe('AXX');
    expect(codePrefix('पतंग')).toBe('NVW');
  });

  it('use only letters that read back the same, and a four-letter signature', () => {
    for (let i = 0; i < 50; i++) expect(randomShareChars()).toMatch(/^[0-9A-HJKMNP-TV-Z]{4}$/);
    expect(sigChars('00000')).toBe('0000');
    expect(sigChars('fffff')).toBe('ZZZZ');
    expect(sigChars('abcde1234')).toHaveLength(4);
    expect(SHARE_CODE.test(`PTN-${randomShareChars()}${sigChars('12345')}`)).toBe(true);
    expect(SHARE_CODE.test('PTN-7K2QIL0U')).toBe(false);
  });

  it('read a typed code in any case, with O, I and L as 0 and 1 after the dash', () => {
    expect(readShareCode(' ptn-7k2qo1il ')).toBe('PTN-7K2Q0111');
    expect(readShareCode('OLL-ABCD1234')).toBe('OLL-ABCD1234');
    expect(readShareCode('abc')).toBe('ABC');
  });
});

describe('a new review link', () => {
  const form = (o: Partial<Record<'name' | 'kind' | 'days' | 'max', string>> = {}) => ({ name: 'Shop counter QR', kind: 'qr', days: '90', max: '', ...o });

  it('takes a name, a type, the days and an optional limit', () => {
    expect(checkShareForm(form({ name: '  Shop   counter QR ', max: '1,000' }))).toEqual({ ok: true, value: { name: 'Shop counter QR', kind: 'qr', days: 90, maxReviews: 1000 } });
    expect(checkShareForm(form({ kind: 'event', days: '30' }))).toMatchObject({ ok: true, value: { kind: 'event', days: 30, maxReviews: null } });
  });

  it('says what to fix', () => {
    const r = checkShareForm(form({ name: 'QR', kind: 'event', days: '31', max: '10001' }));
    expect(r.ok ? [] : r.errors.map((e) => e.message)).toEqual([SHARE_MSG.name, SHARE_MSG.eventDays, SHARE_MSG.max]);
    const s = checkShareForm(form({ name: 'x'.repeat(41), kind: 'poster', days: '0', max: 'ten' }));
    expect(s.ok ? [] : s.errors.map((e) => e.field)).toEqual(['name', 'kind', 'days', 'max']);
    expect(checkShareForm(form({ days: '366' })).ok).toBe(false);
  });
});

describe('a business’s own invite message (K07)', () => {
  const good: MessageForm = { ...starterMessage('Patang Labs'), remindDays: '3' };
  const errs = (f: Partial<MessageForm>) => {
    const r = checkMessage({ ...good, ...f });
    return r.ok ? {} : Object.fromEntries(r.errors.map((e) => [e.field, e.message]));
  };

  it('accepts NaiView’s starting words, tidies spaces, and keeps one reminder or none', () => {
    const r = checkMessage({ ...good, subject: '  How’s   {product}  working for you? ', body: 'Hi {first_name},\r\n\r\n\r\n\r\nwould you review {product}? Good or bad, it helps others. {link}' });
    expect(r.ok && r.value).toEqual({ subject: 'How’s {product} working for you?', body: 'Hi {first_name},\n\nwould you review {product}? Good or bad, it helps others. {link}', signOff: 'The Patang Labs team', remindDays: 3 });
    expect(checkMessage({ ...good, remind: false, remindDays: 'x' })).toMatchObject({ ok: true, value: { remindDays: null } });
    expect(errs({ remindDays: '0' }).remind_days).toBe('Choose 1 to 28 days for the reminder.');
    expect(errs({ remindDays: '29' }).remind_days).toBeDefined();
    expect(starterMessage('A company with a really long registered name').signOff).toBe('A company with a really long registered');
  });

  it('needs the link once, and only fields NaiView can fill', () => {
    expect(errs({ body: 'Hi {first_name}, please review {product} for other buyers today.' }).body).toBe('Add {link} where the review link should go.');
    expect(errs({ body: 'Hi {first_name}, please review {product}: {link} or here {link}' }).body).toBe('Use {link} only once.');
    expect(errs({ body: 'Hi {name}, please review {product} for other buyers: {link}' }).body).toBe('NaiView can’t fill {name}. Use {first_name}, {product}, {business} or {link}.');
    expect(errs({ body: 'Hi {first_name, please review {product} for other buyers: {link}' }).body).toContain('NaiView can’t fill');
    expect(errs({ subject: 'Review {product} here: {link}' }).subject).toBe('Keep links out of the subject.');
    expect(errs({ subject: 'Hi {customer}, quick question' }).subject).toContain('can’t fill {customer}');
    expect(errs({ body: 'Too short {link}' }).body).toBe('Write at least 40 characters. You have 16.');
    expect(errs({ body: `${'a '.repeat(520)}{link}` }).body).toMatch(/^Keep it to 1,000 characters/);
  });

  it('refuses other web addresses, ratings, gating, rewards and capitals, even hidden behind look-alike or invisible characters', () => {
    const body = (t: string) => errs({ body: `Hi {first_name}, would you review {product}? ${t} {link}` }).body;
    expect(body('Or go to www.patang.example now.')).toBe('Only the review link can be in the message. Remove “www.patang.example”.');
    expect(body('Details at patanglabs.com/help today.')).toBe('Only the review link can be in the message. Remove “patanglabs.com/help”.');
    expect(body('It takes 4 minutes.It helps.')).toContain('Remove “minutes.It”');
    expect(body('Version 4.5 is out, Rs.500 a month.')).toBeUndefined();
    expect(body('A 5 star rating would mean a lot.')).toContain('Remove “5 star”');
    expect(body('A ５ st\u200Bars rating would mean a lot.')).toContain('Remove “5 stars”');
    expect(body('Leave a positive review please.')).toContain('Remove “positive review”');
    expect(body('Only if you’re happy, of course.')).toContain('Remove “Only if”');
    expect(body('You get a free month after.')).toBe('Customers can’t get anything for a review. Remove “free”.');
    expect(body('We will send a GIFT card.')).toContain('Remove “GIFT card”');
    expect(errs({ body: 'HI {first_name}, PLEASE REVIEW {product} FOR US, IT REALLY HELPS: {link}' }).body).toBe('Write in normal sentences, not capitals.');
    expect(errs({ subject: 'Get a coupon for your review' }).subject).toBe('Keep rewards out of the subject. Remove “coupon”.');
    expect(body('Good or bad, it helps.')).toBeUndefined();
  });

  it('keeps the sign-off plain: no fields, links, emails or phone numbers', () => {
    expect(errs({ signOff: 'A' }).sign_off).toBe('Add a sign-off of 2 to 40 characters, like your name and team.');
    expect(errs({ signOff: '{business} team' }).sign_off).toBe('Write the sign-off as plain text, like your name and team.');
    expect(errs({ signOff: 'Arjun, arjun@patang.example' }).sign_off).toBe('Keep contact details and links out of the sign-off.');
    expect(errs({ signOff: 'Arjun 9876543210' }).sign_off).toBe('Keep contact details and links out of the sign-off.');
    expect(errs({ signOff: 'Arjun, Patang Labs' }).sign_off).toBeUndefined();
  });

  it('fills names in one pass, so a name can’t add a field, and splits at the link', () => {
    const v = { firstName: 'Kabir', product: 'Patang {link} CRM', business: 'Patang Labs' };
    expect(fillMessage({ subject: '{first_name}, how is {product}?', body: 'Hi {first_name}, {business} asks: {link} Thanks!' }, v)).toEqual({
      subject: 'Kabir, how is Patang {link} CRM?',
      before: 'Hi Kabir, Patang Labs asks: ',
      after: ' Thanks!',
    });
  });
});
