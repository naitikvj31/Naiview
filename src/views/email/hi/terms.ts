/**
 * Hindi for the fixed phrases our own code puts into emails: reasons, roles, devices, dates. Anything not listed here is
 * someone's own words or a name, and stays as written. Tests check the lists against the modules that own the phrases.
 */

export const PHRASES: Record<string, string> = {
  // Why a review can't stay (REVIEW_REASON_TEXT, ORDER_REASON_TEXT).
  'it includes a phone number or other contact details.': 'इसमें फ़ोन नंबर या संपर्क की कोई और जानकारी है।',
  'we couldn’t confirm you use the product.': 'हम पक्का नहीं कर पाए कि आप यह प्रोडक्ट इस्तेमाल करते हैं।',
  'it seems to be about a different product or company.': 'यह किसी दूसरे प्रोडक्ट या कंपनी के बारे में लगता है।',
  'it doesn’t describe your own experience of the product.': 'इसमें प्रोडक्ट का आपका अपना अनुभव नहीं है।',
  'you work for, or compete with, this business.': 'आप इस बिज़नेस के लिए काम करते हैं या इसके मुक़ाबले में हैं।',
  'you got something for this review and didn’t say so.': 'इस रिव्यू के बदले आपको कुछ मिला और आपने यह बताया नहीं।',
  'our checks show a real customer didn’t write it.': 'हमारी जाँच में दिखा कि इसे किसी असली ग्राहक ने नहीं लिखा।',
  'it contains abuse, hate or threats.': 'इसमें गाली-गलौज, नफ़रत या धमकी है।',
  'a court or government order told us to take it down.': 'अदालत या सरकार के आदेश में इसे हटाने को कहा गया।',
  // Why an account is banned (BAN_REASON_TEXT).
  'it was used to post fake reviews.': 'इससे नक़ली रिव्यू डाले गए।',
  'it was part of a group posting fake reviews.': 'यह नक़ली रिव्यू डालने वाले एक ग्रुप का हिस्सा था।',
  'it was used to threaten or abuse people.': 'इससे लोगों को धमकाया गया या उनके साथ बुरा बर्ताव किया गया।',
  'it was used to pretend to be another person or business.': 'इससे कोई और व्यक्ति या बिज़नेस होने का दिखावा किया गया।',
  'it broke our rules again and again.': 'इसने बार-बार हमारे नियम तोड़े।',
  // Why a review is reported (REPORT_REASON_TEXT).
  'It looks fake, or the writer never used this product': 'यह नक़ली लगता है, या लिखने वाले ने यह प्रोडक्ट कभी इस्तेमाल नहीं किया',
  'Written by the business, its staff or a competitor': 'इसे बिज़नेस, उसके स्टाफ़ या किसी मुक़ाबले वाले ने लिखा है',
  'It shares someone’s personal details': 'इसमें किसी की निजी जानकारी है',
  'Threats, hate or harassment': 'धमकी, नफ़रत या परेशान करना',
  'It is about a different product or company': 'यह किसी दूसरे प्रोडक्ट या कंपनी के बारे में है',
  'It breaks another review guideline': 'यह रिव्यू की कोई और गाइडलाइन तोड़ता है',
  'The writer was never our customer': 'लिखने वाला कभी हमारा ग्राहक नहीं था',
  'The same person reviewed us more than once': 'एक ही व्यक्ति ने हमारा रिव्यू एक से ज़्यादा बार लिखा',
  'The writer asked for money or favours to change it': 'लिखने वाले ने इसे बदलने के लिए पैसे या कोई फ़ायदा माँगा',
  // What a report led to.
  'Hid the review until its writer changes the part that breaks our guidelines.': 'रिव्यू छिपा दिया है, जब तक लिखने वाला गाइडलाइन तोड़ने वाला हिस्सा न बदले।',
  'Removed the review. A public note on the page says why.': 'रिव्यू हटा दिया है। पेज पर एक नोट इसकी वजह बताता है।',
  // Why a question or answer came down (REMOVE_REASONS).
  'Advertising or spam': 'विज्ञापन या स्पैम',
  'it advertised something, which our guidelines don’t allow.': 'इसमें किसी चीज़ का विज्ञापन था, जिसकी हमारी गाइडलाइन में इजाज़त नहीं है।',
  'Someone’s personal details': 'किसी की निजी जानकारी',
  'it shared someone’s personal details.': 'इसमें किसी की निजी जानकारी थी।',
  'it attacked or threatened someone.': 'इसमें किसी पर हमला किया गया या धमकी दी गई।',
  'Not about the product or topic': 'प्रोडक्ट या विषय के बारे में नहीं',
  'it wasn’t about what it was posted under.': 'यह उस प्रोडक्ट या विषय के बारे में नहीं था जिसके नीचे इसे डाला गया।',
  'For a business, without saying so': 'किसी बिज़नेस की ओर से, बिना बताए',
  'it was written for a business without saying so.': 'इसे किसी बिज़नेस की ओर से लिखा गया और यह बताया नहीं गया।',
  'Our guidelines': 'हमारी गाइडलाइन',
  'it broke our guidelines.': 'इसने हमारी गाइडलाइन तोड़ी।',
  // Privacy requests and grievances.
  'Correct something you hold about me': 'मेरे बारे में रखी कोई जानकारी ठीक करें',
  'Tell me what you hold or who you shared it with': 'बताएँ कि मेरी कौन-सी जानकारी आपके पास है या किसे दी है',
  'Delete something specific': 'कोई ख़ास चीज़ डिलीट करें',
  'Something else about my data': 'मेरे डेटा के बारे में कुछ और',
  'Delete their account': 'उनका अकाउंट डिलीट करें',
  'Send me a copy of their data': 'उनके डेटा की कॉपी मुझे भेजें',
  'Send me a copy of my data': 'मेरे डेटा की कॉपी मुझे भेजें',
  'Delete my account': 'मेरा अकाउंट डिलीट करें',
  'A review, reply or other content on NaiView': 'NaiView पर कोई रिव्यू, जवाब या दूसरा कंटेंट',
  'How NaiView handles my personal data': 'NaiView मेरा निजी डेटा कैसे संभालता है',
  'My account or a decision about it': 'मेरा अकाउंट या उस पर कोई फ़ैसला',
  'Something else': 'कुछ और',
  // The policies, as "a change in …".
  'terms of use': 'हमारी इस्तेमाल की शर्तों',
  'privacy notice': 'हमारे प्राइवेसी नोटिस',
  // What a confirm code is for, as "the code for …" (CONFIRM_WHAT).
  'download your data': 'अपना डेटा डाउनलोड करने',
  'delete your account': 'अपना अकाउंट डिलीट करने',
  'add a password': 'पासवर्ड जोड़ने',
  'add a passkey': 'पासकी जोड़ने',
  'change your email': 'अपना ईमेल बदलने',
  'hand over a business page': 'बिज़नेस पेज किसी और को सौंपने',
  'Your password': 'आपका पासवर्ड',
  'an email code': 'ईमेल कोड',
  'this browser': 'यह ब्राउज़र',
  'Not known': 'पता नहीं',
  // Teams and roles.
  Owner: 'ओनर',
  Admin: 'एडमिन',
  Editor: 'एडिटर',
  Analyst: 'एनालिस्ट',
  Billing: 'बिलिंग',
  Security: 'सिक्योरिटी',
  'Trust desk': 'ट्रस्ट डेस्क',
  Engineering: 'इंजीनियरिंग',
  Legal: 'लीगल',
  Support: 'सपोर्ट',
  'Someone on your team': 'आपकी टीम के किसी व्यक्ति',
  'A former owner': 'एक पुराने ओनर',
  'your business': 'आपके बिज़नेस',
  'this person': 'इस व्यक्ति',
  // Who wrote a review.
  'Owner or founder': 'मालिक या फ़ाउंडर',
  Manager: 'मैनेजर',
  'Everyday user': 'रोज़ का यूज़र',
  'Admin or IT': 'एडमिन या IT',
  'Consultant or partner': 'कंसल्टेंट या पार्टनर',
  Other: 'अन्य',
  'More than 1,000 people': '1,000 से ज़्यादा लोग',
  // How a review is checked.
  'Proof of use': 'इस्तेमाल का सबूत',
  Verified: 'जाँचा हुआ',
  'Email confirmed': 'ईमेल पक्का',
  'Not verified yet': 'अभी जाँचा नहीं गया',
  'proof of use': 'इस्तेमाल का सबूत',
  'work email': 'ऑफ़िस का ईमेल',
  invoice: 'इनवॉइस',
  order: 'ऑर्डर',
  'vendor invite': 'बिज़नेस का इनवाइट',
  screenshot: 'स्क्रीनशॉट',
  // Reviewer badges.
  'your first review is live': 'आपका पहला रिव्यू लाइव है',
  'you have 10 live reviews, most with proof of use, and none was removed': 'आपके 10 रिव्यू लाइव हैं, ज़्यादातर में इस्तेमाल का सबूत है, और एक भी हटाया नहीं गया',
  '3 of your live reviews have proof of use, and none was removed': 'आपके 3 लाइव रिव्यू में इस्तेमाल का सबूत है, और एक भी हटाया नहीं गया',
  'other buyers have marked your reviews helpful 100 times': 'दूसरे ख़रीदारों ने आपके रिव्यू को 100 बार काम का बताया है',
  'Incentive disclosed': 'फ़ायदा मिला, बताया गया',
  'It tells readers the company gave you something, such as a gift card, for writing it. Your text hasn’t changed.':
    'यह पढ़ने वालों को बताता है कि इसे लिखने के बदले कंपनी ने आपको कुछ दिया, जैसे गिफ़्ट कार्ड। आपका लिखा हुआ नहीं बदला है।',
  // Listing facts and changes.
  Price: 'क़ीमत',
  Features: 'फ़ीचर',
  'Company details': 'कंपनी की जानकारी',
  'Nothing yet': 'अभी कुछ नहीं',
  category: 'कैटेगरी',
  name: 'नाम',
  logo: 'लोगो',
  'your initials': 'आपके नाम के अक्षर',
  'the old one': 'पुराना लोगो',
  'the one you sent': 'आपका भेजा लोगो',
  'another category': 'दूसरी कैटेगरी',
  // Leads.
  'Product demo': 'प्रोडक्ट डेमो',
  'product demo': 'प्रोडक्ट डेमो',
  'Pricing call': 'क़ीमत पर बातचीत',
  'pricing call': 'क़ीमत पर बातचीत',
  'not given': 'नहीं बताया',
  // A business team's sign-in rules.
  'Two-step sign-in is now required for everyone': 'अब सबके लिए टू-स्टेप साइन-इन ज़रूरी है',
  'Two-step sign-in is no longer required for everyone': 'अब सबके लिए टू-स्टेप साइन-इन ज़रूरी नहीं है',
  'People stay signed in for NaiView’s usual 30 days': 'लोग NaiView के आम 30 दिन तक साइन इन रहेंगे',
  'No sign-out for inactivity': 'कुछ न करने पर साइन आउट नहीं होगा',
  'The time ran out': 'समय पूरा हो गया',
  // The part of a review a copyright notice names.
  'the title of your review': 'आपके रिव्यू का टाइटल',
  // What an automation's email says, and why one failed.
  Stars: 'स्टार',
  Title: 'टाइटल',
  Review: 'रिव्यू',
  From: 'किसने लिखा',
  Decision: 'फ़ैसला',
  Product: 'प्रोडक्ट',
  Award: 'अवॉर्ड',
  'Based on': 'आधार',
  Promise: 'वादा',
  'They asked for': 'क्या माँगा',
  Request: 'अनुरोध',
  'New reviews': 'नए रिव्यू',
  'Reviews in all': 'कुल रिव्यू',
  'Average rating': 'औसत रेटिंग',
  'Waiting for a reply': 'जवाब बाकी',
  Order: 'ऑर्डर',
  'Told us on': 'हमें बताया',
  Value: 'क़ीमत',
  Item: 'सामान',
  Country: 'देश',
  'Reply to this review': 'इस रिव्यू का जवाब दें',
  'See your reviews': 'अपने रिव्यू देखें',
  'See your badges': 'अपने बैज देखें',
  'See your promises': 'अपने वादे देखें',
  'Open the request': 'अनुरोध खोलें',
  'Open the run log': 'रन लॉग खोलें',
  'The review stays': 'रिव्यू बना रहेगा',
  'The reviewer was asked to change it': 'लिखने वाले से इसे बदलने को कहा गया',
  'The review was removed': 'रिव्यू हटा दिया गया',
  'The review is back': 'रिव्यू वापस आ गया है',
  'No reviews yet': 'अभी कोई रिव्यू नहीं',
  'It didn’t finish.': 'यह पूरा नहीं हुआ।',
  'Nobody it emails is on your team now.': 'जिन्हें यह ईमेल भेजता है, उनमें से अब कोई आपकी टीम में नहीं है।',
  'Edit the automation and choose who gets the email.': 'ऑटोमेशन बदलें और चुनें कि ईमेल किसे मिले।',
  'Try it again here. If it keeps failing, write to support.': 'यहाँ दोबारा कोशिश करें। फिर भी न हो, तो सपोर्ट को लिखें।',
  'Your business has no owner now.': 'आपके बिज़नेस का अब कोई मालिक नहीं है।',
  'Write to support to add one.': 'मालिक जोड़ने के लिए सपोर्ट को लिखें।',
  'The invite couldn’t be sent.': 'इनवाइट नहीं भेजा जा सका।',
  'Invite this customer yourself from Invite customers.': '“Invite customers” पेज से इस ग्राहक को ख़ुद इनवाइट करें।',
  'There’s no webhook address.': 'वेबहुक का कोई पता नहीं है।',
  'Add one under Webhooks, then try this again.': '“Webhooks” में पता जोड़ें, फिर दोबारा कोशिश करें।',
  'Your webhook is paused.': 'आपका वेबहुक रुका है।',
  'Resume it under Webhooks, then try this again.': '“Webhooks” में इसे चालू करें, फिर दोबारा कोशिश करें।',
  'The host name wasn’t found.': 'होस्ट का नाम नहीं मिला।',
  'Check the address for a typing mistake, and your DNS.': 'पता ठीक लिखा है या नहीं, और अपना DNS देखें।',
  'The address points inside a private network.': 'यह पता किसी निजी नेटवर्क के अंदर का है।',
  'Use a host that anyone on the internet can reach.': 'ऐसा होस्ट दें जो इंटरनेट पर सबके लिए खुला हो।',
  'Your system didn’t answer in 5 seconds.': 'आपके सिस्टम ने 5 सेकंड में जवाब नहीं दिया।',
  'Answer 200 first, then do the work.': 'पहले 200 जवाब दें, फिर काम करें।',
  'We couldn’t connect over https.': 'https से कनेक्ट नहीं हो पाया।',
  'Check that the server is up and its certificate is valid.': 'देखें कि सर्वर चल रहा है और उसका सर्टिफ़िकेट सही है।',
  'Use the final address.': 'आख़िरी पता दें।',
  'Check that it uses the newest signing secret, and lets our calls in.': 'देखें कि उसमें सबसे नया साइनिंग सीक्रेट है और वह हमारी कॉल आने देता है।',
  'Check the address.': 'पता जाँचें।',
  'Check your system’s own log for the error.': 'गड़बड़ के लिए अपने सिस्टम का लॉग देखें।',
};

/** Phrases with a number or a name inside. */
const SHAPES: [RegExp, (...m: string[]) => string][] = [
  [/^People stay signed in for at most (\d+) days?$/, (n) => `लोग ज़्यादा से ज़्यादा ${n} दिन साइन इन रहेंगे`],
  [/^People are signed out after (\d+) minutes without activity$/, (n) => `${n} मिनट कुछ न करने पर लोग साइन आउट हो जाएँगे`],
  [/^(.+) ended it$/, (who) => `${say(who)} ने इसे बंद किया`],
  [/^([\d–,]+) people$/, (n) => `${n} लोग`],
  [/^Fewer than (\d+)$/, (n) => `${n} से कम`],
  [/^([\d,]+) of ([\d,]+) reviewers saying it works$/, (yes, all) => `रिव्यू लिखने वाले ${all} में से ${yes} लोगों ने कहा कि यह काम करता है`],
  [/^([\d,]+) verified reviews?$/, (n) => `${n} जाँचे हुए रिव्यू`],
  [/^5 of your live reviews in (.+) have proof of use, and buyers find them more helpful than most$/, (cat) => `${cat === 'one category' ? 'एक ही कैटेगरी' : cat} के आपके 5 लाइव रिव्यू में इस्तेमाल का सबूत है, और ख़रीदार उन्हें ज़्यादातर से ज़्यादा काम का मानते हैं`],
  [/^the “(.+)” part of your review$/, (part) => `आपके रिव्यू का “${part}” वाला हिस्सा`],
  [/^Reviewed (.+)$/, (product) => `${product} का रिव्यू लिखा है`],
  [/^Answer from (.+)$/, (company) => `${company} की ओर से जवाब`],
  [/^A new review of (.+)$/, (product) => `${product} का नया रिव्यू`],
  [/^A review of (.+) has waited (\d+) days? for a reply$/, (product, n) => `${product} का एक रिव्यू ${n} दिन से जवाब के इंतज़ार में है`],
  [/^Your removal request about review (.+) is decided$/, (ref) => `रिव्यू ${ref} हटाने के आपके अनुरोध पर फ़ैसला हो गया है`],
  [/^An appeal about review (.+) is decided$/, (ref) => `रिव्यू ${ref} की अपील पर फ़ैसला हो गया है`],
  [/^(.+) earned an award$/, (product) => `${product} को अवॉर्ड मिला है`],
  [/^Reviewers say (.+) keeps a promise$/, (product) => `रिव्यू लिखने वाले कहते हैं कि ${product} अपना वादा निभाता है`],
  [/^A buyer asked about (.+)$/, (product) => `एक ख़रीदार ने ${product} के बारे में पूछा है`],
  [/^The week for (.+)$/, (product) => `${product} का यह हफ़्ता`],
  [/^An order from (.+) was delivered$/, (company) => `${company} का एक ऑर्डर पहुँच गया है`],
  [/^([\d.]+) of 5$/, (n) => `5 में से ${n}`],
  [/^The email didn’t reach (\d+) of (\d+) (?:person|people)\.$/, (missed, all) => `ईमेल ${all} में से ${missed} लोगों तक नहीं पहुँचा।`],
  [/^Your system answered (\d+)\.$/, (code) => `आपके सिस्टम ने ${code} जवाब दिया।`],
  [/^Your system answered (\d+), a redirect\. We don’t follow them\.$/, (code) => `आपके सिस्टम ने ${code} जवाब दिया, जो किसी और पते पर भेजता है। हम वहाँ नहीं जाते।`],
  [/^Your system refused the call with (\d+)\.$/, (code) => `आपके सिस्टम ने ${code} देकर कॉल लौटा दी।`],
  [/^Your system answered (\d+): nothing is at that address\.$/, (code) => `आपके सिस्टम ने ${code} जवाब दिया: उस पते पर कुछ नहीं है।`],
  [/^(.+) Then resume the webhook and try this again\.$/, (fix) => `${say(fix)} फिर वेबहुक चालू करके दोबारा कोशिश करें।`],
];

/** One of our own phrases in Hindi; anything else comes back as it is. Never call it on a name or on what a person typed. */
export function say(text: string): string {
  if (Object.hasOwn(PHRASES, text)) return PHRASES[text]!;
  for (const [shape, hi] of SHAPES) {
    const m = shape.exec(text);
    if (m) return hi(...m.slice(1));
  }
  return text;
}

/** Several of our phrases in one value: "Proof of use · invoice", or changes joined with "; ". */
export const sayEach = (text: string, by: ' · ' | '; ' = ' · '): string => text.split(by).map(say).join(by);

/** A line that starts with a person's name, which stays as they wrote it: "Aarav S. · Manager · Verified". */
export const sayAfterName = (text: string): string => {
  const [name, ...rest] = text.split(' · ');
  return [name, ...rest.map(say)].join(' · ');
};

/** "Chrome on Windows" as "Windows पर Chrome". */
export function device(text: string): string {
  const m = /^(.+) on (.+)$/.exec(text);
  if (!m) return say(text);
  const os = m[2] === 'an unknown device' ? 'अनजान डिवाइस' : m[2] === 'iPhone or iPad' ? 'iPhone या iPad' : m[2]!;
  return `${os} पर ${m[1] === 'A browser' ? 'कोई ब्राउज़र' : m[1]}`;
}

/** What "Secure my account" took away: "your password and 2 passkeys". */
export const removed = (text: string): string => text.replace('your password', 'आपका पासवर्ड').replace(/(\d+) passkeys?/, '$1 पासकी').replace(' and ', ' और ');

const PLACES = new Map<string, string>();
/** A country our code named in English. */
export function place(name: string): string {
  if (!PLACES.size) {
    const [en, hi] = ['en', 'hi'].map((l) => new Intl.DisplayNames(l, { type: 'region', fallback: 'none' }));
    const letters = [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'];
    for (const code of letters.flatMap((a) => letters.map((b) => a + b))) {
      const [from, to] = [en!.of(code), hi!.of(code)];
      if (from && to) PLACES.set(from, to);
    }
  }
  return PLACES.get(name) ?? say(name);
}

const MONTHS: Record<string, string> = {
  Jan: 'जनवरी', Feb: 'फ़रवरी', Mar: 'मार्च', Apr: 'अप्रैल', May: 'मई', Jun: 'जून', Jul: 'जुलाई', Aug: 'अगस्त', Sep: 'सितंबर', Oct: 'अक्टूबर', Nov: 'नवंबर', Dec: 'दिसंबर',
};
/** A day, week or month our code already wrote in English, the same for every reader: "4 Jan 2027", "14–20 Dec", "July to December 2026". */
export const day = (text: string): string =>
  text.replace(/\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\b/g, (_, m: string) => MONTHS[m]!).replace(' to ', ' से ');
