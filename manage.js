/* Material Tag — dashboard "Manage" tab (leader PIN).
 * Supervisors add / change / remove materials and locations, set the trucking estimate, log shipments with
 * freight cost, and turn on inventory messages (email, Teams / Slack).
 * Saved straight into the company's own spreadsheet by the backend (Supervisor.gs).
 * Loaded by dashboard.html after its own script.
 */
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const DEMO_MODE = typeof DEMO !== 'undefined' && DEMO;
  let S = null;            // what the backend returned (supGet)
  let busy = false;

  const unitWord = () => (typeof TERMS !== 'undefined' && TERMS && !TERMS.lumber) ? TERMS.many : 'board feet';
  const isReloadType = t => /reload/i.test(t || '');
  const hourLabel = h => { const n = Number(h); return n === 0 ? '12 AM' : n < 12 ? n + ' AM' : n === 12 ? '12 PM' : (n - 12) + ' PM'; };
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

  /* ---------- talking to the backend ---------- */
  async function call(body) {
    if (DEMO_MODE) { await new Promise(r => setTimeout(r, 200)); throw new Error('This is sample data (demo mode), so nothing is saved. Sign in to manage your real data.'); }
    let d = await App.post(body);
    if (d && d.auth) { await App.reauth(d.error, 'leader'); d = await App.post(body); }
    if (!d || d.error) throw new Error((d && d.error) || 'No answer from the server.');
    return d;
  }
  async function fetchAll() {
    if (DEMO_MODE) return demoState();
    let d = await App.get({ action: 'supGet' });
    if (d && d.auth) { await App.reauth(d.error, 'leader'); d = await App.get({ action: 'supGet' }); }
    if (!d || d.error) throw new Error((d && d.error) || 'No answer from the server.');
    return d;
  }
  function demoState() {
    const D = (typeof DATA !== 'undefined' && DATA) || {};
    const stockBy = (k) => { const o = {}; (D.tags || []).filter(t => t.state === 'active').forEach(t => { o[t[k]] = (o[t[k]] || 0) + 1; }); return o; };
    const m = stockBy('material'), l = stockBy('location');
    return {
      company: D.company || 'Sample company',
      materials: (D.materials || []).map(x => Object.assign({}, x, { inStock: m[x.name] || 0 })),
      locations: ((D.places && D.places.places) || []).map(p => Object.assign({}, p, { inStock: l[p.name] || 0 })),
      trucking: (D.places && D.places.trucking) || {},
      shipments: (D.shipments || []).slice(-12).reverse().map((s, i) => Object.assign({ row: i + 2 }, s)),
      messages: { email: { on: true, to: 'yard.boss@example.com' }, chat: { on: false, url: '' },
        daily: { on: true, hour: 7 }, weekly: { on: false, day: 1, hour: 7 }, low: { on: true, levels: { [(D.materials || [{}])[0].name || 'x']: 5 } } }
    };
  }

  /* ---------- status line ---------- */
  let flashT;
  function flash(msg, kind = 'ok') {
    const el = $('mgStatus');
    el.textContent = msg; el.className = 'mg-status ' + kind; el.hidden = false;
    clearTimeout(flashT); flashT = setTimeout(() => { el.hidden = true; }, kind === 'ok' ? 4000 : 9000);
  }
  async function act(btn, body, okMsg, after) {
    if (busy) return;
    busy = true;
    const label = btn && btn.textContent;
    if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    try {
      const d = await call(body);
      flash(typeof okMsg === 'function' ? okMsg(d) : okMsg);
      if (after) await after(d);
      return d;
    } catch (e) {
      // An older Supervisor.gs saves one material at a time and doesn't understand a batch.
      const old = body && body.batch && /enter the material name/i.test(e.message);
      flash(old ? 'Nothing was saved: the backend is older than this page. In Apps Script, update Supervisor.gs (and Code.gs) from the Dec 20 update, then Deploy → Manage deployments → New version.' : e.message, 'err');
    }
    finally { busy = false; if (btn) { btn.disabled = false; btn.textContent = label; } }
  }
  async function reloadAll(alsoDashboard) {
    const open = [...document.querySelectorAll('#mtGroups .mg-group[open]')].map(g => g.dataset.g);
    S = await fetchAll();
    render();
    open.forEach(k => { const g = document.querySelector(`#mtGroups .mg-group[data-g="${CSS.escape(k)}"]`); if (g) g.open = true; });
    if (alsoDashboard && typeof load === 'function' && !DEMO_MODE) load();
  }

  /* ---------- the view ---------- */
  function render() {
    renderMaterials(); renderLocations(); renderTrucking(); renderShipForm(); renderShipments(); renderMessages();
  }

  // Materials: grouped by size + grade, fill a group at once, one Save for every change, add several / paste
  const natural = (a, b) => String(a).localeCompare(String(b), undefined, { numeric: true });
  const sizeKey = z => { const m = String(z).match(/^(\d+)x(\d+)$/i); return m ? (+m[1]) * 1000 + (+m[2]) : 1e9; };
  const gradeName = g => /^\d{4}$/.test(g) ? g + ' MSR' : g;
  const lumberish = () => !(typeof TERMS !== 'undefined' && TERMS && TERMS.lumber === false);
  function groupsOf(list) {
    const by = {};
    list.forEach(m => {
      const key = m.size && m.grade ? m.size + '|' + m.grade : 'other';
      (by[key] = by[key] || { key, size: m.size, grade: m.grade, items: [] }).items.push(m);
    });
    return Object.values(by).sort((a, b) => (a.key === 'other') - (b.key === 'other') || sizeKey(a.size) - sizeKey(b.size) || natural(a.grade, b.grade))
      .map(g => (g.items.sort((x, y) => natural(x.length || x.name, y.length || y.name)), g));
  }
  function renderMaterials() {
    const mats = S.materials;
    const noQty = mats.filter(m => m.qtyPerUnit == null).length, noWin = mats.filter(m => m.usageDays == null).length;
    const groups = groupsOf(mats);
    const openAll = groups.length <= 4;
    const cell = (m, f, v, ph) => `<input class="mg-in mg-num" type="number" min="0" data-f="${f}" data-orig="${v ?? ''}" value="${v ?? ''}" placeholder="${ph}" aria-label="${f === 'qty' ? 'Pieces per unit' : 'Usage window'} for ${esc(m.name)}">`;
    const gHtml = g => {
      const stock = g.items.reduce((a, m) => a + (m.inStock || 0), 0);
      const missing = g.items.filter(m => m.qtyPerUnit == null || m.usageDays == null).length;
      const title = g.key === 'other' ? 'Other materials' : `${esc(g.size)} · ${esc(gradeName(g.grade))}`;
      return `<details class="mg-group" data-g="${esc(g.key)}" ${openAll ? 'open' : ''}>
        <summary><span class="mg-gt">${title}</span><span class="mg-gm">${g.items.length} ${g.key === 'other' ? 'item' : 'length'}${g.items.length === 1 ? '' : 's'} · ${stock} in stock</span>${missing ? `<span class="pill soon">${missing === g.items.length ? 'numbers missing' : missing + ' missing numbers'}</span>` : ''}</summary>
        <div class="mg-gfill"><span>Fill all ${g.items.length}:</span>
          <label>pieces per unit <input class="mg-in mg-num" type="number" min="0" data-gfill="qty" placeholder="e.g. 128"></label>
          <label>usage window <input class="mg-in mg-num" type="number" min="0" data-gfill="win" placeholder="days"></label>
          <button type="button" data-do="fill">Fill</button><span class="hint" style="margin:0">then Save changes</span></div>
        <table class="mg-table"><thead><tr><th>${g.key === 'other' ? 'Material' : 'Length'}</th><th>Name</th><th class="num">Pieces per unit</th><th class="num">Usage window (days)</th><th class="num">In stock</th><th></th></tr></thead><tbody>` +
        g.items.map(m => `<tr data-name="${esc(m.name)}" data-search="${esc(m.name.toLowerCase())}">
          <td class="mg-len">${g.key === 'other' ? '' : esc(m.length) + (/^\d+(\.\d+)?$/.test(m.length) ? "'" : '')}</td>
          <td><input class="mg-in" data-f="name" data-orig="${esc(m.name)}" value="${esc(m.name)}" aria-label="Material name"></td>
          <td class="num">${cell(m, 'qty', m.qtyPerUnit, 'pieces')}</td>
          <td class="num">${cell(m, 'win', m.usageDays, 'days')}</td>
          <td class="num">${m.inStock || 0}</td>
          <td class="mg-act"><button type="button" data-do="remove" ${m.inStock ? `title="${m.inStock} in stock. Use them or mark them Open first."` : ''}>Remove</button></td></tr>`).join('') +
        `</tbody></table></details>`;
    };
    $('mgMats').innerHTML = `
      <div class="mg-mtools">
        <input class="mg-in" id="mtSearch" placeholder="Find a material…" aria-label="Find a material" style="max-width:260px">
        <span class="grow"></span>
        ${lumberish() ? '<button type="button" class="primary" data-open="mtBuilder">+ Add several at once</button>' : ''}
        <button type="button" data-open="mtPaste">Paste from a spreadsheet</button>
        <button type="button" data-open="mtOne">+ Add one</button>
        ${groups.length > 1 ? '<button type="button" id="mtExpand">Open all</button>' : ''}
      </div>
      ${noQty || noWin ? `<div class="mg-note">${noQty ? `<b>${noQty}</b> of ${mats.length} have no pieces per unit` : ''}${noQty && noWin ? ' and ' : ''}${noWin ? `<b>${noWin}</b> have no usage window` : ''}. The dashboard uses the usage window to flag old stock to use first. Use <b>Fill all</b> on a group to set a whole size at once.</div>` : ''}
      <div class="mg-panel" id="mtBuilder" hidden></div>
      <div class="mg-panel" id="mtPaste" hidden>
        <b>Paste from a spreadsheet</b>
        <p class="hint">Copy rows from Excel or Google Sheets and paste them here: <b>name</b>, then optionally <b>pieces per unit</b> and <b>usage window</b>, one material per line. Names already on the list get the new numbers; new names are added.</p>
        <textarea class="mg-in" id="mtPasteText" rows="6" placeholder="2x6 2400 12&#9;128&#9;30&#10;2x6 2400 14&#9;128&#9;30"></textarea>
        <div class="mg-preview" id="mtPastePrev"></div>
        <div class="mg-row"><button type="button" class="primary" id="mtPasteGo" disabled>Add / update</button><button type="button" data-close>Cancel</button></div>
      </div>
      <div class="mg-panel" id="mtOne" hidden>
        <b>Add one material</b>
        <div class="mg-grid" style="margin-top:8px">
          <label>Name<input class="mg-in" id="nmName" placeholder="e.g. 2x4 1650 16"></label>
          <label>Pieces per unit<input class="mg-in" id="nmQty" type="number" min="0" placeholder="e.g. 208"></label>
          <label>Usage window (days)<input class="mg-in" id="nmWin" type="number" min="0" placeholder="e.g. 45"></label>
          <div style="align-self:end;display:flex;gap:8px"><button type="button" class="primary" id="nmAdd">Add</button><button type="button" data-close>Cancel</button></div>
        </div>
      </div>
      <div id="mtGroups">${mats.length ? groups.map(gHtml).join('') : '<p class="hint">No materials yet. Add some above.</p>'}</div>
      <div class="mg-savebar" id="mtSaveBar" hidden><span id="mtDirty"></span><span class="grow"></span><button type="button" id="mtUndo">Undo</button><button type="button" class="primary" id="mtSave">Save changes</button></div>`;
    renderBuilder();
  }

  // "Add several at once": sizes x grades x lengths -> names like "2x6 2400 12"
  const COMMON_SIZES = ['2x3', '2x4', '2x6', '2x8', '2x10', '2x12', '4x4', '4x6'];
  function renderBuilder() {
    const grades = [...new Set(S.materials.map(m => m.grade).filter(g => g && /\S/.test(g)))].sort(natural);
    const sizes = [...new Set(COMMON_SIZES.concat(S.materials.map(m => m.size).filter(Boolean)))].sort((a, b) => sizeKey(a) - sizeKey(b));
    const box = $('mtBuilder'); if (!box) return;
    box.innerHTML = `<b>Add several at once</b>
      <p class="hint">Pick sizes and grades, and list the lengths. Every combination is named like <b>2x6 2400 12</b>, the way the crew's Grade → Size → Length buttons read them.</p>
      <div class="mg-bgrid">
        <div><div class="mg-lab">Sizes</div><div class="mg-chips" id="bSizes">${sizes.map(z => `<button type="button" class="mg-chip" data-v="${esc(z)}" aria-pressed="false">${esc(z)}</button>`).join('')}</div>
          <input class="mg-in" id="bSizeMore" placeholder="Other sizes, e.g. 1x6, 2x14"></div>
        <div><div class="mg-lab">Grades</div><div class="mg-chips" id="bGrades">${grades.map(g => `<button type="button" class="mg-chip" data-v="${esc(g)}" aria-pressed="false">${esc(g)}</button>`).join('')}</div>
          <input class="mg-in" id="bGradeMore" placeholder="${grades.length ? 'Other grades, e.g. #2 SPF' : 'Grades, e.g. 1650, 2400, #2 SPF'}"></div>
        <div><div class="mg-lab">Lengths (feet)</div><input class="mg-in" id="bLens" value="10, 12, 14, 16, 18, 20">
          <span class="hint" style="margin:4px 0 0;display:block">Commas, or a range like 8-20 (every 2 ft).</span></div>
        <div><div class="mg-lab">Same numbers for all (optional)</div><div style="display:flex;gap:8px">
          <input class="mg-in" id="bQty" type="number" min="0" placeholder="pieces per unit"><input class="mg-in" id="bWin" type="number" min="0" placeholder="usage window"></div></div>
      </div>
      <div class="mg-preview" id="bPrev"></div>
      <div class="mg-row"><button type="button" class="primary" id="bGo" disabled>Add</button><button type="button" data-close>Cancel</button></div>`;
  }
  function builderNames() {
    const pick = id => [...$(id).querySelectorAll('[aria-pressed=true]')].map(b => b.dataset.v);
    const more = id => $(id).value.split(/[,;]+/).map(x => x.trim()).filter(Boolean);
    const sizes = [...new Set(pick('bSizes').concat(more('bSizeMore').map(z => z.replace(/\s+/g, '').replace(/[X×]/g, 'x'))))];
    const grades = [...new Set(pick('bGrades').concat(more('bGradeMore')))];
    const lens = [];
    $('bLens').value.split(/[,;\s]+/).filter(Boolean).forEach(t => {
      const r = t.match(/^(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)$/);
      if (r) { for (let x = +r[1]; x <= +r[2] && lens.length < 60; x += 2) lens.push(String(x)); }
      else if (/^\d+(\.\d+)?$/.test(t)) lens.push(t);
    });
    const names = [];
    sizes.forEach(z => grades.forEach(g => [...new Set(lens)].forEach(l => names.push(z + ' ' + g + ' ' + l))));
    return names;
  }
  function builderPreview() {
    const names = builderNames(), have = new Set(S.materials.map(m => m.name.toLowerCase()));
    const fresh = names.filter(n => !have.has(n.toLowerCase())), dup = names.length - fresh.length;
    $('bPrev').innerHTML = !names.length ? '<span class="hint">Pick at least one size and one grade, and list the lengths.</span>'
      : `<b>${fresh.length} new</b>${dup ? ` (${dup} already on the list, skipped)` : ''}: ` + fresh.slice(0, 40).map(esc).join(', ') + (fresh.length > 40 ? ', …' : '');
    $('bGo').disabled = !fresh.length;
    $('bGo').textContent = fresh.length ? `Add ${fresh.length} material${fresh.length === 1 ? '' : 's'}` : 'Add';
    return fresh;
  }
  function pasteRows() {
    return $('mtPasteText').value.split(/\r?\n/).map(l => (l.includes('\t') ? l.split('\t') : l.split(/[,;]/)).map(x => x.trim())).filter(r => r[0])
      .map(r => ({ name: r[0], qty: r[1] != null && r[1] !== '' ? r[1].replace(/[^\d.]/g, '') : undefined, win: r[2] != null && r[2] !== '' ? r[2].replace(/[^\d.]/g, '') : undefined }))
      .filter(r => !/^(material|name)$/i.test(r.name));
  }
  function pastePreview() {
    const rows = pasteRows(), have = new Set(S.materials.map(m => m.name.toLowerCase()));
    const nNew = rows.filter(r => !have.has(r.name.toLowerCase())).length, nUpd = rows.length - nNew;
    $('mtPastePrev').innerHTML = rows.length ? `<b>${nNew}</b> new, <b>${nUpd}</b> to update: ` + rows.slice(0, 12).map(r => esc(r.name) + (r.qty ? ' · ' + esc(r.qty) + ' pcs' : '') + (r.win ? ' · ' + esc(r.win) + ' days' : '')).join('; ') + (rows.length > 12 ? '; …' : '') : '';
    $('mtPasteGo').disabled = !rows.length;
    $('mtPasteGo').textContent = rows.length ? `Add ${nNew} / update ${nUpd}` : 'Add / update';
  }
  function dirtyRows() {
    return [...document.querySelectorAll('#mtGroups tr[data-name]')].filter(tr =>
      [...tr.querySelectorAll('[data-f]')].some(i => i.value.trim() !== (i.dataset.orig || '')));
  }
  function updateSaveBar() {
    const d = dirtyRows();
    document.querySelectorAll('#mtGroups tr[data-name]').forEach(tr => tr.classList.toggle('mg-dirty', d.includes(tr)));
    $('mtSaveBar').hidden = !d.length;
    $('mtDirty').textContent = d.length + ' material' + (d.length === 1 ? '' : 's') + ' changed, not saved yet';
  }

  // Locations
  function renderLocations() {
    const types = ['Yard', 'Reload', 'Shop', 'Other'];
    const opt = t => types.map(x => `<option ${String(t).toLowerCase() === x.toLowerCase() ? 'selected' : ''}>${x}</option>`).join('');
    const rows = S.locations.slice().sort((a, b) => (b.active - a.active) || a.name.localeCompare(b.name));
    $('mgLocs').innerHTML = `<table class="mg-table"><thead><tr><th>Location</th><th>Type</th><th>Address</th><th class="num">In stock</th><th></th></tr></thead><tbody>` +
      rows.map(l => `<tr data-name="${esc(l.name)}" class="${l.active ? '' : 'mg-off'}">
        <td><b>${esc(l.name)}</b>${l.active ? '' : ' <span class="pill none">Removed</span>'}${isReloadType(l.type) ? ' <span class="pill ok">rail</span>' : ''}</td>
        <td><select class="mg-in" data-f="type" aria-label="Type">${opt(l.type || 'Yard')}</select></td>
        <td><input class="mg-in" data-f="address" value="${esc(l.address)}" placeholder="Street, town, state, ZIP" aria-label="Address"></td>
        <td class="num">${l.inStock || 0}</td>
        <td class="mg-act"><button type="button" class="primary" data-do="save" hidden>Save</button>${l.active
          ? `<button type="button" data-do="off">Remove</button>` : `<button type="button" data-do="on">Bring back</button>`}</td></tr>`).join('') +
      `<tr class="mg-add"><td><input class="mg-in" id="nlName" placeholder="New location, e.g. North Yard"></td>
        <td><select class="mg-in" id="nlType">${opt('Yard')}</select></td>
        <td><input class="mg-in" id="nlAddr" placeholder="Street, town, state, ZIP"></td><td></td>
        <td class="mg-act"><button type="button" class="primary" id="nlAdd">+ Add location</button></td></tr></tbody></table>
      <p class="hint" style="margin-top:8px">Type <b>Reload</b> is where rail cars are unloaded: loads delivered there count as rail. Removing a location hides it from the scanner but keeps its history; you can bring it back.</p>`;
  }
  // Trucking estimate
  function renderTrucking() {
    const t = S.trucking || {};
    const u = (typeof TERMS !== 'undefined' && TERMS && !TERMS.lumber) ? TERMS.many : 'MBF';
    $('mgTruck').innerHTML = `<div class="mg-grid">
      <label>Cost per mile ($)<input class="mg-in" id="trCost" type="number" min="0" step="0.01" value="${t.costPerMile ?? ''}" placeholder="e.g. 3.25"></label>
      <label>Miles counted per trip<input class="mg-in" id="trMiles" type="number" min="0" step="0.1" value="${t.milesPerTrip ?? ''}" placeholder="2 = there and back"></label>
      <label>${esc(u)} per trip<input class="mg-in" id="trLoad" type="number" min="0" step="0.1" value="${t.mbfPerTrip ?? ''}" placeholder="e.g. 20"></label>
      <div style="align-self:end"><button type="button" class="primary" id="trSave">Save trucking estimate</button></div></div>`;
  }
  // Shipments
  function renderShipForm() {
    const locs = S.locations.filter(l => l.active);
    const today = new Date(); const iso = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    $('mgShipForm').innerHTML = `<div class="mg-grid">
      <label>Date received<input class="mg-in" id="shRec" type="date" value="${iso(today)}" max="${iso(today)}"></label>
      <label>Delivered to<select class="mg-in" id="shTo"><option value="">Choose…</option>${locs.map(l => `<option value="${esc(l.name)}" data-rail="${isReloadType(l.type) ? 1 : 0}">${esc(l.name)}${isReloadType(l.type) ? ' (rail)' : ''}</option>`).join('')}</select><span class="mg-mode" id="shMode"></span></label>
      <label>Ship date (optional)<input class="mg-in" id="shShip" type="date" max="${iso(today)}"></label>
      <label>Load ID (BOL / railcar #)<input class="mg-in" id="shLoad" placeholder="e.g. CBX 721455"></label>
      <label>Origin / mill<input class="mg-in" id="shOrigin" placeholder="e.g. Mill C"></label>
      <label><span id="shBfLabel">Amount (${esc(unitWord())})</span><input class="mg-in" id="shBf" type="number" min="0" placeholder="${unitWord() === 'board feet' ? 'from the tally, e.g. 24000' : 'e.g. 20'}"></label>
      <label>Material cost ($)<input class="mg-in" id="shLumber" type="number" min="0" step="0.01" placeholder="what you paid for it"></label>
      <label>Freight / line-haul ($)<input class="mg-in" id="shHaul" type="number" min="0" step="0.01" placeholder="trucking or rail bill"></label>
      <label>Reload / handling ($)<input class="mg-in" id="shReload" type="number" min="0" step="0.01" placeholder="unloading at the reload"></label>
      <label>Final delivery ($)<input class="mg-in" id="shDel" type="number" min="0" step="0.01" placeholder="only if billed"></label>
      <label>Other charges ($)<input class="mg-in" id="shOther" type="number" min="0" step="0.01" placeholder="fuel surcharge, demurrage…"></label>
      <label>Notes<input class="mg-in" id="shNotes"></label>
    </div>
    <div style="margin-top:10px;display:flex;gap:10px;align-items:center;flex-wrap:wrap"><button type="button" class="primary" id="shAdd">+ Add shipment</button><span class="hint" style="margin:0">The total freight and cost per ${esc(unitWord() === 'board feet' ? 'MBF' : (TERMS.one || 'unit'))} are worked out on the sheet.</span></div>`;
  }
  function renderShipments() {
    const money = v => v == null || v === '' ? '' : '$' + Number(v).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 2 });
    const d = v => v ? new Date(v).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    const list = S.shipments || [];
    $('mgShips').innerHTML = list.length ? `<div class="scroll"><table class="mg-table"><thead><tr><th>Received</th><th>Came by</th><th>Delivered to</th><th>Load</th><th class="num">Amount</th><th class="num">Freight billed</th><th></th></tr></thead><tbody>` +
      list.map(s => {
        const fr = [s.lineHaul, s.reload, s.delivery, s.other].reduce((a, x) => a + (Number(x) || 0), 0);
        const place = S.locations.find(l => l.name.toLowerCase() === String(s.deliveredTo).toLowerCase());
        const rail = place ? isReloadType(place.type) : /rail/i.test(s.mode);
        return `<tr><td>${d(s.received)}</td><td>${rail ? 'Rail' : 'Truck (3rd party)'}</td><td>${esc(s.deliveredTo)}</td><td>${esc(s.load)}</td>
          <td class="num">${s.boardFeet != null ? Number(s.boardFeet).toLocaleString() : ''}</td><td class="num">${money(fr || null)}</td>
          <td class="mg-act"><button type="button" data-row="${s.row}" data-rec="${esc(s.received)}" data-load="${esc(s.load)}">Remove</button></td></tr>`;
      }).join('') + '</tbody></table></div>' : '<p class="hint">No shipments logged yet.</p>';
  }
  // Messages
  function renderMessages() {
    const m = S.messages;
    const hours = sel => Array.from({ length: 24 }, (_, h) => `<option value="${h}" ${Number(sel) === h ? 'selected' : ''}>${hourLabel(h)}</option>`).join('');
    const mats = S.materials.slice().sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    const lv = (m.low && m.low.levels) || {};
    const levelOf = n => { const k = Object.keys(lv).find(x => x.toLowerCase() === n.toLowerCase()); return k ? lv[k] : ''; };
    $('mgMsg').innerHTML = (m.pausedByAdmin ? '<div class="banner err" style="margin:0 0 12px">Messages are paused by your Material Tag provider. Settings are kept.</div>' : '') +
      `<div class="mg-cols">
      <div>
        <h3>How to send</h3>
        <div class="mg-ch">
          <label class="mg-sw"><input type="checkbox" id="msEmailOn" ${m.email.on ? 'checked' : ''}> <b>Email</b></label>
          <input class="mg-in" id="msEmailTo" value="${esc(m.email.to)}" placeholder="name@company.com, another@company.com">
          <span class="hint">One or more addresses, separated by commas.</span>
        </div>
        <div class="mg-ch">
          <label class="mg-sw"><input type="checkbox" id="msChatOn" ${m.chat.on ? 'checked' : ''}> <b>Teams or Slack channel</b></label>
          <input class="mg-in" id="msChatUrl" value="${esc(m.chat.url)}" placeholder="https://… webhook link for the channel">
          <details class="hint"><summary>How to get the link</summary>
            <p><b>Teams:</b> in the channel, click <b>…</b> → <b>Workflows</b> → <b>Post to a channel when a webhook request is received</b>, follow the steps, then copy the link it gives you.<br>
            <b>Slack:</b> add the <b>Incoming Webhooks</b> app to your workspace, pick the channel, and copy the Webhook URL.</p></details>
        </div>
      </div>
      <div>
        <h3>What to send</h3>
        <div class="mg-ch"><label class="mg-sw"><input type="checkbox" id="msDailyOn" ${m.daily.on ? 'checked' : ''}> <b>Daily stock summary</b></label>
          <span class="mg-inline">every day at <select class="mg-in" id="msDailyHour">${hours(m.daily.hour)}</select></span>
          <span class="hint">Units on hand for each material and location.</span></div>
        <div class="mg-ch"><label class="mg-sw"><input type="checkbox" id="msWeeklyOn" ${m.weekly.on ? 'checked' : ''}> <b>Weekly summary</b></label>
          <span class="mg-inline">every <select class="mg-in" id="msWeeklyDay">${DAYS.map((d, i) => `<option value="${i}" ${Number(m.weekly.day) === i ? 'selected' : ''}>${d}</option>`).join('')}</select>
          at <select class="mg-in" id="msWeeklyHour">${hours(m.weekly.hour)}</select></span>
          <span class="hint">Stock on hand plus what came in, what was used and what moved in the last 7 days.</span></div>
        <div class="mg-ch"><label class="mg-sw"><input type="checkbox" id="msLowOn" ${m.low.on ? 'checked' : ''}> <b>Low-stock alerts</b></label>
          <span class="hint">Sent once when a material drops below its minimum, and again only after it has been restocked and dropped again. Leave a minimum blank to skip that material.</span>
          <div class="mg-levels">${mats.map(x => `<label>${esc(x.name)}<input class="mg-in mg-num" type="number" min="0" data-level="${esc(x.name)}" value="${levelOf(x.name)}" placeholder="min"></label>`).join('') || '<span class="hint">Add materials first.</span>'}</div></div>
      </div></div>
      <div style="margin-top:12px;display:flex;gap:10px;flex-wrap:wrap;align-items:center">
        <button type="button" class="primary" id="msSave">Save messages</button>
        <button type="button" id="msTest">Send a test now</button>
        <span class="hint" style="margin:0" id="msSummary">${esc(msgSummary(m))}</span>
      </div>`;
  }
  function msgSummary(m) {
    const ch = [m.email.on && 'email', m.chat.on && 'Teams/Slack'].filter(Boolean);
    const what = [m.daily.on && 'daily at ' + hourLabel(m.daily.hour), m.weekly.on && DAYS[m.weekly.day] + 's at ' + hourLabel(m.weekly.hour), m.low.on && 'low-stock alerts'].filter(Boolean);
    return ch.length && what.length ? 'On: ' + what.join(', ') + ' by ' + ch.join(', ') + '.' : 'Messages are off.';
  }
  function readMsgForm() {
    const levels = {};
    document.querySelectorAll('#mgMsg [data-level]').forEach(i => { if (i.value !== '') levels[i.dataset.level] = Number(i.value); });
    return {
      email: { on: $('msEmailOn').checked, to: $('msEmailTo').value },
      chat: { on: $('msChatOn').checked, url: $('msChatUrl').value.trim() },
      daily: { on: $('msDailyOn').checked, hour: Number($('msDailyHour').value) },
      weekly: { on: $('msWeeklyOn').checked, day: Number($('msWeeklyDay').value), hour: Number($('msWeeklyHour').value) },
      low: { on: $('msLowOn').checked, levels }
    };
  }
  const dashLink = () => location.origin + location.pathname.replace(/[^/]*$/, '') + 'dashboard.html' + (App.session ? '?c=' + encodeURIComponent(App.session.c) : '');

  /* ---------- events ---------- */
  function wire() {
    // Materials
    $('mgMats').addEventListener('input', e => {
      const t = e.target;
      if (t.id === 'mtSearch') {
        const q = t.value.trim().toLowerCase();
        document.querySelectorAll('#mtGroups .mg-group').forEach(g => {
          let any = false;
          g.querySelectorAll('tr[data-name]').forEach(tr => { const hit = !q || tr.dataset.search.includes(q); tr.hidden = !hit; any = any || hit; });
          g.hidden = !any; if (q && any) g.open = true;
        });
        return;
      }
      if (t.closest('#mtBuilder')) return builderPreview();
      if (t.id === 'mtPasteText') return pastePreview();
      if (t.dataset.f) updateSaveBar();
    });
    $('mgMats').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.open) {
        ['mtBuilder', 'mtPaste', 'mtOne'].forEach(id => { $(id).hidden = id !== b.dataset.open || !$(id).hidden; });
        if (b.dataset.open === 'mtBuilder') builderPreview();
        const first = $(b.dataset.open).querySelector('input,textarea'); if (first && !$(b.dataset.open).hidden) first.focus();
        return;
      }
      if (b.hasAttribute('data-close')) { b.closest('.mg-panel').hidden = true; return; }
      if (b.classList.contains('mg-chip')) { b.setAttribute('aria-pressed', b.getAttribute('aria-pressed') !== 'true'); builderPreview(); return; }
      if (b.id === 'mtExpand') {
        const open = b.textContent === 'Open all';
        document.querySelectorAll('#mtGroups .mg-group').forEach(g => { g.open = open; });
        b.textContent = open ? 'Close all' : 'Open all'; return;
      }
      if (b.id === 'bGo') {
        const names = builderPreview(); if (!names.length) return;
        const qty = $('bQty').value, win = $('bWin').value;
        return act(b, { action: 'supMaterial', batch: true, adds: names.map(name => ({ name, qty: qty || undefined, win: win || undefined })) },
          d => `Added ${d.added} material${d.added === 1 ? '' : 's'}.` + (d.skipped.length ? ' Skipped: ' + d.skipped.join('; ') : ''), () => reloadAll(true));
      }
      if (b.id === 'mtPasteGo') {
        const rows = pasteRows(); if (!rows.length) return;
        return act(b, { action: 'supMaterial', batch: true, upsert: true, adds: rows },
          d => `Added ${d.added}, updated ${d.updated}.` + (d.skipped.length ? ' Skipped: ' + d.skipped.join('; ') : ''), () => reloadAll(true));
      }
      if (b.id === 'nmAdd') {
        const name = $('nmName').value.trim(); if (!name) return flash('Type the material name first.', 'err');
        return act(b, { action: 'supMaterial', name, qty: $('nmQty').value, win: $('nmWin').value }, `Added ${name}.`, () => reloadAll(true));
      }
      if (b.dataset.do === 'fill') {
        const g = b.closest('.mg-group');
        ['qty', 'win'].forEach(f => { const v = g.querySelector(`[data-gfill=${f}]`).value; if (v !== '') g.querySelectorAll(`tr[data-name] [data-f=${f}]`).forEach(i => { i.value = v; }); });
        updateSaveBar(); return;
      }
      if (b.id === 'mtUndo') { document.querySelectorAll('#mtGroups [data-f]').forEach(i => { i.value = i.dataset.orig || ''; }); updateSaveBar(); return; }
      if (b.id === 'mtSave') {
        const updates = dirtyRows().map(tr => {
          const f = k => tr.querySelector(`[data-f=${k}]`);
          const u = { original: tr.dataset.name, name: f('name').value.trim() || tr.dataset.name };
          if (f('qty').value.trim() !== (f('qty').dataset.orig || '')) u.qty = f('qty').value.trim();
          if (f('win').value.trim() !== (f('win').dataset.orig || '')) u.win = f('win').value.trim();
          return u;
        });
        return act(b, { action: 'supMaterial', batch: true, updates },
          d => `Saved ${d.updated} material${d.updated === 1 ? '' : 's'}.` + (d.skipped.length ? ' Not saved: ' + d.skipped.join('; ') : ''), () => reloadAll(true));
      }
      const tr = b.closest('tr[data-name]'); if (!tr) return;
      const was = tr.dataset.name;
      if (b.dataset.do === 'remove' && confirm(`Remove "${was}" from the Materials list? The scanner won't offer it any more. Past history is kept.`))
        act(b, { action: 'supMaterial', original: was, remove: true }, `Removed ${was}.`, () => reloadAll(true));
    });
    // Locations: show Save when a row changes
    $('mgLocs').addEventListener('input', e => { const tr = e.target.closest('tr[data-name]'); if (tr) tr.querySelector('[data-do=save]').hidden = false; });
    $('mgLocs').addEventListener('change', e => { const tr = e.target.closest('tr[data-name]'); if (tr) tr.querySelector('[data-do=save]').hidden = false; });
    $('mgLocs').addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.id === 'nlAdd') {
        const name = $('nlName').value.trim(); if (!name) return flash('Type the location name first.', 'err');
        return act(b, { action: 'supLocation', name, type: $('nlType').value, address: $('nlAddr').value }, `Added ${name}.`, () => reloadAll(true));
      }
      const tr = b.closest('tr[data-name]'); if (!tr) return;
      const was = tr.dataset.name, f = k => tr.querySelector(`[data-f=${k}]`).value;
      if (b.dataset.do === 'save') act(b, { action: 'supLocation', original: was, name: was, type: f('type'), address: f('address') }, `Saved ${was}.`, () => reloadAll(true));
      if (b.dataset.do === 'off' && confirm(`Remove ${was}? The scanner stops offering it. Its history is kept and you can bring it back.`))
        act(b, { action: 'supLocation', original: was, active: false }, `${was} removed.`, () => reloadAll(true));
      if (b.dataset.do === 'on') act(b, { action: 'supLocation', original: was, active: true }, `${was} is back.`, () => reloadAll(true));
    });
    $('mgTruck').addEventListener('click', e => {
      if (e.target.id !== 'trSave') return;
      act(e.target, { action: 'supTrucking', costPerMile: $('trCost').value, milesPerTrip: $('trMiles').value, mbfPerTrip: $('trLoad').value }, 'Trucking estimate saved.', () => reloadAll(true));
    });
    $('mgShipForm').addEventListener('change', e => {
      if (e.target.id !== 'shTo') return;
      const o = e.target.selectedOptions[0];
      $('shMode').textContent = !o || !o.value ? '' : o.dataset.rail === '1' ? 'Counted as rail' : 'Counted as third-party truck';
    });
    $('mgShipForm').addEventListener('click', e => {
      if (e.target.id !== 'shAdd') return;
      if (!$('shTo').value) return flash('Pick where the load was delivered.', 'err');
      const body = { action: 'supShipment', received: $('shRec').value, shipped: $('shShip').value, deliveredTo: $('shTo').value, load: $('shLoad').value,
        origin: $('shOrigin').value, boardFeet: $('shBf').value, lumber: $('shLumber').value, lineHaul: $('shHaul').value, reload: $('shReload').value,
        delivery: $('shDel').value, other: $('shOther').value, notes: $('shNotes').value };
      act(e.target, body, d => `Shipment added (${d.mode === 'Rail' ? 'rail' : 'third-party truck'}).`, () => reloadAll(true));
    });
    $('mgShips').addEventListener('click', e => {
      const b = e.target.closest('button[data-row]'); if (!b) return;
      if (!confirm('Remove this shipment from the Shipments tab?')) return;
      act(b, { action: 'supShipment', remove: true, row: Number(b.dataset.row), received: b.dataset.rec, load: b.dataset.load }, 'Shipment removed.', () => reloadAll(true));
    });
    $('mgMsg').addEventListener('click', e => {
      if (e.target.id === 'msSave') act(e.target, { action: 'supMessages', settings: readMsgForm(), link: dashLink() },
        d => d.note || ('Messages saved. ' + msgSummary(d.messages)), d => { S.messages = d.messages; renderMessages(); });
      if (e.target.id === 'msTest') act(e.target, { action: 'supMessageTest', settings: readMsgForm(), link: dashLink() },
        d => (d.sent.length ? 'Test sent: ' + d.sent.join(', ') + '.' : '') + (d.failed.length ? ' Didn\'t send: ' + d.failed.join('; ') : ''));
    });
    $('mgMsg').addEventListener('change', e => { if (e.target.type === 'checkbox' || e.target.tagName === 'SELECT') $('msSummary').textContent = msgSummary(readMsgForm()) + ' (not saved yet)'; });
  }

  /* ---------- tabs ---------- */
  async function show(view) {
    view = ['inv', 'dash', 'manage'].includes(view) ? view : 'inv';
    const manage = view === 'manage';
    $('viewInv').hidden = view !== 'inv'; $('viewDash').hidden = view !== 'dash'; $('viewManage').hidden = !manage;
    if ($('md') && !$('md').hidden) $('mdClose').click();
    document.querySelectorAll('#viewTabs button').forEach(b => b.classList.toggle('on', b.dataset.v === view));
    try { history.replaceState(null, '', manage ? '#manage' : view === 'dash' ? '#reports' : location.pathname + location.search); } catch (e) {}
    if (manage && !S) {
      $('mgLoading').hidden = false;
      try { await reloadAll(false); $('mgBody').hidden = false; }
      catch (e) { flash('Could not load: ' + e.message, 'err'); }
      finally { $('mgLoading').hidden = true; }
    }
  }
  document.querySelectorAll('#viewTabs button').forEach(b => b.onclick = () => show(b.dataset.v));
  wire();
  // Opened straight to #manage: wait for the dashboard's own sign-in and load, so there is only one sign-in box.
  if (location.hash === '#reports') show('dash');
  if (location.hash === '#manage') {
    const wait = setInterval(() => { if (typeof DATA !== 'undefined' && DATA) { clearInterval(wait); show('manage'); } }, 200);
  }
})();
