/* Wearline – frontend (vanilla JS SPA, static / GitHub Pages build) */
const $ = (s, r = document) => r.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const state = { ov: null, calMonth: null };

// Static build: the REST API is emulated in the browser (js/backend.js, data in localStorage)
async function api(path, opts = {}) {
  const res = await WearlineBackend.request(opts.method || 'GET', path, opts.body);
  if (res.status >= 400) throw new Error(res.data.error || 'Request failed (' + res.status + ')');
  return res.data;
}
function toast(msg, kind = '') { const t = document.createElement('div'); t.className = 'toast ' + kind; t.textContent = msg; $('#toast').appendChild(t); setTimeout(() => t.remove(), 4200); }

// ---------- formatting
const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short' });
const fmtDateTime = (iso) => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
function fmtHours(h) {
  const neg = h < 0; h = Math.abs(h);
  const s = h >= 100 ? Math.round(h).toLocaleString('en-US') + ' h' : h >= 1 ? h.toFixed(1) + ' h' : Math.round(h * 60) + ' min';
  return neg ? s + ' overdue' : s;
}
const hrsClass = (p) => p.remainingHours < 48 ? 'red' : p.dueThisWeek ? 'amber' : 'green';
const barColor = (p) => p.remainingHours < 48 ? 'var(--red)' : p.dueThisWeek ? 'var(--amber)' : 'var(--green)';
const actionTag = (a) => `<span class="tag ${a}">${a === 'replace' ? 'Replace' : a === 'failure' ? 'Breakdown' : 'Maintenance'}</span>`;
function localInput(d = new Date()) { const z = new Date(d.getTime() - d.getTimezoneOffset() * 60000); return z.toISOString().slice(0, 16); }

// ---------- data
async function refresh() {
  state.ov = await api('/overview');
  const c = state.ov.counts;
  $('#hdrUrgent').textContent = c.urgent; $('#hdrWeek').textContent = c.week; $('#hdrPremature').textContent = c.premature;
  $('#navPremature').textContent = c.premature || '';
  $('.pill-red').classList.toggle('hot', c.urgent > 0);
  document.title = (c.urgent ? `(${c.urgent}) ` : '') + 'Wearline – Preventive Maintenance';
}

// ---------- router
const routes = { dashboard: viewDashboard, machines: viewMachines, machine: viewMachine, schedule: viewSchedule, premature: viewPremature, history: viewHistory };
async function render() {
  const [, name = 'dashboard', arg] = location.hash.split('/');
  document.querySelectorAll('nav a').forEach(a => a.classList.toggle('active', a.dataset.nav === (name === 'machine' ? 'machines' : name)));
  $('.sidebar').classList.remove('open');
  try { await refresh(); await (routes[name] || viewDashboard)(arg); } catch (e) { $('#view').innerHTML = `<div class="card empty">Error: ${esc(e.message)}</div>`; }
}
const setTitle = (t) => { $('#pageTitle').textContent = t; };

// ---------- components
function alertItem(p) {
  return `<a class="aitem" href="#/machine/${p.machineId}">
    <div><div class="main-t">${esc(p.name)}</div><div class="meta">${esc(p.machineName)} · ${actionTag(p.action)} ${p.paused ? '<span class="tag paused">Paused</span>' : ''}</div></div>
    <div class="right"><div class="hrs ${hrsClass(p)}">${p.remainingHours <= 0 ? '<span class="tag overdue">Overdue</span> ' + fmtHours(-p.remainingHours).replace(' overdue', '') : fmtHours(p.remainingHours) + ' left'}</div>
    <div class="meta">${p.paused ? 'Machine stopped – clock paused' : 'Est. ' + fmtDateTime(p.estimatedDue)}</div></div></a>`;
}
function machineCard(m) {
  return `<div class="card mcard">
    <div class="mhead"><div><a class="mname" href="#/machine/${m.id}">${esc(m.name)}</a><div class="mloc">${esc(m.location || '—')} · ${m.hoursPerDay} h/day planned</div></div>
      <span class="status ${m.running ? 'run' : 'stop'}"><span class="d"></span>${m.running ? 'RUNNING' : 'STOPPED'}</span></div>
    <div class="mstats"><div><b>${m.parts.length}</b>Parts</div><div><b style="color:${m.counts.urgent ? '#f87171' : ''}">${m.counts.urgent}</b>Urgent</div><div><b style="color:${m.counts.week ? '#fbbf24' : ''}">${m.counts.week}</b>This week</div><div><b>${Math.round(m.totalRunHours).toLocaleString('en-US')}</b>Run hours</div></div>
    <div style="display:flex;gap:8px">
      ${m.running ? `<button class="btn red sm" onclick="toggleRun('${m.id}',false)">■ Stop production</button>` : `<button class="btn green sm" onclick="toggleRun('${m.id}',true)">▶ Start production</button>`}
      <a class="btn sm ghost" href="#/machine/${m.id}" style="margin-left:auto">Open →</a></div></div>`;
}

// ---------- views
async function viewDashboard() {
  setTitle('Dashboard');
  const { alerts, counts, machines } = state.ov;
  const ws = new Date(alerts.weekStart), we = new Date(alerts.weekEnd);
  $('#view').innerHTML = `
  <div class="grid kpis">
    <div class="card kpi red"><div class="label">Urgent (&lt; 48 h)</div><div class="value">${counts.urgent}</div><div class="small">parts need action within 48 production hours</div></div>
    <div class="card kpi amber"><div class="label">Due this week</div><div class="value">${counts.week}</div><div class="small">${fmtDate(ws)} – ${fmtDate(we)}</div></div>
    <div class="card kpi"><div class="label">Machines running</div><div class="value">${counts.running}<span class="small" style="font-size:16px"> / ${counts.machines}</span></div><div class="small">${counts.parts} tracked parts</div></div>
    <div class="card kpi violet"><div class="label">Premature failures</div><div class="value">${counts.premature}</div><div class="small"><a href="#/premature">View report →</a></div></div>
  </div>
  <div class="grid two">
    <div class="card alert-urgent"><h2>🚨 Urgent alert <span class="sub">remaining &lt; ${alerts.urgentThresholdHours} h of production time</span></h2>
      <div class="alist">${alerts.urgent.map(alertItem).join('') || '<div class="empty">No urgent items 🎉</div>'}</div></div>
    <div class="card alert-week"><h2>📅 Weekly alert <span class="sub">due ${fmtDate(ws)} – ${fmtDate(we)}</span></h2>
      <div class="alist">${alerts.week.map(alertItem).join('') || '<div class="empty">Nothing due this week</div>'}</div></div>
  </div>
  <div class="toolbar" style="margin-top:24px"><h2 style="margin:0;font-size:16px">Machines</h2><span class="spacer"></span><button class="btn primary" onclick="machineForm()">+ Add machine</button></div>
  <div class="grid mgrid">${machines.map(machineCard).join('') || '<div class="card empty">No machines yet.</div>'}</div>`;
}

async function viewMachines() {
  setTitle('Machines');
  const { machines } = state.ov;
  $('#view').innerHTML = `<div class="toolbar"><div class="small">${machines.length} machines in production</div><span class="spacer"></span><button class="btn primary" onclick="machineForm()">+ Add machine</button></div>
  <div class="grid mgrid">${machines.map(machineCard).join('') || '<div class="card empty">No machines yet. Click “Add machine” to get started.</div>'}</div>`;
}

async function viewMachine(id) {
  const m = await api('/machines/' + id);
  setTitle(m.name);
  const rows = m.parts.sort((a, b) => a.remainingHours - b.remainingHours).map(p => `<tr>
    <td><div style="font-weight:600">${esc(p.name)}</div>${p.notes ? `<div class="small">${esc(p.notes)}</div>` : ''}</td>
    <td>${actionTag(p.action)}</td>
    <td class="num nowrap">${p.intervalHours.toLocaleString('en-US')} h<div class="small">≈ ${(p.intervalHours / m.hoursPerDay).toFixed(1)} days</div></td>
    <td><div class="bar"><i style="width:${p.percentUsed}%;background:${barColor(p)}"></i></div><div class="small num">${Math.round(p.usedHours).toLocaleString('en-US')} h used · ${Math.round(p.percentUsed)}%</div></td>
    <td class="nowrap"><span class="hrs ${hrsClass(p)}">${fmtHours(p.remainingHours)}</span>${p.paused ? ' <span class="tag paused">Paused</span>' : ''}</td>
    <td class="nowrap">${fmtDateTime(p.estimatedDue)}<div class="small">last: ${fmtDateTime(p.lastResetAt)}</div></td>
    <td class="nowrap"><button class="btn sm primary" onclick="logForm('${p.id}')">Log service</button>
      <button class="btn sm" onclick="partForm('${m.id}','${p.id}')">Edit</button>
      <button class="btn sm ghost" title="Delete" onclick="delPart('${p.id}')">🗑</button></td></tr>`).join('');
  const logs = m.logs.slice(0, 12).map(l => `<tr><td class="nowrap">${fmtDateTime(l.performedAt)}</td><td>${esc(l.partName)}</td><td>${actionTag(l.type)} ${l.premature ? '<span class="tag premature">Premature</span>' : ''}</td>
    <td class="num">${Math.round(l.lifetimeHours).toLocaleString('en-US')} h / ${l.intervalHours.toLocaleString('en-US')} h</td><td class="small">${esc(l.note)}</td></tr>`).join('');
  const periods = m.runPeriods.slice(-5).reverse().map(p => `<tr><td>${fmtDateTime(p.start)}</td><td>${p.end ? fmtDateTime(p.end) : '<span class="hrs green">running…</span>'}</td><td class="num">${(((p.end ? Date.parse(p.end) : Date.now()) - Date.parse(p.start)) / 3.6e6).toFixed(1)} h</td></tr>`).join('');
  $('#view').innerHTML = `<a class="back" href="#/machines">← All machines</a>
  <div class="card"><div class="detail-head"><div><div class="mname">${esc(m.name)}</div><div class="mloc">${esc(m.location || '—')} · ${m.hoursPerDay} h/day planned ${m.notes ? '· ' + esc(m.notes) : ''}</div></div>
    <span class="status ${m.running ? 'run' : 'stop'}" style="margin-left:0"><span class="d"></span>${m.running ? 'RUNNING' : 'STOPPED'} since ${fmtDateTime(m.statusSince)}</span>
    <span class="spacer" style="flex:1"></span>
    ${m.running ? `<button class="btn red" onclick="toggleRun('${m.id}',false)">■ Stop production</button>` : `<button class="btn green" onclick="toggleRun('${m.id}',true)">▶ Start production</button>`}
    <button class="btn" onclick="machineForm('${m.id}')">Edit</button><button class="btn ghost" onclick="delMachine('${m.id}')">Delete</button></div>
    ${!m.running ? '<div class="callout warn" style="margin:14px 0 0">Production is stopped — runtime counters for all parts on this machine are paused.</div>' : ''}</div>
  <div class="card" style="margin-top:16px"><h2>Parts & wear status <span class="sub"></span><button class="btn primary sm" onclick="partForm('${m.id}')">+ Add part</button></h2>
    ${m.parts.length ? `<div style="overflow-x:auto"><table><thead><tr><th>Part</th><th>Action</th><th>Interval</th><th>Wear</th><th>Remaining</th><th>Est. due</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>` : '<div class="empty">No parts yet. Add the parts that typically wear out or break.</div>'}</div>
  <div class="grid two wide-left"><div class="card"><h2>Recent service log</h2>${logs ? `<table><thead><tr><th>Date</th><th>Part</th><th>Type</th><th>Life / interval</th><th>Note</th></tr></thead><tbody>${logs}</tbody></table>` : '<div class="empty">No services logged yet</div>'}</div>
    <div class="card"><h2>Production run periods <span class="sub">${Math.round(m.totalRunHours).toLocaleString('en-US')} h total</span></h2><table><thead><tr><th>Started</th><th>Stopped</th><th>Duration</th></tr></thead><tbody>${periods || '<tr><td colspan=3 class="small">Never started</td></tr>'}</tbody></table></div></div>`;
}

async function viewSchedule() {
  setTitle('Maintenance schedule');
  const now = new Date();
  if (!state.calMonth) state.calMonth = new Date(now.getFullYear(), now.getMonth(), 1);
  const first = state.calMonth;
  const gridStart = new Date(first); gridStart.setDate(1 - ((first.getDay() + 6) % 7));
  const gridEnd = new Date(gridStart); gridEnd.setDate(gridStart.getDate() + 42);
  const today0 = new Date(now); today0.setHours(0, 0, 0, 0);
  const { events } = await api(`/schedule?from=${encodeURIComponent(new Date(Math.max(today0, gridStart)).toISOString())}&to=${encodeURIComponent(gridEnd.toISOString())}`);
  const byDay = {};
  for (const e of events) { const d = new Date(e.date); const k = d.toDateString(); (byDay[k] ||= []).push(e); }
  // Overdue items are pinned to today
  let cells = '';
  for (let i = 0; i < 42; i++) {
    const d = new Date(gridStart); d.setDate(gridStart.getDate() + i);
    const evs = byDay[d.toDateString()] || [];
    const cls = ['day', d.getMonth() !== first.getMonth() ? 'other' : '', d.toDateString() === now.toDateString() ? 'today' : '', d < today0 ? 'past' : ''].join(' ');
    cells += `<div class="${cls}"><div class="dn">${d.getDate()}</div>${evs.slice(0, 4).map(e => `<a class="ev ${e.action} ${e.status} ${e.projectedRepeat ? 'repeat' : ''}" href="#/machine/${e.machineId}" title="${esc(e.machineName)} – ${esc(e.partName)} (${e.action})${e.projectedRepeat ? ' – projected next cycle' : ''}">${esc(e.partName)} <span style="opacity:.65">· ${esc(e.machineName)}</span></a>`).join('')}${evs.length > 4 ? `<div class="small">+${evs.length - 4} more</div>` : ''}</div>`;
  }
  const next30 = events.filter(e => Date.parse(e.date) <= Date.now() + 30 * 864e5 && !e.projectedRepeat);
  $('#view').innerHTML = `<div class="card"><div class="cal-head"><button class="btn sm" onclick="calMove(-1)">‹</button><h2>${first.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' })}</h2><button class="btn sm" onclick="calMove(1)">›</button><button class="btn sm ghost" onclick="calMove(0)">Today</button>
    <div class="legend"><span><i style="background:var(--blue)"></i>Replace</span><span><i style="background:var(--green)"></i>Maintenance</span><span><i style="background:var(--red)"></i>Urgent / overdue</span><span><i style="border:1px dashed #888"></i>Projected next cycle</span></div></div>
    <div class="cal">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="dow">${d}</div>`).join('')}${cells}</div></div>
  <div class="card" style="margin-top:16px"><h2>Next 30 days <span class="sub">${next30.length} scheduled actions</span></h2>
    <table><thead><tr><th>Estimated date</th><th>Machine</th><th>Part</th><th>Action</th><th>Status</th></tr></thead><tbody>${next30.map(e => `<tr><td class="nowrap">${fmtDateTime(e.date)}</td><td>${esc(e.machineName)}</td><td><a href="#/machine/${e.machineId}">${esc(e.partName)}</a></td><td>${actionTag(e.action)}</td><td>${e.status === 'overdue' ? '<span class="tag overdue">Overdue</span>' : e.status === 'urgent' ? '<span class="tag failure">Urgent</span>' : e.status === 'week' ? '<span class="tag" style="background:rgba(245,158,11,.18);color:#fcd34d">This week</span>' : '<span class="small">Planned</span>'} ${e.paused ? '<span class="tag paused">Paused</span>' : ''}</td></tr>`).join('') || '<tr><td colspan=5 class="small">Nothing scheduled</td></tr>'}</tbody></table>
    <div class="small" style="margin-top:10px">Dates are estimates: remaining production hours ÷ the machine's planned hours per day. Stopped machines are projected as if restarted now.</div></div>`;
}
function calMove(d) { const n = new Date(); state.calMonth = d === 0 ? new Date(n.getFullYear(), n.getMonth(), 1) : new Date(state.calMonth.getFullYear(), state.calMonth.getMonth() + d, 1); viewSchedule(); }

async function viewPremature() {
  setTitle('Premature failures report');
  const rows = await api('/reports/premature');
  const avg = rows.length ? rows.reduce((s, r) => s + r.lifetimePercent, 0) / rows.length : 0;
  $('#view').innerHTML = `<div class="grid kpis"><div class="card kpi violet"><div class="label">Premature events</div><div class="value">${rows.length}</div></div>
    <div class="card kpi"><div class="label">Avg. achieved life</div><div class="value">${rows.length ? avg.toFixed(0) + '%' : '—'}</div><div class="small">of the stored interval</div></div>
    <div class="card kpi"><div class="label">Lost hours</div><div class="value">${Math.round(rows.reduce((s, r) => s + r.shortfallHours, 0)).toLocaleString('en-US')} h</div><div class="small">expected minus actual life</div></div>
    <div class="card kpi"><div class="label">Machines affected</div><div class="value">${new Set(rows.map(r => r.machineId)).size}</div></div></div>
  <div class="card" style="margin-top:16px"><h2>⚠ Parts that failed before their interval elapsed</h2>
  ${rows.length ? `<div style="overflow-x:auto"><table><thead><tr><th>Date</th><th>Machine</th><th>Part</th><th>Type</th><th>Expected interval</th><th>Actual lifetime</th><th>Achieved</th><th>Shortfall</th><th>Note</th></tr></thead><tbody>
  ${rows.map(r => `<tr><td class="nowrap">${fmtDateTime(r.performedAt)}</td><td>${esc(r.machineName)}</td><td style="font-weight:600">${esc(r.partName)}</td><td>${actionTag(r.type)}</td>
    <td class="num">${r.intervalHours.toLocaleString('en-US')} h</td><td class="num">${Math.round(r.lifetimeHours).toLocaleString('en-US')} h</td>
    <td><div class="bar"><i style="width:${r.lifetimePercent}%;background:var(--violet)"></i></div><div class="small">${r.lifetimePercent}%</div></td>
    <td class="num hrs red">−${Math.round(r.shortfallHours).toLocaleString('en-US')} h</td><td class="small">${esc(r.note)}</td></tr>`).join('')}</tbody></table></div>` : '<div class="empty">No premature failures recorded.</div>'}
  <div class="small" style="margin-top:10px">A log entry is flagged as premature when the part's actual production lifetime is shorter than its stored interval and it was logged as a <b>breakdown</b>, or replaced/maintained before 90% of the interval was used.</div></div>`;
}

async function viewHistory() {
  setTitle('Service log');
  const logs = await api('/logs');
  $('#view').innerHTML = `<div class="card"><h2>All logged services <span class="sub">${logs.length} entries</span></h2>
  ${logs.length ? `<table><thead><tr><th>Performed</th><th>Machine</th><th>Part</th><th>Type</th><th>Lifetime / interval</th><th>Note</th></tr></thead><tbody>${logs.map(l => `<tr><td class="nowrap">${fmtDateTime(l.performedAt)}</td><td>${esc(l.machineName)}</td><td>${esc(l.partName)}</td><td>${actionTag(l.type)} ${l.premature ? '<span class="tag premature">Premature</span>' : ''}</td><td class="num">${Math.round(l.lifetimeHours).toLocaleString('en-US')} h / ${l.intervalHours.toLocaleString('en-US')} h</td><td class="small">${esc(l.note)}</td></tr>`).join('')}</tbody></table>` : '<div class="empty">No entries yet</div>'}</div>`;
}

// ---------- modals & actions
function openModal(html, onSubmit) {
  $('#modalBody').innerHTML = html; $('#modal').classList.add('open');
  const f = $('#modalBody form'); if (!f) return;
  setTimeout(() => f.querySelector('input,select,textarea')?.focus(), 30);
  f.onsubmit = async (e) => { e.preventDefault(); try { await onSubmit(Object.fromEntries(new FormData(f))); closeModal(); render(); } catch (err) { toast(err.message, 'err'); } };
}
function closeModal() { $('#modal').classList.remove('open'); }
$('#modal').addEventListener('click', e => { if (e.target.id === 'modal') closeModal(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape') closeModal(); });

function machineForm(id) {
  const m = id ? state.ov.machines.find(x => x.id === id) : { name: '', location: '', hoursPerDay: 16, notes: '' };
  openModal(`<h3>${id ? 'Edit machine' : 'Add machine'}</h3><div class="small">Machines are the production assets whose parts you track.</div><form>
    <div class="field"><label>Machine name *</label><input name="name" required value="${esc(m.name)}" placeholder="e.g. CNC Mill 03"></div>
    <div class="row2"><div class="field"><label>Location</label><input name="location" value="${esc(m.location)}" placeholder="Hall A – Cell 1"></div>
    <div class="field"><label>Planned production hours / day</label><input name="hoursPerDay" type="number" min="1" max="24" step="0.5" value="${m.hoursPerDay}"></div></div>
    <div class="field"><label>Notes</label><input name="notes" value="${esc(m.notes)}"></div>
    ${id ? '' : '<div class="field"><label><input type="checkbox" name="startRunning" checked style="width:auto"> Start production now</label></div>'}
    <div class="actions"><button type="button" class="btn ghost" onclick="closeModal()">Cancel</button><button class="btn primary">${id ? 'Save' : 'Add machine'}</button></div></form>`,
    async (d) => {
      d.hoursPerDay = Number(d.hoursPerDay);
      if (id) await api('/machines/' + id, { method: 'PUT', body: d });
      else { d.startRunning = !!d.startRunning; const nm = await api('/machines', { method: 'POST', body: d }); toast('Machine added'); location.hash = '#/machine/' + nm.id; return; }
      toast('Machine saved');
    });
}
async function partForm(machineId, partId) {
  const m = state.ov.machines.find(x => x.id === machineId);
  const p = partId ? m.parts.find(x => x.id === partId) : { name: '', notes: '', action: 'replace', intervalHours: 500 };
  openModal(`<h3>${partId ? 'Edit part' : 'Add part'} <span class="small">· ${esc(m.name)}</span></h3><div class="small">Interval is counted in production runtime – the clock pauses while the machine is stopped.</div><form>
    <div class="field"><label>Part name *</label><input name="name" required value="${esc(p.name)}" placeholder="e.g. Spindle bearing"></div>
    <div class="field"><label>Action when due</label><div class="seg"><label><input type="radio" name="action" value="replace" ${p.action === 'replace' ? 'checked' : ''}><span>Replace</span></label><label><input type="radio" name="action" value="maintenance" ${p.action === 'maintenance' ? 'checked' : ''}><span>Maintenance</span></label></div></div>
    <div class="row2"><div class="field"><label>Interval *</label><input name="interval" id="ivl" type="number" min="0.1" step="any" required value="${p.intervalHours}"></div>
    <div class="field"><label>Unit</label><select name="unit" id="unit"><option value="h">Production hours</option><option value="d">Production days (× ${m.hoursPerDay} h)</option></select></div></div>
    <div class="small" id="ivlHint"></div>
    ${partId ? '' : `<div class="field"><label>Last replaced / serviced (counter starts here)</label><input type="datetime-local" name="lastResetAt" value="${localInput()}"></div>`}
    <div class="field"><label>Notes (optional)</label><textarea name="notes" rows="2" placeholder="Part number, supplier, procedure…">${esc(p.notes)}</textarea></div>
    ${partId && p.intervalHistory?.length ? `<div class="small">Interval history: ${p.intervalHistory.map(h => `${h.from} → ${h.to} h (${fmtDate(h.at)})`).join(', ')}</div>` : ''}
    <div class="actions"><button type="button" class="btn ghost" onclick="closeModal()">Cancel</button><button class="btn primary">${partId ? 'Save changes' : 'Add part'}</button></div></form>`,
    async (d) => {
      const hours = d.unit === 'd' ? Number(d.interval) * m.hoursPerDay : Number(d.interval);
      const body = { name: d.name, notes: d.notes, action: d.action, intervalHours: hours };
      if (d.lastResetAt) body.lastResetAt = new Date(d.lastResetAt).toISOString();
      if (partId) await api('/parts/' + partId, { method: 'PUT', body }); else await api(`/machines/${machineId}/parts`, { method: 'POST', body });
      toast(partId ? 'Part updated' : 'Part added');
    });
  const hint = () => { const v = Number($('#ivl').value) || 0; const h = $('#unit').value === 'd' ? v * m.hoursPerDay : v; $('#ivlHint').textContent = `= ${h.toLocaleString('en-US')} production hours ≈ ${(h / m.hoursPerDay).toFixed(1)} calendar days at ${m.hoursPerDay} h/day`; };
  $('#ivl').oninput = hint; $('#unit').onchange = hint; hint();
}
function logForm(partId) {
  const p = state.ov.machines.flatMap(m => m.parts).find(x => x.id === partId);
  openModal(`<h3>Log service</h3><div class="small">${esc(p.machineName)} · <b>${esc(p.name)}</b> · ${Math.round(p.usedHours)} of ${p.intervalHours} h used</div><form>
    <div class="field"><label>What happened?</label><div class="seg">
      <label><input type="radio" name="type" value="replace" ${p.action === 'replace' ? 'checked' : ''}><span>Replaced</span></label>
      <label><input type="radio" name="type" value="maintenance" ${p.action === 'maintenance' ? 'checked' : ''}><span>Maintained</span></label>
      <label><input type="radio" name="type" value="failure"><span>⚠ Breakdown</span></label></div></div>
    <div class="field"><label>Date & time performed *</label><input type="datetime-local" name="performedAt" required value="${localInput()}" max="${localInput()}"></div>
    <div class="field"><label>Note</label><textarea name="note" rows="2" placeholder="Technician, cause, spare part used…"></textarea></div>
    ${p.usedHours < p.intervalHours ? `<div class="callout warn">This part has only reached ${Math.round(p.percentUsed)}% of its interval. Logging a breakdown now will be flagged in the Premature failures report.</div>` : ''}
    <div class="actions"><button type="button" class="btn ghost" onclick="closeModal()">Cancel</button><button class="btn primary">Save & reset countdown</button></div></form>`,
    async (d) => {
      const r = await api(`/parts/${partId}/log`, { method: 'POST', body: { type: d.type, performedAt: new Date(d.performedAt).toISOString(), note: d.note } });
      if (r.log.premature) toast(`⚠ Premature: ${p.name} lasted ${Math.round(r.log.lifetimeHours)} h of ${r.log.intervalHours} h`, 'warn'); else toast('Service logged – countdown reset');
    });
}
async function toggleRun(id, start) { try { await api(`/machines/${id}/${start ? 'start' : 'stop'}`, { method: 'POST' }); toast(start ? 'Production started' : 'Production stopped – part clocks paused'); render(); } catch (e) { toast(e.message, 'err'); } }
async function delMachine(id) { if (!confirm('Delete this machine and all its parts? Service history is kept.')) return; await api('/machines/' + id, { method: 'DELETE' }); toast('Machine deleted'); location.hash = '#/machines'; }
async function delPart(id) { if (!confirm('Delete this part?')) return; await api('/parts/' + id, { method: 'DELETE' }); toast('Part deleted'); render(); }

// ---------- browser data management (static build only)
async function resetDemo() {
  if (!confirm('Replace all data in this browser with fresh demo data?')) return;
  await api('/demo/reset', { method: 'POST' }); state.calMonth = null; toast('Demo data restored');
  if (location.hash !== '#/dashboard') location.hash = '#/dashboard'; else render();
}
async function startEmpty() {
  if (!confirm('Delete all machines, parts and service history in this browser and start empty?')) return;
  await api('/demo/empty', { method: 'POST' }); state.calMonth = null; toast('Started with an empty workspace');
  if (location.hash !== '#/dashboard') location.hash = '#/dashboard'; else render();
}
async function exportData() {
  const data = await api('/export');
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
  a.download = 'wearline-backup-' + localInput().slice(0, 10) + '.json';
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast('Backup exported');
}
function importData() { $('#importFile').value = ''; $('#importFile').click(); }
$('#importFile').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    let data; try { data = JSON.parse(await f.text()); } catch { throw new Error('File is not valid JSON'); }
    if (!confirm('Replace all data in this browser with the contents of “' + f.name + '”?')) return;
    const r = await api('/import', { method: 'POST', body: data });
    state.calMonth = null; toast(`Imported ${r.machines} machines, ${r.parts} parts, ${r.logs} log entries`);
    if (location.hash !== '#/dashboard') location.hash = '#/dashboard'; else render();
  } catch (err) { toast(err.message, 'err'); }
};
window.addEventListener('storage', (e) => { if (e.key === WearlineBackend.STORAGE_KEY && !$('#modal').classList.contains('open')) render(); });

$('#menuBtn').onclick = () => $('.sidebar').classList.toggle('open');
const tick = () => { $('#clock').textContent = new Date().toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
tick(); setInterval(tick, 1000);
setInterval(() => { if (!$('#modal').classList.contains('open')) render(); }, 60000);
window.addEventListener('hashchange', render);
render();
