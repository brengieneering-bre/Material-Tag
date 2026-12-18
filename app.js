/* Material Tag — shared settings and sign-in for every page.
 *
 * ONE place to set the backend link. Every customer uses this same link;
 * the company code + PIN they sign in with decides whose data they see.
 */
const API_URL = 'https://script.google.com/macros/s/AKfycbyJRw9i7_f4nnQ4H8Cns0xHJyykhB3YXo7nK2bYPhlN0HqFJhgqIwEuZ90xbcllqA6S/exec';   // New account's Apps Script web app link, ends in /exec

const App = (() => {
  const KEY = 'mt.session';
  const store = {
    get() { try { return JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) { return null; } },
    set(s) { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} },
    clear() { try { localStorage.removeItem(KEY); } catch (e) {} }
  };
  let session = store.get();
  let lastCode = session ? session.c : (() => { try { return localStorage.getItem('mt.lastCode') || ''; } catch (e) { return ''; } })();
  const configured = () => /^https:\/\/script\.google\.com\/.+\/exec$/.test(API_URL);

  async function get(params) {
    const q = Object.assign({}, params, session ? { co: session.c, k: session.k } : {});
    const r = await fetch(API_URL + '?' + new URLSearchParams(q));
    return r.json();
  }
  async function post(body) {
    // text/plain keeps this a "simple" request so the browser skips the CORS preflight
    const r = await fetch(API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify(Object.assign({}, body, session ? { co: session.c, k: session.k } : {}))
    });
    return r.json();
  }

  /* ---------- sign-in card ---------- */
  const css = `
  .mt-veil{position:fixed;inset:0;background:rgba(15,25,20,.55);display:flex;align-items:center;justify-content:center;z-index:50;padding:16px}
  .mt-card{background:#fff;color:#17241e;border-radius:8px;max-width:380px;width:100%;padding:22px;box-shadow:0 10px 40px rgba(0,0,0,.3);font:16px/1.4 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
  .mt-card h2{margin:0 0 4px;font-size:22px}
  .mt-card p{margin:0 0 14px;color:#5d6b63;font-size:15px}
  .mt-card label{display:block;font-weight:600;margin:10px 0 6px}
  .mt-card input{font:inherit;width:100%;min-height:50px;padding:10px 12px;border:2px solid #cfd5cd;border-radius:6px;box-sizing:border-box}
  .mt-card input:focus-visible{outline:3px solid #e0a800;outline-offset:2px}
  .mt-card button{font:inherit;font-weight:600;width:100%;min-height:52px;margin-top:16px;border-radius:6px;border:2px solid #1c5a43;background:#1c5a43;color:#fff;cursor:pointer}
  .mt-card button:disabled{opacity:.6}
  .mt-err{margin-top:12px;padding:10px 12px;border-radius:6px;background:#f8dfd5;color:#8a2c0e;font-weight:600;font-size:15px}
  `;

  function prompt(opts) {
    return new Promise(resolve => {
      if (!document.getElementById('mt-css')) {
        const s = document.createElement('style'); s.id = 'mt-css'; s.textContent = css; document.head.appendChild(s);
      }
      const leader = opts.need === 'leader';
      const urlCode = new URLSearchParams(location.search).get('c') || '';
      const code = (urlCode || lastCode || '').toUpperCase();
      const veil = document.createElement('div');
      veil.className = 'mt-veil';
      veil.innerHTML = `<form class="mt-card" autocomplete="off">
        <h2>${leader ? 'Leader sign-in' : 'Sign in'}</h2>
        <p>${opts.message || (leader ? 'The dashboard needs your company\'s leader PIN.' : 'Enter the company code and PIN you were given.')}</p>
        <label for="mt-code">Company code</label>
        <input id="mt-code" autocapitalize="characters" spellcheck="false" value="${code.replace(/[^A-Z0-9]/g, '')}">
        <label for="mt-pin">${leader ? 'Leader PIN' : 'PIN'}</label>
        <input id="mt-pin" type="password" inputmode="numeric" autocomplete="current-password">
        <button type="submit">Sign in</button>
        <div class="mt-err" hidden></div>
      </form>`;
      document.body.appendChild(veil);
      const f = veil.querySelector('form'), err = veil.querySelector('.mt-err'), btn = veil.querySelector('button');
      (code ? veil.querySelector('#mt-pin') : veil.querySelector('#mt-code')).focus();
      f.onsubmit = async e => {
        e.preventDefault();
        const c = veil.querySelector('#mt-code').value.trim().toUpperCase();
        const k = veil.querySelector('#mt-pin').value.trim();
        if (!c || !k) { err.textContent = 'Enter both the company code and the PIN.'; err.hidden = false; return; }
        btn.disabled = true; btn.textContent = 'Checking…'; err.hidden = true;
        try {
          const r = await fetch(API_URL + '?' + new URLSearchParams({ action: 'login', co: c, k }));
          const d = await r.json();
          if (d.error) throw new Error(d.error);
          if (leader && d.role !== 'leader') throw new Error('That is the crew PIN. The dashboard needs the leader PIN.');
          session = { c: d.code, k, role: d.role, company: d.company };
          store.set(session);
          lastCode = d.code;
          try { localStorage.setItem('mt.lastCode', d.code); } catch (e2) {}
          veil.remove();
          resolve(session);
        } catch (ex) {
          err.textContent = ex.message === 'Failed to fetch' ? 'No connection. Check your signal and try again.' : ex.message;
          err.hidden = false; btn.disabled = false; btn.textContent = 'Sign in';
        }
      };
    });
  }

  /** Resolve with a signed-in session that meets `need` ('crew' or 'leader'). */
  async function ready(opts = {}) {
    const urlCode = (new URLSearchParams(location.search).get('c') || '').toUpperCase();
    if (session && urlCode && urlCode !== session.c) { session = null; store.clear(); }
    if (session && (opts.need !== 'leader' || session.role === 'leader')) return session;
    return prompt(opts);
  }

  /** Call after any response with auth:true (PIN changed, account paused). */
  async function reauth(message, need) {
    session = null; store.clear();
    return prompt({ message, need });
  }

  function signOut() { session = null; store.clear(); location.reload(); }

  return { get, post, ready, reauth, signOut, configured, get session() { return session; } };
})();
