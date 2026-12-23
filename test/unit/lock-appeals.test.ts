/** Appeal rules for a locked account (O03, J10). */
import { describe, expect, it } from 'vitest';
import { checkLockAnswer, checkLockAppeal, LOCK_APPEAL, lockAppealRef } from '../../src/modules/identity/domain';

describe('lock appeals', () => {
  it('asks for 20 to 1,000 characters, counted as people see them', () => {
    expect(checkLockAppeal('too short')).toEqual([{ field: 'body', message: 'Tell us what we got wrong, in at least 20 characters.' }]);
    expect(checkLockAppeal('हम दोनों उत्पादों के लिए भुगतान करते हैं')).toEqual([]);
    expect(checkLockAppeal('a'.repeat(LOCK_APPEAL.max))).toEqual([]);
    expect(checkLockAppeal('a'.repeat(LOCK_APPEAL.max + 1))).toEqual([{ field: 'body', message: 'Keep it under 1,000 characters.' }]);
  });

  it('needs a decision and an answer the person can read', () => {
    expect(checkLockAnswer('kept', 'The six reviews came from one device.')).toEqual([]);
    expect(checkLockAnswer('unlocked', 'You sent both invoices, thank you.')).toEqual([]);
    expect(checkLockAnswer('banned', 'The six reviews came from one device.').map((e) => e.field)).toEqual(['outcome']);
    expect(checkLockAnswer('', 'No').map((e) => e.field)).toEqual(['outcome', 'answer']);
    expect(checkLockAnswer('kept', 'a'.repeat(LOCK_APPEAL.answerMax + 1)).map((e) => e.field)).toEqual(['answer']);
  });

  it('names each appeal so the person and the desk can quote it', () => {
    expect(lockAppealRef('7q4mx2kd')).toBe('AP-7Q4MX2KD');
  });
});
