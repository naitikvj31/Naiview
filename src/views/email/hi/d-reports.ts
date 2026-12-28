import type { emailsD } from '../groups/d-reports';
import { md } from '../kit';
import { facts, h, hey, type HindiFor, p, same, small } from './kit';
import { say } from './terms';

export const hindiD = {
  D01: (v, to) => ({
    subject: `आपकी रिपोर्ट ${v.reportId} हमें मिल गई है`,
    preheader: `एक मॉडरेटर ${v.due} तक फ़ैसला करेगा।`,
    blocks: [
      h('रिपोर्ट के लिए धन्यवाद'),
      p(md`${hey(v.firstName)} आपने ${v.product} के जिस रिव्यू की रिपोर्ट की है, एक मॉडरेटर उसे हमारी ${to('रिव्यू गाइडलाइन')} से मिलाकर देखेगा।`),
      facts('रिपोर्ट', ['वजह', say(v.reason)], 'फ़ैसला कब तक'),
      small('हम रिव्यू लिखने वालों को कभी नहीं बताते कि रिपोर्ट किसने की। फ़ैसला हम आपको ईमेल करेंगे।'),
      same,
    ],
  }),
  D02: (v) => ({
    subject: `रिपोर्ट ${v.reportId}: हमने कार्रवाई की है`,
    preheader: 'आप सही थे। रिव्यू ने हमारी गाइडलाइन तोड़ी थी।',
    blocks: [
      h('हमने आपकी रिपोर्ट पर कार्रवाई की है'),
      p(md`${hey(v.firstName)} आप सही थे: ${v.product} के जिस रिव्यू की आपने रिपोर्ट की थी, उसने हमारी गाइडलाइन तोड़ी थी।`),
      facts(['हमने क्या किया', say(v.action)], 'रिपोर्ट'),
      small('हमें बताने के लिए धन्यवाद।'),
      same,
    ],
  }),
  D03: (v, to) => ({
    subject: `रिपोर्ट ${v.reportId}: रिव्यू लगा रहेगा`,
    preheader: 'यह हमारी गाइडलाइन नहीं तोड़ता।',
    blocks: [
      h('रिव्यू लगा रहेगा'),
      p(md`${hey(v.firstName)} आपने ${v.product} के जिस रिव्यू की रिपोर्ट की थी, हमने उसे जाँचा। वह हमारी गाइडलाइन नहीं तोड़ता, इसलिए लगा रहेगा। ${v.why}`),
      small(md`हम वही रिव्यू हटाते हैं जो कोई नियम तोड़ते हैं। बुराई करना नियम तोड़ना नहीं है। ${to('हम रिव्यू कैसे जाँचते हैं')}`),
      same,
    ],
  }),
} satisfies HindiFor<typeof emailsD>;
