/* Wearline – client-side "backend".
 * Port of the original Express server (server.js), runtime logic (lib.js), demo seed (seed.js)
 * and persistence (store.js). Data lives in localStorage per visitor/browser.
 * Exposes window.WearlineBackend with request(method, path, body) that mirrors the old REST API.
 */
(function (root) {
  'use strict';

  // ======================================================================= lib.js
  const H = 3600 * 1000;
  const URGENT_HOURS = 48;
  const EARLY_REPLACE_RATIO = 0.9; // planned replacement before 90% of interval counts as premature

  function isRunning(m) {
    const last = m.runPeriods[m.runPeriods.length - 1];
    return !!last && !last.end;
  }
  // Production hours of machine m within [from, to] (ms timestamps)
  function runningHours(m, from, to) {
    let ms = 0;
    for (const p of m.runPeriods) {
      const s = Math.max(Date.parse(p.start), from);
      const e = Math.min(p.end ? Date.parse(p.end) : to, to);
      if (e > s) ms += e - s;
    }
    return ms / H;
  }
  function startOfWeek(d) { // Monday 00:00 local
    const x = new Date(d); x.setHours(0, 0, 0, 0);
    const day = (x.getDay() + 6) % 7; x.setDate(x.getDate() - day); return x;
  }
  function endOfWeek(d) { const s = startOfWeek(d); s.setDate(s.getDate() + 7); return new Date(s.getTime() - 1); }
  // Calendar ms it takes to accumulate `hours` of runtime given planned hours/day
  function calendarMsFor(hours, hoursPerDay) { return (hours / (hoursPerDay || 24)) * 24 * H; }

  function computePart(part, m, now = Date.now()) {
    const used = runningHours(m, Date.parse(part.lastResetAt), now);
    const remaining = part.intervalHours - used;
    const running = isRunning(m);
    const dueMs = now + calendarMsFor(Math.max(remaining, 0), m.hoursPerDay);
    const weekEnd = endOfWeek(now).getTime();
    let status = 'ok';
    if (remaining <= 0) status = 'overdue';
    else if (remaining < URGENT_HOURS) status = 'urgent';
    else if (dueMs <= weekEnd) status = 'week';
    return {
      ...part,
      machineName: m.name,
      usedHours: +used.toFixed(4),
      remainingHours: +remaining.toFixed(2),
      percentUsed: Math.min(100, Math.max(0, (used / part.intervalHours) * 100)),
      estimatedDue: new Date(dueMs).toISOString(),
      paused: !running,
      status,
      urgent: remaining < URGENT_HOURS,
      dueThisWeek: dueMs <= weekEnd,
    };
  }
  function computeMachine(m, parts, now = Date.now()) {
    const mp = parts.filter(p => p.machineId === m.id).map(p => computePart(p, m, now));
    const last = m.runPeriods[m.runPeriods.length - 1];
    return {
      ...m,
      running: isRunning(m),
      statusSince: last ? (last.end || last.start) : m.createdAt,
      totalRunHours: +runningHours(m, 0, now).toFixed(1),
      parts: mp,
      counts: { urgent: mp.filter(p => p.urgent).length, week: mp.filter(p => p.dueThisWeek).length },
    };
  }
  function buildAlerts(machines, now = Date.now()) {
    const all = machines.flatMap(m => m.parts);
    const sortRem = (a, b) => a.remainingHours - b.remainingHours;
    return {
      urgent: all.filter(p => p.urgent).sort(sortRem),
      week: all.filter(p => p.dueThisWeek).sort(sortRem),
      weekStart: startOfWeek(now).toISOString(),
      weekEnd: endOfWeek(now).toISOString(),
      urgentThresholdHours: URGENT_HOURS,
    };
  }
  // Projected events (first due + repeats) within [from, to]
  function buildSchedule(machines, from, to) {
    const events = [];
    for (const m of machines) for (const p of m.parts) {
      let due = Date.parse(p.estimatedDue);
      const step = calendarMsFor(p.intervalHours, m.hoursPerDay);
      let n = 0;
      while (due <= to && n < 60) {
        if (due >= from) events.push({
          date: new Date(due).toISOString(), partId: p.id, partName: p.name, machineId: m.id,
          machineName: m.name, action: p.action, status: n === 0 ? p.status : 'planned',
          projectedRepeat: n > 0, paused: p.paused,
        });
        due += step; n++;
        if (step <= 0) break;
      }
    }
    return events.sort((a, b) => a.date.localeCompare(b.date));
  }

  // ======================================================================= store.js (localStorage)
  const KEY = 'wearline.db.v1';
  const memory = {}; // fallback when localStorage is unavailable (private mode / node tests)
  const ls = (() => {
    try { const s = root.localStorage; const k = '__wl_test'; s.setItem(k, '1'); s.removeItem(k); return s; } catch { return null; }
  })();
  const getRaw = () => (ls ? ls.getItem(KEY) : memory[KEY] ?? null);
  const setRaw = (v) => { if (ls) ls.setItem(KEY, v); else memory[KEY] = v; };
  function empty() { return { machines: [], parts: [], logs: [] }; }
  function valid(d) { return d && Array.isArray(d.machines) && Array.isArray(d.parts) && Array.isArray(d.logs); }
  function load() { try { const d = JSON.parse(getRaw()); return valid(d) ? d : null; } catch { return null; } }
  function save(d) {
    try { setRaw(JSON.stringify(d)); }
    catch (e) { throw new Error('Could not save to browser storage (' + (e && e.name || 'error') + ')'); }
  }
  function id(p) {
    const b = new Uint8Array(5);
    if (root.crypto && root.crypto.getRandomValues) root.crypto.getRandomValues(b); else for (let i = 0; i < 5; i++) b[i] = Math.random() * 256 | 0;
    return p + '_' + Array.from(b, x => x.toString(16).padStart(2, '0')).join('');
  }

  // ======================================================================= seed.js
  // Walk back from `fromTs` until `hours` of runtime have accumulated; return timestamp
  function backFrom(m, hours, fromTs) {
    let need = hours * H;
    const ps = [...m.runPeriods].reverse();
    for (const p of ps) {
      const s = Date.parse(p.start);
      const e = Math.min(p.end ? Date.parse(p.end) : fromTs, fromTs);
      if (e <= s) continue;
      if (e - s >= need) return e - need;
      need -= e - s;
    }
    return Date.parse(m.runPeriods[0].start);
  }
  function seed() {
    const now = Date.now();
    const iso = (t) => new Date(t).toISOString();
    const day = 24 * H;
    const db = { machines: [], parts: [], logs: [] };

    // CNC Lathe 01: 24/7, running; one 10h stop 12 days ago
    const cnc = { id: id('m'), name: 'CNC Lathe 01', location: 'Hall A – Cell 3', hoursPerDay: 24, notes: 'DMG Mori CLX 450', createdAt: iso(now - 500 * day), runPeriods: [
      { start: iso(now - 500 * day), end: iso(now - 12 * day) },
      { start: iso(now - 12 * day + 10 * H), end: null },
    ] };
    // Injection Molding 02: two shifts 06–22, running now
    const im = { id: id('m'), name: 'Injection Molding 02', location: 'Hall B – Line 2', hoursPerDay: 16, notes: 'Engel victory 200, two-shift operation', createdAt: iso(now - 500 * day), runPeriods: [] };
    const today = new Date(now); today.setHours(6, 0, 0, 0);
    for (let d = 500; d >= 1; d--) {
      const s = today.getTime() - d * day;
      im.runPeriods.push({ start: iso(s), end: iso(s + 16 * H) });
    }
    im.runPeriods.push({ start: iso(Math.min(today.getTime(), now - H)), end: null });
    // Conveyor Line A: 24/7, currently STOPPED for changeover (3h ago)
    const conv = { id: id('m'), name: 'Conveyor Line A', location: 'Packaging', hoursPerDay: 20, notes: 'Belt conveyor, 42 m', createdAt: iso(now - 500 * day), runPeriods: [
      { start: iso(now - 500 * day), end: iso(now - 3 * H) },
    ] };
    db.machines.push(cnc, im, conv);

    const addPart = (m, name, action, intervalHours, usedHours, notes = '') => {
      const p = { id: id('p'), machineId: m.id, name, notes, action, intervalHours, lastResetAt: iso(backFrom(m, usedHours, now)), createdAt: m.createdAt, intervalHistory: [] };
      db.parts.push(p); return p;
    };
    const addLog = (m, p, type, lifetimeHours, note, prevInterval) => {
      const performed = Date.parse(p.lastResetAt);
      const prevReset = backFrom(m, lifetimeHours, performed);
      const life = runningHours(m, prevReset, performed);
      const interval = prevInterval || p.intervalHours;
      db.logs.push({ id: id('l'), partId: p.id, machineId: m.id, partName: p.name, machineName: m.name, type, performedAt: iso(performed),
        previousResetAt: iso(prevReset), lifetimeHours: +life.toFixed(2), intervalHours: interval,
        premature: life < interval && (type === 'failure' || life < interval * 0.9), note, createdAt: iso(performed) });
    };

    addPart(cnc, 'Spindle bearing', 'replace', 4000, 3975, 'SKF 7014 CD/P4A, matched pair');
    const chuck = addPart(cnc, 'Hydraulic chuck jaws', 'replace', 1500, 1440);
    addPart(cnc, 'Coolant filter', 'maintenance', 250, 205, 'Clean bag filter, check concentration 6–8 %');
    addPart(cnc, 'Way lube oil', 'maintenance', 500, 180);
    const belt = addPart(cnc, 'Drive belt', 'replace', 3000, 610, 'Gates 8MGT-1600');

    const heater = addPart(im, 'Heater bands (barrel)', 'replace', 2000, 1990, 'Zone 1–4');
    const ring = addPart(im, 'Check ring / non-return valve', 'replace', 3000, 2900);
    addPart(im, 'Hydraulic oil filter', 'maintenance', 1000, 950);
    addPart(im, 'Mold cooling lines', 'maintenance', 400, 120, 'Flush and descale');

    addPart(conv, 'Conveyor belt', 'replace', 6000, 5968, 'Paused while line is stopped');
    addPart(conv, 'Gearbox oil', 'maintenance', 2500, 2450);
    addPart(conv, 'Roller bearings (drive end)', 'replace', 4000, 1500);

    // History
    addLog(cnc, belt, 'failure', 1840, 'Belt snapped during roughing cycle – premature wear, misalignment suspected');
    addLog(im, heater, 'replace', 2010, 'Planned replacement, all zones');
    addLog(cnc, chuck, 'replace', 1520, 'Planned jaw replacement');
    addLog(im, ring, 'failure', 1150, 'Check ring cracked – abrasive glass-filled PA66, consider hardened ring');
    return db;
  }

  // ======================================================================= server.js (routes)
  class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
  const fail = (code, msg) => { throw new HttpError(code, msg); };
  const str = (v) => (typeof v === 'string' ? v.trim() : '');
  const ACTIONS = ['maintenance', 'replace'];
  const LOG_TYPES = ['maintenance', 'replace', 'failure'];
  const nowMs = () => Date.now();

  function partInput(b, partial) {
    const out = {};
    if (!partial || b.name !== undefined) { out.name = str(b.name); if (!out.name) fail(400, 'Part name is required'); }
    if (b.notes !== undefined) out.notes = str(b.notes);
    if (!partial || b.action !== undefined) { out.action = b.action || 'maintenance'; if (!ACTIONS.includes(out.action)) fail(400, 'action must be maintenance or replace'); }
    if (!partial || b.intervalHours !== undefined || b.intervalDays !== undefined) {
      out.intervalHours = Number(b.intervalHours);
      if (!(out.intervalHours > 0)) fail(400, 'intervalHours must be a positive number');
    }
    return out;
  }

  // First visit: seed demo data (like the server did when db.json was missing)
  function getDb() {
    let db = load();
    if (!db) { db = seed(); save(db); }
    return db;
  }

  const routes = [];
  const route = (method, pattern, fn) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:(\w+)/g, '([^/]+)') + '$'), fn });

  // ---- Read endpoints
  route('GET', '/overview', (db) => {
    const machines = db.machines.map(m => computeMachine(m, db.parts, nowMs()));
    const alerts = buildAlerts(machines, nowMs());
    const premature = db.logs.filter(l => l.premature).length;
    return { now: new Date().toISOString(), machines, alerts, counts: { urgent: alerts.urgent.length, week: alerts.week.length, premature, machines: machines.length, running: machines.filter(m => m.running).length, parts: db.parts.length } };
  });
  const computed = (db) => db.machines.map(m => computeMachine(m, db.parts, nowMs()));
  const findM = (db, id) => db.machines.find(m => m.id === id);
  const findP = (db, id) => db.parts.find(p => p.id === id);
  route('GET', '/alerts', (db) => buildAlerts(computed(db), nowMs()));
  route('GET', '/machines', (db) => computed(db));
  route('GET', '/machines/:id', (db, [mid]) => {
    const m = findM(db, mid); if (!m) fail(404, 'Machine not found');
    return { ...computeMachine(m, db.parts, nowMs()), logs: db.logs.filter(l => l.machineId === m.id).sort((a, b) => b.performedAt.localeCompare(a.performedAt)) };
  });
  route('GET', '/schedule', (db, _, __, q) => {
    const from = q.get('from') ? Date.parse(q.get('from')) : nowMs();
    const to = q.get('to') ? Date.parse(q.get('to')) : from + 30 * 24 * H;
    if (isNaN(from) || isNaN(to)) fail(400, 'Invalid from/to');
    return { from: new Date(from).toISOString(), to: new Date(to).toISOString(), events: buildSchedule(computed(db), from, to, nowMs()) };
  });
  route('GET', '/logs', (db) => [...db.logs].sort((a, b) => b.performedAt.localeCompare(a.performedAt)));
  route('GET', '/reports/premature', (db) => db.logs.filter(l => l.premature).sort((a, b) => b.performedAt.localeCompare(a.performedAt)).map(l => ({ ...l, shortfallHours: +(l.intervalHours - l.lifetimeHours).toFixed(2), lifetimePercent: +((l.lifetimeHours / l.intervalHours) * 100).toFixed(1) })));

  // ---- Machines
  route('POST', '/machines', (db, _, b) => {
    const name = str(b.name); if (!name) fail(400, 'Machine name is required');
    const hpd = b.hoursPerDay === undefined || b.hoursPerDay === '' ? 24 : Number(b.hoursPerDay);
    if (!(hpd > 0 && hpd <= 24)) fail(400, 'hoursPerDay must be between 0 and 24');
    const t = new Date().toISOString();
    const m = { id: id('m'), name, location: str(b.location), notes: str(b.notes), hoursPerDay: hpd, createdAt: t, runPeriods: b.startRunning === false ? [] : [{ start: t, end: null }] };
    db.machines.push(m); save(db); return [201, computeMachine(m, db.parts)];
  });
  route('PUT', '/machines/:id', (db, [mid], b) => {
    const m = findM(db, mid); if (!m) fail(404, 'Machine not found');
    if (b.name !== undefined) { const n = str(b.name); if (!n) fail(400, 'Machine name is required'); m.name = n; }
    if (b.location !== undefined) m.location = str(b.location);
    if (b.notes !== undefined) m.notes = str(b.notes);
    if (b.hoursPerDay !== undefined) { const h = Number(b.hoursPerDay); if (!(h > 0 && h <= 24)) fail(400, 'hoursPerDay must be between 0 and 24'); m.hoursPerDay = h; }
    save(db); return computeMachine(m, db.parts);
  });
  route('DELETE', '/machines/:id', (db, [mid]) => {
    const m = findM(db, mid); if (!m) fail(404, 'Machine not found');
    db.machines = db.machines.filter(x => x.id !== m.id);
    db.parts = db.parts.filter(p => p.machineId !== m.id);
    save(db); return { ok: true }; // logs kept for historical reporting
  });
  route('POST', '/machines/:id/start', (db, [mid]) => {
    const m = findM(db, mid); if (!m) fail(404, 'Machine not found');
    if (isRunning(m)) fail(409, 'Machine is already running');
    m.runPeriods.push({ start: new Date().toISOString(), end: null }); save(db); return computeMachine(m, db.parts);
  });
  route('POST', '/machines/:id/stop', (db, [mid]) => {
    const m = findM(db, mid); if (!m) fail(404, 'Machine not found');
    if (!isRunning(m)) fail(409, 'Machine is already stopped');
    m.runPeriods[m.runPeriods.length - 1].end = new Date().toISOString(); save(db); return computeMachine(m, db.parts);
  });

  // ---- Parts
  route('POST', '/machines/:id/parts', (db, [mid], b) => {
    const m = findM(db, mid); if (!m) fail(404, 'Machine not found');
    const inp = partInput(b, false);
    const t = new Date().toISOString();
    const p = { id: id('p'), machineId: m.id, notes: '', ...inp, lastResetAt: b.lastResetAt && !isNaN(Date.parse(b.lastResetAt)) ? new Date(b.lastResetAt).toISOString() : t, createdAt: t, intervalHistory: [] };
    db.parts.push(p); save(db); return [201, computePart(p, m)];
  });
  route('PUT', '/parts/:id', (db, [pid], b) => {
    const p = findP(db, pid); if (!p) fail(404, 'Part not found');
    const inp = partInput(b, true);
    if (inp.intervalHours !== undefined && inp.intervalHours !== p.intervalHours) p.intervalHistory.push({ at: new Date().toISOString(), from: p.intervalHours, to: inp.intervalHours });
    Object.assign(p, inp); save(db); return computePart(p, findM(db, p.machineId));
  });
  route('DELETE', '/parts/:id', (db, [pid]) => {
    const p = findP(db, pid); if (!p) fail(404, 'Part not found');
    db.parts = db.parts.filter(x => x.id !== p.id); save(db); return { ok: true };
  });
  route('POST', '/parts/:id/log', (db, [pid], b) => {
    const p = findP(db, pid); if (!p) fail(404, 'Part not found');
    const m = findM(db, p.machineId);
    const type = b.type || p.action;
    if (!LOG_TYPES.includes(type)) fail(400, 'type must be maintenance, replace or failure');
    const at = b.performedAt ? Date.parse(b.performedAt) : nowMs();
    if (isNaN(at)) fail(400, 'Invalid performedAt');
    if (at > nowMs() + 60 * 1000) fail(400, 'performedAt cannot be in the future');
    const prev = Date.parse(p.lastResetAt);
    if (at < prev) fail(400, 'performedAt is before the last logged service of this part (' + p.lastResetAt + ')');
    const life = runningHours(m, prev, at);
    const premature = life < p.intervalHours && (type === 'failure' || life < p.intervalHours * EARLY_REPLACE_RATIO);
    const log = { id: id('l'), partId: p.id, machineId: m.id, partName: p.name, machineName: m.name, type, performedAt: new Date(at).toISOString(), previousResetAt: p.lastResetAt, lifetimeHours: +life.toFixed(2), intervalHours: p.intervalHours, premature, note: str(b.note), createdAt: new Date().toISOString() };
    db.logs.push(log);
    p.lastResetAt = log.performedAt; // countdown restarts from the logged time
    save(db);
    return [201, { log, part: computePart(p, m) }];
  });

  // ---- Data management (replaces POST /api/demo/reset + NO_SEED)
  route('POST', '/demo/reset', () => { save(seed()); return { ok: true }; });
  route('POST', '/demo/empty', () => { save(empty()); return { ok: true }; });
  route('GET', '/export', (db) => ({ app: 'wearline', version: 1, exportedAt: new Date().toISOString(), ...db }));
  route('POST', '/import', (_, __, b) => {
    const d = b && b.data ? b.data : b;
    if (!valid(d)) fail(400, 'Invalid backup file: expected machines, parts and logs arrays');
    if (!d.machines.every(m => m && m.id && Array.isArray(m.runPeriods))) fail(400, 'Invalid backup file: malformed machine entries');
    save({ machines: d.machines, parts: d.parts, logs: d.logs });
    return { ok: true, machines: d.machines.length, parts: d.parts.length, logs: d.logs.length };
  });

  // Synchronous core; returns { status, data } like an HTTP response. Data is JSON-cloned so callers
  // can never mutate stored state by accident (same semantics as a network round-trip).
  function handle(method, path, body) {
    const [p, qs = ''] = String(path).split('?');
    const q = new URLSearchParams(qs);
    for (const r of routes) {
      if (r.method !== method) continue;
      const mm = p.match(r.re); if (!mm) continue;
      try {
        const db = getDb(); // re-read every request so multiple tabs stay in sync
        let out = r.fn(db, mm.slice(1).map(decodeURIComponent), body || {}, q);
        let status = 200;
        if (Array.isArray(out) && out.length === 2 && typeof out[0] === 'number') [status, out] = out;
        return { status, data: JSON.parse(JSON.stringify(out)) };
      } catch (e) {
        if (e instanceof HttpError) return { status: e.status, data: { error: e.message } };
        return { status: 500, data: { error: e.message || String(e) } };
      }
    }
    return { status: 404, data: { error: 'Not found' } };
  }
  async function request(method, path, body) { return handle(method, path, body && JSON.parse(JSON.stringify(body))); }

  root.WearlineBackend = { request, handle, seed, empty, STORAGE_KEY: KEY,
    lib: { H, URGENT_HOURS, EARLY_REPLACE_RATIO, isRunning, runningHours, computePart, computeMachine, buildAlerts, buildSchedule, startOfWeek, endOfWeek } };
})(typeof window !== 'undefined' ? window : globalThis);
