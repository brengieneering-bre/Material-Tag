/* Material Tag — per-customer page look.
 *
 * Each company can have its own look for the crew scanner and the dashboard, set from admin.html → Custom setup.
 * The look is saved in the backend (Customize.gs) and kept on each phone, so it shows instantly
 * on the next visit and still works with no signal.
 *
 * Needs app.js loaded first (for API_URL).
 */
const Look = (() => {
  const DEFAULTS = {
    crew: { layout: 'classic', title: 'Material Tag', header: '#123f2f', accent: '#1c5a43', logo: '', picker: 'list', inventory: true, textSize: 'normal', notice: '', css: '' },
    dash: { title: 'Material Dashboard', header: '#991a1a', logo: '', hide: [], days: 30, kind: 'auto', unit: '', units: '', notice: '', css: '' }
  };
  const qs = new URLSearchParams(location.search);
  const read = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} };

  function code() {
    const s = (() => { try { return JSON.parse(localStorage.getItem('mt.session') || 'null'); } catch (e) { return null; } })();
    const last = (() => { try { return localStorage.getItem('mt.lastCode') || ''; } catch (e) { return ''; } })();
    return String(qs.get('preview') || qs.get('c') || (s && s.c) || last || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  }

  function merged(page, saved) {
    const out = Object.assign({}, DEFAULTS[page], (saved && saved[page]) || {});
    if (!Array.isArray(out.hide)) out.hide = [];
    return out;
  }

  // Admin preview: admin.html puts an unsaved draft here and opens the page with ?preview=CODE
  function previewDraft(c) {
    if (!qs.get('preview')) return null;
    return read('mt.lookPreview.' + c);
  }

  /** Dress the page now from what this phone already has, then refresh from the backend.
   *  onChange(look) runs once with the first look and again if the backend has a newer one. */
  function start(page, onChange) {
    const c = code();
    const draft = previewDraft(c);
    let last = '';
    const use = saved => {
      const L = merged(page, saved);
      const sig = JSON.stringify(L);
      if (sig === last) return;
      last = sig;
      if (page === 'crew' && routeCrew(L)) return;   // this company uses the other crew layout
      apply(page, L, !!draft);
      if (onChange) onChange(L);
    };
    if (draft) { use(draft); return; }
    use(c ? read('mt.look.' + c) : null);
    if (!c || typeof API_URL === 'undefined') return;
    fetch(API_URL + '?' + new URLSearchParams({ action: 'look', co: c }))
      .then(r => r.json())
      .then(d => {
        if (!d || d.error || !d.look) return;        // backend without Customize.gs: keep defaults
        write('mt.look.' + c, d.look);
        use(d.look);
      })
      .catch(() => {});
  }

  /** Each company can have its own crew page layout (admin.html → Custom setup → Crew page → Layout).
   *  index.html is the standard page and yard.html the big-button one; a page that isn't this
   *  company's layout swaps itself for the right one, keeping the ?c=CODE link the crew already has. */
  function routeCrew(L) {
    const have = document.documentElement.dataset.layout;
    if (!have) return false;
    const wantYard = L.layout === 'yard';
    if ((have === 'yard') === wantYard) return false;
    try {   // never bounce back and forth if something is off
      const n = +(sessionStorage.getItem('mt.route') || 0), t = +(sessionStorage.getItem('mt.routeT') || 0);
      if (Date.now() - t < 5000 && n >= 2) return false;
      sessionStorage.setItem('mt.route', Date.now() - t < 5000 ? n + 1 : 1);
      sessionStorage.setItem('mt.routeT', Date.now());
    } catch (e) {}
    location.replace((wantYard ? 'yard.html' : './') + location.search + location.hash);
    return true;
  }

  /** Call after sign-in, when the company code may have just become known. */
  function refresh(page, onChange) { start(page, onChange); }

  function apply(page, L, isPreview) {
    const root = document.documentElement.style;
    if (page === 'crew') {
      root.setProperty('--pine', L.accent);
      root.setProperty('--pine-dark', L.header);
      document.body.classList.toggle('lk-large', L.textSize === 'large');
      const meta = document.querySelector('meta[name=theme-color]');
      if (meta) meta.content = L.header;
    } else {
      root.setProperty('--red', L.header);
      root.setProperty('--red-soft', 'color-mix(in srgb, ' + L.header + ' 9%, white)');
    }
    const t = document.getElementById('appTitle');
    if (t && page === 'crew') t.textContent = L.title;
    document.title = L.title;

    // logo
    let img = document.getElementById('lkLogo');
    if (L.logo) {
      if (!img) {
        img = document.createElement('img');
        img.id = 'lkLogo'; img.alt = '';
        img.style.cssText = 'height:40px;max-width:140px;object-fit:contain;border-radius:4px;background:#fff;padding:3px;flex:none';
        const h = document.querySelector('header');
        if (h) h.insertBefore(img, h.firstChild);
        img.onerror = () => { img.hidden = true; };
      }
      img.hidden = false;
      img.src = L.logo;
    } else if (img) img.remove();

    // notice banner
    let n = document.getElementById('lkNotice');
    const text = (isPreview ? 'Preview of an unsaved look. ' : '') + (L.notice || '');
    if (text.trim()) {
      if (!n) {
        n = document.createElement('div');
        n.id = 'lkNotice'; n.setAttribute('role', 'note');
        n.style.cssText = 'padding:10px 14px;border-radius:6px;background:#fff6d6;border:1px solid #ecd58a;color:#4a3b00;font-weight:600;white-space:pre-line';
        const m = document.querySelector('main');
        if (m) m.insertBefore(n, m.firstChild);
        if (page === 'dash') n.style.marginBottom = '14px';
      }
      n.textContent = text;
    } else if (n) n.remove();

    // custom CSS for one-off requests
    let s = document.getElementById('lkCss');
    if (!s) { s = document.createElement('style'); s.id = 'lkCss'; document.head.appendChild(s); }
    s.textContent = L.css || '';
  }

  return { start, refresh, DEFAULTS, merged };
})();
