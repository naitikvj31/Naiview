/**
 * The catalog in Hindi: names for the categories and needs in words-hi.ts, English for any other, and the Hindi and
 * Hinglish words people search with.
 */
import { currentLang } from '../../platform/lang';
import { known } from '../../platform/words';
import { HINDI } from '../../platform/words-hi';
import type { categories, needs } from './tables';

type Category = Pick<typeof categories.$inferSelect, 'name' | 'listName' | 'nameHi'>;
type Need = Pick<typeof needs.$inferSelect, 'name' | 'phrase'>;

export const catName = (c: Category): string => (currentLang() === 'hi' && c.nameHi) || known(c.name);
/** Its products as a group, in titles: "marketing agencies". */
export const catList = (c: Category): string => known(c.listName);
export const needName = (n: Need): string => known(n.name);
/** The need after "software for": in Hindi it comes before "के लिए". */
export const needPhrase = (n: Need): string => known(n.phrase);

/** What a Hindi or Hinglish search means, as the English word to look for in category names. */
const MEANS: [english: string, terms: string[]][] = [
  ['crm', ['सीआरएम', 'सी आर एम', 'ग्राहक प्रबंधन', 'कस्टमर मैनेजमेंट', 'customer management', 'grahak', 'लीड', 'सेल्स', 'bikri', 'बिक्री']],
  [
    'accounting',
    [
      'हिसाब', 'हिसाब किताब', 'hisab', 'hisab kitab', 'लेखा', 'खाता', 'बही खाता', 'khata', 'bahi khata', 'बिलिंग', 'billing', 'बिल', 'इनवॉइस', 'जीएसटी', 'अकाउंटिंग', 'अकाउंट', 'मुनीम', 'munim', 'टैली',
      'उधार', 'udhar',
    ],
  ],
  ['payroll', ['वेतन', 'तनख्वाह', 'सैलरी', 'salary', 'tankhwa', 'tankhwah', 'vetan', 'पेरोल', 'हाजिरी', 'hajiri', 'haziri', 'hajri', 'hazri', 'attendance', 'अटेंडेंस', 'छुट्टी', 'chutti', 'एचआर', 'कर्मचारी', 'karmchari', 'पीएफ']],
  ['helpdesk', ['हेल्पडेस्क', 'help desk', 'कस्टमर सपोर्ट', 'customer support', 'customer care', 'कस्टमर केयर', 'ग्राहक सेवा', 'grahak seva', 'शिकायत', 'shikayat', 'टिकट']],
  ['marketing', ['मार्केटिंग', 'विज्ञापन', 'vigyapan', 'प्रचार', 'prachar', 'सोशल मीडिया', 'social media', 'डिजिटल मार्केटिंग', 'एसईओ', 'एजेंसी']],
  ['logistics', ['लॉजिस्टिक्स', 'कूरियर', 'कोरियर', 'courier', 'डिलीवरी', 'पार्सल', 'parcel', 'शिपिंग', 'माल ढुलाई', 'maal dhulai', 'ट्रांसपोर्ट', 'transport', 'गोदाम', 'godam']],
];

/** Words around the thing searched for: "sabse accha hisab kitab app" looks for "hisab kitab". */
const AROUND = new Set(
  [
    'सबसे', 'अच्छा', 'अच्छे', 'अच्छी', 'बेस्ट', 'बढ़िया', 'सॉफ्टवेयर', 'ऐप', 'एप', 'ऐप्प', 'के', 'का', 'की', 'लिए', 'में', 'भारत', 'दुकान', 'बिज़नेस', 'व्यापार', 'वाला', 'वाली', 'कंपनी', 'कौन', 'सा', 'है', 'फ्री',
    'sabse', 'accha', 'acha', 'achha', 'acche', 'best', 'badhiya', 'software', 'app', 'apps', 'ke', 'ka', 'ki', 'liye', 'mein', 'me', 'in', 'for', 'the', 'india', 'bharat', 'dukan', 'dukaan', 'business', 'wala', 'wali', 'company', 'kaun', 'sa', 'hai', 'free',
  ].map(fold),
);

/** One spelling for the ways a word is typed: "hisaab" and "hisab", "हिन्दी" and "हिंदी", with or without the dot under फ़. */
function fold(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/\u093C/g, '')
    .replace(/\u0901/g, '\u0902')
    .replace(/[नम]\u094D(?=[क-ह])/g, '\u0902')
    .replace(/a+/g, 'a')
    .replace(/ee/g, 'i')
    .replace(/oo/g, 'u')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
}

const TERMS = MEANS.flatMap(([english, terms]) => terms.map((x): [string, string] => [` ${fold(x)} `, english]));

/** The English words a search in Hindi or Hinglish means, to look for in category names; none for any other search. */
export function searchMeans(q: string): string[] {
  const words = fold(q).split(' ').filter((w) => w && !AROUND.has(w));
  if (!words.length) return [];
  const asked = ` ${words.join(' ')} `;
  return [...new Set(TERMS.filter(([term]) => asked.includes(term)).map(([, english]) => english))];
}

const NAMES = Object.entries(HINDI.catalog).map(([english, hindi]): [string, string] => [english, fold(hindi)]);

/** The category and need names whose Hindi holds these words, in the English the catalog keeps them in. */
export function namesInHindi(q: string): string[] {
  const asked = fold(q);
  return /\p{Script=Devanagari}{2}/u.test(asked) ? NAMES.filter(([, hindi]) => hindi.includes(asked)).map(([english]) => english) : [];
}
