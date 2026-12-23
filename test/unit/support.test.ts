/** Support rules (H02 to H04): secrets in text, replies that ask for one, and reply times. */
import { describe, expect, it } from 'vitest';
import { asksForSecret, checkText, SAVED } from '../../src/modules/support';
import { dueFrom } from '../../src/modules/support/domain';

describe('support text', () => {
  it('refuses card numbers that pass the Luhn test, and passwords or codes', () => {
    expect(checkText('body', 'My card is 4111 1111 1111 1111 if you need it.', 2, 2000, 'Describe it')?.message).toBe('Remove the card number. Support never needs it.');
    expect(checkText('body', 'Order 4111 1111 1111 1112 failed at checkout.', 2, 2000, 'Describe it')).toBeNull();
    expect(checkText('body', 'my otp is 482913, it came just now', 2, 2000, 'Describe it')?.message).toMatch(/^Remove the password or code\./);
    expect(checkText('subject', 'Help', 10, 120, 'Write a subject')?.message).toBe('Write a subject in 10 to 120 characters. You have 4.');
  });

  it('stops a reply that asks for a password or code, but not one that warns against sharing it', () => {
    for (const ask of ['Please send us your OTP.', 'Could you tell us the password you use?', 'Reply with the code from the email.', 'Share your PIN so we can check.']) expect(asksForSecret(ask), ask).toBe(true);
    for (const fine of ['Never share your code with anyone, us included.', 'Don’t send the password to anyone.', 'Sign in again with a code sent to your email.']) expect(asksForSecret(fine), fine).toBe(false);
    for (const [, , text] of SAVED) expect(asksForSecret(text), text).toBe(false);
  });
});

describe('reply times', () => {
  it('gives urgent cases 2 hours on any day, the rest 2 working days', () => {
    const friday = new Date('2026-12-25T10:00:00Z');
    expect(dueFrom(friday, true)).toEqual(new Date('2026-12-25T12:00:00Z'));
    expect(dueFrom(friday, false).getUTCDay()).toBe(2);
  });
});
