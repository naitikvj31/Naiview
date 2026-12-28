import type { emailsE } from '../groups/e-invites';
import { md } from '../kit';
import type { EmailSpec } from '../layout';
import { button, button2, h, hey, type HindiFor, notice, p, same, small } from './kit';

type Invite = (typeof emailsE)['E01']['sample'];

const yours = (v: Invite) => small(md`यह लिंक सिर्फ़ आपके लिए है और ${v.expires} तक चलेगा। पब्लिश होने से पहले ${v.business} आपका रिव्यू न देख सकता है, न बदल सकता है।`);
const ask = (v: Invite) => [
  h(`${v.product} का रिव्यू लिखें`),
  p(md`${hey(v.firstName)} ${v.business} ने हमसे आपको ${v.product} का रिव्यू लिखने के लिए बुलाने को कहा है। दूसरे ख़रीदारों को बताएँ कि क्या अच्छा है और क्या नहीं। इसमें लगभग 5 मिनट लगते हैं।`),
  button('अपना रिव्यू लिखें'),
  yours(v),
];
/** A business's own message stays in its own words; only NaiView's line about the link, always the last, is ours. */
const own = (v: Invite, lines: EmailSpec['blocks']) => [...lines.slice(0, -1).map(() => same), yours(v)];

export const hindiE = {
  E01: (v, _, en) => ({
    subject: v.message ? en.subject : `${v.product} आपके लिए कैसा चल रहा है?`,
    preheader: v.message ? en.preheader : `${v.business} को आपका सच्चा रिव्यू चाहिए। लगभग 5 मिनट।`,
    blocks: v.message ? own(v, en.blocks) : ask(v),
  }),
  E03: (v, _, en) => ({
    subject: v.message ? `याद दिला रहे हैं: ${v.message.subject}` : `${v.product} का रिव्यू लिखने का समय अब भी है`,
    preheader: `${v.business} का इनवाइट ${v.expires} तक खुला है।`,
    blocks: v.message
      ? own(v, en.blocks)
      : [
          h('आपका इनवाइट अब भी खुला है'),
          p(md`${hey(v.firstName)} ${v.business} ने ${v.sent} को आपको ${v.product} का रिव्यू लिखने के लिए बुलाया था। अगर आपके पास 5 मिनट हैं, तो आपका इनवाइट ${v.expires} तक खुला है।`),
          button('अपना रिव्यू लिखें'),
        ],
  }),
  E05: (v, _, en) => ({
    subject: `टेस्ट: ${v.message?.subject ?? `${v.product} आपके लिए कैसा चल रहा है?`}`,
    preheader: 'आपके ग्राहकों को इनवाइट ऐसा दिखेगा।',
    why: 'आपने अपने NaiView बिज़नेस अकाउंट से एक टेस्ट इनवाइट माँगा था।',
    blocks: [notice('यह एक टेस्ट है। लिंक वही दिखाता है जो आपके ग्राहक देखेंगे, पर इससे रिव्यू शुरू नहीं होता।'), ...(v.message ? own(v, en.blocks.slice(1)) : ask(v))],
  }),
  E06: (v) => ({
    subject: 'अब आपको NaiView से रिव्यू इनवाइट नहीं मिलेंगे',
    preheader: 'किसी भी बिज़नेस से नहीं। आप ख़ुद अब भी रिव्यू लिख सकते हैं।',
    why: 'आपने रिव्यू इनवाइट बंद करने को कहा था, इसलिए यह ईमेल मिला।',
    blocks: [
      h('रिव्यू इनवाइट बंद हो गए'),
      p(md`${hey(v.firstName)} अब कोई बिज़नेस आपको NaiView से रिव्यू का इनवाइट नहीं भेज सकता। आप ख़ुद जब चाहें रिव्यू लिख सकते हैं।`),
      button2('इनवाइट फिर से चालू करें'),
    ],
  }),
} satisfies HindiFor<typeof emailsE>;
