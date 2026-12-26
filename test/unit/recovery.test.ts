/** Account recovery's question (J09): the right product hides among others, and “None of these” is always last. */
import { describe, expect, it } from 'vitest';
import { NONE, questionChoices, RECOVERY } from '../../src/modules/privacy/recovery-domain';

const others = Array.from({ length: 12 }, (_, i) => ({ id: `p${i}`, label: `Product ${i}` }));
const seq = (...xs: number[]) => {
  let i = 0;
  return () => xs[i++ % xs.length]!;
};

describe('questionChoices', () => {
  it('offers the right product among others, never twice, with “None of these” last', () => {
    const right = others[5]!;
    const c = questionChoices(right, others, seq(0.1, 0.7, 0.3, 0.9));
    expect(c).toHaveLength(RECOVERY.choices + 1);
    expect(c.filter((x) => x.id === right.id)).toHaveLength(1);
    expect(c.at(-1)).toEqual({ id: NONE, label: 'None of these' });
    expect(new Set(c.map((x) => x.id)).size).toBe(c.length);
  });

  it('doesn’t always put the right one first', () => {
    const at = new Set<number>();
    for (const r of [0, 0.3, 0.6, 0.99]) at.add(questionChoices(others[0]!, others, seq(r)).findIndex((x) => x.id === 'p0'));
    expect(at.size).toBeGreaterThan(1);
  });

  it('with no reviews, the answer is “None of these” among four products', () => {
    const c = questionChoices(null, others, seq(0.5));
    expect(c).toHaveLength(RECOVERY.choices + 1);
    expect(c.at(-1)!.id).toBe(NONE);
  });

  it('copes with a small catalogue', () => {
    expect(questionChoices(others[0]!, others.slice(0, 2), seq(0.2)).map((x) => x.id).sort()).toEqual(['none', 'p0', 'p1']);
  });
});
