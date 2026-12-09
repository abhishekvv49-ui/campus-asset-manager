/* Campus Asset Management - frontend (Bootstrap 5 + fetch to Apps Script) */
const state = { token: sessionStorage.getItem('token'), user: JSON.parse(sessionStorage.getItem('user') || 'null'),
                locations: [], assets: [], view: 'dashboard' };
const STATUSES = ['Working', 'Under Repair', 'Damaged', 'Condemned'];
const BADGE = { 'Working':'success', 'Under Repair':'warning', 'Damaged':'danger', 'Condemned':'secondary',
                'Open':'danger', 'In Progress':'warning', 'Resolved':'success' };
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const canWrite = () => ['Admin','HOD'].includes(state.user?.role);
const badge = s => `<span class="badge text-bg-${BADGE[s] || 'light'}">${esc(s)}</span>`;
const opts = (arr, sel) => arr.map(v => `<option ${v === sel ? 'selected' : ''}>${esc(v)}</option>`).join('');

// ---------- helpers ----------
function msg(text, type = 'success') {
  const d = document.createElement('div');
  d.className = `alert alert-${type} alert-dismissible shadow-sm py-2`;
  d.innerHTML = `${esc(text)}<button class="btn-close" data-bs-dismiss="alert"></button>`;
  $('#msgs').appendChild(d); setTimeout(() => d.remove(), 5000);
}

async function api(action, payload = {}) {
  let j;
  try {
    const r = await fetch(CONFIG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: JSON.stringify({ action, token: state.token, ...payload }) });
    j = await r.json();
  } catch (e) { throw new Error('Cannot reach server. Check API_URL in config.js'); }
  if (!j.ok) { if (/Session expired/.test(j.error)) logout(); throw new Error(j.error); }
  return j.data;
}

const modal = new bootstrap.Modal('#modal');
let onSubmit = null;
function openModal(title, body, submit, submitLabel = 'Save') {
  $('#modalTitle').textContent = title; $('#modalBody').innerHTML = body;
  $('#modalFooter').style.display = submit ? '' : 'none';
  $('#modalSubmit').textContent = submitLabel; $('#modalSubmit').className = 'btn btn-primary'; onSubmit = submit; modal.show();
}
$('#modalForm').addEventListener('submit', async e => {
  e.preventDefault(); if (!onSubmit) return;
  const btn = $('#modalSubmit'); btn.disabled = true;
  try { await onSubmit(new FormData(e.target)); } catch (err) { msg(err.message, 'danger'); }
  btn.disabled = false;
});

// ---------- auth ----------
$('#loginForm').addEventListener('submit', async e => {
  e.preventDefault(); const b = $('#loginBtn'); b.disabled = true; b.textContent = 'Signing in...';
  try {
    const d = await api('login', { email: $('#email').value, password: $('#password').value });
    state.token = d.token; state.user = d.user;
    sessionStorage.setItem('token', d.token); sessionStorage.setItem('user', JSON.stringify(d.user));
    await startApp();
  } catch (err) { msg(err.message, 'danger'); }
  b.disabled = false; b.textContent = 'Sign in';
});

function logout() {
  if (state.token) fetch(CONFIG.API_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action: 'logout', token: state.token }) }).catch(() => {});
  sessionStorage.clear(); state.token = null; state.user = null;
  $('#appView').classList.add('d-none'); $('#loginView').classList.remove('d-none'); $('#password').value = '';
}
$('#logoutBtn').onclick = logout;

$('#pwBtn').onclick = () => openModal('Change password', `
  <div class="mb-3"><label class="form-label">Current password</label><input name="old" type="password" class="form-control" required></div>
  <div class="mb-3"><label class="form-label">New password (min 8 characters)</label><input name="new" type="password" minlength="8" class="form-control" required></div>`,
  async f => { await api('changePassword', { oldPassword: f.get('old'), newPassword: f.get('new') });
               modal.hide(); msg('Password changed'); });

async function startApp() {
  $('#loginView').classList.add('d-none'); $('#appView').classList.remove('d-none');
  $('#whoami').textContent = `${state.user.name} (${state.user.role})`;
  state.locations = await api('getLocations');
  // Role-based menu: the Users page exists only for Admin
  document.querySelectorAll('#navLinks .admin-only').forEach(n => n.remove());
  if (state.user.role === 'Admin') {
    const li = document.createElement('li'); li.className = 'nav-item admin-only';
    li.innerHTML = '<a class="nav-link" href="#" data-view="users">Users</a>';
    li.firstChild.onclick = e => { e.preventDefault(); show('users'); };
    $('#navLinks').appendChild(li);
  }
  show('dashboard');
}

document.querySelectorAll('#navLinks a').forEach(a => a.onclick = e => { e.preventDefault(); show(a.dataset.view); });

async function show(view) {
  state.view = view;
  document.querySelectorAll('#navLinks a').forEach(a => a.classList.toggle('active', a.dataset.view === view));
  $('#view').innerHTML = '<div class="text-center p-5"><div class="spinner-border"></div></div>';
  try { await ({ dashboard, assets, tickets, movements, users })[view](); }
  catch (e) { $('#view').innerHTML = `<div class="alert alert-danger">${esc(e.message)}</div>`; }
}

// ---------- dashboard ----------
async function dashboard() {
  const d = await api('getDashboard');
  const card = (t, v, c = 'primary') => `<div class="col-6 col-lg-3"><div class="card stat-card shadow-sm" style="border-left-color:var(--bs-${c})">
    <div class="card-body"><div class="text-muted small">${t}</div><div class="fs-3 fw-bold">${v}</div></div></div></div>`;
  const list = o => Object.entries(o).map(([k, v]) => `<li class="list-group-item d-flex justify-content-between">${esc(k)}<span class="badge text-bg-primary">${v}</span></li>`).join('') || '<li class="list-group-item text-muted">No data</li>';
  $('#view').innerHTML = `<div class="row g-3 mb-3">
    ${card('Total assets', d.total_assets)}${card('Working', d.by_status['Working'] || 0, 'success')}
    ${card('Pending repairs', d.pending_repairs, 'warning')}${card('Total repair cost', '₹' + d.total_repair_cost.toLocaleString('en-IN'), 'danger')}</div>
    <div class="row g-3"><div class="col-md-6"><div class="card shadow-sm"><div class="card-header">By department</div><ul class="list-group list-group-flush">${list(d.by_department)}</ul></div></div>
    <div class="col-md-6"><div class="card shadow-sm"><div class="card-header">By status</div><ul class="list-group list-group-flush">${list(d.by_status)}</ul></div></div></div>`;
}

// ---------- assets ----------
async function assets() {
  state.assets = await api('getAssets');
  const depts = [...new Set(state.locations.map(l => l.department))];
  $('#view').innerHTML = `
    <div class="d-flex flex-wrap gap-2 mb-3 align-items-center">
      <h4 class="me-auto mb-0">Assets <span class="badge text-bg-secondary" id="count"></span></h4>
      ${canWrite() ? `<button class="btn btn-primary btn-sm" id="addBtn"><i class="bi bi-plus-lg"></i> Add asset</button>
      <button class="btn btn-outline-primary btn-sm" id="impBtn"><i class="bi bi-upload"></i> Import CSV</button>` : ''}
    </div>
    <div class="row g-2 mb-3">
      <div class="col-12 col-md-4"><input id="fq" class="form-control" placeholder="Search code, name, serial"></div>
      <div class="col-6 col-md-3"><select id="fd" class="form-select"><option value="">All departments</option>${opts(depts)}</select></div>
      <div class="col-6 col-md-3"><select id="fr" class="form-select"></select></div>
      <div class="col-12 col-md-2"><select id="fs" class="form-select"><option value="">All status</option>${opts(STATUSES)}</select></div>
    </div>
    <div class="card shadow-sm"><div class="table-wrap"><table class="table table-hover align-middle mb-0">
      <thead class="table-light"><tr><th>Code</th><th>Name</th><th>Category</th><th>Room</th><th>Department</th><th>Status</th><th></th></tr></thead>
      <tbody id="rows"></tbody></table></div></div>`;
  const fillRooms = () => {
    const d = $('#fd').value;
    $('#fr').innerHTML = '<option value="">All rooms</option>' + state.locations.filter(l => !d || l.department === d)
      .map(l => `<option value="${esc(l.location_id)}">${esc(l.room_name)}${d ? '' : ' - ' + esc(l.department)}</option>`).join('');
  };
  fillRooms();
  const draw = () => {
    const q = $('#fq').value.toLowerCase(), d = $('#fd').value, r = $('#fr').value, s = $('#fs').value;
    const list = state.assets.filter(a => (!q || (a.asset_code + a.name + a.serial_no).toLowerCase().includes(q)) &&
      (!d || a.department === d) && (!r || a.location_id === r) && (!s || a.status === s));
    $('#count').textContent = list.length;
    $('#rows').innerHTML = list.map(a => `<tr>
      <td class="fw-semibold">${esc(a.asset_code)}</td><td>${esc(a.name)}</td><td>${esc(a.category)}</td>
      <td>${esc(a.room_name)}</td><td>${esc(a.department)}</td><td>${badge(a.status)}</td>
      <td class="text-nowrap text-end">
        <button class="btn btn-sm btn-outline-secondary" title="Details" data-act="view" data-code="${esc(a.asset_code)}"><i class="bi bi-eye"></i></button>
        ${state.user.role !== 'Principal' ? `<button class="btn btn-sm btn-outline-danger" title="Report fault" data-act="fault" data-code="${esc(a.asset_code)}"><i class="bi bi-wrench"></i></button>` : ''}
        ${canWrite() ? `<button class="btn btn-sm btn-outline-primary" title="Edit" data-act="edit" data-code="${esc(a.asset_code)}"><i class="bi bi-pencil"></i></button>
        <button class="btn btn-sm btn-outline-success" title="Transfer" data-act="move" data-code="${esc(a.asset_code)}"><i class="bi bi-arrow-left-right"></i></button>` : ''}
      </td></tr>`).join('') || '<tr><td colspan="7" class="text-center text-muted p-4">No assets found</td></tr>';
  };
  ['fq','fr','fs'].forEach(id => $('#' + id).addEventListener('input', draw));
  $('#fd').addEventListener('input', () => { fillRooms(); draw(); });
  $('#rows').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const a = state.assets.find(x => String(x.asset_code) === b.dataset.code);
    ({ view: () => detailModal(a), fault: () => faultModal(a), edit: () => assetModal(a), move: () => moveModal(a) })[b.dataset.act]();
  };
  if (canWrite()) { $('#addBtn').onclick = () => assetModal(null); $('#impBtn').onclick = importModal; }
  draw();
}

function locOptions(sel) {
  return state.locations.map(l => `<option value="${esc(l.location_id)}" ${l.location_id === sel ? 'selected' : ''}>${esc(l.department)} - ${esc(l.room_name)}</option>`).join('');
}

function assetModal(a) {
  const edit = !!a; a = a || {};
  const f = (n, label, type = 'text', req = true, extra = '') => `<div class="col-md-6"><label class="form-label">${label}</label>
    <input name="${n}" type="${type}" class="form-control" value="${esc(a[n] || '')}" ${req ? 'required' : ''} ${extra}></div>`;
  openModal(edit ? 'Edit ' + a.asset_code : 'Add asset', `<div class="row g-3">
    ${f('asset_code', 'Asset code (e.g. CE-CLS1-PRJ-01)', 'text', true, edit ? 'readonly' : '')}${f('name', 'Name')}
    ${f('category', 'Category')}
    <div class="col-md-6"><label class="form-label">Room</label><select name="location_id" class="form-select" ${edit ? 'disabled' : ''} required>${locOptions(a.location_id)}</select>
      ${edit ? '<div class="form-text">Use Transfer to change the room</div>' : ''}</div>
    ${f('serial_no', 'Serial number', 'text', false)}
    <div class="col-md-6"><label class="form-label">Status</label><select name="status" class="form-select">${opts(STATUSES, a.status || 'Working')}</select></div>
    ${f('purchase_date', 'Purchase date', 'date', false)}${f('warranty_end', 'Warranty ends', 'date', false)}</div>`,
  async fd => {
    const obj = {}; ['asset_code','name','category','serial_no','purchase_date','warranty_end','status'].forEach(k => obj[k] = (fd.get(k) || '').trim());
    if (edit) { delete obj.asset_code; await api('updateAsset', { asset_code: a.asset_code, changes: obj }); }
    else { obj.location_id = fd.get('location_id'); await api('addAsset', { asset: obj }); }
    modal.hide(); msg(edit ? 'Asset updated' : 'Asset added'); show('assets');
  });
}

function moveModal(a) {
  openModal('Transfer ' + a.asset_code, `<p class="text-muted">Currently in <b>${esc(a.room_name)}</b> (${esc(a.department)})</p>
    <div class="mb-3"><label class="form-label">Move to</label><select name="to" class="form-select" required>${locOptions('')}</select></div>
    <div class="mb-3"><label class="form-label">Reason</label><input name="reason" class="form-control" required></div>`,
  async fd => { await api('transferAsset', { asset_code: a.asset_code, to_location: fd.get('to'), reason: fd.get('reason') });
                modal.hide(); msg('Asset transferred'); show('assets'); }, 'Transfer');
}

function faultModal(a) {
  openModal('Report fault: ' + a.asset_code, `<p class="text-muted">${esc(a.name)} - ${esc(a.room_name)}</p>
    <div class="mb-3"><label class="form-label">What is wrong?</label><textarea name="issue" rows="3" class="form-control" required></textarea></div>`,
  async fd => { await api('raiseTicket', { asset_code: a.asset_code, issue_desc: fd.get('issue') });
                modal.hide(); msg('Fault reported. Status set to Under Repair'); show('assets'); }, 'Submit');
}

async function detailModal(a) {
  openModal('Loading...', '<div class="text-center p-4"><div class="spinner-border"></div></div>', null);
  try {
    const d = await api('getAsset', { asset_code: a.asset_code });
    const rows = (arr, cols) => arr.length ? `<div class="table-wrap"><table class="table table-sm"><tbody>${arr.map(r => `<tr>${cols.map(c => `<td>${esc(r[c])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>` : '<p class="text-muted small">None</p>';
    $('#modalTitle').textContent = d.asset_code;
    $('#modalBody').innerHTML = `<dl class="row mb-2">
      <dt class="col-4">Name</dt><dd class="col-8">${esc(d.name)}</dd><dt class="col-4">Category</dt><dd class="col-8">${esc(d.category)}</dd>
      <dt class="col-4">Room</dt><dd class="col-8">${esc(d.room_name)} (${esc(d.department)})</dd>
      <dt class="col-4">Custodian</dt><dd class="col-8">${esc(d.custodian)}</dd><dt class="col-4">Serial</dt><dd class="col-8">${esc(d.serial_no)}</dd>
      <dt class="col-4">Purchased</dt><dd class="col-8">${esc(d.purchase_date)}</dd><dt class="col-4">Warranty ends</dt><dd class="col-8">${esc(d.warranty_end) || '-'}</dd>
      <dt class="col-4">Status</dt><dd class="col-8">${badge(d.status)}</dd></dl>
      <h6>Transfer history</h6>${rows(d.movements, ['move_date','from_location','to_location','reason'])}
      <h6>Repair history</h6>${rows(d.tickets, ['ticket_id','issue_desc','ticket_status','repair_cost'])}`;
  } catch (e) { modal.hide(); msg(e.message, 'danger'); }
}

// ---------- CSV import ----------
const CSV_COLS = ['asset_code','name','category','location_id','serial_no','purchase_date','warranty_end','status'];
function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i+1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i+1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows.filter(r => r.some(v => v.trim()));
}

function importModal() {
  openModal('Import assets from CSV', `
    <p class="small text-muted">Columns: <code>${CSV_COLS.join(', ')}</code>. Dates as YYYY-MM-DD. Max 500 rows.
    Valid <code>location_id</code> values are listed below.</p>
    <button type="button" class="btn btn-sm btn-outline-secondary mb-3" id="tpl"><i class="bi bi-download"></i> Download template</button>
    <input type="file" name="file" accept=".csv,text/csv" class="form-control mb-3" required>
    <details><summary class="small">Room IDs</summary><div class="small table-wrap" style="max-height:160px">${state.locations.map(l => `<code>${esc(l.location_id)}</code> ${esc(l.room_name)} (${esc(l.department)})`).join('<br>')}</div></details>`,
  async fd => {
    const file = fd.get('file'); const rows = parseCSV(await file.text());
    if (rows.length < 2) throw new Error('File has no data rows');
    const head = rows[0].map(h => h.trim().toLowerCase());
    if (!head.includes('asset_code')) throw new Error('First row must be the column headers');
    const data = rows.slice(1).map(r => { const o = {}; head.forEach((h, i) => { if (CSV_COLS.includes(h)) o[h] = (r[i] || '').trim(); }); return o; });
    const res = await api('importAssets', { rows: data });
    modal.hide(); msg(`${res.added} asset(s) imported`);
    if (res.errors.length) openModal('Some rows were skipped', `<ul class="small">${res.errors.map(e => `<li>${esc(e)}</li>`).join('')}</ul>`, null);
    show('assets');
  }, 'Import');
  $('#tpl').onclick = () => {
    const blob = new Blob([CSV_COLS.join(',') + '\nCE-CLS1-PRJ-02,Projector,Projector,CE-CLS1,SN123,2024-01-15,2027-01-15,Working\n'], { type: 'text/csv' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'assets_template.csv'; a.click();
  };
}

// ---------- repairs ----------
async function tickets() {
  const list = await api('getTickets');
  $('#view').innerHTML = `<h4>Repairs</h4><div class="card shadow-sm"><div class="table-wrap"><table class="table table-hover align-middle mb-0">
    <thead class="table-light"><tr><th>Ticket</th><th>Asset</th><th>Issue</th><th>Reported by</th><th>Status</th><th>Cost</th><th>Resolved</th><th></th></tr></thead>
    <tbody>${list.map(t => `<tr><td>${esc(t.ticket_id)}</td><td>${esc(t.asset_code)}<div class="small text-muted">${esc(t.asset_name)}</div></td>
      <td>${esc(t.issue_desc)}</td><td>${esc(t.reported_by)}</td><td>${badge(t.ticket_status)}</td>
      <td>${t.repair_cost !== '' ? '₹' + esc(t.repair_cost) : '-'}</td><td>${esc(t.resolved_date) || '-'}</td>
      <td>${canWrite() && t.ticket_status !== 'Resolved' ? `<button class="btn btn-sm btn-outline-primary" data-id="${esc(t.ticket_id)}">Update</button>` : ''}</td></tr>`).join('')
      || '<tr><td colspan="8" class="text-center text-muted p-4">No tickets</td></tr>'}</tbody></table></div></div>`;
  document.querySelectorAll('#view button[data-id]').forEach(b => b.onclick = () => {
    const t = list.find(x => x.ticket_id === b.dataset.id);
    openModal('Update ' + t.ticket_id, `<p class="text-muted">${esc(t.asset_code)}: ${esc(t.issue_desc)}</p>
      <div class="mb-3"><label class="form-label">Ticket status</label><select name="ts" id="ts" class="form-select">${opts(['Open','In Progress','Resolved'], t.ticket_status)}</select></div>
      <div class="mb-3"><label class="form-label">Repair cost (₹)</label><input name="cost" type="number" min="0" class="form-control" value="${esc(t.repair_cost)}"></div>
      <div class="mb-3" id="asBox" style="display:none"><label class="form-label">Asset condition after repair</label><select name="as" class="form-select">${opts(['Working','Damaged','Condemned'])}</select></div>`,
    async fd => {
      const p = { ticket_id: t.ticket_id, ticket_status: fd.get('ts') };
      if (fd.get('cost') !== '') p.repair_cost = fd.get('cost');
      if (p.ticket_status === 'Resolved') p.asset_status = fd.get('as');
      await api('updateTicket', p); modal.hide(); msg('Ticket updated'); show('tickets');
    });
    $('#ts').onchange = e => $('#asBox').style.display = e.target.value === 'Resolved' ? '' : 'none';
  });
}

// ---------- transfers ----------
async function movements() {
  const list = (await api('getMovements')).reverse();
  $('#view').innerHTML = `<h4>Transfers</h4><div class="card shadow-sm"><div class="table-wrap"><table class="table table-hover mb-0">
    <thead class="table-light"><tr><th>ID</th><th>Asset</th><th>From</th><th>To</th><th>By</th><th>Date</th><th>Reason</th></tr></thead>
    <tbody>${list.map(m => `<tr><td>${esc(m.move_id)}</td><td>${esc(m.asset_code)}</td><td>${esc(m.from_location)}</td><td>${esc(m.to_location)}</td>
      <td>${esc(m.moved_by)}</td><td>${esc(m.move_date)}</td><td>${esc(m.reason)}</td></tr>`).join('')
      || '<tr><td colspan="7" class="text-center text-muted p-4">No transfers yet</td></tr>'}</tbody></table></div></div>`;
}

// ---------- users (Admin only) ----------
const ROLES = ['Admin', 'Principal', 'HOD', 'Tutor', 'Office Staff'];
async function users() {
  const list = await api('getUsers');
  $('#view').innerHTML = `<div class="d-flex mb-3"><h4 class="me-auto mb-0">Users</h4>
    <button class="btn btn-primary btn-sm" id="addUser"><i class="bi bi-person-plus"></i> Add user</button></div>
    <div class="card shadow-sm"><div class="table-wrap"><table class="table table-hover align-middle mb-0">
    <thead class="table-light"><tr><th>Name</th><th>Email</th><th>Role</th><th>Department</th><th>Active</th><th></th></tr></thead>
    <tbody>${list.map(u => `<tr><td>${esc(u.name)}</td><td>${esc(u.email)}</td><td><span class="badge text-bg-primary">${esc(u.role)}</span></td>
      <td>${esc(u.department)}</td><td>${u.active === 'Yes' ? badge('Working').replace('Working', 'Yes') : badge('Damaged').replace('Damaged', 'No')}</td>
      <td class="text-end text-nowrap"><button class="btn btn-sm btn-outline-primary" data-id="${esc(u.user_id)}"><i class="bi bi-pencil"></i></button>
        ${u.user_id !== state.user.user_id ? `<button class="btn btn-sm btn-outline-danger ms-1" title="Delete user" data-del="${esc(u.user_id)}"><i class="bi bi-trash"></i></button>` : ''}</td></tr>`).join('')}</tbody></table></div></div>`;
  const depts = [...new Set(state.locations.map(l => l.department))];
  const form = u => `<div class="row g-3">
    <div class="col-md-6"><label class="form-label">Name</label><input name="name" class="form-control" value="${esc(u?.name)}" required></div>
    <div class="col-md-6"><label class="form-label">Email</label><input name="email" type="email" class="form-control" value="${esc(u?.email)}" ${u ? 'readonly' : 'required'}></div>
    <div class="col-md-6"><label class="form-label">Role</label><select name="role" id="roleSel" class="form-select">${opts(ROLES, u?.role)}</select></div>
    <div class="col-md-6"><label class="form-label">Department</label><select name="department" id="deptSel" class="form-select">${opts(depts, u?.department)}</select>
      <div class="form-text" id="deptNote"></div></div>
    <div class="col-md-6"><label class="form-label">${u ? 'New password (leave blank to keep)' : 'Password (min 8)'}</label>
      <input name="pw" type="password" minlength="8" class="form-control" ${u ? '' : 'required'} autocomplete="new-password"></div>
    ${u ? `<div class="col-md-6"><label class="form-label">Active</label><select name="active" class="form-select">${opts(['Yes', 'No'], u.active)}</select></div>` : ''}</div>`;
  const wireRole = () => {
    const sync = () => { const g = ['Admin', 'Principal'].includes($('#roleSel').value);
      $('#deptSel').disabled = g; $('#deptNote').textContent = g ? 'Full-campus access' : ''; };
    $('#roleSel').onchange = sync; sync();
  };
  $('#addUser').onclick = () => { openModal('Add user', form(null), async fd => {
    await api('addUser', { user: { name: fd.get('name'), email: fd.get('email'), role: fd.get('role'),
      department: fd.get('department'), password: fd.get('pw') } });
    modal.hide(); msg('User added'); show('users'); }); wireRole(); };
  document.querySelectorAll('#view button[data-id]').forEach(b => b.onclick = () => {
    const u = list.find(x => x.user_id === b.dataset.id);
    openModal('Edit ' + u.email, form(u), async fd => {
      const ch = { name: fd.get('name'), role: fd.get('role'), active: fd.get('active') };
      if (!$('#deptSel').disabled) ch.department = fd.get('department');
      if (fd.get('pw')) ch.newPassword = fd.get('pw');
      await api('updateUser', { user_id: u.user_id, changes: ch });
      modal.hide(); msg('User updated'); show('users'); }); wireRole();
  });
  document.querySelectorAll('#view button[data-del]').forEach(b => b.onclick = () => {
    const u = list.find(x => x.user_id === b.dataset.del);
    openModal('Delete user', `<p>Delete <b>${esc(u.name)}</b> (${esc(u.email)})?</p>
      <p class="text-muted small mb-0">They will be logged out and cannot sign in again. This cannot be undone.</p>`,
    async () => { await api('deleteUser', { user_id: u.user_id }); modal.hide(); msg('User deleted'); show('users'); }, 'Delete');
    $('#modalSubmit').className = 'btn btn-danger';
  });
}

// ---------- boot ----------
if (state.token && state.user) startApp().catch(() => logout());
