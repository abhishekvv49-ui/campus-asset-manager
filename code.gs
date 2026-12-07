/**
 * Web-Based Asset Management System - Apps Script JSON API
 * Bound to the Google Sheet with tabs: Locations, Assets, Movements, Maintenance, Users
 *
 * Deploy: Deploy > New deployment > Web app
 *   Execute as: Me | Who has access: Anyone
 * Frontend must POST with Content-Type: text/plain (avoids CORS preflight).
 */

var SESSION_SECONDS = 6 * 60 * 60; // CacheService max is 6 hours
var STATUSES = ['Working', 'Under Repair', 'Damaged', 'Condemned'];
var TICKET_STATUSES = ['Open', 'In Progress', 'Resolved'];

// ---------- Entry points ----------
function doGet() {
  return json_({ ok: true, message: 'Asset API running' });
}

function doPost(e) {
  try {
    var req = JSON.parse(e.postData.contents);
    var action = req.action;
    if (action === 'login') return json_(login_(req));

    var user = session_(req.token);
    var handlers = {
      logout: logout_, changePassword: changePassword_,
      getDashboard: getDashboard_, getLocations: getLocations_,
      getAssets: getAssets_, getAsset: getAsset_,
      addAsset: addAsset_, importAssets: importAssets_, updateAsset: updateAsset_, setStatus: setStatus_,
      transferAsset: transferAsset_, getMovements: getMovements_,
      raiseTicket: raiseTicket_, getUsers: getUsers_, addUser: addUser_, updateUser: updateUser_, getTickets: getTickets_, updateTicket: updateTicket_
    };
    if (!handlers[action]) throw new Error('Unknown action: ' + action);

    var lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try { return json_({ ok: true, data: handlers[action](req, user) }); }
    finally { lock.releaseLock(); }
  } catch (err) {
    return json_({ ok: false, error: String(err.message || err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

// ---------- Sheet helpers ----------
function sh_(name) {
  var s = SpreadsheetApp.getActive().getSheetByName(name);
  if (!s) throw new Error('Missing sheet tab: ' + name);
  return s;
}

function fmt_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  return v;
}

/** Returns {headers, rows:[{_row, ...fields}]} using one range read. */
function table_(name) {
  var vals = sh_(name).getDataRange().getValues();
  var headers = vals[0].map(String);
  var rows = [];
  for (var i = 1; i < vals.length; i++) {
    if (vals[i].join('') === '') continue;
    var o = { _row: i + 1 };
    for (var j = 0; j < headers.length; j++) o[headers[j]] = fmt_(vals[i][j]);
    rows.push(o);
  }
  return { headers: headers, rows: rows };
}

function append_(name, obj) {
  var s = sh_(name);
  var headers = s.getRange(1, 1, 1, s.getLastColumn()).getValues()[0];
  s.appendRow(headers.map(function (h) { return obj[h] === undefined ? '' : obj[h]; }));
}

function updateRow_(name, rowNum, changes) {
  var s = sh_(name);
  var headers = s.getRange(1, 1, 1, s.getLastColumn()).getValues()[0];
  headers.forEach(function (h, i) {
    if (changes[h] !== undefined) s.getRange(rowNum, i + 1).setValue(changes[h]);
  });
}

function nextId_(name, idField, prefix) {
  var max = 0;
  table_(name).rows.forEach(function (r) {
    var n = parseInt(String(r[idField]).replace(/\D/g, ''), 10);
    if (n > max) max = n;
  });
  return prefix + ('0000' + (max + 1)).slice(-4);
}

function today_() {
  return Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
}

// ---------- Auth ----------
function hash_(salt, pw) {
  var bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, salt + pw, Utilities.Charset.UTF_8);
  return bytes.map(function (b) { return ('0' + (b & 0xff).toString(16)).slice(-2); }).join('');
}

function login_(req) {
  var email = String(req.email || '').trim().toLowerCase();
  var pw = String(req.password || '');
  var u = table_('Users').rows.filter(function (r) {
    return String(r.email).toLowerCase() === email;
  })[0];
  // Same message for every failure so emails cannot be probed
  if (!u || String(u.active) !== 'Yes' || hash_(u.salt, pw) !== u.password_hash) {
    Utilities.sleep(500);
    return { ok: false, error: 'Invalid email or password' };
  }
  var token = Utilities.getUuid() + Utilities.getUuid();
  var info = { user_id: u.user_id, name: u.name, email: u.email, role: u.role, department: u.department };
  CacheService.getScriptCache().put('sess_' + token, JSON.stringify(info), SESSION_SECONDS);
  return { ok: true, data: { token: token, user: info } };
}

function session_(token) {
  var raw = token && CacheService.getScriptCache().get('sess_' + token);
  if (!raw) throw new Error('Session expired. Please log in again.');
  var info = JSON.parse(raw);
  // Re-read the user every request so role changes / deactivation apply immediately
  var u = table_('Users').rows.filter(function (r) { return r.user_id === info.user_id; })[0];
  if (!u || String(u.active) !== 'Yes') {
    CacheService.getScriptCache().remove('sess_' + token);
    throw new Error('Session expired. Please log in again.');
  }
  return { user_id: u.user_id, name: u.name, email: u.email, role: u.role, department: u.department };
}

function logout_(req) {
  CacheService.getScriptCache().remove('sess_' + req.token);
  return true;
}

function changePassword_(req, user) {
  if (!req.newPassword || String(req.newPassword).length < 8) throw new Error('New password must be at least 8 characters');
  var u = table_('Users').rows.filter(function (r) { return r.user_id === user.user_id; })[0];
  if (hash_(u.salt, String(req.oldPassword || '')) !== u.password_hash) throw new Error('Current password is wrong');
  var salt = Utilities.getUuid().slice(0, 8);
  updateRow_('Users', u._row, { salt: salt, password_hash: hash_(salt, req.newPassword) });
  return true;
}

// ---------- Permissions ----------
function isGlobal_(user) { return user.role === 'Admin' || user.role === 'Principal'; }

function requireRole_(user, roles) {
  if (roles.indexOf(user.role) === -1) throw new Error('Your role (' + user.role + ') cannot do this');
}

/** location_id -> department map */
function locMap_() {
  var m = {};
  table_('Locations').rows.forEach(function (r) { m[r.location_id] = r; });
  return m;
}

function canSeeLoc_(user, locId, lm) {
  if (isGlobal_(user)) return true;
  return lm[locId] && lm[locId].department === user.department;
}

function requireLoc_(user, locId, lm) {
  if (!lm[locId]) throw new Error('Unknown location: ' + locId);
  if (!canSeeLoc_(user, locId, lm)) throw new Error('That room is outside your department');
}

function findAsset_(code) {
  var a = table_('Assets').rows.filter(function (r) { return r.asset_code === code; })[0];
  if (!a) throw new Error('Asset not found: ' + code);
  return a;
}

function strip_(o) { var c = {}; for (var k in o) if (k !== '_row') c[k] = o[k]; return c; }

// ---------- Reads ----------
function getLocations_(req, user) {
  return table_('Locations').rows.filter(function (r) {
    return isGlobal_(user) || r.department === user.department;
  }).map(strip_);
}

/** Optional filters: department, location_id, status, category, q (search) */
function getAssets_(req, user) {
  var lm = locMap_(), q = String(req.q || '').toLowerCase();
  return table_('Assets').rows.filter(function (a) {
    if (!canSeeLoc_(user, a.location_id, lm)) return false;
    if (req.location_id && a.location_id !== req.location_id) return false;
    if (req.department && lm[a.location_id].department !== req.department) return false;
    if (req.status && a.status !== req.status) return false;
    if (req.category && a.category !== req.category) return false;
    if (q && (a.asset_code + ' ' + a.name + ' ' + a.serial_no).toLowerCase().indexOf(q) === -1) return false;
    return true;
  }).map(function (a) {
    var o = strip_(a);
    o.department = lm[a.location_id].department;
    o.room_name = lm[a.location_id].room_name;
    o.custodian = lm[a.location_id].custodian;
    return o;
  });
}

/** Single asset with movement + repair history (used by QR scan page) */
function getAsset_(req, user) {
  var a = findAsset_(req.asset_code), lm = locMap_();
  requireLoc_(user, a.location_id, lm);
  var o = strip_(a);
  o.department = lm[a.location_id].department;
  o.room_name = lm[a.location_id].room_name;
  o.custodian = lm[a.location_id].custodian;
  o.movements = table_('Movements').rows.filter(function (m) { return m.asset_code === a.asset_code; }).map(strip_);
  o.tickets = table_('Maintenance').rows.filter(function (t) { return t.asset_code === a.asset_code; }).map(strip_);
  return o;
}

function getMovements_(req, user) {
  var lm = locMap_();
  return table_('Movements').rows.filter(function (m) {
    return canSeeLoc_(user, m.from_location, lm) || canSeeLoc_(user, m.to_location, lm);
  }).map(strip_);
}

function getTickets_(req, user) {
  var lm = locMap_(), assets = {};
  table_('Assets').rows.forEach(function (a) { assets[a.asset_code] = a; });
  return table_('Maintenance').rows.filter(function (t) {
    var a = assets[t.asset_code];
    return a && canSeeLoc_(user, a.location_id, lm) && (!req.ticket_status || t.ticket_status === req.ticket_status);
  }).map(function (t) {
    var o = strip_(t), a = assets[t.asset_code];
    o.asset_name = a.name; o.location_id = a.location_id;
    return o;
  });
}

function getDashboard_(req, user) {
  var assets = getAssets_({}, user), tickets = getTickets_({}, user);
  var byStatus = {}, byDept = {};
  assets.forEach(function (a) {
    byStatus[a.status] = (byStatus[a.status] || 0) + 1;
    byDept[a.department] = (byDept[a.department] || 0) + 1;
  });
  var open = tickets.filter(function (t) { return t.ticket_status !== 'Resolved'; });
  var cost = 0;
  tickets.forEach(function (t) { cost += Number(t.repair_cost) || 0; });
  return { total_assets: assets.length, by_status: byStatus, by_department: byDept,
           pending_repairs: open.length, total_repair_cost: cost };
}

// ---------- Writes ----------
function addAsset_(req, user) {
  requireRole_(user, ['Admin', 'HOD']);
  var a = req.asset || {}, lm = locMap_();
  ['asset_code', 'name', 'category', 'location_id'].forEach(function (f) {
    if (!a[f]) throw new Error('Missing field: ' + f);
  });
  requireLoc_(user, a.location_id, lm);
  var dup = table_('Assets').rows.some(function (r) { return r.asset_code === a.asset_code; });
  if (dup) throw new Error('Asset code already exists: ' + a.asset_code);
  a.status = a.status || 'Working';
  if (STATUSES.indexOf(a.status) === -1) throw new Error('Invalid status');
  append_('Assets', a);
  return a;
}

function importAssets_(req, user) {
  requireRole_(user, ['Admin', 'HOD']);
  var rows = req.rows || [], lm = locMap_(), errors = [], good = [];
  if (rows.length > 500) throw new Error('Import at most 500 rows at a time');
  var seen = {};
  table_('Assets').rows.forEach(function (r) { seen[r.asset_code] = true; });
  rows.forEach(function (a, i) {
    var n = i + 2; // spreadsheet-style line number (header is line 1)
    try {
      ['asset_code', 'name', 'category', 'location_id'].forEach(function (f) {
        if (!a[f]) throw new Error('missing ' + f);
      });
      requireLoc_(user, a.location_id, lm);
      if (seen[a.asset_code]) throw new Error('duplicate code ' + a.asset_code);
      a.status = a.status || 'Working';
      if (STATUSES.indexOf(a.status) === -1) throw new Error('invalid status');
      seen[a.asset_code] = true;
      good.push(a);
    } catch (e) { errors.push('Line ' + n + ': ' + e.message); }
  });
  if (good.length) {
    var s = sh_('Assets');
    var headers = s.getRange(1, 1, 1, s.getLastColumn()).getValues()[0];
    var vals = good.map(function (a) { return headers.map(function (h) { return a[h] === undefined ? '' : a[h]; }); });
    s.getRange(s.getLastRow() + 1, 1, vals.length, headers.length).setValues(vals);
  }
  return { added: good.length, errors: errors };
}

function updateAsset_(req, user) {
  requireRole_(user, ['Admin', 'HOD']);
  var cur = findAsset_(req.asset_code), lm = locMap_();
  requireLoc_(user, cur.location_id, lm);
  var c = req.changes || {};
  delete c.asset_code;      // code is permanent
  delete c.location_id;     // rooms change only via transferAsset (keeps the log honest)
  if (c.status && STATUSES.indexOf(c.status) === -1) throw new Error('Invalid status');
  if (c.status === 'Condemned') requireRole_(user, ['Admin']);
  updateRow_('Assets', cur._row, c);
  return true;
}

function setStatus_(req, user) {
  return updateAsset_({ asset_code: req.asset_code, changes: { status: req.status } }, user);
}

function transferAsset_(req, user) {
  requireRole_(user, ['Admin', 'HOD']);
  var a = findAsset_(req.asset_code), lm = locMap_();
  var to = req.to_location;
  requireLoc_(user, a.location_id, lm);
  requireLoc_(user, to, lm);
  if (to === a.location_id) throw new Error('Asset is already in that room');
  if (!req.reason) throw new Error('A reason is required');
  var mv = { move_id: nextId_('Movements', 'move_id', 'MV-'), asset_code: a.asset_code,
             from_location: a.location_id, to_location: to,
             moved_by: user.name, move_date: today_(), reason: req.reason };
  append_('Movements', mv);
  updateRow_('Assets', a._row, { location_id: to });
  return mv;
}

function raiseTicket_(req, user) {
  requireRole_(user, ['Admin', 'HOD', 'Tutor', 'Office Staff']);
  var a = findAsset_(req.asset_code), lm = locMap_();
  requireLoc_(user, a.location_id, lm);
  if (!req.issue_desc) throw new Error('Describe the issue');
  var t = { ticket_id: nextId_('Maintenance', 'ticket_id', 'TK-'), asset_code: a.asset_code,
            reported_by: user.name, issue_desc: req.issue_desc, ticket_status: 'Open',
            repair_cost: '', resolved_date: '' };
  append_('Maintenance', t);
  if (a.status === 'Working') updateRow_('Assets', a._row, { status: 'Under Repair' });
  return t;
}

function updateTicket_(req, user) {
  requireRole_(user, ['Admin', 'HOD']);
  var t = table_('Maintenance').rows.filter(function (r) { return r.ticket_id === req.ticket_id; })[0];
  if (!t) throw new Error('Ticket not found');
  var a = findAsset_(t.asset_code);
  requireLoc_(user, a.location_id, locMap_());
  if (TICKET_STATUSES.indexOf(req.ticket_status) === -1) throw new Error('Invalid ticket status');
  var ch = { ticket_status: req.ticket_status };
  if (req.repair_cost !== undefined) ch.repair_cost = Number(req.repair_cost) || 0;
  if (req.issue_desc) ch.issue_desc = req.issue_desc;
  if (req.ticket_status === 'Resolved') {
    ch.resolved_date = today_();
    // back to Working unless the caller says otherwise (e.g. Damaged)
    updateRow_('Assets', a._row, { status: req.asset_status || 'Working' });
  }
  updateRow_('Maintenance', t._row, ch);
  return true;
}

// ---------- User management (Admin only) ----------
var ROLES = ['Admin', 'Principal', 'HOD', 'Tutor', 'Office Staff'];

function checkDept_(role, dept) {
  if (role === 'Admin' || role === 'Principal') return 'ALL';
  var ok = {};
  table_('Locations').rows.forEach(function (l) { ok[l.department] = true; });
  if (!ok[dept]) throw new Error('Choose a valid department for this role');
  return dept;
}

function getUsers_(req, user) {
  requireRole_(user, ['Admin']);
  return table_('Users').rows.map(function (u) {
    return { user_id: u.user_id, name: u.name, email: u.email, role: u.role, department: u.department, active: u.active };
  });
}

function addUser_(req, user) {
  requireRole_(user, ['Admin']);
  var u = req.user || {}, email = String(u.email || '').trim().toLowerCase();
  if (!u.name || !email) throw new Error('Name and email are required');
  if (ROLES.indexOf(u.role) === -1) throw new Error('Invalid role');
  if (!u.password || String(u.password).length < 8) throw new Error('Password must be at least 8 characters');
  var dept = checkDept_(u.role, u.department);
  var exists = table_('Users').rows.some(function (r) { return String(r.email).toLowerCase() === email; });
  if (exists) throw new Error('That email already has an account');
  var salt = Utilities.getUuid().slice(0, 8);
  var row = { user_id: nextId_('Users', 'user_id', 'USR-'), name: u.name, email: email, role: u.role,
              department: dept, salt: salt, password_hash: hash_(salt, u.password), active: 'Yes' };
  append_('Users', row);
  return { user_id: row.user_id };
}

function updateUser_(req, user) {
  requireRole_(user, ['Admin']);
  var t = table_('Users').rows.filter(function (r) { return r.user_id === req.user_id; })[0];
  if (!t) throw new Error('User not found');
  var c = req.changes || {}, ch = {};
  var role = c.role || t.role;
  if (ROLES.indexOf(role) === -1) throw new Error('Invalid role');
  if (t.user_id === user.user_id && (role !== 'Admin' || c.active === 'No'))
    throw new Error('You cannot demote or deactivate your own account');
  if (c.name) ch.name = c.name;
  ch.role = role;
  ch.department = checkDept_(role, c.department !== undefined ? c.department : t.department);
  if (c.active) ch.active = c.active === 'No' ? 'No' : 'Yes';
  if (c.newPassword) {
    if (String(c.newPassword).length < 8) throw new Error('Password must be at least 8 characters');
    ch.salt = Utilities.getUuid().slice(0, 8);
    ch.password_hash = hash_(ch.salt, c.newPassword);
  }
  updateRow_('Users', t._row, ch);
  return true;
}

// ---------- Admin utilities (run from the Apps Script editor, not via the web) ----------
/** Edit the values, then Run > setPassword to reset or create a login hash. */
function setPassword() {
  var email = 'admin@college.local', newPw = 'ChangeMe@2026';
  var u = table_('Users').rows.filter(function (r) { return String(r.email).toLowerCase() === email; })[0];
  if (!u) throw new Error('No user with that email');
  var salt = Utilities.getUuid().slice(0, 8);
  updateRow_('Users', u._row, { salt: salt, password_hash: hash_(salt, newPw) });
}
