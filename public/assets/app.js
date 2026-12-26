// NaiView progressive enhancement. Every page works without this file.
// Rules: no innerHTML with data, no inline handlers, no third-party code.
(() => {
  'use strict';
  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const autosubmit = (root) => $$('select[data-autosubmit]', root).forEach((sel) => {
    sel.addEventListener('change', () => sel.form && sel.form.submit());
  });

  // 1. Signed-in hint: a non-secret cookie lets cached public pages say "Account" instead of "Sign in".
  if (/(?:^|;\s*)(?:__Host-)?nv_signed_in=1(?:;|$)/.test(document.cookie)) {
    $$('.js-account').forEach((a) => { a.textContent = 'Account'; });
    // Helpful votes save in place only for someone signed in, so only they load that script.
    const self = $('script[src*="/assets/app.js"]');
    if (self && $('a[data-vote]')) document.head.append(Object.assign(document.createElement('script'), { src: self.src.replace('/app.js', '/votes.js') }));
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

  // 7. Digits-only code box: pasted "123 456" works. A box that also takes backup codes keeps its letters.
  $$('input[autocomplete="one-time-code"][inputmode="numeric"]').forEach((input) => {
    input.addEventListener('input', () => {
      const digits = input.value.replace(/\D/g, '').slice(0, 6);
      if (digits !== input.value) input.value = digits;
    });
  });

  // 8. Compare bar on category pages (screen B02): pick 2 to 4 products.
  // The list can be replaced while the page is open (8b), so everything is looked up when it is needed.
  const compareBar = () => {
    const form = $('#compare-form');
    const bar = $('#compare-bar');
    if (!form || !bar) return;
    // The checkboxes sit inside each product card and join the form through form="compare-form".
    const boxes = Array.from(form.elements).filter((el) => el.name === 'p' && el.type === 'checkbox');
    const chosen = boxes.filter((el) => el.checked);
    boxes.forEach((el) => { el.disabled = !el.checked && chosen.length >= 4; });
    bar.hidden = chosen.length < 2;
    $('#compare-text').textContent = `${chosen.length} selected to compare: ${chosen.map((el) => el.getAttribute('data-name')).join(', ')}`;
    $('#compare-go').disabled = chosen.length < 2;
  };
  document.addEventListener('change', (e) => { if (e.target && e.target.name === 'p') compareBar(); });
  document.addEventListener('nv:results', compareBar);
  compareBar();

  // 8b. "What must it do for you?": ticking a need reorders the products without leaving the page. The list comes from the
  //     same address the form would open, so the page can be shared, reloaded and used without this script.
  const needsForm = $('#needs-form');
  if (needsForm) {
    const needBoxes = $$('input[name="need"]', needsForm);
    const most = 4;
    const picks = () => needBoxes.filter((b) => b.checked).length;
    const limit = () => {
      const full = picks() >= most;
      needBoxes.forEach((b) => { b.disabled = full && !b.checked; });
    };
    const picked = () => $$('input[name="p"]').filter((el) => el.checked).map((el) => el.value);
    let latest = 0;
    const load = async () => {
      const turn = ++latest;
      const query = new URLSearchParams(new FormData(needsForm)).toString();
      const url = needsForm.getAttribute('action') + (query ? `?${query}` : '');
      const box = $('#results');
      box.setAttribute('aria-busy', 'true');
      let next;
      try {
        const res = await fetch(url);
        if (!res.ok) throw new Error(String(res.status));
        next = new DOMParser().parseFromString(await res.text(), 'text/html').getElementById('results');
      } catch {
        next = null;
      }
      if (turn !== latest) return;
      // Anything unexpected: open the page the ordinary way.
      if (!next) { window.location.assign(url); return; }
      const compared = picked();
      const swap = () => {
        box.replaceWith(document.adoptNode(next));
        $$('[data-js-hide]', next).forEach((el) => { el.hidden = true; });
        $$('input[name="p"]', next).forEach((el) => { el.checked = compared.includes(el.value); });
        autosubmit(next);
        document.dispatchEvent(new Event('nv:results'));
        const title = $('h2', next);
        const first = $('.lcard-name', next);
        $('#results-status').textContent = picks() ? [title.textContent.trim(), first ? `First: ${first.textContent.trim()}` : 'No product can be ranked yet'].join('. ') : 'All products';
      };
      // Each card keeps its name across the change, so the browser slides it to its new place.
      const name = (root) => $$('.lcard', root).forEach((el) => { const a = $('.lcard-name', el); if (a) el.style.viewTransitionName = `c-${a.getAttribute('href').split('/')[2]}`; });
      const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (document.startViewTransition && !still) {
        name(box);
        document.startViewTransition(() => { swap(); name(next); });
      } else swap();
      window.history.replaceState(null, '', url);
    };
    needBoxes.forEach((b) => b.addEventListener('change', () => { limit(); load(); }));
    limit();
  }

  // 8c. Copy buttons next to a read-only box.
  $$('[data-copy]').forEach((btn) => {
    const box = document.getElementById(btn.getAttribute('data-copy'));
    if (!box || !navigator.clipboard) return;
    btn.hidden = false;
    const label = btn.textContent;
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(box.value);
        btn.textContent = 'Copied';
      } catch {
        box.focus();
        box.select();
        btn.textContent = 'Press Ctrl or ⌘ and C to copy';
      }
      setTimeout(() => { btn.textContent = label; }, 2500);
    });
  });

  // 9. Auto-submit filter selects (the Apply button stays for no-JS users).
  autosubmit(document);
  $$('[data-js-hide]').forEach((el) => { el.hidden = true; });

  // 9a. A part of a form that matters only for one answer, e.g. data-show-if="f-reason=asked". Shown without JavaScript.
  $$('[data-show-if]').forEach((part) => {
    const [id, want] = part.getAttribute('data-show-if').split('=');
    const field = document.getElementById(id);
    if (!field) return;
    const sync = () => { part.hidden = field.value !== want; };
    field.addEventListener('change', sync);
    sync();
  });

  // 9b. Proof file: say what was picked, refuse at once what the server would refuse, and shrink big photos first.
  //     Shrinking sends less over a slow connection, and drops the place and time a phone hides inside its photos.
  const proof = $('#f-proof');
  if (proof) {
    const box = proof.closest('.proof-pick');
    const label = $('[data-proof-label]', box);
    const error = $('#proof-error');
    const first = label.textContent;
    box.classList.add('js');
    const size = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
    const smaller = async (file) => {
      const picture = await createImageBitmap(file);
      const scale = Math.min(1, 2200 / Math.max(picture.width, picture.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(picture.width * scale);
      canvas.height = Math.round(picture.height * scale);
      canvas.getContext('2d').drawImage(picture, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise((done) => { canvas.toBlob(done, 'image/jpeg', 0.85); });
      return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, '.jpg'), { type: 'image/jpeg' }) : file;
    };
    proof.addEventListener('change', async () => {
      let file = proof.files[0];
      if (file && /^image\//.test(file.type) && file.size > 1e6) {
        try {
          file = await smaller(file);
          const list = new DataTransfer();
          list.items.add(file);
          proof.files = list.files;
        } catch {
          // The browser can't read this picture; the checks below and the server's decide.
        }
      }
      let wrong = '';
      if (file && !/\.(pdf|jpe?g|png|webp)$/i.test(file.name)) wrong = 'We can open only PDF, JPG, PNG and WebP files.';
      else if (file && file.size > 5 * 1024 * 1024) wrong = 'This file is over 5 MB. Add a smaller one.';
      if (wrong) proof.value = '';
      const ok = file && !wrong;
      label.textContent = ok ? `${file.name}, ${size(file.size)}` : first;
      box.classList.toggle('picked', !!ok);
      box.classList.toggle('bad', !!wrong);
      error.hidden = !wrong;
      $('[data-proof-error]', error).textContent = wrong;
    });
  }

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
    // A stray tap on a link would lose what was typed, so the browser asks first.
    const form = steps[0].closest('form');
    const ask = (e) => e.preventDefault();
    const typed = () => window.addEventListener('beforeunload', ask);
    if ($('#error-summary') || $('.preview')) typed();
    form.addEventListener('input', typed);
    form.addEventListener('submit', () => window.removeEventListener('beforeunload', ask));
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
    const asked = Number(form.getAttribute('data-open') || 0) - 1;
    show(firstBad >= 0 ? firstBad : preview ? steps.length - 1 : Math.max(asked, 0), false);
    document.documentElement.classList.add('js-steps');
  }
})();
