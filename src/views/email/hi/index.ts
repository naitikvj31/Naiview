/** Hindi emails: which exist, and how one is made from its English twin. English goes whenever Hindi is missing. */
import type { Lang } from '../../../platform/deps';
import type { EmailContext, EmailSpec } from '../layout';
import { EMAILS, type EmailKey } from '../templates';
import { type HindiFor, type HindiTemplate, inHindi } from './kit';
import { hindiA } from './a-sign-in';
import { hindiB } from './b-account';
import { hindiC } from './c-reviews';
import { hindiD } from './d-reports';
import { hindiE } from './e-invites';
import { hindiF } from './f-business';
import { hindiG } from './g-reputation';
import { hindiH } from './h-leads';
import { hindiJ } from './j-support';
import { hindiL } from './l-legal';
import { hindiM } from './m-news';

const HINDI: HindiFor<typeof EMAILS> = { ...hindiA, ...hindiB, ...hindiC, ...hindiD, ...hindiE, ...hindiF, ...hindiG, ...hindiH, ...hindiJ, ...hindiL, ...hindiM };

export const hasHindi = (key: EmailKey): boolean => Object.hasOwn(HINDI, key);

/** Accounts, privacy and legal notices: their exact meaning is the English one. */
const LEGAL_GROUPS = new Set(['B', 'L']);
export const ENGLISH_APPLIES = 'हिंदी और अंग्रेज़ी में कोई फ़र्क हो, तो इस ईमेल का अंग्रेज़ी वाला रूप ही लागू होगा।';

/** The email in the language asked for. `values` writes its dates in that language too, so a fallback is English all through. */
export function specOf(key: EmailKey, values: (lang: Lang) => unknown, ctx: EmailContext, lang: Lang): EmailSpec {
  const t = EMAILS[key];
  const english = (v: unknown) => (t.build as (v: unknown, c: EmailContext) => EmailSpec)(v, ctx);
  if (lang === 'hi' && hasHindi(key)) {
    const v = values('hi');
    const spec = inHindi(english(v), HINDI[key] as HindiTemplate<unknown>, v);
    if (spec) return LEGAL_GROUPS.has(t.group) ? { ...spec, blocks: [...spec.blocks, { kind: 'small', text: ENGLISH_APPLIES }] } : spec;
  }
  return english(values('en'));
}
