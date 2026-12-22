/* Material Tag — keeps the crew scanner working with weak or no signal.
 *
 *  - The pages themselves are kept on the phone by sw.js, so the scanner opens in a dead spot.
 *  - A copy of the company's tag list, materials and locations is kept on the phone and refreshed
 *    whenever there is signal (backend action "crewSync").
 *  - Assign / move / mark Open made with no signal go into an outbox on the phone (with the photo)
 *    and are sent in order, by themselves, when signal comes back. Each carries the real scan time
 *    and an ID, so a scan that is sent twice is only saved once.
 *  - A small badge in the header says Online / Offline / N scans waiting / problems.
 *
 * Needs app.js first. The crew pages call Offline.get / Offline.post instead of App.get / App.post.
 */
const Offline = (() => {
  const NET_TIMEOUT = 9000, POST_TIMEOUT = 30000, SYNC_EVERY = 5 * 60000;
  const read = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } };
  const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; } };
  const code = () => (App.session && App.session.c) || '';
  const same = (a, b) => String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase();
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let syncSupported = true, flushing = false, lastNetOk = navigator.onLine, needSignIn = false, onChangeFn = null, timer = null;

  /* ---------- the outbox (IndexedDB, so photos fit) ---------- */
  let dbP = null;
  function db() {
    if (dbP) return dbP;
    dbP = new Promise((res, rej) => {
      if (!window.indexedDB) return rej(new Error('no indexedDB'));
      const r = indexedDB.open('mt-offline', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('outbox', { keyPath: 'n', autoIncrement: true });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbP;
  }
  async function store(mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const tx = d.transaction('outbox', mode), st = tx.objectStore('outbox');
      const req = fn(st);
      tx.oncomplete = () => res(req && req.result);
      tx.onerror = () => rej(tx.error);
    });
  }
  const outboxAll = async () => { try { return (await store('readonly', s => s.getAll())) || []; } catch (e) { return memBox; } };
  const outboxAdd = async item => { try { await store('readwrite', s => s.add(item)); } catch (e) { memBox.push(item); } };
  const outboxDel = async n => { try { await store('readwrite', s => s.delete(n)); } catch (e) { memBox = memBox.filter(x => x.n !== n); } };
  let memBox = [];   // only if this browser has no IndexedDB (private mode on some phones)
  const mine = list => list.filter(x => x.co === code());

  /* ---------- the saved copy of the company's data ---------- */
  const cacheKey = () => 'mt.sync.' + code();
  const cache = () => read(cacheKey());
  const saveCache = c => { if (!write(cacheKey(), c)) console.warn('Material Tag: no room to keep the tag list on this phone'); };
  const problemsKey = () => 'mt.problems.' + code();
  const problems = () => read(problemsKey()) || [];

  // What a queued scan does to the saved copy, so the phone shows it straight away.
  function applyLocal(c, body) {
    if (!c) return;
    const t = c.tags.find(x => x.id === String(body.id).toUpperCase());
    if (!t) return;
    if (body.action === 'assign') Object.assign(t, { material: body.material, location: body.location, status: 'In stock', state: 'active' });
    else if (body.action === 'move' && same(body.to, 'Open')) Object.assign(t, { location: '', status: 'Open', state: 'removed' });
    else if (body.action === 'move') t.location = body.to;
  }

  function withTimeout(p, ms) {
    return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
  }
  const netError = e => e && (e.message === 'timeout' || e.name === 'TypeError' || /fetch|network|load failed/i.test(e.message || ''));

  /* ---------- answers from the saved copy ---------- */
  function localTag(id) {
    const c = cache();
    if (!c) return { error: 'No signal, and this phone doesn\'t have a saved copy of the tag list yet. Open the scanner once where there is signal.' };
    const t = c.tags.find(x => x.id === id);
    if (!t) return { error: 'Tag ' + id + ' is not on ' + (c.company || 'this company') + '\'s tag list.' };
    return { tag: Object.assign({}, t), materials: c.materials, materialInfo: c.materialInfo, locations: c.locations, offline: true };
  }
  function localInventory() {
    const c = cache();
    if (!c) return { error: 'No signal yet. Inventory shows once this phone has been online.' };
    const locations = c.locations.slice(), inactive = [], by = {};
    c.tags.filter(t => t.state === 'active').forEach(t => {
      let loc = locations.find(l => same(l, t.location)) || inactive.find(l => same(l, t.location));
      if (!loc) { loc = t.location || '(no location)'; inactive.push(loc); }
      by[t.material] = by[t.material] || {};
      by[t.material][loc] = (by[t.material][loc] || 0) + 1;
    });
    const all = locations.concat(inactive), totals = {};
    all.forEach(l => { totals[l] = 0; });
    const rows = Object.keys(by).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })).map(m => {
      const counts = {}; let total = 0;
      all.forEach(l => { counts[l] = by[m][l] || 0; total += counts[l]; totals[l] += counts[l]; });
      return { material: m, counts, total };
    });
    return { company: c.company, locations: all, inactive, rows, totals, grandTotal: rows.reduce((a, r) => a + r.total, 0),
      unassigned: c.tags.filter(t => t.state !== 'active').length, offline: true };
  }

  /* ---------- what the crew pages call ---------- */
  async function get(params) {
    const action = params.action;
    const pending = mine(await outboxAll()).length;
    // With scans still waiting, the phone's own copy is the most up to date (it includes them).
    if (pending && (action === 'tag' || action === 'inventory') && cache()) {
      flushSoon();
      return action === 'tag' ? localTag(String(params.id).toUpperCase()) : localInventory();
    }
    try {
      const d = await withTimeout(App.get(params), NET_TIMEOUT);
      setNet(true);
      if (d && !d.error && action === 'tag' && d.tag) {   // keep the saved copy fresh
        const c = cache();
        if (c) { const t = c.tags.find(x => x.id === d.tag.id); if (t) Object.assign(t, d.tag); c.materials = d.materials; c.materialInfo = d.materialInfo || c.materialInfo; c.locations = d.locations; saveCache(c); }
      }
      return d;
    } catch (e) {
      if (!netError(e)) throw e;
      setNet(false);
      if (action === 'tag') return localTag(String(params.id).toUpperCase());
      if (action === 'inventory') return localInventory();
      throw e;
    }
  }

  async function post(body) {
    if (body.action !== 'assign' && body.action !== 'move') return App.post(body);
    const s = App.session;
    const item = Object.assign({}, body, { at: new Date().toISOString(), offlineId: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 9) });
    const pending = mine(await outboxAll()).length;
    if (!pending && navigator.onLine) {
      try {
        const d = await withTimeout(App.post(item), POST_TIMEOUT);
        setNet(true);
        if (d && !d.error) { const c = cache(); if (c) { applyLocal(c, item); saveCache(c); } }
        return d;
      } catch (e) { if (!netError(e)) throw e; setNet(false); }   // no answer: keep it and send later
    }
    // Check it against the saved copy so the crew gets the same answers as online.
    const c = cache(), id = String(body.id).toUpperCase();
    const t = c && c.tags.find(x => x.id === id);
    if (c && !t) return { error: 'Tag ' + id + ' is not on ' + c.company + '\'s tag list.' };
    if (t && body.action === 'assign' && t.state === 'active') return { error: id + ' is already assigned to ' + t.material + ' at ' + t.location + '.' };
    if (t && body.action === 'move' && t.state !== 'active') return { error: id + ' is not in stock.' };
    await outboxAdd({ co: s.c, k: s.k, body: item, tag: id, what: body.action === 'assign' ? 'Assign' : same(body.to, 'Open') ? 'Mark Open' : 'Move to ' + body.to, when: item.at });
    if (c) { applyLocal(c, item); saveCache(c); }
    const after = Object.assign({}, t || { id }, body.action === 'assign' ? { material: body.material, location: body.location, state: 'active' }
      : same(body.to, 'Open') ? { location: '', state: 'removed' } : { location: body.to });
    badge(); flushSoon();
    return { ok: true, queued: true, tag: after };
  }

  /* ---------- sending what's waiting ---------- */
  async function flush() {
    if (flushing) return;
    flushing = true;
    let sent = 0;
    try {
      const list = (await outboxAll()).sort((a, b) => a.n - b.n);
      for (const it of list) {
        const s = App.session;
        const k = s && s.c === it.co ? s.k : it.k;     // a PIN changed since: use the new one
        let d;
        try {
          const r = await withTimeout(fetch(API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body: JSON.stringify(Object.assign({}, it.body, { co: it.co, k })) }), POST_TIMEOUT);
          d = await r.json();
        } catch (e) { setNet(false); break; }       // still no signal: try again later
        setNet(true);
        if (d && d.auth) { needSignIn = true; break; }
        needSignIn = false;
        if (d && d.error) {
          const key = 'mt.problems.' + it.co, p = read(key) || [];
          p.push({ tag: it.tag, what: it.what, when: it.when, error: d.error });
          write(key, p.slice(-50));
        }
        await outboxDel(it.n); sent++;
      }
    } finally { flushing = false; }
    if (sent) { await sync(); if (onChangeFn) onChangeFn(); }
    badge();
  }
  function flushSoon() { setTimeout(flush, 300); }

  async function sync() {
    if (!syncSupported || !code()) return;
    try {
      const d = await withTimeout(App.get({ action: 'crewSync' }), 20000);
      if (!d || d.error) { if (d && /unknown action/i.test(d.error)) syncSupported = false; return; }
      setNet(true);
      // Re-apply anything still waiting, so the copy matches what the crew already did.
      mine(await outboxAll()).forEach(it => applyLocal(d, it.body));
      d.savedAt = Date.now();
      saveCache(d);
      badge();
    } catch (e) { if (netError(e)) setNet(false); }
  }

  /* ---------- the badge ---------- */
  function setNet(on) { if (lastNetOk !== on) { lastNetOk = on; badge(); if (on) flushSoon(); } }
  let el = null;
  async function badge() {
    if (!el) {
      el = document.createElement('button');
      el.type = 'button'; el.id = 'mtNet';
      el.style.cssText = 'font:600 13px/1.2 system-ui,sans-serif;border-radius:999px;padding:6px 11px;border:1px solid rgba(255,255,255,.45);background:rgba(255,255,255,.12);color:#fff;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:6px;min-height:0';
      const h = document.querySelector('header');
      const at = h && (h.querySelector('.hright') || h.querySelector('#refreshBtn'));
      if (at && at.classList && at.classList.contains('hright')) at.insertBefore(el, at.firstChild);
      else if (at) h.insertBefore(el, at); else if (h) h.appendChild(el);
      el.onclick = showDetails;
    }
    const waiting = mine(await outboxAll()).length, probs = problems().length, c = cache();
    const dot = col => '<span style="width:9px;height:9px;border-radius:50%;background:' + col + ';display:inline-block"></span>';
    let html;
    if (probs) html = dot('#ff6b4a') + probs + ' not saved';
    else if (needSignIn && waiting) html = dot('#ffb020') + 'Sign in to send ' + waiting;
    else if (waiting) html = dot('#ffb020') + waiting + ' waiting to send';
    else if (!lastNetOk) html = dot('#ffb020') + 'Offline' + (c ? '' : ', no saved copy');
    else html = dot('#4ade80') + 'Online';
    el.innerHTML = html;
    el.title = c && c.savedAt ? 'Tag list saved on this phone ' + new Date(c.savedAt).toLocaleString() : '';
  }

  async function showDetails() {
    const waiting = mine(await outboxAll()), probs = problems(), c = cache();
    const veil = document.createElement('div');
    veil.style.cssText = 'position:fixed;inset:0;background:rgba(15,25,20,.6);display:flex;align-items:center;justify-content:center;z-index:70;padding:16px';
    const when = t => new Date(t).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    const li = (x, err) => '<li style="padding:8px 0;border-top:1px solid #e3e6e1"><b>' + esc(x.tag) + '</b> · ' + esc(x.what) + ' <span style="color:#5d6b63">' + when(x.when) + '</span>' +
      (err ? '<div style="color:#9a2c0c">' + esc(x.error) + '</div>' : '') + '</li>';
    veil.innerHTML = '<div role="dialog" aria-modal="true" style="background:#fff;color:#17241e;border-radius:14px;max-width:440px;width:100%;max-height:85vh;overflow:auto;padding:20px;font:16px/1.4 system-ui,sans-serif">' +
      '<h2 style="margin:0 0 6px;font-size:22px">' + (lastNetOk ? 'Online' : 'No signal') + '</h2>' +
      '<p style="margin:0 0 12px;color:#5d6b63">' + (c && c.savedAt ? 'Tag list saved on this phone ' + when(c.savedAt) + '. ' : 'No saved tag list yet. ') +
      'Scans made with no signal are kept here and sent by themselves when signal comes back.</p>' +
      (waiting.length ? '<h3 style="margin:10px 0 4px;font-size:17px">Waiting to send (' + waiting.length + ')</h3><ul style="list-style:none;margin:0;padding:0">' + waiting.map(x => li(x)).join('') + '</ul>' : '') +
      (probs.length ? '<h3 style="margin:14px 0 4px;font-size:17px;color:#9a2c0c">Not saved (' + probs.length + ')</h3><p style="margin:0;color:#5d6b63;font-size:14px">Usually another phone changed the same tag first. Scan the tag again to see where it really is.</p><ul style="list-style:none;margin:0;padding:0">' + probs.map(x => li(x, true)).join('') + '</ul>' : '') +
      '<div style="display:grid;gap:10px;margin-top:16px">' +
      (waiting.length ? '<button type="button" data-a="send" style="font:inherit;font-weight:700;min-height:52px;border:0;border-radius:12px;background:#1c5a43;color:#fff;cursor:pointer">' + (needSignIn ? 'Sign in and send' : 'Try sending now') + '</button>' : '') +
      (probs.length ? '<button type="button" data-a="clear" style="font:inherit;font-weight:700;min-height:48px;border:2px solid #d3d9d1;border-radius:12px;background:#fff;color:#17241e;cursor:pointer">I\'ve checked these, clear the list</button>' : '') +
      '<button type="button" data-a="close" style="font:inherit;font-weight:700;min-height:48px;border:2px solid #d3d9d1;border-radius:12px;background:#fff;color:#17241e;cursor:pointer">Close</button></div></div>';
    document.body.appendChild(veil);
    veil.addEventListener('click', async e => {
      const a = e.target.closest('[data-a]'); if (!a && e.target !== veil) return;
      const act = a ? a.dataset.a : 'close';
      if (act === 'clear') { write(problemsKey(), []); }
      if (act === 'send') { veil.remove(); if (needSignIn) { await App.reauth('Your PIN changed. Sign in to send the waiting scans.'); needSignIn = false; } await flush(); return; }
      veil.remove(); badge();
    });
  }

  /* ---------- start ---------- */
  function start(opts = {}) {
    onChangeFn = opts.onChange || null;
    badge();
    sync().then(flush);
    addEventListener('online', () => { setNet(true); flush(); });
    addEventListener('offline', () => setNet(false));
    document.addEventListener('visibilitychange', () => { if (!document.hidden) flush(); });
    clearInterval(timer);
    timer = setInterval(async () => { if ((await outboxAll()).length) flush(); else if (Date.now() - ((cache() || {}).savedAt || 0) > SYNC_EVERY) sync(); }, 30000);
  }

  // Keep the pages themselves on the phone (sw.js). Only works from the real web address, not a file.
  if ('serviceWorker' in navigator && /^https?:/.test(location.protocol)) {
    addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  }

  return { get, post, start, flush, sync };
})();
