import type { emailsH } from '../groups/h-leads';
import { md } from '../kit';
import { button, facts, h, hey, type HindiFor, p, small } from './kit';
import { say } from './terms';

export const hindiH = {
  H01: (v) => ({
    subject: `${v.product} के लिए नया अनुरोध: ${say(v.wants)}`,
    preheader: `${v.name} आपके जवाब का इंतज़ार कर रहे हैं।`,
    blocks: [
      h('एक नया अनुरोध'),
      p(md`${hey(v.firstName)} ${v.name} ने NaiView पर ${v.product} के लिए यह माँगा है: ${say(v.wants)}।`),
      facts(['क्या चाहिए', say(v.wants)], ['कंपनी', say(v.company)]),
      button('अनुरोध खोलें'),
      small('उनका ईमेल और मैसेज अनुरोध में है। इन्हें सिर्फ़ इसी अनुरोध के लिए इस्तेमाल करें। वे इसे वापस ले सकते हैं, और तब यह जानकारी हट जाएगी।'),
    ],
  }),
  H03: (v) => ({
    subject: `${v.product} के बारे में आपका अनुरोध ${v.business} के पास है`,
    preheader: 'वे आपको ईमेल से जवाब देंगे।',
    blocks: [
      h('आपका अनुरोध भेज दिया गया है'),
      p(md`${hey(v.firstName)} ${v.product} के लिए आपका अनुरोध (${say(v.wants)}) हमने ${v.business} को भेज दिया है। वे आपको ईमेल से जवाब देंगे।`),
      small('हमने आपका नाम, ईमेल और आपकी दी हुई जानकारी उन्हें दी है, और कुछ नहीं। आप जब चाहें अनुरोध वापस ले सकते हैं, और तब आपकी जानकारी उनके पास से हट जाएगी।'),
      button('अपने अनुरोध देखें'),
    ],
  }),
  H18: (v) => ({
    subject: `जवाब आपको देना है: ${say(v.wants)} · ${v.product}`,
    preheader: `${v.name} आपके जवाब का इंतज़ार कर रहे हैं।`,
    blocks: [
      h('यह अनुरोध आपका है'),
      p(md`${hey(v.firstName)} ${v.name} ने ${v.product} के लिए यह माँगा है: ${say(v.wants)}। यह “My day” पेज पर आपकी लिस्ट में है।`),
      facts(['क्या चाहिए', say(v.wants)], ['कंपनी', say(v.company)]),
      button('अपना अनुरोध खोलें'),
      small('उनका ईमेल और मैसेज अनुरोध में है। इन्हें सिर्फ़ इसी अनुरोध के लिए इस्तेमाल करें।'),
    ],
  }),
} satisfies HindiFor<typeof emailsH>;
