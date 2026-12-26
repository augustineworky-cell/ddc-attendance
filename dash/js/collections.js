/* Staffly dashboard - Collection visits (v108).
 * Field collectors record visits in the phone app (collection-app.js). Admin / HR / Dev and the collection viewers see them here.
 * Backend: col_me / col_report / col_ptp_followups / col_photo_url / col_admin_fix_visit / col_admin_delete_visit (see staffly-api.js).
 * Uses app.js globals (S, NAV, gas, go, toast, esc, $). */
(function () {
  'use strict';
  /* Photo viewing: the signing edge function is not deployed yet. While PHOTO_SIGNER is '' every photo shows a disabled "photo pending" label.
   * When the function is deployed: set PHOTO_SIGNER and finish signPhoto() below. Nothing else in this file changes. */
  const PHOTO_SIGNER = 'https://bpwpxhsdmbkymhpjsfej.supabase.co/functions/v1/col-photo-sign';
  const PAGE = 100;
  const C = { me: null, data: null, ptp: null, tab: 'visits', err: '', from: '', to: '', today: '', emp: '', res: '', party: null, pres: [], page: 0, colls: { DCC245: 'Ajeet', DCC246: 'Naveen', DCC247: 'Yogesh' }, fix: null, del: null, seq: 0 };
  S.cv = C;

  TITLES.collections = ['Collection visits', 'Payment visits by the field collectors: party, amount, mode, photos and promise-to-pay follow-ups'];
  ICON.collections = '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 12h.01M18 12h.01"/>';

  const allowed = () => !!(C.me && C.me.can_view);
  const isAdmin = () => !!(C.me && C.me.is_admin);
  const _buildNav = buildNav;
  buildNav = function () {
    if (allowed() && !NAV.some((x) => x[0] === 'collections')) NAV = NAV.concat([['collections', 'Collection visits']]);
    _buildNav();
  };
  /* Layout and table styles for this page: full width, side panels hidden. */
  document.head.insertAdjacentHTML('beforeend', `<style>
  body.cv-full .grid{grid-template-columns:minmax(0,1fr)!important}body.cv-full .grid>.filt,body.cv-full .grid>.listcard,body.cv-full #csv{display:none!important}
  .cv2-tiles{display:grid;grid-template-columns:2fr 1.4fr 1fr 1fr;border:1px solid rgba(128,128,128,.22);border-radius:14px;margin:12px 0}
  .cv2-tile{padding:12px 16px}.cv2-tile+.cv2-tile{border-left:1px solid rgba(128,128,128,.22)}
  .cv2-tile span,.cv2-tile small{display:block;font-size:12px;opacity:.65}.cv2-tile b{font-size:24px;font-variant-numeric:tabular-nums}
  .cv2-wrap{overflow:auto;max-height:68vh}.cv2{width:100%;border-collapse:collapse;font-size:13.5px;text-align:left}
  .cv2 thead th{position:sticky;top:0;z-index:2;background:Canvas;color:CanvasText;text-align:left;padding:8px 12px;font-size:12px}
  .cv2 td{padding:8px 12px;border-top:1px solid rgba(128,128,128,.16);vertical-align:middle}.cv2 small{display:block;font-size:11.5px;opacity:.65}
  .cv2-group th{text-align:left;padding:8px 12px;background:rgba(128,128,128,.1)}.cv2-group span{margin-right:12px}.cv2-group em{margin-left:12px;font-style:normal;font-weight:400;opacity:.7}
  .cv2 tbody tr:not(.cv2-group):hover{background:rgba(128,128,128,.06)}.cv2-ok td:first-child{box-shadow:inset 3px 0 0 #1f9d55}
  .cv2-pay{white-space:nowrap}.cv2-amt{color:#1f9d55;font-size:15px}.cv2-no{color:#c0392b}.cv2-note{width:40%}
  .cv2-tag{display:inline-block;margin-left:6px;padding:1px 8px;border:1px solid rgba(128,128,128,.35);border-radius:99px;font-size:11px}
  .cv2-act{white-space:nowrap;text-align:right}.cv2-del{border:0;background:none;color:#c0392b;margin-left:10px;cursor:pointer;font:inherit;font-size:12px}
  @media(max-width:700px){.cv2-tiles{grid-template-columns:1fr 1fr}.cv2-wrap{max-height:none}.cv2 thead{display:none}.cv2,.cv2 tbody,.cv2 tr,.cv2 th{display:block}
  .cv2 tbody tr:not(.cv2-group){display:grid;grid-template-columns:1fr auto;border-top:1px solid rgba(128,128,128,.2)}.cv2 td{border:0;width:auto;padding:5px 12px}.cv2-pay{text-align:right}}
  </style>`);
  const _renderPage = renderPage;
  renderPage = function (soft) {
    document.body.classList.toggle('cv-full', S.page === 'collections');
    if (S.page !== 'collections') return _renderPage(soft);
    const c = $('#center'); c.classList.remove('leaving');
    c.innerHTML = page();
    if (!soft) { c.classList.add('enter'); setTimeout(() => c.classList.remove('enter'), 400); }
  };
  PAGES.collections = () => page();
  const _go = go;
  go = function (p) { _go(p); document.body.classList.toggle('cv-full', p === 'collections'); if (p === 'collections') load(); };

  const MODE = { cash: 'Cash', cheque_dd: 'Cheque/DD', paytm: 'Paytm', online: 'Online', other: 'Other' };
  const TYPE = { customer: 'Customer', head_office: 'Head office', branch_office: 'Branch office' };
  const ist = (d) => new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  function range() {
    if (!C.to) { C.today = ist(new Date()); C.to = C.today; C.from = C.to.slice(0, 8) + '01'; }
  }
  const STATUS_MSG = { NOT_ALLOWED: 'You do not have access to collection visits.', RANGE_TOO_LARGE: 'That date range is too long. Pick at most 366 days.', BAD_REQUEST: 'The request was not accepted.', NOT_FOUND: 'That visit was not found. It may already be deleted.' };
  const chk = (r) => { if (!r || r.status !== 'SUCCESS') { const e = new Error((r && (STATUS_MSG[r.status] || r.detail || r.status)) || 'No answer from the server'); e.res = r; throw e; } return r; };

  async function load(quiet) {
    if (!allowed()) return;
    range();
    const n = ++C.seq;
    if (!quiet) renderPage(true);
    try {
      if (C.tab === 'ptp') { const r = chk(await gas('webColPtp')); if (n !== C.seq) return; C.ptp = r.rows || []; }
      else {
        const r = chk(await gas('webColReport', C.from, C.to, C.emp, C.party ? C.party.id : '', C.res, PAGE, C.page * PAGE));
        if (n !== C.seq) return;
        C.data = r; (r.rows || []).forEach((x) => { C.colls[x.collector_id] = x.collector_name || x.collector_id; });
      }
      C.err = '';
    } catch (e) { if (n !== C.seq) return; C.err = e.message; }
    if (S.page === 'collections') renderPage(true);
  }

  const rs = (n) => '₹' + Number(n || 0).toLocaleString('en-IN', { maximumFractionDigits: 2 });
  const ft = (t) => new Date(t).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
  const fd = (d) => (d ? new Date(d + 'T00:00:00+05:30').toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric' }) : '');
  const when = (r) => r.client_created_at || r.submitted_at;

  /* ONE place that turns a visit photo into something an admin can look at. */
  async function signPhoto(visitId, kind) {
    /* The edge function re-checks the permission (col_photo_url) and returns a short-lived signed link. */
    const u = StafflyAPI.user && StafflyAPI.user();
    if (!u || !u.token) throw new Error('Sign in again to open photos.');
    let r;
    try {
      const res = await fetch(PHOTO_SIGNER, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: u.token, visit_id: Number(visitId), kind }) });
      r = await res.json();
    } catch (e) { throw new Error('Could not reach the photo service. Check your internet and try again.'); }
    if (r && r.status === 'SUCCESS' && r.url) return r.url;
    if (r && r.status === 'NO_PHOTO') throw new Error('There is no photo on this visit.');
    if (r && r.status === 'NO_FILE') throw new Error('The photo file was not found.');
    throw new Error('You cannot open this photo.');
  }
  /* photo viewer: opens on top of the dashboard, no new tab */
  function viewPhoto(visitId, kind) {
    const back = document.activeElement;
    const o = document.createElement('div');
    o.setAttribute('role', 'dialog'); o.setAttribute('aria-modal', 'true'); o.setAttribute('aria-label', kind + ' photo');
    o.style.cssText = 'position:fixed;inset:0;z-index:100000;background:rgba(0,0,0,.85);display:flex;align-items:center;justify-content:center;padding:56px 16px 16px';
    o.innerHTML = '<button type="button" aria-label="Close photo" style="position:absolute;top:12px;right:16px;width:40px;height:40px;border:0;border-radius:50%;background:#fff;color:#111;font-size:24px;cursor:pointer">&times;</button><p style="color:#fff">Loading photo…</p>';
    const close = () => { o.remove(); document.removeEventListener('keydown', key); if (back && back.focus) back.focus(); };
    const key = (e) => { if (e.key === 'Escape') close(); };
    const msg = (t) => { const p = o.querySelector('p'); if (p) p.textContent = t; };
    o.addEventListener('click', (e) => { if (e.target === o || e.target.closest('button')) close(); });
    document.addEventListener('keydown', key);
    document.body.appendChild(o); o.querySelector('button').focus();
    signPhoto(visitId, kind).then((u) => {
      const img = new Image();
      img.alt = kind + ' photo';
      img.style.cssText = 'max-width:100%;max-height:100%;object-fit:contain;border-radius:10px';
      img.onload = () => { const p = o.querySelector('p'); if (p) p.replaceWith(img); };
      img.onerror = () => msg('The photo could not be loaded.');
      img.src = u;
    }).catch((e) => msg(e.message));
  }
  function photoCell(r) {
    const b = (k, has, lbl) => (!has ? '' : PHOTO_SIGNER ? `<button class="ap-btn ap-sm" data-cv="photo" data-id="${r.visit_id}" data-k="${k}">${lbl}</button>`
      : `<span class="cv-pend" aria-disabled="true">${lbl}: photo pending</span>`);
    return (b('shop', r.has_shop_photo, 'Shop') + b('cheque', r.has_cheque_photo, 'Cheque')) || '<span class="ap-mut">—</span>';
  }

  const invCell = (r) => { const a = r.invoices || []; return a.length ? `<b>${a.length}</b>` + a.map((i) => `<small>${esc(i.invoice_no || '')}${i.invoice_date ? ' · ' + esc(fd(i.invoice_date)) : ''} · ${rs(i.invoice_amount)}</small>`).join('') : '<span class="ap-mut">—</span>'; };

  function visitsPage() {
    if (C.err && !C.data) return `<div class="empty"><b>Could not load</b>${esc(C.err)}<br><br><button class="ap-btn" data-cv="reload">Try again</button></div>`;
    if (!C.data) return '<div class="ap-load">Loading…</div>';
    const D = C.data, R = D.rows || [], total = Number(D.total || 0), from = total ? C.page * PAGE + 1 : 0, to = C.page * PAGE + R.length, pages = Math.max(1, Math.ceil(total / PAGE));
    const got = R.filter((r) => r.status === 'received'), part = total > R.length ? 'On this page' : '';
    const modes = {}; got.forEach((r) => { const m = MODE[r.payment_mode] || 'Other'; modes[m] = (modes[m] || 0) + Number(r.amount || 0); });
    const tile = (l, v, n) => `<div class="cv2-tile"><span>${l}</span><b>${v}</b><small>${n || '&nbsp;'}</small></div>`;
    const tiles = `<div class="cv2-tiles">${tile('Amount collected', rs(D.total_received_amount), Object.keys(modes).map((m) => esc(m) + ' ' + rs(modes[m])).join(', '))}
      ${tile('Visits', total, esc(fd(D.from)) + ' to ' + esc(fd(D.to)))}${tile('Received', got.length, part)}${tile('Not received', R.length - got.length, part)}</div>`;
    const admin = isAdmin(), groups = new Map();
    R.forEach((r) => { const k = ist(when(r)) + '|' + r.collector_id; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(r); });
    /* Hide the standard back-entry wording on screen only; the saved remark is unchanged. */
    const clean = (t) => String(t || '').replace(/Manual back-entry[^.]*(\.|$)/i, '').replace(/Reason not given\.?/i, '').trim().replace(/[.\s]+$/, '');
    const row = (r) => {
      const ok = r.status === 'received', manual = /manual back-entry/i.test(r.remark || '');
      const late = r.client_created_at && r.submitted_at && Date.parse(r.submitted_at) - Date.parse(r.client_created_at) > 5 * 60e3;
      const time = new Date(when(r)).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: 'numeric', minute: '2-digit', hour12: true });
      const sub = [r.branch, r.location, r.visit_type !== 'customer' ? TYPE[r.visit_type] : ''].filter(Boolean).map(esc).join(', ');
      const pay = ok ? `<b class="cv2-amt">${rs(r.amount)}</b><small>${esc([MODE[r.payment_mode] || r.payment_mode, r.full_or_part === 'part' ? 'part payment' : ''].filter(Boolean).join(', '))}${r.cheque_no ? ', no. ' + esc(r.cheque_no) : ''}${r.cheque_date ? ', dated ' + esc(fd(r.cheque_date)) : ''}</small>` : '<span class="cv2-no">Not received</span>';
      const reason = r.reason && r.reason !== 'Other' ? r.reason : '', note = [reason, clean(r.remark)].filter(Boolean).map(esc).join('. ');
      const photos = r.has_shop_photo || r.has_cheque_photo ? `<div class="cv2-x">${photoCell(r)}</div>` : '';
      const inv = (r.invoices || []).length ? `<details class="cv2-x"><summary>${r.invoices.length} invoice(s)</summary>${invCell(r)}</details>` : '';
      return `<tr class="${ok ? 'cv2-ok' : ''}">
        <td><button class="cv-lnk" data-cv="pf" data-id="${r.party_id}" data-n="${esc(r.party)}"><b>${esc(r.party)}</b></button>${sub ? `<small>${sub}</small>` : ''}</td>
        <td class="cv2-pay">${pay}</td>
        <td class="cv2-note">${note || '<span class="ap-mut">No note</span>'}${r.ptp_date ? `<span class="cv2-tag">Promised ${esc(fd(r.ptp_date))}</span>` : ''}${photos}${inv}</td>
        <td class="cv2-time">${manual ? '<span class="cv2-tag" title="Added by hand later; visit time not recorded">Manual</span>' : time + (late ? '<small>Sent later</small>' : '')}</td>
        ${admin ? `<td class="cv2-act"><button class="ap-btn ap-sm" data-cv="fix" data-id="${r.visit_id}">Fix</button><button class="cv2-del" data-cv="del" data-id="${r.visit_id}">Delete</button></td>` : ''}</tr>`;
    };
    const body = [...groups.values()].map((g) => {
      const sum = g.reduce((n, r) => n + (r.status === 'received' ? Number(r.amount || 0) : 0), 0), r = g[0];
      return `<tbody><tr class="cv2-group"><th colspan="${admin ? 5 : 4}"><span>${esc(fd(ist(when(r))))}</span>
        <button class="cv-lnk" data-cv="cf" data-id="${esc(r.collector_id)}">${esc(r.collector_name || r.collector_id)}</button>
        <em>${g.length} visit${g.length === 1 ? '' : 's'}${sum ? ', ' + rs(sum) + ' collected' : ''}</em></th></tr>${g.map(row).join('')}</tbody>`;
    }).join('');
    const list = R.length ? `<div class="cv2-wrap"><table class="cv2"><thead><tr><th>Party</th><th>Payment</th><th>Note</th><th>Time</th>${admin ? '<th></th>' : ''}</tr></thead>${body}</table></div>
      <div class="cv-pager"><button class="ap-btn ap-sm" data-cv="prev" ${C.page ? '' : 'disabled'}>Previous</button><span>Page ${C.page + 1} of ${pages}</span><button class="ap-btn ap-sm" data-cv="next" ${C.page + 1 < pages ? '' : 'disabled'}>Next</button></div>`
      : '<div class="ap-empty">No visits for these filters.</div>';
    return tiles + fixCard() + delCard() + `<div class="ap-card"><h3>Visits <span class="ap-count mo-count">${total}</span></h3>${list}</div>`;
  }

  /* ---------- admin: Fix + Delete (in-page, note required) ---------- */
  const ROW = (id) => ((C.data && C.data.rows) || []).find((r) => String(r.visit_id) === String(id));
  function fixCard() {
    const F = C.fix; if (!F) return '';
    const o = F.row, v = F.v, got = o.status === 'received';
    const sel = (k, list) => `<select data-fx="${k}">${list.map(([a, b]) => `<option value="${esc(a)}" ${v[k] === a ? 'selected' : ''}>${esc(b)}</option>`).join('')}</select>`;
    const inp = (k, lbl, type, extra) => `<label>${lbl}<input data-fx="${k}" type="${type || 'text'}" value="${esc(v[k])}" ${extra || ''}></label>`;
    const yn = (k, lbl) => `<label>${lbl}${sel(k, [['', 'Keep as it is'], ['yes', 'Yes'], ['no', 'No']])}</label>`;
    const reasons = {}; ((C.data && C.data.rows) || []).forEach((r) => { if (r.reason_code) reasons[r.reason_code] = r.reason || r.reason_code; });
    return `<div class="ap-card cv-fixc"><h3>Fix visit #${o.visit_id} <span class="ap-count">${esc(o.party)} · ${fd(o.visit_date)}</span></h3>
      <div class="cv-fixf">
        ${inp('party_id', 'Party ID', 'number', 'min="1"')}
        <label>Visit type${sel('visit_type', Object.keys(TYPE).map((k) => [k, TYPE[k]]))}</label>
        <label>Reason code<input data-fx="reason_code" list="cvRsn" value="${esc(v.reason_code)}"><datalist id="cvRsn">${Object.keys(reasons).map((k) => `<option value="${esc(k)}">${esc(reasons[k])}</option>`).join('')}</datalist></label>
        ${inp('ptp_date', 'Promise-to-pay date', 'date')}
        ${got ? `<label>Payment mode${sel('payment_mode', Object.keys(MODE).map((k) => [k, MODE[k]]))}</label>${inp('amount', 'Amount (₹)', 'number', 'min="0" step="0.01"')}
          <label>Full or part${sel('full_or_part', [['full', 'Full'], ['part', 'Part']])}</label>${inp('cheque_no', 'Cheque no.', 'text')}${inp('cheque_date', 'Cheque date', 'date')}
          ${yn('large_amount_confirmed', 'Large amount confirmed' + (o.large_amount_confirmed ? ' (now: Yes)' : ' (now: No)'))}${yn('invoices_mismatch_confirmed', 'Invoice mismatch confirmed')}` : ''}
        <label class="cv-wide">Remark<textarea data-fx="remark" rows="2" maxlength="1000">${esc(v.remark)}</textarea></label>
        <label class="cv-wide">Note (required, why you are changing this)<input id="cvFxNote" value="${esc(F.note)}" maxlength="300" placeholder="At least 3 characters"></label>
      </div>
      ${F.err ? `<p class="cv-ferr" role="alert">${esc(F.err)}</p>` : ''}
      <div class="cv-fixb"><button class="ap-btn" data-cv="fixgo" ${F.busy ? 'disabled' : ''}>${F.busy ? 'Saving…' : 'Save changes'}</button><button class="ap-btn" data-cv="fixno">Cancel</button></div></div>`;
  }
  function delCard() {
    const D = C.del; if (!D) return '';
    const o = D.row;
    return `<div class="ap-card cv-fixc cv-delc"><h3>Delete visit #${o.visit_id}?</h3>
      <p class="cv-dtxt"><b>${esc(o.party)}</b> · ${esc(o.collector_name || o.collector_id)} · ${ft(when(o))}${o.status === 'received' ? ' · ' + rs(o.amount) : ''}<br>This cannot be undone from here. The server keeps an audit copy.</p>
      <div class="cv-fixf"><label class="cv-wide">Note (required)<input id="cvDelNote" value="${esc(D.note)}" maxlength="300" placeholder="At least 3 characters"></label></div>
      ${D.err ? `<p class="cv-ferr" role="alert">${esc(D.err)}</p>` : ''}
      <div class="cv-fixb"><button class="ap-btn cv-danger" data-cv="delgo" ${D.busy ? 'disabled' : ''}>${D.busy ? 'Deleting…' : 'Yes, delete'}</button><button class="ap-btn" data-cv="delno">Cancel</button></div></div>`;
  }
  const FIXKEYS = ['party_id', 'visit_type', 'remark', 'reason_code', 'ptp_date', 'payment_mode', 'amount', 'full_or_part', 'cheque_no', 'cheque_date'];
  const orig = (o) => ({ party_id: String(o.party_id), visit_type: o.visit_type || '', remark: o.remark || '', reason_code: o.reason_code || '', ptp_date: o.ptp_date || '', payment_mode: o.payment_mode || '',
    amount: o.amount == null ? '' : String(o.amount), full_or_part: o.full_or_part || '', cheque_no: o.cheque_no || '', cheque_date: o.cheque_date || '' });
  const rejText = (r) => (r.status === 'REJECTED' ? (r.code || 'REJECTED') + (r.detail ? ': ' + r.detail : '') : STATUS_MSG[r.status] || (r.detail ? r.status + ': ' + r.detail : r.status || 'Failed'));
  async function fixGo() {
    const F = C.fix; if (!F || F.busy) return;
    const o = orig(F.row), v = F.v, ch = {};
    FIXKEYS.forEach((k) => { if (v[k] !== o[k]) ch[k] = k === 'party_id' || k === 'amount' ? Number(v[k]) : v[k]; });
    ['large_amount_confirmed', 'invoices_mismatch_confirmed'].forEach((k) => { if (v[k]) ch[k] = v[k] === 'yes'; });
    if (F.note.trim().length < 3) { F.err = 'Write a note of at least 3 characters.'; renderPage(true); return; }
    if (!Object.keys(ch).length) { F.err = 'Nothing was changed.'; renderPage(true); return; }
    if (('party_id' in ch && !(ch.party_id > 0)) || ('amount' in ch && !(ch.amount >= 0))) { F.err = 'Check the party ID and the amount.'; renderPage(true); return; }
    F.busy = true; F.err = ''; renderPage(true);
    try {
      const r = await gas('webColFix', F.row.visit_id, ch, F.note.trim());
      if (r && r.status === 'SUCCESS') { C.fix = null; toast('Visit fixed', 'ok'); load(true); return; }
      F.err = rejText(r || {});
    } catch (e) { F.err = e.message; }
    F.busy = false; renderPage(true);
  }
  async function delGo() {
    const D = C.del; if (!D || D.busy) return;
    if (D.note.trim().length < 3) { D.err = 'Write a note of at least 3 characters.'; renderPage(true); return; }
    D.busy = true; D.err = ''; renderPage(true);
    try {
      const r = await gas('webColDelete', D.row.visit_id, D.note.trim());
      if (r && r.status === 'SUCCESS') { C.del = null; toast('Visit deleted', 'ok'); load(true); return; }
      D.err = rejText(r || {});
    } catch (e) { D.err = e.message; }
    D.busy = false; renderPage(true);
  }

  /* ---------- PTP follow-ups tab ---------- */
  function ptpPage() {
    if (C.err && !C.ptp) return `<div class="empty"><b>Could not load</b>${esc(C.err)}<br><br><button class="ap-btn" data-cv="reload">Try again</button></div>`;
    if (!C.ptp) return '<div class="ap-load">Loading…</div>';
    const R = C.ptp;
    const list = R.length ? `<div class="ap-tw"><table class="ap-t cv-t cv-p"><thead><tr><th>Party</th><th>Promised for</th><th class="cv-r">Days overdue</th><th>Promise taken</th><th>Remark</th><th>Last visit</th></tr></thead><tbody>
      ${R.map((r) => `<tr><td><button class="cv-lnk" data-cv="pf" data-id="${r.party_id}" data-n="${esc(r.party)}"><b>${esc(r.party)}</b></button><small>${esc([r.branch, r.location].filter(Boolean).join(' · '))}</small></td>
        <td>${esc(fd(r.ptp_date))}</td>
        <td class="cv-r"><span class="cv-k ${r.days_overdue > 0 ? 'cv-no' : 'cv-got'}">${r.days_overdue > 0 ? r.days_overdue + ' day' + (r.days_overdue === 1 ? '' : 's') : 'Due today'}</span></td>
        <td>${esc(fd(r.ptp_set_on))}<small>${esc(r.ptp_collector_name || '')}</small></td>
        <td>${esc(r.ptp_remark || '') || '<span class="ap-mut">—</span>'}</td>
        <td>${esc(fd(r.last_visit_date))} · ${r.last_status === 'received' ? '<span class="cv-k cv-got">Received</span>' : '<span class="cv-k cv-no">Not received</span>'}<small>${esc(r.last_collector_name || '')}${r.last_reason_code ? ' · ' + esc(r.last_reason_code) : ''}</small></td></tr>`).join('')}
      </tbody></table></div>` : '<div class="ap-empty">No promises are due or overdue.</div>';
    return `<div class="ap-card"><h3>Promise-to-pay follow-ups <span class="ap-count mo-count">${R.length}</span></h3>
      <p class="cv-dtxt">Parties whose promised date has come and who have not paid since. Click a party to see all its visits.</p>${list}</div>`;
  }

  function page() {
    if (!allowed()) return '<div class="empty"><b>No access</b>Only Admin and the collection team can see collection visits.</div>';
    range();
    const tabs = `<div class="cv-tabs" role="tablist"><button type="button" role="tab" data-cv="tab" data-t="visits" class="${C.tab === 'visits' ? 'on' : ''}" aria-selected="${C.tab === 'visits'}">Visits</button>
      <button type="button" role="tab" data-cv="tab" data-t="ptp" class="${C.tab === 'ptp' ? 'on' : ''}" aria-selected="${C.tab === 'ptp'}">PTP follow-ups${C.ptp && C.ptp.length ? ` <span class="ap-count">${C.ptp.length}</span>` : ''}</button></div>`;
    if (C.tab === 'ptp') return `<div class="ap">${tabs}${ptpPage()}</div>`;
    const colls = Object.keys(C.colls).sort((a, b) => String(C.colls[a]).localeCompare(String(C.colls[b])));
    if (C.emp && colls.indexOf(C.emp) < 0) colls.push(C.emp);
    const filt = `<div class="ap-card cv-filt">
        <label>From<input type="date" id="cvFrom" value="${esc(C.from)}" max="${esc(C.today)}"></label>
        <label>To<input type="date" id="cvTo" value="${esc(C.to)}" max="${esc(C.today)}"></label>
        <label>Collector<select id="cvEmp"><option value="">All</option>${colls.map((id) => `<option value="${esc(id)}" ${id === C.emp ? 'selected' : ''}>${esc(C.colls[id] || id)}</option>`).join('')}</select></label>
        <label>Status<select id="cvRes"><option value="">All</option><option value="received" ${C.res === 'received' ? 'selected' : ''}>Received</option><option value="not_received" ${C.res === 'not_received' ? 'selected' : ''}>Not received</option></select></label>
        <div class="cv-grow cv-pw"><label>Party${C.party ? `<span class="cv-chipx">${esc(C.party.name)} <button type="button" data-cv="partyclear" aria-label="Remove party filter">✕</button></span>`
          : '<input type="search" id="cvPq" placeholder="Type to find a party" autocomplete="off">'}</label><div id="cvPl" class="cv-pl" hidden></div></div>
        <button class="ap-btn" data-cv="csv">Download Excel</button>
      </div>`;
    return `<div class="ap">${tabs}${filt}${C.err && C.data ? `<div class="ap-empty">Could not refresh: ${esc(C.err)} <button class="ap-btn ap-sm" data-cv="reload">Try again</button></div>` : ''}${visitsPage()}</div>`;
  }

  /* ---------- CSV (all pages of the current filter) ---------- */
  async function csv() {
    toast('Preparing the file…', 'ok');
    let rows = [], off = 0, total = 0;
    try {
      do {
        const r = chk(await gas('webColReport', C.from, C.to, C.emp, C.party ? C.party.id : '', C.res, 2000, off));
        total = Number(r.total || 0); const g = r.rows || []; rows = rows.concat(g); off += 2000; if (!g.length) break;
      } while (off < total && off < 40000);
    } catch (e) { toast(e.message, 'err'); return; }
    try {
      const XL = await DashExport.loadExcelJS(), wb = new XL.Workbook(), ws = wb.addWorksheet('Collection visits', { views: [{ state: 'frozen', ySplit: 1 }] });
      const cols = [['Date', 12], ['Time', 10], ['Collector', 16], ['Party', 34], ['Visit type', 14], ['Status', 14], ['Mode', 12], ['Amount', 14], ['Full / part', 11], ['Cheque no.', 14], ['Cheque date', 13], ['Reason', 22], ['Remark', 55], ['PTP date', 12], ['Invoices', 30]];
      ws.columns = cols.map(([header, width]) => ({ header, width }));
      const day = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('-') : '');
      const t = (x) => new Date(x).toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', hour12: true });
      rows.forEach((r) => ws.addRow([day(r.visit_date), /manual back-entry/i.test(r.remark || '') ? '' : t(when(r)), r.collector_name || r.collector_id, r.party, TYPE[r.visit_type] || r.visit_type || '',
        r.status === 'received' ? 'Received' : 'Not received', MODE[r.payment_mode] || r.payment_mode || '', r.amount == null ? null : Number(r.amount), r.full_or_part === 'part' ? 'Part' : r.full_or_part === 'full' ? 'Full' : '',
        r.cheque_no || '', day(r.cheque_date), r.reason || '', r.remark || '', day(r.ptp_date),
        (r.invoices || []).map((i) => [i.invoice_no, day(i.invoice_date), i.invoice_amount].filter((v) => v != null && v !== '').join(' ')).join('; ')]));
      const last = ws.rowCount, sum = rows.reduce((n, r) => n + Number(r.amount || 0), 0);
      ws.autoFilter = 'A1:O' + last;
      const tot = ws.addRow([]); tot.getCell(7).value = 'Total'; tot.getCell(8).value = last > 1 ? { formula: 'SUBTOTAL(9,H2:H' + last + ')', result: sum } : 0; tot.font = { bold: true };
      ws.getColumn(8).numFmt = '#,##0.00';
      ws.getRow(1).eachCell((c) => { c.font = { bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F4E78' } }; });
      const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
      a.download = 'Collection visits ' + C.from + ' to ' + C.to + '.xlsx'; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    } catch (e) { toast(e.message, 'err'); return; }
    if (rows.length < total) toast('Only the first ' + rows.length + ' of ' + total + ' rows were exported. Narrow the dates.', 'err');
  }

  /* ---------- events ---------- */
  const CEN = $('#center');
  const reset = () => { C.page = 0; C.fix = null; C.del = null; };
  CEN.addEventListener('click', (ev) => {
    if (S.page !== 'collections') return;
    const pi = ev.target.closest('[data-pi]');
    if (pi) { C.party = C.pres[+pi.dataset.pi] || null; reset(); load(true); return; }
    const b = ev.target.closest('[data-cv]'); if (!b) return;
    const a = b.dataset.cv;
    if (a === 'reload') { C.err = ''; load(); }
    else if (a === 'csv') csv();
    else if (a === 'tab') { if (C.tab !== b.dataset.t) { C.tab = b.dataset.t; C.err = ''; load(); } }
    else if (a === 'pf') { C.party = { id: b.dataset.id, name: b.dataset.n }; C.tab = 'visits'; reset(); load(); }
    else if (a === 'cf') { C.emp = b.dataset.id; reset(); load(true); }
    else if (a === 'partyclear') { C.party = null; reset(); load(true); }
    else if (a === 'prev') { if (C.page > 0) { C.page--; load(true); } }
    else if (a === 'next') { C.page++; load(true); }
    else if (a === 'photo') viewPhoto(b.dataset.id, b.dataset.k);
    else if (!isAdmin()) return;
    else if (a === 'fix') { const o = ROW(b.dataset.id); if (o) { C.del = null; C.fix = { row: o, v: Object.assign(orig(o), { large_amount_confirmed: '', invoices_mismatch_confirmed: '' }), note: '', err: '', busy: false }; renderPage(true); const c = $('.cv-fixc'); if (c) c.scrollIntoView({ block: 'center' }); } }
    else if (a === 'del') { const o = ROW(b.dataset.id); if (o) { C.fix = null; C.del = { row: o, note: '', err: '', busy: false }; renderPage(true); const c = $('.cv-fixc'); if (c) c.scrollIntoView({ block: 'center' }); } }
    else if (a === 'fixno') { C.fix = null; renderPage(true); }
    else if (a === 'delno') { C.del = null; renderPage(true); }
    else if (a === 'fixgo') fixGo();
    else if (a === 'delgo') delGo();
  });
  CEN.addEventListener('change', (ev) => {
    if (S.page !== 'collections') return;
    const id = ev.target.id, v = ev.target.value;
    if (id === 'cvFrom' || id === 'cvTo') {
      if (id === 'cvFrom') C.from = v; else C.to = v;
      if (C.from && C.to && C.from > C.to) { toast('From date is after To date', 'err'); return; }
      if (C.from && C.to && (Date.parse(C.to) - Date.parse(C.from)) / 864e5 > 366) { toast('Pick at most 366 days', 'err'); return; }
      if (C.from && C.to) { reset(); load(true); }
    }
    if (id === 'cvEmp') { C.emp = v; reset(); load(true); }
    if (id === 'cvRes') { C.res = v; reset(); load(true); }
  });
  CEN.addEventListener('input', (ev) => {
    if (S.page !== 'collections') return;
    const t = ev.target;
    if (t.dataset && t.dataset.fx && C.fix) { C.fix.v[t.dataset.fx] = t.value; return; }
    if (t.id === 'cvFxNote' && C.fix) { C.fix.note = t.value; return; }
    if (t.id === 'cvDelNote' && C.del) { C.del.note = t.value; return; }
    if (t.id !== 'cvPq') return;
    const q = t.value.trim(); clearTimeout(C.pt);
    C.pt = setTimeout(async () => {
      const box = $('#cvPl'); if (!box) return;
      if (!q) { box.hidden = true; return; }
      const n = ++C.pseq;
      try {
        const r = chk(await gas('webColParties', q, 10)); if (n !== C.pseq) return;
        C.pres = r.rows || [];
        box.innerHTML = C.pres.length ? C.pres.map((p, i) => `<button type="button" data-pi="${i}"><b>${esc(p.name)}</b><small>${esc([p.branch, p.location].filter(Boolean).join(' · '))}</small></button>`).join('') : '<div class="cv-hint">No party found.</div>';
      } catch (e) { box.innerHTML = '<div class="cv-hint">' + esc(e.message) + '</div>'; }
      box.hidden = false;
    }, 250);
  });
  C.pseq = 0;

  (function wait(n) {
    const u = StafflyAPI.user && StafflyAPI.user();
    if (u && u.token && S.today) {
      gas('webColMe').then((m) => { C.me = m; if (allowed()) { document.body.classList.add('coll-mode'); buildNav(); } }).catch(() => {});
    } else if (n < 240) setTimeout(() => wait(n + 1), 500);
  })(0);
})();
