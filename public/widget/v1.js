/*
 * NaiView reviews widget. Paste on any website:
 *   <div data-naiview-product="your-product" data-layout="grid" data-min="4"></div>
 *   <script async src="https://naiview.com/widget/v1.js"></script>
 * It sends no cookies, writes every word as plain text, and links only to NaiView.
 */
(() => {
  const me = document.currentScript;
  const base = me && me.src ? new URL(me.src).origin : 'https://naiview.com';
  const css = `:host{display:block;font:14px/1.45 Inter,system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#101828}
*{box-sizing:border-box}a{color:#0b4f4c}
.list{display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));margin:0;padding:0;list-style:none}
.carousel .list{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;padding-bottom:4px}
.carousel .card{flex:0 0 min(300px,85%);scroll-snap-align:start}
.card{border:1px solid #e4e7ec;border-radius:12px;background:#fff;padding:14px;display:flex;flex-direction:column;gap:6px}
.stars{color:#f6c453;letter-spacing:1px;font-size:15px}.stars .off{color:#d0d5dd}
.t{font-weight:700;margin:0;font-size:15px}.x{margin:0;color:#344054}
.who{color:#475467;font-size:13px}.tags{display:flex;flex-wrap:wrap;gap:6px}
.tag{font-size:12px;border-radius:999px;padding:2px 8px;background:#f2f4f7;color:#344054}
.foot{display:flex;flex-wrap:wrap;justify-content:space-between;gap:8px;margin-top:10px;color:#475467;font-size:13px}
.nav{display:none;gap:8px;margin-top:8px}.carousel .nav{display:flex}
button{font:inherit;border:1px solid #d0d5dd;background:#fff;border-radius:8px;padding:6px 12px;cursor:pointer;color:#101828}
button:focus-visible,a:focus-visible{outline:2px solid #0f5f5c;outline-offset:2px}`;

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const ours = (url) => typeof url === 'string' && url.startsWith(base + '/');
  const day = (iso) => {
    const d = iso ? new Date(iso + 'T12:00:00Z') : null;
    return d && !isNaN(d) ? d.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  };
  const stars = (n) => {
    const s = el('span', 'stars');
    s.setAttribute('role', 'img');
    s.setAttribute('aria-label', `${n} out of 5 stars`);
    s.append('★'.repeat(n), el('span', 'off', '★'.repeat(5 - n)));
    return s;
  };

  function draw(box, d, layout) {
    const root = box.shadowRoot || box.attachShadow({ mode: 'open' });
    root.replaceChildren();
    if ('adoptedStyleSheets' in root && typeof CSSStyleSheet === 'function' && 'replaceSync' in CSSStyleSheet.prototype) {
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(css);
      root.adoptedStyleSheets = [sheet];
    } else root.append(el('style', null, css));

    const wrap = el('section', layout);
    wrap.setAttribute('aria-label', `Reviews of ${d.product} on NaiView`);
    const list = el('ul', 'list');
    for (const r of d.reviews || []) {
      const card = el('li', 'card');
      card.append(stars(Math.max(0, Math.min(5, r.rating | 0))), el('p', 't', r.title), el('p', 'x', r.text));
      const tags = el('div', 'tags');
      for (const t of [r.label, r.source]) if (t) tags.append(el('span', 'tag', t));
      if (tags.childNodes.length) card.append(tags);
      card.append(el('span', 'who', [r.name, day(r.date)].filter(Boolean).join(' · ')));
      if (ours(r.url)) {
        const a = el('a', null, 'Read on NaiView');
        a.href = r.url;
        a.rel = 'nofollow noopener';
        a.target = '_blank';
        card.append(a);
      }
      list.append(card);
    }
    wrap.append(list);

    const nav = el('div', 'nav');
    const step = (dir) => () => list.scrollBy({ left: dir * list.clientWidth * 0.9, behavior: 'smooth' });
    const prev = el('button', null, 'Previous');
    const next = el('button', null, 'Next');
    prev.type = next.type = 'button';
    prev.addEventListener('click', step(-1));
    next.addEventListener('click', step(1));
    nav.append(prev, next);
    wrap.append(nav);

    const o = d.overall || {};
    const all = typeof o.average === 'number' ? `Overall ${o.average.toFixed(1)} from all ${o.count} reviews on NaiView` : `${o.count || 0} reviews on NaiView`;
    const foot = el('div', 'foot');
    foot.append(el('span', null, [d.filter, all].filter(Boolean).join(' · ')));
    if (ours(d.url)) {
      const a = el('a', null, 'See all reviews');
      a.href = d.url;
      a.rel = 'nofollow noopener';
      a.target = '_blank';
      foot.append(a);
    }
    wrap.append(foot);
    root.append(wrap);
  }

  for (const box of document.querySelectorAll('[data-naiview-product]')) {
    if (box.hasAttribute('data-naiview-ready')) continue;
    box.setAttribute('data-naiview-ready', '');
    const slug = box.getAttribute('data-naiview-product') || '';
    if (!/^[a-z0-9-]{1,80}$/.test(slug)) continue;
    const layout = box.getAttribute('data-layout') === 'carousel' ? 'carousel' : 'grid';
    const min = ['3', '4'].includes(box.getAttribute('data-min')) ? box.getAttribute('data-min') : '0';
    fetch(`${base}/widget/${slug}.json?min=${min}`, { credentials: 'omit' })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => d && draw(box, d, layout))
      .catch(() => {});
  }
})();
