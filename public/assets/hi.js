// Hindi for the words app.js and votes.js write into the page, from the pairs the page carries (words-hi.ts).
(() => {
  'use strict';
  const slot = (s, put) => s.replace(/\{(\w+)\}/g, (_, k) => put(k));
  const pairs = Object.entries(JSON.parse(document.getElementById('hi-words').textContent)).map(([en, hi]) => [
    new RegExp(`^${slot(en.replace(/[.*+?^$()|[\]\\]/g, '\\$&'), (k) => `(?<${k}>.+)`)}$`),
    slot(hi, (k) => `$<${k}>`),
  ]);
  const say = () => document.querySelectorAll('.js-account, .vote-note, #compare-text, #results-status').forEach((el) => {
    const text = el.textContent.trim();
    const pair = pairs.find(([re]) => re.test(text));
    if (pair) el.textContent = text.replace(...pair);
  });
  say();
  new MutationObserver(say).observe(document.body, { childList: true, subtree: true, characterData: true });
})();
