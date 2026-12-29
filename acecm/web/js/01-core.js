/* Assetto Corsa EVO Content Manager - UI

   The UI was one 6,600-line app.js. It is now these ordered classic
   scripts, loaded by index.html in number order, sharing ONE global scope:

     00-i18n        t(), the Spanish dictionary, numbers and dates
     01-core        helpers, api(), toast, the live feed, job steps, strip
     02-drive       Drive, and Online > Join (the same page, two halves)
     03-shared      small shared painters + the attention banner
     04-servers     Online > My servers (and the server editor)
     04a-query      the filter language (pure)
     04b-library    list + detail template: filter, views, menus, marks
     05-cars        Cars
     06-tracks      Tracks
     07-backend     Settings > Lobby proxy
     08-settings    Settings > ACECM
     09-content     Workshop > Mods and sharing, drag-drop, the progress bar
     11-gamesettings Settings > Game (what it shows: 11b-gamecatalog)
     12-remote      fetching content from other people's servers
     14-logs        Settings > Log
     14c-convert    Workshop > Convert
     14d-evoview    Workshop > evoview, and Replays
     14e-maps       Workshop > Track editor
     15-nav         pages, sections, router, themes - and boot (keep LAST)

   ⚠ Not ES modules, on purpose: pages call each other by bare name and the
   router rebinds them (keepPlace), which module scope would break. A
   top-level `const`/`let` is visible to every later file, so names must stay
   unique across all of them - a duplicate is a load-time SyntaxError. */
const $ = (s, r) => (r || document).querySelector(s);
const el = (t, c, h) => { const e = document.createElement(t);
  if (c) e.className = c; if (h != null) e.innerHTML = h; return e; };
const esc = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* Admin token, for an ACECM being managed from another machine.
   Taken from ?token=... the first time (so a pasted link just works), then
   kept so later navigations do not ask again. Locally there is no token and
   none is needed - the server lets loopback straight through. */
const TOKEN_KEY = 'acecm_token';
function adminToken() {
  try {
    const q = new URLSearchParams(location.search).get('token');
    if (q) {
      localStorage.setItem(TOKEN_KEY, q);
      // keep it out of the address bar and out of the back/forward history
      history.replaceState(null, '', location.pathname);
      return q;
    }
    return localStorage.getItem(TOKEN_KEY) || '';
  } catch (e) { return ''; }
}
function askForToken() {
  const tok = prompt(t('This ACECM is managed remotely. Paste its admin token:'));
  if (!tok) return false;
  try { localStorage.setItem(TOKEN_KEY, tok.trim()); } catch (e) {}
  return true;
}
/* quiet: an error is the caller's to show (or to live without).
   keepalive: it gets there even if the window is closing. */
async function api(path, body, how) {
  const opt = body ? { method: 'POST', body: JSON.stringify(body) } : {};
  if (how && how.keepalive) opt.keepalive = true;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 12000);
  const tok = adminToken();
  const headers = tok ? { 'X-ACECM-Token': tok } : {};
  try {
    const r = await fetch('/api/' + path,
                          { ...opt, headers, signal: ctrl.signal });
    const j = await r.json().catch(() => ({ error: 'bad response' }));
    /* 401 means the token is missing or stale. Ask once and retry, rather
       than showing the same error on every panel of the page. */
    if (r.status === 401 && j && j.need_token) {
      if (askForToken()) return api(path, body, how);
      return j;
    }
    // confirm: the caller asks; measuring: not done yet, no error
    if (j && j.error && !j.confirm && !j.measuring && !(how && how.quiet)) toast(said(j.error) || j.error, true);
    return j;
  } catch (e) {
    const late = !!(e && e.name === 'AbortError');
    const msg = late ? t('{path} timed out', { path }) : String(e && e.message || e);
    return { error: msg, timeout: late };
  } finally {
    clearTimeout(timer);
  }
}
/* action: [label, fn], for what can be undone. */
let toastT;
function toast(msg, bad, action) {
  const box = $('#toast');
  if (!box) return;
  box.textContent = msg;
  box.classList.toggle('bad', !!bad);
  box.style.pointerEvents = action ? 'auto' : '';
  if (action) {
    const b = el('button', 'mini', esc(action[0]));
    b.style.marginLeft = '12px';
    b.onclick = () => { box.classList.remove('show'); box.style.pointerEvents = ''; action[1](); };
    box.append(b);
  }
  box.classList.add('show');
  clearTimeout(toastT);
  toastT = setTimeout(() => { box.classList.remove('show'); box.style.pointerEvents = ''; }, action ? 7000 : 3200);
}

/* ----------------------------------------------------------- live feed --
   ONE source of live state for the whole app: the Join/Start job and its
   steps, downloads/installs, compression, the lobby proxy and your servers.

   Pages used to poll a dozen endpoints on timers they each armed and
   disarmed themselves. A slow endpoint, or a timer that never re-armed, read
   as random flakiness - the dead Drive poll and the 12 s aborts were both
   that. Now the server pushes one snapshot over /api/events and every page
   subscribes to it.

   liveOn(fn)   - for app-wide listeners (activity strip, progress bar)
   livePage(fn) - for the current page; dropped automatically by go()
   liveKick()   - fetch a snapshot NOW (after starting something)

   If the stream dies, or never delivers (a proxy buffering it), the watchdog
   falls back to fetching snapshots, so nothing depends on SSE working. */
const live = { snap: null, subs: new Set(), es: null, lastAt: 0, skew: 0,
               started: false };
// keyed, because pages rebuild themselves: a second drivePage() must REPLACE
// its subscription, not add another one that also repaints the old nodes
const _pageSubs = new Map();
function liveOn(fn) {
  live.subs.add(fn);
  if (live.snap) { try { fn(live.snap); } catch (e) { console.warn('live', e); } }
  return () => live.subs.delete(fn);
}
function livePage(key, fn) {
  pageOff(key, null);
  const off = liveOn(fn);
  pageOff(key, off);
  return off;
}
/* What a page leaves outside itself (a listener on the window): off() takes it
   away when the page is left, or when the page is made again. */
function pageOff(key, off) {
  const old = _pageSubs.get(key);
  _pageSubs.delete(key);
  if (old) old();
  if (off) _pageSubs.set(key, off);
}
function livePageClear() {
  for (const off of _pageSubs.values()) { try { off(); } catch (e) {} }
  _pageSubs.clear();
}
// repaint from the last snapshot (elapsed times) without claiming the
// stream is alive - liveEmit's lastAt is what the watchdog trusts
function liveTick() {
  if (!live.snap) return;
  for (const f of [...live.subs]) {
    try { f(live.snap); } catch (e) { console.warn('live subscriber', e); }
  }
}
// the server's clock, so elapsed times do not depend on the PC agreeing
function liveNow() { return Date.now() / 1000 + live.skew; }
function liveEmit(s) {
  if (!s || !s.ok) return;
  live.snap = s;
  live.lastAt = Date.now();
  if (s.drive && s.drive.now) live.skew = s.drive.now - Date.now() / 1000;
  for (const f of [...live.subs]) {
    // ⚠ one broken subscriber must not starve the rest - and must be loud
    try { f(s); } catch (e) { console.warn('live subscriber', e); }
  }
}
async function liveKick() {
  try {
    const tok = adminToken();
    const r = await fetch('/api/events/snapshot?fresh=1',
                          { headers: tok ? { 'X-ACECM-Token': tok } : {} });
    liveEmit(await r.json());
  } catch (e) {}
}
/* Watch one background job to its end, from the live feed.
   pick(snap) -> that job's state object; running(state) -> still going?
   onDone(state) runs ONCE, only after the job was seen running, so a
   snapshot left over from the previous run cannot end this one early. */
function liveWatch(pick, running, onDone, onTick) {
  let seen = false, ended = false, off = null, first = null;
  off = liveOn(s => {
    if (ended) return;
    const st = pick(s) || {};
    if (running(st)) { seen = true; if (onTick) onTick(st); return; }
    // ⚠ a job quicker than one feed tick is never SEEN running - but its
    // finished state differs from the one we started with, so that counts
    const now = JSON.stringify(st);
    if (first === null) { first = now; if (!seen) return; }
    if (!seen && now === first) return;
    ended = true;
    setTimeout(() => off && off(), 0);
    onDone(st);
  });
  liveKick();
  return () => { ended = true; if (off) off(); };
}
/* ---- car pictures ------------------------------------------------------
   ⚠ The webview keeps an image for the whole page under the same URL, so a
   car the server REDREW (a picture pass, a garage paint change) kept its old
   picture until the app restarted. Every car picture URL carries the
   server's picture generation (picV), and pictures already on screen are
   pointed at the new one when it moves - at most every 10 s during a pass,
   so a list of 100 cars is not refetched once per car drawn. */
let picGen = 0, picAt = 0;
function picV() { return picGen ? '&v=' + picGen : ''; }
function refreshCarPics() {
  picAt = Date.now();
  document.querySelectorAll('img[src*="api/thumb/car"]').forEach(img => {
    const src = img.getAttribute('src') || '';
    if (/[?&](force|t)=/.test(src)) return;  // already a one-off URL
    img.addEventListener('load', () => { img.style.visibility = ''; }, { once: true });
    img.setAttribute('src', src.replace(/&v=\d+/, '') + picV());
  });
}
function watchPics(s) {
  const g = s && s.pic_gen;
  if (!g || g === picGen) return;
  const first = !picGen;
  picGen = g;
  if (first) return;
  const busy = s.thumbs && s.thumbs.state === 'running';
  if (!busy || Date.now() - picAt > 10000) refreshCarPics();
  else setTimeout(() => { if (Date.now() - picAt > 10000) refreshCarPics(); }, 11000);
}
function liveStart() {
  if (live.started) return;
  live.started = true;
  // EventSource cannot send headers. The server already accepts the token as
  // a cookie, which keeps it out of the stream's URL.
  const tok = adminToken();
  if (tok && /^[\w.~-]+$/.test(tok)) {
    try { document.cookie = 'acecm_token=' + tok + '; path=/; SameSite=Strict'; }
    catch (e) {}
  }
  if (typeof EventSource === 'function') {
    try {
      live.es = new EventSource('/api/events');
      live.es.onmessage = ev => {
        try { liveEmit(JSON.parse(ev.data)); } catch (e) {}
      };
    } catch (e) { live.es = null; }
  }
  // the server sends at least every 5 s; silence for 6 s means fall back
  setInterval(() => { if (Date.now() - live.lastAt > 6000) liveKick(); }, 3000);
  setInterval(liveTick, 1000);
  liveOn(paintActivity);
  liveOn(paintSideStat);
  liveOn(watchPics);
  fetch('/api/version').then(r => r.json())
    .then(v => { live.version = v && v.version; }).catch(() => {});
  // the check itself runs in the background on the app side; this only
  // reads its cached answer, so it never waits on the network
  const upd = () => fetch('/api/update/status').then(r => r.json())
    .then(u => {
      live.update = u && u.available ? u.latest : '';
      if (live.update) updatePopup(live.update);
    }).catch(() => {});
  setTimeout(upd, 30000);
  setInterval(upd, 5 * 60000);
  liveKick();
}

/* A floating card when a release is out: stays up for a few minutes unless
   dismissed. Dismissed = not shown again for that version; timed out = shown
   again next launch. The sidebar button stays either way. */
const UPD_SHOW_MS = 3 * 60000;
let _updShown = '';
function updatePopup(ver) {
  let gone = '';
  try { gone = localStorage.getItem('acecm.upd.dismissed') || ''; } catch (e) { /* no storage */ }
  if (ver === gone || ver === _updShown) return;
  _updShown = ver;
  const card = el('div', 'upd-pop');
  card.setAttribute('role', 'status');
  card.innerHTML = `<button class="upd-x" title="${esc(t('Dismiss'))}" aria-label="${esc(t('Dismiss'))}">×</button>
    <b>${esc(t('ACECM {v} is available', { v: ver }))}</b>
    <div class="tiny dim">${esc(t('You have {v}. Updating restarts ACECM.', { v: live.version || '' }))}</div>
    <div class="row"><button class="sm primary upd-go">${esc(t('Update'))}</button>
      <button class="sm upd-later">${esc(t('Later'))}</button></div>`;
  const close = (dismiss) => {
    if (dismiss) { try { localStorage.setItem('acecm.upd.dismissed', ver); } catch (e) { /* no storage */ } }
    clearTimeout(timer);
    card.remove();
  };
  const timer = setTimeout(() => close(false), UPD_SHOW_MS);
  card.querySelector('.upd-x').onclick = () => close(true);
  card.querySelector('.upd-later').onclick = () => close(true);
  card.querySelector('.upd-go').onclick = () => { close(false); installUpdate(ver); };
  document.body.append(card);
}

let _updBusy = false;
async function installUpdate(ver) {
  if (_updBusy) return;
  const busy = ((live.snap || {}).convert || {}).running ? '\n\n' + t('A conversion is running. Updating stops it, and the queue with it.') : '';
  if (!await ask(t('Download and install ACECM {v}? It is checked against the release signature first, then ACECM restarts.', { v: ver }) + busy, t('Update'))) return;
  _updBusy = true;
  toast(t('Downloading ACECM {v}…', { v: ver }));
  const r = await apiLong('update/apply', {});
  _updBusy = false;
  if (!r.ok) { toast(r.error || t('Update failed'), true); return; }
  toast(t('Installed - restarting'));
  await api('app/restart', {});
}

/* ---- the Join / Start job, described once for every page ------------- */
const JOB_TERMINAL = ['idle', 'launched', 'failed', 'cancelled'];
const JOB_STEP = {
  writing: 'Write the session',
  entering: 'Check the running game',
  launching_game: 'Launch the game',
  starting_backend: 'Start the lobby proxy',
  starting_server: 'Start your server',
  waiting_for_menu: 'Wait for the main menu',
  waiting_for_session: 'Wait for the session',
  selecting_car: 'Set your car',
  selecting_track: 'Set the track',
  setting_conditions: 'Set weather, time and mode',
  opening_sp: 'Open Single Player',
  starting_session: 'Start the session',
  joining: 'Join the server',
  capturing_list: 'Fetch the public server list',
  quitting_game: 'Close the game',
  leaving_session: 'Back to the garage',
};
// what usually comes next, so the list can show the road ahead dimmed
const JOB_PLAN = {
  sp: ['writing', 'launching_game', 'waiting_for_menu', 'starting_session'],
  local: ['starting_backend', 'starting_server', 'launching_game',
          'waiting_for_menu', 'selecting_car', 'joining'],
  server: ['launching_game', 'waiting_for_menu', 'selecting_car', 'joining'],
  capture: ['capturing_list'],
};
const JOB_KIND = { sp: 'Single player', local: 'Joining your server',
                   server: 'Joining', capture: 'Refreshing the server list' };
function jobBusy(d) { return !!d && !JOB_TERMINAL.includes(d.phase || 'idle'); }
function fmtSecs(s) {
  s = Math.max(0, Math.round(s));
  return s < 60 ? s + 's' : Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
}
// 45 s on one step is where "slow" turns into "probably stuck"
const JOB_SLOW = 45;

/* ---- sidebar status: the three things worth a glance, always visible --- */
function paintSideStat(s) {
  const box = $('#sidestat');
  if (!box) return;
  const d = s.drive || {}, px = s.proxy || {};
  const up = (s.servers || []).filter(v => v.running);
  const lines = [
    [px.up ? (px.ours === false ? 'bad' : 'ok') : 'bad',
     t(px.up ? (px.ours === false ? 'Lobby proxy is not ours' : 'Lobby proxy ready') : 'Lobby proxy down')],
    [jobBusy(d) ? 'busy' : (d.game_running ? 'ok' : ''),
     t(jobBusy(d) ? (JOB_STEP[d.phase] || 'Working') : (d.game_running ? 'Game running' : 'Game closed'))],
    [up.length ? 'ok' : '', up.length === 1 ? t('{name} live', { name: up[0].name || t('Server') })
                         : (up.length ? t('{n} servers live', { n: up.length }) : t('No server running'))],
  ];
  const key = JSON.stringify([lines, live.version, live.update, langNow()]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.innerHTML = lines.map(([c, text]) =>
    `<div class="ln"><i class="${c}"></i><span>${esc(text)}</span></div>`).join('')
    + (live.version ? `<div class="ver">v${esc(live.version)}</div>` : '')
    + (live.update ? `<button class="sm upd-btn" data-v="${esc(live.update)}">${esc(t('Update to {v}', { v: live.update }))}</button>` : '');
  const ub = box.querySelector('.upd-btn');
  if (ub) ub.onclick = () => installUpdate(ub.dataset.v);
}

/* ---- activity strip: what is happening, on every page ----------------- */
let _actFailSeen = 0;
const _liveCars = {}; // name -> is it finished
let _cvOpen = false; // was the convert queue at work a moment ago?
function paintActivity(s) {
  const box = $('#activity');
  if (!box) return;
  const chips = [];
  const d = s.drive || {};
  const steps = d.steps || [];
  const cur = steps[steps.length - 1];
  // a server job is shown on Online, a single-player one on Drive
  const jobPage = ['local', 'server', 'capture'].includes(d.kind) ? 'online' : 'drive';
  const onJob = _page === 'drive' || _page === 'online';
  if (jobBusy(d) && !onJob) {
    const secs = cur ? liveNow() - cur.at : 0;
    chips.push({ cls: secs > JOB_SLOW ? 'warn' : 'busy', go: jobPage,
      text: `${t(JOB_KIND[d.kind] || 'Working')}: ${t(JOB_STEP[d.phase] || 'Working')}, ${fmtSecs(secs)}` });
  } else if (d.phase === 'failed' && d.started > _actFailSeen
             && !onJob) {
    chips.push({ cls: 'bad', go: jobPage, dismiss: () => { _actFailSeen = d.started; },
      text: t('{what} failed: {why}', { what: t(JOB_KIND[d.kind] || 'Drive'), why: said(d.fault) || t('see Drive') }) });
  }
  // a conversion goes on whatever page is open: show it on the others
  const cv = s.convert || {};
  if (cv.running && _page !== 'convert') chips.push({ cls: 'busy', go: 'convert',
    text: cv.waiting ? t('Converting {name}, {n} waiting', { name: cv.name, n: cv.waiting }) : t('Converting {name}', { name: cv.name }) });
  if (_cvOpen && !cv.open && _page !== 'convert' && (cv.done || cv.failed)) {
    toast(cv.failed ? t('Convert queue finished: {n} ready, {bad} failed', { n: cv.done, bad: cv.failed })
      : t('Convert queue finished: {n} ready', { n: cv.done }), !!cv.failed);
  }
  _cvOpen = !!cv.open;
  const c = s.compress || {};
  if (c.active) chips.push({ cls: 'busy', go: 'settings',
    text: t(c.undo ? 'Uncompressing the mods folder…' : 'Compressing the mods folder…') });
  const mv = s.modshome || {};
  if (mv.active) chips.push({ cls: 'busy', go: 'settings', text: t('Moving the mods: {pct}%', { pct: mv.total ? Math.floor(mv.done / mv.total * 100) : 0 }) });
  // cars on their way into the running game (liveadd.rs)
  for (const c of s.live_cars || []) {
    const end = c.state !== 'run' && c.state !== 'wait';
    if (!end) chips.push({ cls: 'busy', go: 'cars', text: `${c.name} ${c.text}` });
    else if (_liveCars[c.name] === false) toast(`${c.name} ${c.text}`, c.state === 'failed');
    _liveCars[c.name] = end;
  }
  for (const [k, what, page] of [['thumbs', 'Rendering car pictures', 'cars'],
                                 ['covers', 'Decoding track covers', 'tracks']]) {
    const j = s[k] || {};
    if (j.state === 'running') chips.push({ cls: 'busy', go: page,
      text: `${t(what)} ${j.done || 0}/${j.total || '?'}` });
  }
  const px = s.proxy || {};
  if (d.game_running && px.up === false) {
    chips.push({ cls: 'bad', text: t('The lobby proxy is down, so the in-game server list will be empty'),
      action: [t('Start it'), 'backend/ensure'] });
  } else if (d.game_running && px.up && px.ours === false) {
    chips.push({ cls: 'warn', text: t('The lobby proxy is serving another ACECM\'s servers'),
      action: [t('Use mine'), 'backend/ensure'] });
  }
  // (running servers are shown in the sidebar status card, not here)
  for (const v of s.servers || []) {
    if (v.starting) chips.push({ cls: 'busy', go: 'servers',
      text: t('Starting {name}…', { name: v.name || t('Server') }) });
    else if (v.start_error) chips.push({ cls: 'bad', go: 'servers',
      text: t('{name} did not start: {why}', { name: v.name || t('Server'), why: v.start_error }) });
  }
  // ⚠ rebuilt only when the text changes - this runs every second
  const key = JSON.stringify(chips.map(c => [c.cls, c.text]));
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.innerHTML = '';
  box.hidden = !chips.length;
  for (const c of chips) {
    const b = el('div', 'act ' + c.cls);
    b.append(el('span', 'actdot'), el('span', 'acttext', esc(c.text)));
    if (c.go) { b.classList.add('link'); b.onclick = () => go(c.go); }
    if (c.action) {
      const a = el('button', 'mini', esc(c.action[0]));
      a.onclick = async ev => {
        ev.stopPropagation();
        a.disabled = true;
        const r = await api(c.action[1], {});
        toast(r.ok ? t('Lobby proxy started') : (r.error || t('Failed')), !r.ok);
        liveKick();
      };
      b.append(a);
    }
    if (c.dismiss) {
      const x = el('button', 'mini ghost', '×');
      x.title = t('Dismiss');
      x.onclick = ev => { ev.stopPropagation(); c.dismiss(); paintActivity(live.snap); };
      b.append(x);
    }
    box.append(b);
  }
}

/* ---- the Join / Start checklist ----------------------------------------
   The job used to show one line of text. When it stalled you saw "waiting for
   the menu" and nothing else - not how long, not what came before, not what
   was next. This lists every step it has been through with its time, the one
   it is on, and the ones still ahead, and turns red on the step that failed.
   opts: { onRetry, onStop }. Once it is over it can be closed: _jobClosed is
   the start of the one that was. */
let _jobClosed = 0;
function paintJobSteps(box, d, opts) {
  opts = opts || {};
  d = d || {};
  const steps = d.steps || [];
  // a finished job is kept on screen for 10 minutes, then the list goes away
  const last = steps[steps.length - 1];
  const stale = !jobBusy(d) && last && liveNow() - last.at > 600;
  if (!steps.length || stale || d.phase === 'idle' || (_jobClosed && _jobClosed === d.started && !jobBusy(d))) {
    if (box.dataset.key !== '') { box.dataset.key = ''; box.innerHTML = ''; }
    box.hidden = true;
    return;
  }
  box.hidden = false;
  const busy = jobBusy(d);
  const work = steps.filter(x => !JOB_TERMINAL.includes(x.phase));
  const endAt = busy ? liveNow()
    : (last && JOB_TERMINAL.includes(last.phase) ? last.at : liveNow());
  const rows = work.map((x, i) => {
    const next = work[i + 1];
    const until = next ? next.at : endAt;
    const isLast = i === work.length - 1;
    let state = 'done';
    if (isLast && busy) state = 'now';
    else if (isLast && d.phase === 'failed') state = 'bad';
    else if (isLast && d.phase === 'cancelled') state = 'stop';
    return { state, label: t(JOB_STEP[x.phase] || 'Working'), hint: x.hint || '',
             secs: until - x.at };
  });
  // the road ahead, dimmed - only while it is still moving
  const plan = JOB_PLAN[d.kind] || [];
  if (busy) {
    const seen = new Set(work.map(x => x.phase));
    const at = plan.indexOf(d.phase);
    const lastSeen = Math.max(-1, ...work.map(x => plan.indexOf(x.phase)));
    plan.slice(Math.max(at, lastSeen) + 1)
      .filter(p => !seen.has(p))
      .forEach(p => rows.push({ state: 'todo', label: t(JOB_STEP[p]),
                                hint: '', secs: null }));
  }
  const key = JSON.stringify([rows.map(r => [r.state, r.label, r.hint,
                               r.secs == null ? null : Math.round(r.secs)]),
                              d.phase, d.fault, d.hint, d.stopping, langNow()]);
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  box.innerHTML = '';
  const head = el('div', 'jobhead');
  head.append(el('b', null, esc(t(JOB_KIND[d.kind] || 'Drive'))));
  const tot = work.length ? endAt - work[0].at : 0;
  head.append(el('span', 'tiny dim jobtot', fmtSecs(tot)));
  if (!busy) {
    const x = el('button', 'icon ghost jobx', icon(ICON.close, 14));
    x.title = t('Close');
    x.setAttribute('aria-label', x.title);
    x.onclick = () => { _jobClosed = d.started; box.dataset.key = ''; box.innerHTML = ''; box.hidden = true; if (opts.onClose) opts.onClose(); };
    head.append(x);
  }
  box.append(head);
  const list = el('div', 'joblist');
  box.append(list);
  const mark = { done: icon(ICON.check, 13), now: '', bad: icon(ICON.close, 13), stop: '<i class="dot"></i>', todo: '' };
  for (const r of rows) {
    const row = el('div', 'jobstep ' + r.state);
    const slow = r.state === 'now' && r.secs > JOB_SLOW;
    if (slow) row.classList.add('slow');
    // what is not known in the user's language is only in the tooltip; what
    // says the same as the step is not said twice
    const more = said(r.hint);
    if (r.hint) row.title = more || r.hint;
    row.append(el('span', 'jobicon', mark[r.state]),
               el('span', 'joblabel', esc(r.label)
                 + (more && r.state !== 'done' && more.toLowerCase() !== r.label.toLowerCase()
                    ? `<span class="tiny dim"> · ${esc(more)}</span>` : '')),
               el('span', 'jobtime tiny', r.secs == null ? '' : fmtSecs(r.secs)));
    list.append(row);
  }
  const cur = rows.find(r => r.state === 'now');
  if (cur && cur.secs > JOB_SLOW) {
    box.append(el('div', 'jobnote warn',
      esc(t('This step is taking longer than usual. If the game is sitting on a menu, Stop and try again.'))));
  }
  if (d.phase === 'failed') {
    const why = said(d.fault), n = el('div', 'jobnote bad', esc(why || t(d.fault ? 'It could not go on. The log has the detail.' : 'It stopped without saying why.')));
    if (d.fault) n.title = d.fault;
    box.append(n);
  } else if (d.phase === 'launched') {
    box.append(el('div', 'jobnote ok', esc(said(d.hint) || t('Done'))));
  } else if (d.phase === 'cancelled') {
    box.append(el('div', 'jobnote', t('Stopped.')));
  }
  const btns = el('div', 'row jobbtns');
  if (busy && opts.onStop) {
    const b = el('button', 'mini', t(d.stopping ? 'Stopping…' : 'Stop'));
    b.disabled = !!d.stopping;
    b.onclick = () => { b.disabled = true; opts.onStop(); };
    btns.append(b);
  }
  if ((d.phase === 'failed' || d.phase === 'cancelled') && opts.onRetry) {
    const b = el('button', 'mini primary', t('Try again'));
    b.onclick = () => opts.onRetry();
    btns.append(b);
  }
  if (d.phase === 'failed') {
    const b = el('button', 'mini ghost', t('Open logs'));
    b.onclick = () => go('logs');
    btns.append(b);
  }
  if (btns.childNodes.length) box.append(btns);
}
