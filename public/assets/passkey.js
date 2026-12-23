// Passkeys, for staff on the desk and for members on the site. Only the buttons that make or use one need this file.
// Rules: no innerHTML with data, no inline handlers, no third-party code.
(() => {
  'use strict';
  const csrf = document.querySelector('meta[name="csrf-token"]')?.getAttribute('content') ?? '';

  // WebAuthn speaks bytes; the server speaks base64url.
  const toBytes = (s) => {
    const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4));
    return Uint8Array.from(b, (ch) => ch.charCodeAt(0));
  };
  const toText = (buf) => {
    let s = '';
    for (const byte of new Uint8Array(buf)) s += String.fromCharCode(byte);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  };
  const ids = (list) => (list ?? []).map((c) => ({ ...c, id: toBytes(c.id) }));

  function creationOptions(o) {
    return { ...o, challenge: toBytes(o.challenge), user: { ...o.user, id: toBytes(o.user.id) }, excludeCredentials: ids(o.excludeCredentials) };
  }
  function requestOptions(o) {
    return { ...o, challenge: toBytes(o.challenge), allowCredentials: ids(o.allowCredentials) };
  }
  function asJson(cred) {
    const r = cred.response;
    const response = { clientDataJSON: toText(r.clientDataJSON) };
    if (r.attestationObject) {
      response.attestationObject = toText(r.attestationObject);
      response.transports = typeof r.getTransports === 'function' ? r.getTransports() : [];
    } else {
      response.authenticatorData = toText(r.authenticatorData);
      response.signature = toText(r.signature);
      if (r.userHandle) response.userHandle = toText(r.userHandle);
    }
    return { id: cred.id, rawId: toText(cred.rawId), type: cred.type, response, clientExtensionResults: cred.getClientExtensionResults(), authenticatorAttachment: cred.authenticatorAttachment ?? undefined };
  }

  const messages = {
    NotAllowedError: 'The passkey was cancelled or timed out. Try again.',
    InvalidStateError: 'This device already has your passkey. Use another device or a security key.',
  };

  async function post(url, body, token) {
    const res = await fetch(url, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json', 'x-csrf-token': token }, body: JSON.stringify(body) });
    let data = {};
    try {
      data = await res.json();
    } catch {
      // A non-JSON answer is an error page; the message below covers it.
    }
    if (!res.ok) throw new Error(data.error || 'Something went wrong. Try again.');
    return data;
  }

  for (const btn of document.querySelectorAll('[data-passkey]')) {
    const error = btn.parentElement.querySelector('[data-passkey-error]');
    if (!window.PublicKeyCredential) {
      error.textContent = 'This browser can’t use passkeys. Use an up-to-date Chrome, Safari, Edge or Firefox.';
      error.hidden = false;
      btn.disabled = true;
      continue;
    }
    btn.addEventListener('click', async () => {
      btn.disabled = true;
      error.hidden = true;
      try {
        const token = btn.dataset.csrf || csrf;
        const { options } = await post(btn.dataset.options, {}, token);
        const cred =
          btn.dataset.passkey === 'register'
            ? await navigator.credentials.create({ publicKey: creationOptions(options) })
            : await navigator.credentials.get({ publicKey: requestOptions(options) });
        const next = new URLSearchParams(location.search).get('next') ?? undefined;
        const done = await post(btn.dataset.verify, { response: asJson(cred), next }, token);
        location.assign(done.next);
      } catch (e) {
        error.textContent = messages[e?.name] ?? e.message;
        error.hidden = false;
        btn.disabled = false;
      }
    });
  }
})();
