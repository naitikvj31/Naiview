/** Grievance form rules (Y07). */
import { describe, expect, it } from 'vitest';
import { checkGrievance, topicLabel } from '../../src/modules/safety/domain';

const OK = { topic: 'data', link: ' https://naiview.com/account ', body: 'Please tell me what personal data you hold about me, and delete it.', name: '  Ravi   Kumar ', email: ' Ravi@Example.com ' };

describe('checkGrievance', () => {
  it('tidies a good form', () => {
    expect(checkGrievance(OK)).toEqual({ ok: true, value: { topic: 'data', link: 'https://naiview.com/account', body: OK.body, name: 'Ravi Kumar', email: 'ravi@example.com' } });
  });

  it('names every wrong field', () => {
    const r = checkGrievance({ topic: 'refund', link: 'x'.repeat(301), body: 'short', name: 'R', email: 'ravi@' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.map((e) => e.field)).toEqual(['topic', 'link', 'body', 'name', 'email']);
  });

  it('labels topics, and unknown ones as something else', () => {
    expect(topicLabel('account')).toBe('My account or a decision about it');
    expect(topicLabel('nope')).toBe('Something else');
  });
});
