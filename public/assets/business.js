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
})();
