/** Errors are stored and shown without what they may quote. */
import { DrizzleQueryError } from 'drizzle-orm/errors';
import { describe, expect, it } from 'vitest';
import { cleanErrorText, safeError } from '../../src/platform/safe-error';

describe('safe errors', () => {
  it('keeps only the code and constraint of a database error', () => {
    const cause = Object.assign(new Error('duplicate key value: Key (email)=(asha@riverbend.example)'), { code: '23505', constraint_name: 'users_email_key' });
    expect(safeError(new DrizzleQueryError('insert into users values ($1)', ['asha@riverbend.example', 'Asha'], cause))).toBe('Database error 23505 (users_email_key)');
    expect(safeError(cause)).toBe('Database error 23505 (users_email_key)');
    expect(safeError(new DrizzleQueryError('select 1', ['Asha'], Object.assign(new Error('x'), { code: 'ECONNREFUSED' })))).toBe('Database error ECONNREFUSED');
    expect(cleanErrorText('Failed query: insert into users\nparams: Asha')).toBe('Database error');
  });

  it('takes out addresses, links, quoted text, tokens and phone numbers', () => {
    expect(cleanErrorText('No inbox for asha@riverbend.example at https://mail.example/x?k=1')).toBe('No inbox for [email] at [link]');
    expect(cleanErrorText('Unexpected token \'A\', "Asha said"... is not valid JSON')).toBe('Unexpected token [value], [value]... is not valid JSON');
    expect(cleanErrorText('unterminated "Asha Rao said')).toBe('unterminated [value]');
    expect(cleanErrorText('bad key eyJhbGciOiJIUzI1NiIsInR5cCI6 for +91 98765 43210')).toBe('bad key [id] for [number]');
  });

  it('keeps what an engineer needs, and cleaning twice changes nothing', () => {
    for (const m of ['SES refused C01: 400 MessageRejected', 'No answer from SES for A02: TimeoutError', "Cannot read properties of undefined (reading 'slug')"]) {
      expect(safeError(new Error(m))).toBe(m);
    }
    const once = cleanErrorText('No inbox for asha@riverbend.example, "Asha"');
    expect(cleanErrorText(once)).toBe(once);
  });
});
