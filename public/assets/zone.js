// Signed-in pages, sign-in and the desk. Every page works without this file.
(() => {
  'use strict';
  // Pages and emails show days in the reader's own time zone. A page that had to guess reloads once, and only if the cookie stuck.
  try {
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const has = () => document.cookie.split(/;\s*/).includes(`nv_tz=${encodeURIComponent(tz)}`);
    if (tz && !has()) {
      document.cookie = `nv_tz=${encodeURIComponent(tz)}; path=/; max-age=31536000; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
      if (has() && document.querySelector('[data-tz-auto]')) location.reload();
    }
  } catch { /* no time zone: pages keep the country's, or UTC */ }
})();
