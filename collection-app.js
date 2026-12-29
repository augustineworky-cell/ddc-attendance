/* collection-app.js - Staffly phone app: Collection visit (v108). Replaces the Jotform "Form".
 * Field payment collectors (Payment Collector HO) get a menu item "Collection visit".
 * Each visit: type, party (search or add new), received / not received, mode + amount + invoices (or the reason), shop photo, cheque photo, GPS.
 * No signal at the shop? The visit is saved on the phone (IndexedDB) with its real time and sent when the signal is back.
 * Backend: col_me / col_reasons_list / col_parties_search / col_upload_url / col_add_visit / col_my_visits. Reuses the Morons screen styles (mo-*). */
(function () {
  'use strict';
  if (typeof sbClient === 'undefined' || !sbClient) return;

  const COL_ENABLED_FOR = ['EMP101', 'DCC245', 'DCC246', 'DCC247']; // empty array = everyone. While limited, other users see no menu.
  const COL_ONLY = ['DCC245', 'DCC246', 'DCC247']; // these collectors land straight on New visit and see nothing else
  const COL_DEBUG = false; // true = show the real code and detail on every REJECTED response
  const LARGE = 500000; // above this the collector must confirm "Are you sure?"
  const MAX_AGE = 7 * 864e5; // the server drops visits older than 7 days
  const MODES = [['cash', 'Cash'], ['cheque_dd', 'Cheque/DD'], ['paytm', 'Paytm'], ['online', 'Online'], ['other', 'Other']];
  const MODE_LBL = {}; MODES.forEach((m) => { MODE_LBL[m[0]] = m[1]; });
  const TYPES = [['customer', 'Customer'], ['head_office', 'Head office'], ['branch_office', 'Branch office']];
  const BRANCHES = ['Okhla', 'Gurgaon', 'Other'];
  const FRIENDLY = { COL_PARTY_NOT_FOUND: 'That party no longer exists. Pick it again.', COL_PARTY_INACTIVE: 'That party is switched off. Ask admin.', COL_PARTY_NAME_INVALID: 'The party name is not valid.',
    COL_PARTY_REQUIRED: 'Pick a party.', COL_SHOP_PHOTO_MISSING: 'The shop photo did not upload. Tap Save to try again.', COL_CHEQUE_PHOTO_MISSING: 'The cheque photo did not upload. Tap Save to try again.',
    COL_PAYMENT_INVALID: 'The payment details are not valid.', NOT_ALLOWED: 'You are not a field collector. Ask admin.', RATE_LIMITED: 'Too many photo uploads. Try again later.' };
  const ST = { user: null, me: null, f: null, gps: null, gpsErr: false, busy: false, view: 'home', visits: [], reasons: null, res: [], resErr: '', searching: false, sq: 0, pickFor: 'shop', err: null };
  try { ST.reasons = JSON.parse(localStorage.getItem('staffly_col_reasons') || 'null'); } catch (e) {}
  const $ = (s, r) => (r || document).querySelector(s);
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>\"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tok = () => (typeof getSessionToken === 'function' ? getSessionToken() : null);
  const istDate = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  const hm = (t) => (t ? new Date(t).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true }) : '');
  const rs = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const uuid4 = () => (crypto.randomUUID ? crypto.randomUUID() : '10000000-1000-4000-8000-100000000000'.replace(/[018]/g, (c) => (c ^ (crypto.getRandomValues(new Uint8Array(1))[0] & (15 >> (c / 4)))).toString(16)));
  const buzz = (p) => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} };
  const newForm = () => ({ uuid: uuid4(), type: 'customer', status: '', party: null, addingNew: false, q: '', npName: '', npBranch: '', npLoc: '', reason: '', remark: '', ptp: '',
    mode: '', amount: '', fop: '', invoices: [], chequeNo: '', chequeDate: '', office: '', dCash: '', dCheque: '', dOnline: '', dRef: '', dTo: '',
chkDate: false, chkSig: false, chkCo: false, chkWords: false, chkNoOver: false,
    shop: null, shopSrc: 'camera', shopDirty: false, cheque: null, chequeSrc: 'camera', chequeDirty: false, largeOk: false, mismatchOk: false, ask: '', fromQ: false });
  const invTotal = (f) => f.invoices.reduce((s, r) => s + (Number(r.amt) || 0), 0);

  /* ---------- offline queue (IndexedDB, per collector) ---------- */
  function idb() {
    if (!idb.p) idb.p = new Promise((ok, no) => {
      const r = indexedDB.open('staffly_col_q', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('q', { keyPath: 'uuid' }).createIndex('emp', 'emp'); };
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    });
    return idb.p;
  }
  async function qtx(mode, fn) {
    const db = await idb();
    return new Promise((ok, no) => { const t = db.transaction('q', mode), req = fn(t.objectStore('q')); t.oncomplete = () => ok(req && req.result); t.onerror = t.onabort = () => no(t.error || new Error('Storage error')); });
  }
  const qAll = () => qtx('readonly', (s) => s.index('emp').getAll(ST.user));
  const qGet = (id) => qtx('readonly', (s) => s.get(id));
  const qPut = (it) => qtx('readwrite', (s) => s.put(it));
  const qDel = (id) => qtx('readwrite', (s) => s.delete(id));

  async function rpc(fn, args) {
    const r = await sbClient.rpc(fn, Object.assign({ p_token: tok() }, args || {}));
    if (r.error) {
      const m = String(r.error.message || ''), e = new Error(m);
      if (r.error.code === '28000' || /SESSION_INVALID/.test(m)) e.session = true;
      if (/Failed to fetch|NetworkError|Load failed|network/i.test(m)) e.net = true;
      throw e;
    }
    return r.data;
  }
  const isNet = (e) => e && (e.net || e instanceof TypeError || !navigator.onLine);
  const enabled = () => !!(ST.me && ST.me.is_collector && (!COL_ENABLED_FOR.length || COL_ENABLED_FOR.indexOf(String(ST.user || '').toUpperCase()) >= 0));

  const locked = () => enabled() && COL_ONLY.indexOf(String(ST.user || '').toUpperCase()) >= 0;

  /* ---------- menu entries (collectors only) ---------- */
  const ICON = '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>';
  function addMenu() {
    const fp = document.getElementById('loginSettingsBtn');
    if (fp && !document.getElementById('collNavBtn')) {
      const a = document.createElement('a');
      a.href = 'javascript:void(0)'; a.id = 'collNavBtn'; a.className = 'nav-item'; a.style.display = 'none';
      a.innerHTML = '<svg class="nav-icon" width="20" height="20" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' + ICON + '</svg><span class="nav-label">Collection visit</span>';
      a.addEventListener('click', open);
      fp.parentNode.insertBefore(a, fp.nextSibling);
    }
    const row = document.querySelector('.v2-row[onclick="openLoginSettings()"]');
    if (row && !document.getElementById('collRow')) {
      const b = document.createElement('button');
      b.type = 'button'; b.id = 'collRow'; b.className = 'v2-row'; b.style.display = 'none';
      b.innerHTML = '<span class="v2-row-ic v2-bg-slate"><svg viewBox="0 0 24 24" aria-hidden="true">' + ICON + '</svg></span><span class="v2-row-text"><b>Collection visit</b><small>Record a payment visit at a party</small></span><span class="v2-chev" aria-hidden="true"></span>';
      b.addEventListener('click', open);
      row.parentNode.insertBefore(b, row);
    }
  }
  function showMenu(on) { ['collNavBtn', 'collRow'].forEach((id) => { const el = document.getElementById(id); if (el) el.style.display = on ? '' : 'none'; }); }

  setInterval(async () => {
    const u = typeof CURRENT_USER !== 'undefined' && CURRENT_USER ? CURRENT_USER.employeeId || CURRENT_USER.employee_id || CURRENT_USER.id : null;
    if (u === ST.user) return;
    ST.user = u; ST.me = null; ST.visits = []; showMenu(false); close(true);
    if (!u || !tok()) return;
    addMenu();
    const meKey = 'staffly_col_me_' + u; // remembered so the menu still shows when the app opens with no signal
    try { ST.me = await rpc('col_me'); try { localStorage.setItem(meKey, JSON.stringify(ST.me)); } catch (e) {} }
    catch (e) { try { ST.me = isNet(e) ? JSON.parse(localStorage.getItem(meKey)) : null; } catch (x) { ST.me = null; } }
    if (enabled()) { showMenu(true); if (locked()) open(); flush(); }
  }, 1500);

  /* ---------- screen ---------- */
  let root = null;
  function build() {
    if (root) return;
    root = document.createElement('div');
    root.id = 'collApp'; root.className = 'mo-app cv-app'; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); root.setAttribute('aria-label', 'Collection visit');
    root.innerHTML = '<div class="mo-screen" id="cvScreen"></div><div class="mo-toast" id="cvToast" role="status" aria-live="polite"></div>' +
      '<input type="file" id="cvCam" accept="image/*" capture="environment" hidden><input type="file" id="cvGal" accept="image/*" hidden>';
    document.body.appendChild(root);
    root.addEventListener('click', onClick);
    root.addEventListener('input', onInput);
    $('#cvCam', root).addEventListener('change', (ev) => pick(ev, 'camera'));
    $('#cvGal', root).addEventListener('change', (ev) => pick(ev, 'gallery'));
  }
  function open() {
    const sb = document.querySelector('.sidebar'), bd = document.querySelector('.sidebar-backdrop');
    if (sb) sb.classList.remove('open'); if (bd) bd.classList.remove('active');
    if (!enabled()) return;
    build(); root.classList.add('on'); document.documentElement.classList.add('mo-lock');
    if (locked()) startForm(); else drawHome();
    refresh();
  }
  function startForm(type) {
    ST.f = newForm(); ST.err = null; ST.res = []; ST.resErr = '';
    if (type) ST.f.type = type;
    getGps(); drawForm(); if (ST.f.type === 'customer') searchParties('');
  }
  function close(force) { if (!root || (force !== true && locked())) return; root.classList.remove('on'); document.documentElement.classList.remove('mo-lock'); }
  function screen(html, keep) { const s = $('#cvScreen', root), y = s.scrollTop; s.innerHTML = html; s.scrollTop = keep ? y : 0; }
  function toast(m, kind, ms) {
    const t = root && $('#cvToast', root); if (!t) return;
    t.textContent = m; t.className = 'mo-toast show ' + (kind || ''); clearTimeout(toast.t); toast.t = setTimeout(() => { t.className = 'mo-toast'; }, ms || 3500);
  }
  const back = (to) => `<button type="button" class="mo-ic" data-c="${to}" aria-label="Back"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 18l-6-6 6-6"/></svg></button>`;
  const errText = (e) => (COL_DEBUG ? e.code + (e.detail ? ': ' + e.detail : '') : FRIENDLY[e.code] || 'The server did not accept this visit. Ask admin.');

  async function refresh() {
    try { ST.me = await rpc('col_me'); } catch (e) { return; }
    const d = istDate(new Date());
    try { const r = await rpc('col_my_visits', { p_from: d, p_to: d }); if (r.status === 'SUCCESS') ST.visits = r.rows || []; } catch (e) {}
    try {
      const r = await rpc('col_reasons_list');
      if (r.status === 'SUCCESS') { ST.reasons = r.rows || []; try { localStorage.setItem('staffly_col_reasons', JSON.stringify(ST.reasons)); } catch (e) {} }
    } catch (e) {}
    if (root && ST.view === 'home') drawHome();
  }

  /* 1. today */
  const rowTime = (v) => v.client_created_at || v.submitted_at;
  async function drawHome() {
    ST.view = 'home';
    let q = []; try { q = await qAll(); } catch (e) {}
    if (!root || ST.view !== 'home') return;
    q.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    const today = istDate(new Date()), qToday = q.filter((x) => istDate(x.created_at) === today);
    const all = (ST.visits || []).map((v) => ({ status: v.status, amount: v.amount })).concat(qToday.map((x) => ({ status: x.req.p_status, amount: x.req.p_payment ? x.req.p_payment.amount : 0 })));
    const got = all.filter((v) => v.status === 'received'), amt = got.reduce((s, v) => s + Number(v.amount || 0), 0);
    const pay = (m, a, fp) => ' · ' + esc(MODE_LBL[m] || m || '') + (fp ? ' · ' + (fp === 'part' ? 'part' : 'full') : '');
    const qRows = q.map((x) => { const rej = x.state === 'rejected', p = x.req.p_payment, gotIt = x.req.p_status === 'received';
      return `<div class="cv-row${rej ? ' cv-fix' : ''}"${rej ? ` data-c="edit" data-u="${esc(x.uuid)}" role="button" tabindex="0"` : ''}><span class="mo-tag ${rej ? 'cv-no' : gotIt ? 'mo-tag-in' : 'cv-no'}">${rej ? 'FIX' : gotIt ? 'GOT' : 'NO'}</span>
      <span class="cv-rt"><b>${esc(x.partyName)}</b><small>${hm(x.created_at)}${gotIt && p ? pay(p.payment_mode, p.amount, p.full_or_part) : ' · ' + esc(x.reasonLabel || '')}${rej ? ' · <b>Needs fixing, tap to open.</b> ' + esc(errText(x.err || {})) : ' · <i>waiting to send</i>'}</small></span>
      ${gotIt && p ? `<span class="cv-amt">${rs(p.amount)}</span>` : ''}</div>`; }).join('');
    const sRows = (ST.visits || []).map((v) => { const gotIt = v.status === 'received';
      return `<div class="cv-row"><span class="mo-tag ${gotIt ? 'mo-tag-in' : 'cv-no'}">${gotIt ? 'GOT' : 'NO'}</span>
      <span class="cv-rt"><b>${esc(v.party)}</b><small>${hm(rowTime(v))}${gotIt ? pay(v.payment_mode, v.amount, v.full_or_part) : ' · ' + esc(v.reason || v.remark || '')}</small></span>
      ${gotIt ? `<span class="cv-amt">${rs(v.amount)}</span>` : ''}</div>`; }).join('');
    const nP = q.filter((x) => x.state !== 'rejected').length, nR = q.length - nP;
    screen(`<div id="cvHome" class="mo-top">${back('close')}<div class="mo-who"><b>Collection visits</b><small>Today · ${new Date().toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short' })}</small></div><span class="mo-sp"></span></div>
      ${nP ? `<div class="mo-qbar"><span>${nP} visit${nP > 1 ? 's' : ''} saved on this phone, waiting for signal</span><button type="button" class="mo-pill" data-c="flush">Send now</button></div>` : ''}
      ${nR ? `<div class="mo-qbar"><span>${nR} visit${nR > 1 ? 's' : ''} need fixing. Tap the FIX row below.</span></div>` : ''}
      <div class="cv-kpis"><div><b>${all.length}</b><small>Visits</small></div><div><b>${got.length}</b><small>Received</small></div><div><b>${rs(amt)}</b><small>Collected</small></div></div>
      <button type="button" class="mo-go mo-go-in" data-c="new">New visit</button>
      <div class="cv-list">${qRows + sRows || '<div class="mo-empty">No visits yet today. Tap New visit at the party\'s shop.</div>'}</div>`);
  }

  /* 2. the form */
  const seg = (name, list, val, cls) => `<div class="cv-seg${cls ? ' ' + cls : ''}" role="group">${list.map(([v, t]) => `<button type="button" data-s="${name}" data-v="${esc(v)}" class="${val === v ? 'on' : ''}" aria-pressed="${val === v}">${esc(t)}</button>`).join('')}</div>`;
  const resHtml = () => (ST.searching ? '<div class="cv-hint">Searching…</div>' : ST.resErr ? `<div class="cv-hint">${esc(ST.resErr)}</div>`
    : ST.res.length ? ST.res.map((p, i) => `<button type="button" class="cv-pi" data-p="${i}"><b>${esc(p.name)}</b><small>${esc([p.branch, p.location].filter(Boolean).join(' · '))}</small></button>`).join('')
    : '<div class="cv-hint">No party found. Tap “Add new party”.</div>');
  const setRes = () => { const el = root && $('#cvPartyRes', root); if (el) el.innerHTML = resHtml(); };
  function partyBlock(f) {
    if (f.party) return `<div class="cv-l">Party<div class="cv-psel"><span><b>${esc(f.party.name)}</b><small>${esc([f.party.branch, f.party.location].filter(Boolean).join(' · '))}</small></span><button type="button" class="mo-pill" data-c="partychange">Change</button></div></div>`;
    if (f.addingNew) return `<div class="cv-l">New party<div class="cv-np"><input id="cvNpName" class="cv-in" maxlength="150" autocomplete="off" placeholder="Party name" value="${esc(f.npName)}">
      ${seg('npBranch', BRANCHES.map((b) => [b, b]), f.npBranch)}<input id="cvNpLoc" class="cv-in" maxlength="200" autocomplete="off" placeholder="Location / area" value="${esc(f.npLoc)}">
      <button type="button" class="mo-pill" data-c="partysearch">Search existing parties instead</button></div></div>`;
    return `<div class="cv-l">Party<input id="cvPartyQ" class="cv-in" autocomplete="off" maxlength="100" placeholder="Search party name" value="${esc(f.q)}"><div id="cvPartyRes" class="cv-pr">${resHtml()}</div>
      <button type="button" class="mo-pill cv-addp" data-c="partynew">+ Add new party</button></div>`;
  }
  const photoBlock = (f, k, label, hint) => `<div class="cv-l">${label}</div>
    <div class="mo-photo cv-photo${f[k] ? ' has' : ''}">${f[k] ? `<img src="${f[k]}" alt="${label}"><span class="mo-chip ${f[k + 'Src'] === 'gallery' ? 'warn' : ''}">${f[k + 'Src'] === 'gallery' ? 'From gallery' : 'Camera'}</span>` : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 9l1.5-5h15L21 9M3 9h18v11H3zM9 20v-6h6v6"/></svg><span>' + hint + '</span>'}</div>
    <div class="mo-two"><button type="button" class="mo-btn" data-c="cam" data-k="${k}">Camera</button><button type="button" class="mo-btn" data-c="gal" data-k="${k}">Gallery</button></div>`;
  const invRows = (f) => f.invoices.map((r, i) => `<div class="cv-inv"><input class="cv-in" data-inv="no" data-i="${i}" maxlength="40" autocomplete="off" placeholder="Invoice no." value="${esc(r.no)}" aria-label="Invoice number">
    <input class="cv-in" type="date" data-inv="date" data-i="${i}" value="${esc(r.date)}" aria-label="Invoice date"><input class="cv-in" inputmode="decimal" data-inv="amt" data-i="${i}" autocomplete="off" placeholder="Amount ₹" value="${esc(r.amt)}" aria-label="Invoice amount">
    <button type="button" class="mo-pill cv-x" data-c="invdel" data-i="${i}" aria-label="Remove invoice">✕</button></div>`).join('');
  function askHtml(f) {
    if (!f.ask) return '';
    const t = f.ask === 'large' ? `<b>Are you sure?</b><p>${rs(f.amount)} is more than ${rs(LARGE)}. Is the amount right?</p>`
      : f.ask === 'mismatch' ? `<b>Are you sure?</b><p>The invoices add up to ${rs(invTotal(f))}, which is more than the amount ${rs(f.amount)}.</p>`
      : '<b>Discard this visit?</b><p>It will be deleted from this phone and will not be sent.</p>';
    return `<div class="cv-ask" role="alertdialog">${t}<div class="mo-two"><button type="button" class="mo-btn" data-c="askno">No, go back</button><button type="button" class="mo-btn cv-yes" data-c="${f.ask === 'discard' ? 'discardyes' : 'askyes'}">Yes</button></div></div>`;
  }
  /* office tabs: hand over the collected money. Saved with col_add_deposit (needs signal, no offline queue). */
  const tabs = (f) => (f.fromQ ? '' : seg('tab', TYPES, f.type, 'cv-tabs'));
  const headBtns = (f) => (!locked() || f.fromQ ? '<span class="mo-sp"></span>' : '<div class="mo-topr"><button type="button" class="mo-pill" data-c="today">Today</button><button type="button" class="mo-pill" data-c="logout">Sign out</button></div>');
  const headBack = (f) => (locked() && !f.fromQ ? '' : back('home'));
  function drawDeposit() {
    const f = ST.f, ho = f.type === 'head_office';
    screen(`<div class="mo-top">${headBack(f)}<div class="mo-who"><b>Submit money</b><small>${ho ? 'Head office, Safdarjung' : 'Branch office'}</small></div>${headBtns(f)}</div>
      <div class="cv-form">${tabs(f)}${noColl(f)}
        ${ho ? '' : `<div class="cv-l">Branch${seg('office', [['Okhla', 'Okhla'], ['Gurgaon', 'Gurgaon']], f.office)}</div>`}
        ${photoBlock(f, 'shop', 'Photo of the receipt / slip', 'Take a photo of the receipt')}
        <button type="button" class="mo-go mo-go-out" data-c="deposit">Submit money</button>
      </div>`, true);
  }
  async function submitDeposit() {
    const f = ST.f;
    if (ST.busy || !f) return;
    const err = f.type === 'branch_office' && !f.office ? 'Pick the branch.'
      : !f.shop ? 'Take a photo of the receipt.' : !navigator.onLine ? 'No signal. NOT saved. Try again when you have signal.' : '';
    if (err) { buzz([60, 40, 60]); toast(err, 'err', 6000); return; }
    ST.busy = true;
    const label = (t, off) => { const b = ST.f === f && $('[data-c="deposit"]', root); if (b) { b.disabled = off; b.textContent = t; } };
    label('Saving…', true);
    try {
      // a changed photo needs a new id, or the first upload would be kept
      if (f.depPath && f.depPhoto !== f.shop) { f.uuid = uuid4(); f.depPath = null; }
      f.depAt = f.depAt || new Date().toISOString();
      if (!f.depPath) {
        const photo = f.shop, blob = b64Blob(photo);
        const u = await rpc('col_upload_url', { p_kind: 'shop', p_client_uuid: f.uuid, p_content_type: ctype(blob) });
        if (u.status !== 'SUCCESS') throw new Error(u.detail || u.code || u.status);
        const up = await sbClient.storage.from(u.bucket).upload(u.path, blob, { contentType: ctype(blob), upsert: false });
        if (up.error && !/already exists|Duplicate/i.test(String(up.error.message))) throw new Error(up.error.message || 'Photo upload failed');
        f.depPath = u.path; f.depPhoto = photo;
      }
      const r = await rpc('col_add_deposit', { p_token: tok(), p_client_uuid: f.uuid, p_visit_type: f.type,
        p_branch: f.type === 'branch_office' ? f.office : null, p_received_by: null, p_photo_path: f.depPath,
        p_lat: ST.gps ? ST.gps.lat : null, p_lng: ST.gps ? ST.gps.lng : null, p_client_created_at: f.depAt });
      if (r.status !== 'SUCCESS') throw new Error(r.detail || r.code || r.status);
      buzz(50);
      if (ST.f === f) {
        ST.f = null; ST.view = 'done';
        screen(`<div class="mo-done"><div class="mo-check"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 6L9 17l-5-5"/></svg></div>
          <h2>Submission saved</h2><p>${esc(f.type === 'head_office' ? 'Head office' : f.office + ' branch')}</p>
          <button type="button" class="mo-go mo-go-next" data-c="home">Done</button></div>`);
      } else toast('Submission saved', 'ok');
    } catch (e) {
      buzz([60, 40, 60]);
      toast(e.session ? 'Please sign in again.' : isNet(e) ? 'No signal. NOT saved. Tap Submit again.' : 'NOT saved: ' + e.message, 'err', 6000);
      label('Submit money', false);
    } finally { ST.busy = false; }
  }
  const noColl = (f) => (f.fromQ ? '' : '<button type="button" class="mo-pill" data-c="nocoll" style="width:100%;min-height:52px;flex:none;background:#f59e0b;border:0;color:#111;font-size:16px;font-weight:700">No collection today</button>');
  async function markNoCollection() {
    if (ST.busy) return;
    if (!navigator.onLine) { toast('No signal. Attendance NOT marked. Try again.', 'err', 6000); return; }
    ST.busy = true; toast('Marking attendance…', '', 15000);
    try {
      const r = await rpc('col_mark_no_collection');
      if (r.status !== 'SUCCESS') throw new Error(r.detail || r.code || r.status);
      buzz(50); toast('Attendance marked: Present', 'ok', 6000);
    } catch (e) {
      buzz([60, 40, 60]);
      toast(e.session ? 'Please sign in again.' : isNet(e) ? 'No signal. Attendance NOT marked. Try again.' : 'Attendance NOT marked: ' + e.message, 'err', 6000);
    } finally { ST.busy = false; }
  }
  function drawForm() {
    ST.view = 'form';
    if (ST.f.type !== 'customer' && !ST.f.fromQ) return drawDeposit();
    const f = ST.f, got = f.status === 'received', no = f.status === 'not_received', chq = got && f.mode === 'cheque_dd', rl = ST.reasons || [];
    screen(`<div class="mo-top">${headBack(f)}<div class="mo-who"><b>${f.fromQ ? 'Fix visit' : 'New visit'}</b><small>${ST.gps ? 'Location ready' : ST.gpsErr ? 'Location off' : 'Getting location…'}</small></div>${headBtns(f)}</div>
      <div class="cv-form">${tabs(f)}${noColl(f)}
        ${partyBlock(f)}
        <div class="cv-l">Payment${seg('status', [['received', 'Received'], ['not_received', 'Not received']], f.status)}</div>
        ${got ? `<div class="cv-l">Payment mode${seg('mode', MODES, f.mode, 'cv-wrap')}</div>
          <label class="cv-l" for="cvAmt">Total amount (₹)<input id="cvAmt" class="cv-in cv-big" inputmode="decimal" autocomplete="off" placeholder="0" value="${esc(f.amount)}"></label>
          <div class="cv-l">Full or part${seg('fop', [['full', 'Full payment'], ['part', 'Part payment']], f.fop)}</div>
          <div class="cv-l">Invoices (optional)${invRows(f)}<button type="button" class="mo-pill cv-addp" data-c="invadd">+ Add invoice</button></div>` : ''}
        ${chq ? `<div class="cv-cheque"><div class="cv-l">Cheque / DD</div>
          <input id="cvChqNo" class="cv-in" autocomplete="off" maxlength="30" placeholder="Cheque / DD number" value="${esc(f.chequeNo)}" aria-label="Cheque number">
          <label class="cv-l" for="cvChqDate">Cheque date<input id="cvChqDate" class="cv-in" type="date" value="${esc(f.chequeDate)}"></label>
          <div class="cv-chks"><label class="cv-chk"><input type="checkbox" data-chk="chkDate"${f.chkDate ? ' checked' : ''}><span>Date on the cheque is correct</span></label>
          <label class="cv-chk"><input type="checkbox" data-chk="chkSig"${f.chkSig ? ' checked' : ''}><span>Signature is there</span></label>
          <label class="cv-chk"><input type="checkbox" data-chk="chkCo"${f.chkCo ? ' checked' : ''}><span>Company name is correct</span></label>
          <label class="cv-chk"><input type="checkbox" data-chk="chkWords"${f.chkWords ? ' checked' : ''}><span>Amount in words and figures matches</span></label>
          <label class="cv-chk"><input type="checkbox" data-chk="chkNoOver"${f.chkNoOver ? ' checked' : ''}><span>No overwriting on the cheque</span></label></div>
          ${photoBlock(f, 'cheque', 'Photo of the cheque', 'Take a photo of the cheque')}</div>` : ''}
        ${no ? `<div class="cv-l">Why not received</div>
          ${rl.length ? `<div class="mo-chips cv-quick cv-reasons">${rl.map((r) => `<button type="button" data-r="${esc(r.code)}" class="${f.reason === r.code ? 'on' : ''}">${esc(r.label)}</button>`).join('')}</div>` : ''}
          <label class="cv-l" for="cvRemark">Remark${rl.length ? ' (optional)' : ''}<textarea id="cvRemark" class="cv-in" maxlength="1000" rows="2" placeholder="Remark">${esc(f.remark)}</textarea></label>
          <label class="cv-l" for="cvPtp">Promise to pay on (optional)<input id="cvPtp" class="cv-in" type="date" min="${istDate(new Date())}" value="${esc(f.ptp)}"></label>` : ''}
        ${photoBlock(f, 'shop', 'Photo of the shop / office', 'Take a photo of the shop')}
        <p class="mo-note cv-gps" id="cvGpsNote"${ST.gpsErr ? '' : ' hidden'}>Location is off. Turn on location so this visit saves where you are. <button type="button" class="mo-pill" data-c="gps">Turn on</button></p>
        ${ST.err ? `<p class="mo-note cv-err" role="alert"><b>${COL_DEBUG ? esc(ST.err.code) : 'Could not save'}</b> ${esc(errText(ST.err))}</p>` : ''}
        ${askHtml(f)}
        <button type="button" class="mo-go mo-go-out" data-c="save">Save visit</button>
        ${f.fromQ ? '<button type="button" class="mo-pill cv-addp" data-c="discard">Discard this saved visit</button>' : ''}
      </div>`, true);
    const a = $('.cv-ask', root); if (a) a.scrollIntoView({ block: 'center' });
  }
  function getGps() {
    ST.gps = null; ST.gpsErr = false;
    if (!navigator.geolocation) { ST.gpsErr = true; return; }
    navigator.geolocation.getCurrentPosition((p) => { ST.gps = { lat: p.coords.latitude, lng: p.coords.longitude, acc: p.coords.accuracy }; upd(); },
      () => { ST.gpsErr = true; upd(); }, { enableHighAccuracy: true, timeout: 20000, maximumAge: 30000 });
    function upd() {
      const s = root && $('.cv-form', root) && $('.mo-who small', root); if (s) s.textContent = ST.gps ? 'Location ready' : 'Location off';
      const n = root && $('#cvGpsNote', root); if (n) n.hidden = !ST.gpsErr;
    }
  }
  function pick(ev, source) {
    const file = ev.target.files && ev.target.files[0]; ev.target.value = '';
    if (!file || !ST.f) return;
    const k = ST.pickFor, img = new Image(), url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, 1000 / Math.max(img.width, img.height)), c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
      let d = c.toDataURL('image/webp', 0.72); if (d.indexOf('data:image/webp') !== 0) d = c.toDataURL('image/jpeg', 0.75);
      if (!ST.f) return;
      ST.f[k] = d; ST.f[k + 'Src'] = source; ST.f[k + 'Dirty'] = true; drawForm();
    };
    img.onerror = () => { URL.revokeObjectURL(url); toast('Could not open that photo. Try another one.', 'err'); };
    img.src = url;
  }
  function b64Blob(data) {
    const [head, b] = data.split(','), bin = atob(b), arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: (head.match(/data:([^;]+)/) || [])[1] || 'image/webp' });
  }
  const blobData = (b) => new Promise((ok) => { try { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = () => ok(null); r.readAsDataURL(b); } catch (e) { ok(null); } });
  const ctype = (b) => (['image/jpeg', 'image/png', 'image/webp'].indexOf(b.type) >= 0 ? b.type : 'image/jpeg');

  /* ---------- party search (250 ms debounce) ---------- */
  async function searchParties(q) {
    const n = ++ST.sq; ST.searching = true; ST.resErr = ''; setRes();
    try {
      const r = await rpc('col_parties_search', { p_q: q, p_limit: 20 });
      if (n !== ST.sq) return;
      ST.res = r.status === 'SUCCESS' ? r.rows || [] : []; ST.resErr = r.status === 'SUCCESS' ? '' : 'Could not search (' + r.status + ').';
    } catch (e) { if (n !== ST.sq) return; ST.res = []; ST.resErr = e.session ? 'Please sign in again.' : 'No signal. You can still add a new party.'; }
    ST.searching = false; setRes();
  }

  /* ---------- validate + save ---------- */
  function validate(f) {
    const got = f.status === 'received', rl = ST.reasons || [];
    if (!f.party && !f.addingNew) return 'Pick a party or add a new one.';
    if (!f.party && !f.npName.trim()) return 'Write the new party name.';
    if (!f.party && !f.npBranch) return 'Pick the new party branch.';
    if (!f.status) return 'Pick Received or Not received.';
    if (got) {
      if (!f.mode) return 'Pick the payment mode.';
      if (!(Number(f.amount) > 0)) return 'Write the amount.';
      if (!f.fop) return 'Pick full or part payment.';
      for (const r of f.invoices) { if (!(r.no.trim() || r.date || r.amt)) continue; if (!r.no.trim()) return 'Write the invoice number.'; if (!(Number(r.amt) > 0)) return 'Write the invoice amount.'; }
      if (f.mode === 'cheque_dd') {
        if (!f.chequeNo.trim()) return 'Write the cheque number.';
        if (!f.chequeDate) return 'Pick the cheque date.';
        if (!f.cheque) return 'Take a photo of the cheque.';
        if (!(f.chkDate && f.chkSig && f.chkCo && f.chkWords && f.chkNoOver)) return 'Tick all five cheque checks.';
      }
    } else {
      if (rl.length ? !f.reason : !f.remark.trim()) return rl.length ? 'Pick why the payment was not received.' : 'Write why the payment was not received.';
      if (f.ptp && f.ptp < istDate(new Date())) return 'The promise date cannot be in the past.';
    }
    if (!f.shop) return 'Take a photo of the shop.';
    return '';
  }
  function needAsk(f) {
    if (f.status !== 'received') return '';
    const a = Math.round(Number(f.amount) * 100);
    if (a > LARGE * 100 && !f.largeOk) return 'large';
    if (Math.round(invTotal(f) * 100) > a && !f.mismatchOk) return 'mismatch';
    return '';
  }
  async function save() {
    if (ST.busy || !ST.f) return;
    const f = ST.f, err = validate(f);
    if (err) { buzz([60, 40, 60]); toast(err, 'err'); return; }
    const ask = needAsk(f); if (ask) { f.ask = ask; drawForm(); return; }
    ST.busy = true; ST.err = null; const btn = $('[data-c="save"]', root); if (btn) { btn.disabled = true; btn.textContent = 'Saving…'; }
    const got = f.status === 'received', chq = got && f.mode === 'cheque_dd', amt = got ? Number(f.amount) : 0;
    let old = null; try { old = await qGet(f.uuid); } catch (e) {}
    const it = old || { uuid: f.uuid, emp: ST.user, created_at: new Date().toISOString() };
    const inv = got ? f.invoices.filter((r) => r.no.trim() || r.date || r.amt).map((r) => ({ invoice_no: r.no.trim(), invoice_date: r.date || null, invoice_amount: Number(r.amt) })) : [];
    const pay = got ? { payment_mode: f.mode, amount: amt, full_or_part: f.fop, large_amount_confirmed: amt > LARGE && f.largeOk, invoices_mismatch_confirmed: Math.round(invTotal(f) * 100) > Math.round(amt * 100) && f.mismatchOk } : null;
    if (chq) Object.assign(pay, { cheque_no: f.chequeNo.trim(), cheque_date: f.chequeDate, chk_date_ok: f.chkDate, chk_signature_ok: f.chkSig, chk_company_ok: f.chkCo, chk_words_figures_ok: f.chkWords, chk_no_overwriting_ok: f.chkNoOver });
    const rl = ST.reasons || [], rsn = rl.find((r) => r.code === f.reason);
    it.req = { p_visit_type: f.type, p_status: f.status, p_party_id: f.party ? f.party.id : null,
      p_new_party: f.party ? null : { name: f.npName.trim(), branch: f.npBranch, location: f.npLoc.trim() },
      p_lat: ST.gps ? ST.gps.lat : null, p_lng: ST.gps ? ST.gps.lng : null, p_remark: no2null(f.remark), p_reason_code: got ? null : f.reason || null, p_ptp_date: got ? null : f.ptp || null,
      p_client_created_at: it.created_at, p_payment: pay, p_invoices: inv.length ? inv : null };
    it.partyName = f.party ? f.party.name : f.npName.trim(); it.reasonLabel = rsn ? rsn.label : f.remark.trim();
    it.form = JSON.parse(JSON.stringify(f, (k, v) => (['shop', 'cheque', 'ask'].indexOf(k) >= 0 ? undefined : v)));
    if (f.shopDirty || !it.shopBlob) { it.shopBlob = b64Blob(f.shop); it.shopUp = false; it.shopSlot = null; it.shopPath = null; }
    if (chq) { if (f.chequeDirty || !it.chequeBlob) { it.chequeBlob = b64Blob(f.cheque); it.chequeUp = false; it.chequeSlot = null; it.chequePath = null; } }
    else { it.chequeBlob = null; it.chequePath = null; it.chequeUp = false; it.chequeSlot = null; }
    it.state = 'pending'; it.err = null;
    let stored = true; try { await qPut(it); } catch (e) { stored = false; }
    if (!stored && !navigator.onLine) { ST.busy = false; if (btn) { btn.disabled = false; btn.textContent = 'Save visit'; } toast('Phone storage is not available. Try again with signal.', 'err'); return; }
    const o = await process(it);
    ST.busy = false;
    if (o.k === 'done') done(it, false);
    else if (o.k === 'net') done(it, true);
    else if (o.k === 'old') { ST.f = null; drawHome(); toast('This visit is older than 7 days and was dropped.', 'err'); }
    else {
      buzz([60, 40, 60]);
      if (o.k === 'session') toast('Please sign in again.', 'err');
      else { ST.err = o.err; if (ST.f) drawForm(); toast(errText(o.err), 'err', COL_DEBUG ? 9000 : 4500); }
      const b2 = ST.f && $('[data-c="save"]', root); if (b2) { b2.disabled = false; b2.textContent = 'Save visit'; }
    }
  }
  const no2null = (s) => { s = String(s || '').trim(); return s || null; };
  function done(it, saved) {
    buzz(saved ? [40, 60, 40] : 50); ST.f = null; ST.view = 'done';
    const p = it.req.p_payment;
    screen(`<div class="mo-done"><div class="mo-check ${saved ? 'saved' : ''}"><svg viewBox="0 0 24 24" aria-hidden="true">${saved ? '<path d="M12 8v5l3 2"/><circle cx="12" cy="12" r="9"/>' : '<path d="M20 6L9 17l-5-5"/>'}</svg></div>
      <h2>${it.req.p_status === 'received' && p ? rs(p.amount) + ' received' : 'Visit saved'}</h2>
      <p>${esc(it.partyName)} · ${hm(it.created_at)}</p>
      ${saved ? '<p class="mo-note">No signal. Saved on this phone with the real time. It will be sent when the signal is back.</p>' : ''}
      <button type="button" class="mo-go mo-go-next" data-c="home">Done</button></div>`);
    if (!saved) refresh();
  }

  /* ---------- upload + send (shared by Save and the offline flush) ---------- */
  async function ensureUpload(it, k) {
    const blob = it[k + 'Blob']; if (!blob || it[k + 'Up']) return;
    let last = null;
    for (let n = 0; n < 2; n++) {
      let s = it[k + 'Slot'];
      if (!s || n > 0 || Date.parse(s.expires_at) < Date.now() + 60000) { // no slot, slot expired, or the last try failed: ask for a new one
        const r = await rpc('col_upload_url', { p_kind: k, p_client_uuid: it.uuid, p_content_type: ctype(blob) });
        if (r.status !== 'SUCCESS') { const e = new Error(r.detail || r.status); e.code = r.status; throw e; }
        s = it[k + 'Slot'] = { bucket: r.bucket, path: r.path, expires_at: r.expires_at }; await qPut(it);
      }
      const u = await sbClient.storage.from(s.bucket).upload(s.path, blob, { contentType: ctype(blob), upsert: false });
      const m = u.error ? String(u.error.message || 'Upload failed') : '';
      if (!u.error || /already exists|Duplicate/i.test(m)) { it[k + 'Path'] = s.path; it[k + 'Up'] = true; await qPut(it); return; }
      last = new Error(m); last.code = 'UPLOAD_FAILED';
      if (/Failed to fetch|NetworkError|Load failed|network/i.test(m)) { last.net = true; throw last; }
    }
    throw last;
  }
  const inflight = new Set();
  async function hold(it, code, detail) { it.state = 'rejected'; it.err = { code: code || 'REJECTED', detail: detail || '' }; try { await qPut(it); } catch (e) {} return { k: 'rej', err: it.err }; }
  async function process(it) {
    if (inflight.has(it.uuid)) return { k: 'busy' };
    inflight.add(it.uuid);
    try {
      if (Date.now() - Date.parse(it.created_at) > MAX_AGE) { await qDel(it.uuid); return { k: 'old' }; }
      if (!navigator.onLine) return { k: 'net' };
      await ensureUpload(it, 'shop');
      if (it.chequeBlob) await ensureUpload(it, 'cheque');
      const a = Object.assign({}, it.req, { p_client_uuid: it.uuid, p_shop_photo_path: it.shopPath });
      if (a.p_payment) a.p_payment = Object.assign({}, a.p_payment, { cheque_photo_path: it.chequePath || null });
      const r = await rpc('col_add_visit', a);
      if (r.status === 'SUCCESS') { await qDel(it.uuid); return { k: 'done', dup: !!r.duplicate }; } // duplicate:true = already saved
      if (r.status === 'REJECTED' && r.code === 'COL_TOO_OLD') { await qDel(it.uuid); return { k: 'old' }; }
      if (r.status === 'REJECTED' && /PHOTO_MISSING/.test(r.code || '')) { ['shop', 'cheque'].forEach((k) => { it[k + 'Up'] = false; it[k + 'Slot'] = null; it[k + 'Path'] = null; }); }
      return await hold(it, r.status === 'REJECTED' ? r.code : r.status, r.detail);
    } catch (e) {
      if (e.session) return { k: 'session' };
      if (isNet(e)) return { k: 'net' };
      return await hold(it, e.code || 'ERROR', e.message);
    } finally { inflight.delete(it.uuid); }
  }

  let flushing = false;
  async function flush() {
    if (flushing || !navigator.onLine || !tok() || !ST.user) return;
    let items = []; try { items = (await qAll()).filter((x) => x.state === 'pending'); } catch (e) { return; }
    if (!items.length) return;
    items.sort((a, b) => (a.created_at < b.created_at ? -1 : 1));
    flushing = true; let sent = 0, dropped = 0, held = 0;
    for (const it of items) {
      const o = await process(it);
      if (o.k === 'done') sent++; else if (o.k === 'old') dropped++; else if (o.k === 'rej') held++; else if (o.k === 'net' || o.k === 'session') break;
    }
    flushing = false;
    if (sent || dropped || held) {
      toast(sent + ' saved visit' + (sent === 1 ? '' : 's') + ' sent' + (dropped ? ', ' + dropped + ' older than 7 days dropped' : '') + (held ? ', ' + held + ' need fixing' : ''), dropped || held ? 'err' : 'ok'); refresh();
    }
  }
  addEventListener('online', () => setTimeout(flush, 1500));
  setInterval(() => { if (enabled()) flush(); }, 30000);

  async function editItem(uuid) {
    let it = null; try { it = await qGet(uuid); } catch (e) {}
    if (!it) return;
    const f = Object.assign(newForm(), it.form, { uuid: it.uuid, fromQ: true, ask: '', shopDirty: false, chequeDirty: false });
    f.shop = it.shopBlob ? await blobData(it.shopBlob) : null; f.cheque = it.chequeBlob ? await blobData(it.chequeBlob) : null;
    ST.f = f; ST.err = it.err || null; ST.res = []; getGps(); drawForm();
  }

  function onInput(ev) {
    if (!ST.f) return;
    const f = ST.f, t = ev.target, id = t.id;
    if (t.dataset.chk) { f[t.dataset.chk] = t.checked; return; }
    if (t.dataset.dep) {
      f[t.dataset.dep] = t.value; return;
    }
    if (t.dataset.inv) {
      const r = f.invoices[+t.dataset.i]; if (!r) return;
      if (t.dataset.inv === 'amt') { t.value = t.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'); }
      r[t.dataset.inv] = t.value; f.mismatchOk = false; return;
    }
    if (id === 'cvPartyQ') { f.q = t.value; clearTimeout(ST.pt); ST.pt = setTimeout(() => searchParties(f.q), 250); }
    else if (id === 'cvNpName') f.npName = t.value;
    else if (id === 'cvNpLoc') f.npLoc = t.value;
    else if (id === 'cvRemark') f.remark = t.value;
    else if (id === 'cvPtp') f.ptp = t.value;
    else if (id === 'cvChqNo') f.chequeNo = t.value;
    else if (id === 'cvChqDate') f.chequeDate = t.value;
    else if (id === 'cvAmt') { t.value = t.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1'); f.amount = t.value; f.largeOk = false; f.mismatchOk = false; }
  }
  function onClick(ev) {
    const f = ST.f, s = ev.target.closest('[data-s]');
    if (s && f && s.dataset.s === 'tab') { if (f.type !== s.dataset.v) startForm(s.dataset.v); return; }
    if (s && f) { if (s.dataset.s === 'status' && f.status !== s.dataset.v) ST.err = null; f[s.dataset.s] = s.dataset.v; f.ask = ''; drawForm(); return; }
    const r = ev.target.closest('[data-r]');
    if (r && f) { f.reason = f.reason === r.dataset.r ? '' : r.dataset.r; drawForm(); return; }
    const p = ev.target.closest('[data-p]');
    if (p && f) { f.party = ST.res[+p.dataset.p] || null; f.addingNew = false; drawForm(); return; }
    const m = ev.target.closest('[data-c]'); if (!m) return;
    if (m.dataset.c === 'nocoll') { markNoCollection(); return; }
    const a = m.dataset.c;
    if (a === 'close') { if (locked()) startForm(); else close(); }
    else if (a === 'home') { if (locked() && ST.view === 'done') startForm(); else { ST.f = null; ST.err = null; drawHome(); } }
    else if (a === 'today') { ST.f = null; ST.err = null; drawHome(); }
    else if (a === 'logout') { if (typeof handleLogout === 'function') handleLogout(); }
    else if (a === 'new') startForm();
    else if (a === 'deposit') submitDeposit();
    else if (a === 'edit') editItem(m.dataset.u);
    else if (a === 'flush') { if (!navigator.onLine) toast('Still no signal', 'err'); else flush(); }
    else if (a === 'cam' || a === 'gal') { ST.pickFor = m.dataset.k || 'shop'; $(a === 'cam' ? '#cvCam' : '#cvGal', root).click(); }
    else if (a === 'save') save();
    else if (a === 'gps') { try { if (typeof retryEssentialPermissions === 'function') retryEssentialPermissions(); } catch (e) {} getGps(); }
    else if (!f) return;
    else if (a === 'partynew') { f.addingNew = true; f.npName = f.npName || f.q; drawForm(); }
    else if (a === 'partysearch') { f.addingNew = false; drawForm(); searchParties(f.q); }
    else if (a === 'partychange') { f.party = null; f.addingNew = false; drawForm(); searchParties(f.q); }
    else if (a === 'invadd') { f.invoices.push({ no: '', date: '', amt: '' }); f.mismatchOk = false; drawForm(); }
    else if (a === 'invdel') { f.invoices.splice(+m.dataset.i, 1); f.mismatchOk = false; drawForm(); }
    else if (a === 'askyes') { if (f.ask === 'large') f.largeOk = true; else if (f.ask === 'mismatch') f.mismatchOk = true; f.ask = ''; save(); }
    else if (a === 'askno') { f.ask = ''; drawForm(); }
    else if (a === 'discard') { f.ask = 'discard'; drawForm(); }
    else if (a === 'discardyes') { const u = f.uuid; ST.f = null; ST.err = null; qDel(u).then(drawHome, drawHome); }
  }
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape' && root && root.classList.contains('on')) { if (locked()) return; if (ST.f) { ST.f = null; drawHome(); } else close(); } });
})();
