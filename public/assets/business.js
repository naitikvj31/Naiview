// Business pages only. Every page works without this file.
(() => {
  'use strict';
  // Reports show days in the reader's own time zone. A page that had to guess reloads once, and only if the cookie stuck.
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const has = () => document.cookie.split(/;\s*/).includes(`nv_tz=${encodeURIComponent(tz)}`);
    if (tz && !has()) {
      document.cookie = `nv_tz=${encodeURIComponent(tz)}; path=/; max-age=31536000; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
      if (has() && document.querySelector('[data-tz-auto]')) location.reload();
    }
  } catch { /* no time zone: pages keep the country's, or UTC */ }

  // The print sheet's button: shown only when it can work.
  document.querySelectorAll('[data-print]').forEach((b) => {
    b.hidden = false;
    b.addEventListener('click', () => window.print());
  });

  // Award post pictures (W06): the SVG drawn at full size and saved as PNG, here in the browser.
  document.querySelectorAll('[data-png]').forEach((b) => { b.hidden = false; });
  document.addEventListener('click', (e) => {
    const b = e.target instanceof Element ? e.target.closest('[data-png]') : null;
    if (!b) return;
    const img = new Image();
    img.onload = () => {
      const c = document.createElement('canvas');
      c.width = Number(b.dataset.w);
      c.height = Number(b.dataset.h);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      c.toBlob((blob) => {
        if (!blob) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = b.dataset.name;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      }, 'image/png');
    };
    img.src = b.dataset.png;
  });
})();
