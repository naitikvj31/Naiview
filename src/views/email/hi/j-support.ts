import type { emailsJ } from '../groups/j-support';
import { excerpt, md } from '../kit';
import { button, button2, facts, h, hey, type HindiFor, notice, p, quote, small } from './kit';
import { say } from './terms';

const label = (caseId: string) => `केस ${caseId}`;
const by = (agent: string) => `${say(agent)}, NaiView सपोर्ट`;

export const hindiJ = {
  J01: (v) => ({
    label: label(v.caseId),
    subject: `[${v.caseId}] ${v.about}`,
    preheader: `एक व्यक्ति ${v.due} तक जवाब देगा।`,
    blocks: [h('आपका अनुरोध हमें मिल गया है'), p(md`${hey(v.firstName)} हमारी सपोर्ट टीम से कोई ${v.due} तक जवाब देगा।`), facts('केस', 'किस बारे में', 'पहला जवाब कब तक')],
  }),
  J02: (v) => ({
    label: label(v.caseId),
    subject: `[${v.caseId}] ${v.about}`,
    preheader: `${say(v.agent)}: “${excerpt(v.reply)}”`,
    blocks: [h(`सपोर्ट से जवाब आया है: ${say(v.agent)}`), quote(by(v.agent)), button2('पूरा केस देखें')],
  }),
  J03: (v) => ({
    label: label(v.caseId),
    subject: `[${v.caseId}] हमें आपसे एक चीज़ चाहिए`,
    preheader: excerpt(v.ask),
    blocks: [h('हमें आपसे एक चीज़ चाहिए'), quote(by(v.agent)), p('आपका जवाब आने तक केस रुका रहेगा।'), button2('पूरा केस देखें')],
  }),
  J04: (v) => ({
    label: label(v.caseId),
    subject: `[${v.caseId}] आपके जवाब का इंतज़ार है`,
    preheader: `जवाब नहीं आया, तो केस ${v.closes} को बंद हो जाएगा।`,
    blocks: [
      h('आपके जवाब का इंतज़ार है'),
      p(md`${hey(v.firstName)} हमने 3 दिन पहले “${v.about}” के बारे में आपसे कुछ पूछा था। ${v.closes} तक जवाब नहीं आया, तो हम केस बंद कर देंगे। आप जब चाहें नया केस खोल सकते हैं।`),
    ],
  }),
  J05: (v) => ({
    label: label(v.caseId),
    subject: `[${v.caseId}] हल हो गया: ${v.about}`,
    preheader: `हल नहीं हुआ? ${v.reopenUntil} तक इसे दोबारा खोलें।`,
    blocks: [
      h('आपका केस हल हो गया है'),
      quote(by(v.agent)),
      p(md`${hey(v.firstName)} ${say(v.agent)} ने आपका केस हल हुआ मार्क किया है। अगर हल नहीं हुआ, तो ${v.reopenUntil} तक इसे केस पेज से दोबारा खोलें।`),
      button2('पूरा केस देखें'),
    ],
  }),
  J06: (v) => ({
    label: label(v.caseId),
    subject: `[${v.caseId}] फिर से खुला: ${v.about}`,
    preheader: `हम ${v.due} तक जवाब देंगे।`,
    blocks: [h('आपका केस फिर से खुल गया है'), p(md`${hey(v.firstName)} आपके जवाब से केस दोबारा खुल गया है। हम ${v.due} तक आपको जवाब देंगे।`)],
  }),
  J07: (v) => ({
    label: label(v.caseId),
    subject: `[${v.caseId}] हमारा काम कैसा रहा?`,
    preheader: 'एक सवाल, एक क्लिक।',
    why: 'हर हल हुए केस के बाद हम एक बार पूछते हैं। आपका जवाब सपोर्ट लीड के पास जाता है।',
    blocks: [h('हमारा काम कैसा रहा?'), p(md`${hey(v.firstName)} क्या “${v.about}” हल हो गया? आपका केस इन्होंने देखा: ${say(v.agent)}।`), button('हाँ, हल हो गया'), button2('नहीं, ठीक से नहीं')],
  }),
  J08: (v) => ({
    label: label(v.caseId),
    subject: `[${v.caseId}] आपका केस हमारी ${say(v.team)} टीम के पास है`,
    preheader: `वे ${v.due} तक जवाब देंगे।`,
    blocks: [
      h(`आपका केस हमारी ${say(v.team)} टीम के पास है`),
      p(md`${hey(v.firstName)} आपके केस के लिए हमारी ${say(v.team)} टीम चाहिए, इसलिए आपने जो भी भेजा था, उसके साथ हमने केस उन्हें दे दिया है। वे ${v.due} तक जवाब देंगे।`),
    ],
  }),
  J09: (v) => ({
    label: label(v.caseId),
    subject: `[${v.caseId}] आपका भेजा मैसेज हम जाँच रहे हैं`,
    preheader: `${v.due} तक बताएँगे कि वह सच में NaiView का था या नहीं।`,
    blocks: [
      h('हमसे पूछने के लिए धन्यवाद'),
      p(md`${hey(v.firstName)} आपने जो भेजा है, हम उसे देखेंगे और ${v.due} तक बताएँगे कि वह सच में NaiView से आया था या नहीं।`),
      notice('तब तक उसके लिंक पर क्लिक न करें, कोई पेमेंट न करें और कोई कोड न बताएँ। NaiView कभी आपका पासवर्ड या साइन-इन कोड नहीं माँगता, और रिव्यू लिखने वाले से कभी पैसे नहीं माँगता।'),
    ],
  }),
  J10: (v) => ({
    label: label(v.caseId),
    subject: `[${v.caseId}] आपकी सिक्योरिटी रिपोर्ट हमें मिल गई है`,
    preheader: `हमारी सिक्योरिटी टीम ${v.due} तक जवाब देगी।`,
    blocks: [
      h('रिपोर्ट के लिए धन्यवाद'),
      p(md`${hey(v.firstName)} आपकी रिपोर्ट “${v.title}” हमारी सिक्योरिटी टीम के पास है और वह ${v.due} तक जवाब देगी।`),
      small('जब तक हम इसे ठीक न कर लें, कृपया इसकी जानकारी किसी को न दें। इस केस पर हम आपको बताते रहेंगे।'),
    ],
  }),
} satisfies HindiFor<typeof emailsJ>;
