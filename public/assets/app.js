// NaiView progressive enhancement. Every page works without this file.
// Rules: no innerHTML with data, no inline handlers, no third-party code.
(() => {
  'use strict';
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));

  // 1. Signed-in hint: a non-secret cookie lets cached public pages say "Account" instead of "Sign in".
  if (/(?:^|;\s*)(?:__Host-)?nv_signed_in=1(?:;|$)/.test(document.cookie)) {
    $$('.js-account').forEach((a) => { a.textContent = 'Account'; });
  }

  // 2. Move focus to the error summary so screen readers announce it.
  const summary = $('#error-summary');
  if (summary) summary.focus();

  // 3. Character counters under text areas.
  const chars = (s) => Array.from(s.trim()).length;
  $$('[data-counter-for]').forEach((counter) => {
    const field = document.getElementById(counter.getAttribute('data-counter-for'));
    if (!field) return;
    const min = Number(field.getAttribute('data-min') || 0);
    const update = () => {
      const n = chars(field.value);
      counter.textContent = n >= min ? `${n} characters` : `${n} characters · at least ${min}`;
      counter.classList.toggle('ok', n >= min);
    };
    field.addEventListener('input', update);
    update();
  });

  // 4. Writing suggestions (screen B06). They never block sending.
  const sugg = $('#sugg');
  if (sugg) {
    const get = (name) => { const el = document.querySelector(`[name="${name}"]`); return el ? el.value : ''; };
    const contact = /[a-z0-9._%+-]+@[a-z0-9-]+\.[a-z]{2,}|https?:\/\/|www\.|(?:\+?\d[\s().-]{0,2}){10,}/i;
    const checks = {
      example: () => /\d|\bhours?\b|\bdays?\b|\bweeks?\b|\bminutes?\b|\btask/i.test(get('likes') + ' ' + get('problem')),
      who: () => /\b(we|our|team|i use|my team|sales|staff|accounts|support)\b/i.test(get('likes') + ' ' + get('problem')),
      dislike: () => chars(get('dislikes')) >= 20,
      clean: () => !contact.test([get('title'), get('likes'), get('dislikes'), get('problem')].join(' ')),
      long: () => chars(get('likes')) + chars(get('dislikes')) + chars(get('problem')) >= 300,
    };
    const label = $('#sugg-label');
    const meter = $('#sugg-meter');
    const update = () => {
      let done = 0;
      Object.entries(checks).forEach(([key, fn]) => {
        const ok = fn();
        if (ok) done += 1;
        const li = sugg.querySelector(`[data-check="${key}"]`);
        if (li) li.classList.toggle('done', ok);
      });
      const word = done >= 5 ? 'Very helpful' : done >= 3 ? 'Good' : 'Getting started';
      if (label) label.textContent = `${word} (${done} of 5)`;
      if (meter) meter.className = `w${done * 20}`;
    };
    ['title', 'likes', 'dislikes', 'problem'].forEach((n) => {
      const el = document.querySelector(`[name="${n}"]`);
      if (el) el.addEventListener('input', update);
    });
    update();
  }

  // 5. Stars and 0-10 score disagree: a warning, not a block (section 48).
  const mismatch = $('#mismatch');
  if (mismatch) {
    const update = () => {
      const r = Number(($('input[name="rating"]:checked') || {}).value || 0);
      const s = ($('input[name="recommend"]:checked') || {}).value;
      const score = s === undefined ? -1 : Number(s);
      mismatch.hidden = !(r && score >= 0 && ((r >= 4 && score <= 4) || (r <= 2 && score >= 8)));
    };
    $$('input[name="rating"], input[name="recommend"]').forEach((el) => el.addEventListener('change', update));
    update();
  }

  // 6. Resend code countdown. The server enforces the same 30 seconds.
  $$('[data-wait-until]').forEach((btn) => {
    const until = Number(btn.getAttribute('data-wait-until'));
    const label = btn.textContent;
    const tick = () => {
      const left = Math.ceil((until - Date.now()) / 1000);
      if (left > 0) {
        btn.disabled = true;
        btn.textContent = `Resend code in 0:${String(left).padStart(2, '0')}`;
        setTimeout(tick, 500);
      } else {
        btn.disabled = false;
        btn.textContent = label;
      }
    };
    tick();
  });

  // 7. One-time code box: digits only, so pasted "123 456" works.
  $$('input[autocomplete="one-time-code"]').forEach((input) => {
    input.addEventListener('input', () => {
      const digits = input.value.replace(/\D/g, '').slice(0, 6);
      if (digits !== input.value) input.value = digits;
    });
  });

  // 8. Compare bar on category pages (screen B02): pick 2 to 4 products.
  const cmpForm = $('#compare-form');
  const bar = $('#compare-bar');
  if (cmpForm && bar) {
    const text = $('#compare-text');
    const go = $('#compare-go');
    // The checkboxes sit inside each product card and join the form through form="compare-form",
    // so find them through the form's elements, and listen on the document for their changes.
    const boxes = () => Array.from(cmpForm.elements).filter((el) => el.name === 'p' && el.type === 'checkbox');
    const update = () => {
      const picked = boxes().filter((el) => el.checked);
      boxes().forEach((el) => { el.disabled = !el.checked && picked.length >= 4; });
      bar.hidden = picked.length < 2;
      if (text) text.textContent = `${picked.length} selected to compare: ${picked.map((el) => el.getAttribute('data-name')).join(', ')}`;
      if (go) go.disabled = picked.length < 2;
    };
    document.addEventListener('change', (e) => { if (e.target && e.target.form === cmpForm) update(); });
    update();
  }

  // 9. Auto-submit filter selects (the Apply button stays for no-JS users).
  $$('select[data-autosubmit]').forEach((sel) => {
    sel.addEventListener('change', () => sel.form && sel.form.submit());
  });
  $$('[data-js-hide]').forEach((el) => { el.hidden = true; });

  // 10. Write-a-review form, one step at a time (screen B06). Without this script every step shows
  //     on one page and the form still works. All fields stay in the form, so the server sees everything.
  const steps = $$('form .wstep');
  const stepper = $('.stepper');
  if (steps.length > 1 && stepper) {
    const dots = $$('li', stepper);
    const show = (n, focus) => {
      steps.forEach((s, i) => { s.hidden = i !== n; });
      dots.forEach((li, i) => {
        li.classList.toggle('on', i === n);
        if (i === n) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
      });
      if (focus) {
        const title = $('.wstep-title', steps[n]);
        title.setAttribute('tabindex', '-1');
        title.focus({ preventScroll: true });
        stepper.scrollIntoView({ block: 'start', behavior: 'smooth' });
      }
    };
    const stepOf = (el) => steps.findIndex((s) => s.contains(el));
    steps.forEach((s, i) => {
      if (i === steps.length - 1) return;
      const nav = document.createElement('div');
      nav.className = 'form-actions';
      if (i > 0) {
        const back = document.createElement('button');
        back.type = 'button';
        back.className = 'btn btn-secondary';
        back.textContent = 'Back';
        back.addEventListener('click', () => show(i - 1, true));
        nav.appendChild(back);
      }
      const next = document.createElement('button');
      next.type = 'button';
      next.className = 'btn';
      next.textContent = 'Continue';
      // Same arrow as the Send button, so the icon comes from one place.
      const arrow = $('button[value="send"] svg');
      if (arrow) next.appendChild(arrow.cloneNode(true));
      next.addEventListener('click', () => show(i + 1, true));
      nav.appendChild(next);
      s.appendChild(nav);
    });
    const last = steps[steps.length - 1];
    const lastActions = $('.form-actions', last);
    if (lastActions) {
      const back = document.createElement('button');
      back.type = 'button';
      back.className = 'btn btn-ghost';
      back.textContent = 'Back';
      back.addEventListener('click', () => show(steps.length - 2, true));
      lastActions.insertBefore(back, lastActions.firstChild);
    }
    dots.forEach((li, i) => {
      const a = $('a', li);
      if (a) a.addEventListener('click', (ev) => { ev.preventDefault(); show(i, true); });
    });
    // Error links and the preview jump to the step that holds them.
    $$('#error-summary a[href^="#"]').forEach((a) => {
      a.addEventListener('click', () => {
        const target = document.getElementById(a.getAttribute('href').slice(1));
        const n = target ? stepOf(target) : -1;
        if (n >= 0) show(n, false);
      });
    });
    const firstBad = dots.findIndex((li) => li.classList.contains('bad'));
    const preview = $('.preview', last);
    show(firstBad >= 0 ? firstBad : preview ? steps.length - 1 : 0, false);
    document.documentElement.classList.add('js-steps');
  }
})();
