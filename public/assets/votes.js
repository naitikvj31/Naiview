// Helpful votes (boards 34 and 35), and company interest. app.js loads this for someone signed in. A vote, Yes or No,
// saves in place. Each is a link to the vote page, which works without this file; that page's form gives the token,
// and the page the vote answers with gives the counts. Rules as in app.js: no innerHTML with data, no inline handlers.
(() => {
  'use strict';
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  // Company interest (V03): only after a yes in the account, which sets this cookie. The server checks the yes again.
  if (/(?:^|;\s*)(?:__Host-)?nv_interest=1(?:;|$)/.test(document.cookie) && !navigator.globalPrivacyControl && $('[data-in]')) {
    fetch('/account/interest')
      .then(async (res) => new DOMParser().parseFromString(await res.text(), 'text/html').querySelector('main input[name=_csrf]'))
      .then((csrf) => csrf && fetch('/account/interest/seen', { method: 'POST', body: new URLSearchParams({ _csrf: csrf.value, path: location.pathname }) }))
      .catch(() => {});
  }

  const votes = $$('a[data-vote]');
  if (votes.length) {
    votes.forEach((a) => { a.setAttribute('role', 'button'); a.setAttribute('aria-pressed', 'false'); });
    const read = async (res) => new DOMParser().parseFromString(await res.text(), 'text/html');
    const vote = async (a) => {
      const row = a.closest('.review-foot');
      const note = $('.vote-note', row);
      const v = a.getAttribute('aria-pressed') === 'true' ? 'none' : a.dataset.vote;
      const open = () => window.location.assign(a.href);
      try {
        let doc = await read(await fetch(a.href));
        const form = doc.getElementById('vote-form');
        if (form) {
          const res = await fetch(form.getAttribute('action'), { method: 'POST', body: new URLSearchParams({ _csrf: form.elements._csrf.value, vote: v }) });
          if (res.status === 429) { note.textContent = 'Too many votes in an hour. Try again later.'; return; }
          doc = await read(res);
        }
        const why = doc.getElementById('vote-why');
        if (why) { note.textContent = why.textContent.trim(); return; }
        const done = doc.getElementById('vote-form');
        if (!form || !done) { open(); return; }
        $$('a[data-vote]', row).forEach((b) => {
          b.setAttribute('aria-pressed', String(b.dataset.vote === v));
          $('[data-count]', b).textContent = done.dataset[b.dataset.vote];
        });
        note.textContent = v === 'none' ? 'Your vote is taken back.' : `Thanks. Tap ${v === 'yes' ? 'Yes' : 'No'} again to take your vote back.`;
      } catch {
        open();
      }
    };
    const target = (e) => e.target.closest && e.target.closest('a[data-vote]');
    document.addEventListener('click', (e) => {
      const a = target(e);
      if (a && !e.button && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey) { e.preventDefault(); vote(a); }
    });
    document.addEventListener('keydown', (e) => {
      const a = e.key === ' ' && target(e);
      if (a) { e.preventDefault(); vote(a); }
    });
  }
})();
