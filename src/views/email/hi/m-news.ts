import type { emailsM } from '../groups/m-news';
import { md } from '../kit';
import { button, facts, h, type HindiFor, p, same } from './kit';
import { day, say } from './terms';

export const hindiM = {
  // The issue itself is written by our team in English, so its words stay as they are.
  M01: (v) => ({
    subject: `NaiView में ${day(v.month)}`,
    preheader: v.lead,
    blocks: [h(`${day(v.month)} में नया क्या है`), same, same, button('और पढ़ें')],
  }),
  M03: (v) => ({
    subject: `NaiView की ट्रांसपेरेंसी रिपोर्ट: ${day(v.period)}`,
    preheader: `${v.checked} रिव्यू जाँचे, ${v.removed} हटाए।`,
    blocks: [
      h('हमारी ट्रांसपेरेंसी रिपोर्ट'),
      p(md`हर छह महीने में हम बताते हैं कि हमने क्या जाँचा, क्या हटाया और क्यों। ${day(v.period)} का हाल:`),
      facts('कितने रिव्यू जाँचे', 'कितने हटाए', ['नक़ली रिव्यू मिले', say(v.fake)], ['क़ानूनी आदेश मिले', say(v.orders)]),
      button('रिपोर्ट पढ़ें'),
    ],
  }),
} satisfies HindiFor<typeof emailsM>;
