/** Rules for a person's own data (section 59), and the ZIP file a copy comes in. */
import { describe, expect, it } from 'vitest';
import { checkDelete, checkParts, fileSize, partList, reviewsFate } from '../../src/modules/privacy/domain';
import { crc32, zip } from '../../src/platform/zip';

describe('the ZIP file', () => {
  it('uses the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789')).toString(16)).toBe('cbf43926');
  });

  it('stores each file whole, with UTF-8 names, and ends with a directory that counts them', () => {
    const bytes = zip([{ name: 'README.txt', data: 'hello' }, { name: 'समीक्षा.json', data: new Uint8Array([1, 2, 3]) }], new Date('2026-12-22T10:11:12Z'));
    const v = new DataView(bytes.buffer);
    expect(v.getUint32(0, true)).toBe(0x04034b50);
    expect(v.getUint16(6, true) & 0x0800).toBe(0x0800);
    expect(v.getUint16(8, true)).toBe(0);
    expect(new TextDecoder().decode(bytes.subarray(30 + 10, 30 + 10 + 5))).toBe('hello');
    const end = bytes.length - 22;
    expect(v.getUint32(end, true)).toBe(0x06054b50);
    expect(v.getUint16(end + 10, true)).toBe(2);
  });
});

describe('what a download holds', () => {
  it('keeps known parts in a fixed order, and needs one', () => {
    expect(checkParts(['signins', 'account', 'x', 'account'])).toEqual({ ok: true, parts: ['account', 'signins'] });
    expect(checkParts([])).toMatchObject({ ok: false, errors: [{ field: 'parts' }] });
    expect(partList(['account'])).toBe('account');
    expect(partList(['account', 'reviews', 'signins'])).toBe('account, reviews and sign-in history');
  });

  it('writes sizes the way people read them', () => {
    expect(fileSize(300)).toBe('1 KB');
    expect(fileSize(655_360)).toBe('640 KB');
    expect(fileSize(2_516_582)).toBe('2.4 MB');
  });
});

describe('deleting an account', () => {
  it('needs DELETE typed, in any case, and a choice only when there are reviews to keep', () => {
    expect(checkDelete({ keep: 'keep', word: ' delete ' }, 3)).toEqual({ ok: true, keepReviews: true });
    expect(checkDelete({ keep: 'delete', word: 'DELETE' }, 3)).toEqual({ ok: true, keepReviews: false });
    expect(checkDelete({ keep: '', word: 'DELETE' }, 0)).toEqual({ ok: true, keepReviews: false });
    expect(checkDelete({ keep: '', word: 'remove' }, 2)).toMatchObject({ ok: false, errors: [{ field: 'keep' }, { field: 'word' }] });
  });

  it('says what happens to the reviews, and nothing when there are none', () => {
    expect(reviewsFate(true, 1)).toBe('Your published review will stay up under the name “Former member”.');
    expect(reviewsFate(false, 3)).toBe('Your 3 published reviews will be deleted too.');
    expect(reviewsFate(true, 0)).toBeNull();
  });
});
