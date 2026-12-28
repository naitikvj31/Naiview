// Business pages only. Every page works without this file.
(() => {
  'use strict';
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

  // A logo is made square and small here, before it is sent: a picture off a website is often wide and heavy. Without
  // this file, or when the browser can't read the picture, it goes as it is and the server says what to change.
  document.querySelectorAll('form[data-logo]').forEach((form) => {
    const input = form.querySelector('input[type=file]');
    const button = form.querySelector('button');
    const side = Number(form.dataset.logo);
    let last = 0;
    input.addEventListener('change', async () => {
      const file = input.files[0];
      const mine = ++last;
      form.querySelector('canvas')?.remove();
      if (!/^image\/(png|jpeg|webp)$/.test(file?.type ?? '')) {
        button.disabled = false;
        return;
      }
      button.disabled = true;
      try {
        const pic = await createImageBitmap(file);
        const c = document.createElement('canvas');
        c.width = c.height = side;
        const k = Math.min(side / pic.width, side / pic.height);
        const [w, h] = [pic.width * k, pic.height * k];
        const g = c.getContext('2d');
        g.imageSmoothingQuality = 'high';
        g.drawImage(pic, (side - w) / 2, (side - h) / 2, w, h);
        const made = (await Promise.all(['image/webp', 'image/png'].map((type) => new Promise((ok) => { c.toBlob(ok, type, 0.9); })))).filter(Boolean).sort((a, b) => a.size - b.size)[0];
        if (!made || mine !== last) return;
        const box = new DataTransfer();
        box.items.add(new File([made], 'logo', { type: made.type }));
        input.files = box.files;
        c.className = 'tile tile-lg';
        c.setAttribute('role', 'img');
        c.setAttribute('aria-label', 'The logo as buyers would see it');
        input.closest('.field').after(c);
      } catch {
        // Not a picture this browser can draw: the server answers.
      } finally {
        if (mine === last) button.disabled = false;
      }
    });
  });
})();
