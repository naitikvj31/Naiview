// Hindi for the few words app.js and votes.js write into the page. The pairs come with the page, from words-hi.ts, so
// the scripts every page loads stay as they are. Rules as in app.js: no innerHTML with data, no inline handlers.
(() => {
  'use strict';
  const pairs = Object.entries(JSON.parse(document.getElementById('hi-words').textContent)).map(([en, hi]) => {
    const names = [];
    const pattern = en
      .split(/\{(\w+)\}/)
      .map((s, i) => (i % 2 ? names.push(s) && '(.+)' : s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
      .join('');
    return { re: new RegExp(`^${pattern}$`), hi, names };
  });
  const hindi = (text) => {
    for (const { re, hi, names } of pairs) {
      const m = re.exec(text);
      if (m) return hi.replace(/\{(\w+)\}/g, (_, k) => m[names.indexOf(k) + 1]);
    }
    return null;
  };
  const SAID = '.js-account, .vote-note, #compare-text, #results-status';
  const say = () => document.querySelectorAll(SAID).forEach((el) => {
    const next = hindi(el.textContent.trim());
    if (next !== null && next !== el.textContent) el.textContent = next;
  });
  say();
  new MutationObserver(say).observe(document.body, { childList: true, subtree: true, characterData: true });
})();
