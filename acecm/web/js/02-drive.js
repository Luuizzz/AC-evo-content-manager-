/* ACECM UI - drive. One of the ordered classic scripts listed in
   index.html; they share one global scope (see 01-core.js). */
/* --------------------------------------------------------------- drive -- */
/* The first page: a car, a track, a session and the button that starts it,
   with what was saved (04c-combos.js) and driven one click away. EVO has no
   -car/-track launch flags: Drive walks the client into the session. */
/* ⚠ The live Drive selection, kept across rebuilds of the page.
   drivePage() reconstructs `sel` from the SAVED pick, and the pick is only
   written when you press Drive/Join - so anything chosen and not yet started
   was discarded whenever the page rebuilt itself, which it does after a
   capture finishes or when you go to Cars and back. */
let _driveSel = null;
let driveFilter = {
  server: '',
  sort: 'players',
  mode: '',          // '' every server, 'roam' free roam only, 'race' the rest
  hideFull: true,
  password: '',      // '' any, 'no' without one, 'yes' only with one
  hasPlayers: false,
  haveTrack: false,
  haveCar: false,
  acecmOnly: false,
  evoforgeOnly: false,
};
let driveLocal = null;
// the server a typed address or a favourite resolved to - it is deliberately
// not in the captured list, so serverOf falls back to this
let directPicked = null;

/* A launch asked for from a list, {pick, page, at}: the page it belongs to
   presses the button once it knows enough to. */
let _repeat = null;

async function drivePage() { return driveScreen(false); }
async function onlinePage() { return driveScreen(true); }
/* Rebuild whichever of the two is open: they are one screen and one pick. */
function driveAgain() {
  if (_wanted === 'online') onlinePage();
  else if (_wanted === 'drive') drivePage();
}
/* Go to Drive with this car or track chosen and the rest as it was. */
function driveWith(part) {
  _driveRoam = false;
  _driveSel = { ...(_driveSel || {}), via: 'sp', roam: false, ...part };
  go('drive');
}
/* A pick as the fields of `sel`. at: where the history says it went. */
function pickToSel(pick, o) {
  const put = {};
  for (const k of PICK_KEYS) if (pick[k] !== undefined && pick[k] !== null) put[k] = pick[k];
  delete put.fr_place;
  const via = ['server', 'local', 'roam'].includes(pick.via) ? pick.via : 'sp';
  Object.assign(put, { via, fr_start: pick.fr_place || '', fr_map: pick.fr_map || '', custom_track: pick.custom_track || '', password: '',
    combo: (o && o.combo) || '', ask: { at: (o && o.at) || (pick.track ? { track: pick.track, layout: pick.layout } : null) } });
  if (via === 'roam') put.roamVia = 'roam';
  else if (via !== 'sp') Object.assign(put, { onlineVia: via, favTab: false });
  return put;
}
/* Open the page a pick belongs to, with it chosen. */
function openPick(put) {
  const on = put.via === 'server' || put.via === 'local';
  if (!on) _driveRoam = put.via === 'roam';
  _driveSel = { ...(_driveSel || {}), ...put, roam: put.via === 'roam' };
  go(on ? 'online' : 'drive');
}
// the last tab of Drive (Single player or Free roam), kept while in Online
let _driveRoam = null;

async function driveScreen(online) {
  /* ⚠ Declared HERE, at the top, not next to the code that reads them.
     paintModeBar() assigns pullBtn while it builds the Public-servers row,
     and it runs long before the bottom of this function is reached - so a
     `let` further down put the binding in the temporal dead zone and the
     whole page died with "Cannot access 'pullBtn' before initialization",
     but ONLY in the Online > Public servers sub-mode, which is why it
     survived a build. Anything a paint function touches belongs up here. */
  // Refresh-list button, when the Public servers sub-mode has built one.
  let pullBtn = null;
  let repeat = _repeat && _repeat.page === (online ? 'online' : 'drive') && Date.now() - _repeat.at < 10000 ? _repeat : null;
  _repeat = null;
  let carMap = null, carMapOf = null;
  // set once the Online panel exists; paintModeBar runs before it does
  let _onlReady = false;
  // bumped whenever something changes what the car LOOKS like
  let thumbBust = 0;
  const d = await api('drive');
  if (d && d.error && !d.cars) {
    $('#page').innerHTML = `<div class="err">${esc(d.error)}</div>`;
    return;
  }
  // Server car ids arrive interned - a pool plus indices into it - because
  // spelling them out for every server was three quarters of that payload.
  // Expand once, so every row/filter/search below still just sees a list of
  // ids. Mapping through the pool hands back the SAME string for each id
  // rather than 35k copies of 143 distinct ones.
  function expandPool(data) {
    const pool = data && data.car_pool;
    if (!pool || !Array.isArray(data.servers)) return;
    for (const s of data.servers) {
      if (Array.isArray(s.cars))
        s.cars = s.cars.map(i => (typeof i === 'number' ? pool[i] : i));
    }
  }
  expandPool(d);
  const pick = d.pick || {};
  const p = $('#page');
  p.innerHTML = '';

  const wrap = el('div', 'drive dnow');
  const carCol = el('div', 'card drive-col');
  const trkCol = el('div', 'card drive-col');
  const goCol = el('div', 'card drive-col drive-go');
  const leftCol = el('div', 'drive-left');
  const tiles = el('div', 'drive-tiles');
  tiles.append(carCol, trkCol);
  leftCol.append(tiles);
  wrap.append(leftCol, goCol);
  p.append(wrap);

  const sel = {
    /* ⚠ 'local' is a real sub-mode (Online > My servers). The old ternary
       collapsed anything that was not 'server' to 'sp', so a rebuild while
       you were on My servers dumped you into Single player. */
    via: ['server', 'local', 'roam'].includes(pick.via) ? pick.via : 'sp',
    // the Free roam tab: driving alone, its servers, your own ones
    roam: pick.via === 'roam',
    fr_start: pick.fr_place || '',
    fr_map: pick.fr_map || '',      // '' = Eifel
    fr_traffic: pick.fr_traffic || 'Medium',
    fr_traffic_mode: pick.fr_traffic_mode || 'Standard',
    fr_experience: pick.fr_experience || 'Realistic',
    fr_collisions: pick.fr_collisions !== false,
    server_id: pick.server_id || '',
    local_id: pick.local_id || '',
    server_ip: pick.server_ip || '',
    server_tcp_port: pick.server_tcp_port || 0,
    server_udp_port: pick.server_udp_port || 0,
    password: pick.password || '',
    car: pick.car || '',
    track_index: pick.track_index ?? 18,
    custom_track: pick.custom_track || '',
    game_mode: pick.game_mode || 'PRACTICE',
    weather: pick.weather || 'CLEAR',
    grip: pick.grip || 'OPTIMUM',
    tod_hour: pick.tod_hour ?? 13,
    num_opponents: pick.num_opponents ?? 10,
    skill_min: pick.skill_min ?? 80,
    skill_max: pick.skill_max ?? 95,
    aggressiveness: pick.aggressiveness || 'Safe',
    single_make: pick.single_make !== false,
    grid_mode: pick.grid_mode || (pick.single_make === false ? 'auto' : 'same'),
    grid: Array.isArray(pick.grid) ? pick.grid : [],
    grid_shuffle: !!pick.grid_shuffle,
    duration_min: pick.duration_min ?? 90,
    practice_min: pick.practice_min ?? 10,
    quali_min: pick.quali_min ?? 15,
    warmup_min: pick.warmup_min ?? 10,
    race_laps: pick.race_laps ?? 10,
    race_type: pick.race_type || 'LAPS',
    race_minutes: pick.race_minutes ?? 20,
    time_mult: pick.time_mult ?? 1,
    starting_position: pick.starting_position ?? 0,
  };
  /* ⚠ Carry the LIVE selection over a rebuild: the saved pick is only written
     on Drive/Join. The same object afterwards (`sel` stays the holder),
     because every paint closure below captures `sel`. */
  if (_driveSel) {
    for (const [k, v] of Object.entries(_driveSel)) if (v !== undefined && v !== null) sel[k] = v;
    // (a number without a name: one of the game's own tracks)
    if (_driveSel.track_index !== undefined) sel.custom_track = _driveSel.custom_track || '';
  }
  settlePick();
  if (_driveRoam === null) _driveRoam = !!sel.roam;
  if (!sel.onlineVia) sel.onlineVia = !sel.roam && sel.via === 'local' ? 'local' : 'server';
  if (online) {
    sel.roam = false;
    sel.via = sel.onlineVia;
  } else {
    sel.roam = _driveRoam;
    sel.via = sel.roam ? (sel.roamVia || (sel.via === 'sp' ? 'server' : sel.via)) : 'sp';
  }
  _driveSel = sel;
  // ⚠ Must run again when the public list lands, not only here: the list is
  // fetched after this point now, so at page-build time there is nothing to
  // default to and "Join" would have had no server picked.
  function defaultServer() {
    if (sel.via !== 'server' || sel.server_id || sel.server_ip) return;
    const s0 = (d.servers || []).find(s => !sel.roam || s.free_roam);
    if (!s0) return;
    sel.server_id = s0.id;
    sel.server_ip = s0.server_ip;
    sel.server_tcp_port = s0.server_tcp_port;
    sel.server_udp_port = s0.server_udp_port;
  }
  if (sel.roam) {
    sel.favTab = false;
    const s = sel.via === 'server' && serverOf();
    if (s && !s.free_roam) {
      sel.server_id = sel.server_ip = '';
      sel.server_tcp_port = sel.server_udp_port = 0;
    }
  }
  defaultServer();
  const aiModes = d.ai_modes || ['INSTANT_RACE', 'RACE_WEEKEND'];

  // ⚠ looked up by id: the server list asks for the name of every car of
  // every server, 35,000 times per repaint
  function carOf(id) {
    if (carMapOf !== d.cars) {
      carMapOf = d.cars;
      carMap = new Map();
      for (const c of d.cars || []) if (!carMap.has(c.id)) carMap.set(c.id, c);
    }
    return carMap.get(id) || null;
  }
  /* The track Drive will start. ⚠ A map goes by its name, as in the backend:
     the numbers move when a track is added, and shown by its number the page
     named another track than the one that started. */
  /* What a combination or a past launch points to may be gone: then nothing is
     chosen, which is better than starting with something else. */
  function settlePick() {
    if (!sel.ask) return;
    const at = sel.ask.at;
    delete sel.ask;
    if (sel.car && (d.cars || []).length && !carOf(sel.car)) sel.car = '';
    if (sel.via !== 'sp') return;
    const x = pickTrack(sel, d.tracks || [], at);
    if (x) { sel.track_index = x.index; sel.custom_track = x.custom_track || ''; }
    else if ((d.tracks || []).length) { sel.track_index = -1; sel.custom_track = ''; }
  }
  function pickedTrack() {
    return (d.tracks || []).find(t => sel.custom_track
      ? t.custom_track === sel.custom_track : t.index === sel.track_index) || null;
  }
  function serverOf() {
    const hit = (d.servers || []).find(s =>
      (sel.server_id && s.id === sel.server_id)
      || (sel.server_ip && s.server_ip === sel.server_ip
          && Number(s.server_tcp_port) === Number(sel.server_tcp_port))
    );
    if (hit) return hit;
    // ⚠ A directly-entered address is NOT in the captured list - that is the
    // whole point of it. Without this the card kept saying "Pick a public
    // server" for a server you had just successfully looked up.
    if (directPicked && directPicked.ip === sel.server_ip
        && Number(directPicked.tcp) === Number(sel.server_tcp_port)) {
      const p = directPicked;
      return {
        id: '', name: p.name, server_ip: p.ip,
        server_tcp_port: p.tcp, server_udp_port: p.udp || p.tcp,
        track: p.track || '', layout: p.layout || '',
        players: p.players || 0, max_players: p.max_players || 0,
        locked: !!p.locked, cars: p.cars || [], direct: true,
        note: p.note || '',
      };
    }
    return null;
  }
  function localOf() {
    return (d.local_servers || []).find(s => s.id === sel.local_id) || null;
  }
  function allowedCars() {
    const sv = sel.via === 'local' ? localOf() : serverOf();
    if ((sel.via !== 'server' && sel.via !== 'local') || !sv || !(sv.cars || []).length)
      return null;
    return new Set(sv.cars);
  }
  function carLabel(id) {
    const c = carOf(id);
    if (c && c.label) return c.label;
    return String(id || '')
      .replace(/^preset_/, '')
      .replace(/_mech_\d+$/, '')
      .replace(/_/g, ' ');
  }
  function carIsMod(id) {
    const c = carOf(id);
    if (c) return !!c.mod;
    return !/_mech_\d+$/.test(String(id || ''))
      || String(id || '').indexOf('preset_modded') >= 0;
  }
  function carAllowed(c, allow) {
    if (!allow) return true;
    if (allow.has(c.id) || (c.model && allow.has(c.model))) return true;
    for (const a of allow) {
      if (c.id && (c.id === a || a.indexOf(c.id) >= 0 || c.id.indexOf(a) >= 0))
        return true;
      if (c.model && (a.indexOf(c.model) >= 0 || c.model.indexOf(a) >= 0))
        return true;
    }
    return false;
  }
  function carsShort(s) {
    const cars = s.cars || [];
    if (!cars.length) return tt('Any car');
    const mods = cars.filter(carIsMod).length;
    const base = cars.length === 1 ? carLabel(cars[0]) : tt('{n} cars', { n: cars.length });
    return base + (mods ? (mods === cars.length ? ' · mods' : ' · ' + (mods === 1 ? tt('1 mod') : tt('{n} mods', { n: mods }))) : '');
  }
  function carsLine(s) {
    const cars = s.cars || [];
    if (!cars.length) return tt('all cars');
    const names = cars.slice(0, 3).map(carLabel);
    let bit = names.join(', ');
    if (cars.length > 3) bit += ' +' + (cars.length - 3);
    const mods = cars.filter(carIsMod);
    if (mods.length)
      bit += mods.length === cars.length
        ? ' · mods'
        : ' · ' + (mods.length === 1 ? tt('1 mod') : tt('{n} mods', { n: mods.length }));
    return bit;
  }

  /* Single player and Free roam are the tabs of Drive; whose server it is, a
     tab inside the Online panel, which remembers the last one used. */
  const ONLINE = ['local', 'server'];

  const modeRow = el('nav', 'tabs');

  function setVia(v) {
    sel.via = v;
    if (sel.roam) sel.roamVia = v;
    else if (ONLINE.includes(v)) sel.onlineVia = v;
    // a server picked in the other tab is not one of this tab's
    if (sel.roam && v === 'server') {
      const s = serverOf();
      if (s && !s.free_roam) {
        sel.server_id = sel.server_ip = '';
        sel.server_tcp_port = sel.server_udp_port = 0;
        defaultServer();
      }
    }
    paintModeBar();
    paintVia();
  }
  function paintModeBar() {
    modeRow.innerHTML = '';
    if (!online) [['sp', tt('Single player')], ['roam', tt('Free roam')]].forEach(([v, lab]) => {
      const on = v === (sel.roam ? 'roam' : 'sp');
      const b = el('button', on ? 'on' : '', lab);
      b.setAttribute('aria-pressed', String(on));
      b.onclick = () => {
        sel.roam = _driveRoam = v === 'roam';
        if (sel.roam) sel.favTab = false;
        sel.via = v === 'sp' ? 'sp' : (sel.roamVia || 'server');
        setVia(sel.via);
      };
      modeRow.append(b);
    });
    // the online sub-modes are tabs inside the Online panel (paintOnlTabs)
    if (_onlReady) paintOnlTabs();
  }
  if (!online) pageTabs(modeRow, 'drive');
  paintModeBar();

  carCol.append(el('h2', null, tt('Car')));
  const carHead = el('div', 'drive-pick');
  const variantBox = el('div', 'dp-sel');
  const liveryBox = el('div', 'dp-sel');
  const carCtl = el('div', 'dp-ctl');
  carCtl.append(variantBox, liveryBox);
  const carLock = lockButton('lockCar', tt('Keep this car when drawing'));
  carCol.append(carHead, carCtl, carLock);

  function lockButton(what, label) {
    const b = el('button', 'icon dp-lock');
    const paint = () => {
      b.innerHTML = icon(surprise[what] ? ICON.lock : ICON.unlock, 15);
      b.classList.toggle('on', surprise[what]);
      b.setAttribute('aria-pressed', String(surprise[what]));
      b.title = label;
      b.setAttribute('aria-label', label);
    };
    b.onclick = () => { surprise[what] = !surprise[what]; paint(); paintLuck(); };
    paint();
    return b;
  }

  /* The headline numbers of the car, in the line under its name. ⚠ A figure
     that is not from the trim's own sheet (nearly every mod) carries a "~". */
  let specLine = { car: '', text: '', tip: '' };
  async function drawSpecs(carId) {
    specLine = { car: carId, text: '', tip: '' };
    if (!carId) return;
    const r = await api('car/specs?preset=' + encodeURIComponent(carId), null, { quiet: true });
    if (specLine.car !== carId) return;
    const sp = (r && r.specs) || {};
    specLine.text = ['power', 'weight', 'accel', 'drive'].map(k => {
      const v = specValue(sp, k);
      return v === undefined ? '' : k === 'drive' ? v : carNum(k, v, specGuess(sp, k));
    }).filter(Boolean).join(' · ');
    specLine.tip = ['power', 'torque', 'weight', 'pw', 'accel', 'speed', 'drive', 'gears'].map(k => {
      const v = specValue(sp, k);
      return v === undefined ? '' : `${tt(CAR_FIELDS[k].label)}: ${k === 'drive' ? `${v} (${tt(DRIVE_WORD[v] || '')})` : carNum(k, v, specGuess(sp, k))}`;
    }).filter(Boolean).join('\n');
    paintSub();
  }
  function carSub() {
    const c = carOf(sel.car);
    return !c ? '' : specLine.car === sel.car && specLine.text ? specLine.text : c.brand || '';
  }
  function paintSub() {
    const n = carHead.querySelector('.dp-sub');
    if (n) { n.textContent = carSub(); n.title = (specLine.car === sel.car && specLine.tip) || n.textContent; }
  }
  /* The versions of the car that may be driven where one is going. */
  function paintVariants() {
    variantBox.innerHTML = '';
    const c = carOf(sel.car), allow = allowedCars();
    const all = c ? (d.cars || []).filter(x => (x.model || x.id) === (c.model || c.id) && (!allow || carAllowed(x, allow))) : [];
    variantBox.hidden = all.length < 2;
    if (variantBox.hidden) return;
    const s = el('select');
    s.title = tt('Version');
    s.setAttribute('aria-label', tt('Version'));
    all.forEach(x => { const o = el('option', null, esc(x.variant || x.label)); o.value = x.id; o.selected = x.id === sel.car; s.append(o); });
    s.onchange = () => { sel.car = s.value; paintSelected(); };
    variantBox.append(s);
  }

  /* ---- livery -----------------------------------------------------------
     Colours come from the CAR's own design, never from the brand's folder:
     the brand list is a superset, and writing a colour the car does not offer
     crashes the game on load. */
  async function drawLivery(carId) {
    liveryBox.innerHTML = '';
    liveryBox.hidden = true;
    if (!carId) return;
    const still = () => sel.car === carId;
    const g = await api('livery', null, { quiet: true });
    if (!still() || !g || g.error) return;
    // the garage is keyed by MODEL; the pick's id is a preset
    const model = (carOf(carId) || {}).model || carId;
    const owned = (g.cars || []).find(c => c.model === model);
    if (!owned) {
      /* A livery is stored per owned car, and most cars are not owned. ACECM
         can write the missing records, from the state the game ships. */
      const b = el('button', 'ghost sm', esc(tt('Choose colour…')));
      b.onclick = async () => {
        if (!await ask(tt('This car has no garage record, so its colour cannot be chosen yet.\n\nACECM can write one for every car that has none, with the game\'s own default. The cars you already have are left as they are.'), tt('Add to the garage'))) return;
        b.disabled = true;
        b.textContent = tt('Adding…');
        const r = await api('livery/populate', {});
        if (r && r.ok) toast(tt('Added {n} cars to the garage', { n: r.count }));
        drawLivery(carId);
      };
      liveryBox.append(b);
      liveryBox.hidden = false;
      return;
    }
    const info = await api('livery?model=' + encodeURIComponent(model), null, { quiet: true });
    if (!still()) return;
    const list = ((info && info.allowed) || {})['EXT SKIN'] || [], names = (info && info.names) || {};
    if (!list.length) return;
    // ⚠ the paint's OWN name first: a mod's files are ac1_paint_4
    const short = f => (f.split('\\').pop() || f).replace(/\.oemmultilayercolor$/, '').replace(/^[a-z0-9]+_paint_/, '').replace(/_/g, ' ');
    const cur = owned.slots['EXT SKIN'] || '';
    const s = el('select');
    s.title = tt('Change this car’s colour');
    s.setAttribute('aria-label', tt('Livery'));
    list.forEach(f => {
      const o = el('option', null, esc(names[f] || short(f) || tt('(unnamed)')));
      o.value = f;
      o.selected = f === cur;
      s.append(o);
    });
    let was = s.value;
    s.onchange = async () => {
      s.disabled = true;
      const r = await api('livery/apply', { file: owned.file, model, slot: 'EXT SKIN', color: s.value });
      s.disabled = false;
      if (!r || !r.ok) { s.value = was; if (!r || !r.error) toast(tt('Could not apply that colour'), true); return; }
      was = s.value;
      toast(tt('Colour saved. You will see it the next time the game starts.'));
      // the car is a different colour now: its picture is drawn again
      thumbBust = Date.now();
      paintSelected();
    };
    liveryBox.append(s);
    liveryBox.hidden = false;
  }

  trkCol.append(el('h2', null, tt('Track')));
  const trkHead = el('div', 'drive-pick');
  const trkSearch = el('input');
  trkSearch.type = 'search';
  trkSearch.placeholder = tt('Filter name, track, car…');
  trkSearch.value = driveFilter.server;
  const srvFilters = el('div', 'drive-srv-filters');
  srvFilters.style.display = 'none';
  const directBox = el('div', 'drive-direct');
  directBox.style.display = 'none';
  const trkList = el('div', 'list drive-list');
  // same as the car column: these are the picker's contents, parked here.
  // srvFilters is left alone - paintSrvFilters already owns its visibility
  // and only shows it for the public-server list.
  trkSearch.style.display = 'none';
  trkList.style.display = 'none';
  /* ⚠ The preview and the LIST are two different things and they live in
     two different places. The card under the car is only ever a picture of
     what is selected - track in Single player, the server's track online.
     Everything you act on (search, filters, the rows, direct connect) is
     joining, so it belongs beside the Join button on the right. Putting the
     whole lot under the car turned the left column into the busy half and
     left the pane holding one button. */
  const srvBox = el('div', 'drive-srvbox');
  srvBox.append(directBox, trkSearch, srvFilters, trkList);
  const layoutBox = el('div', 'dp-sel');
  const trkCtl = el('div', 'dp-ctl');
  trkCtl.append(layoutBox);
  trkCol.append(trkHead, trkCtl, srvBox, lockButton('lockTrack', tt('Keep this track when drawing')));

  /* ---- direct connect + favourites --------------------------------------
     The captured list only exists after launching the game and opening
     Multiplayer, which is a lot of ceremony for "a friend sent me an IP".
     Joining never needed the list - the address is enough - so this is about
     seeing what you are about to join, and keeping the ones you go back to. */
  let favs = [];
  let favsLoaded = false, favsLoading = false;

  function selectServer(info) {
    sel.server_id = '';                 // an address, not a captured entry
    sel.server_ip = info.ip;
    sel.server_tcp_port = info.tcp;
    sel.server_udp_port = info.udp || info.tcp;
    directPicked = info;
    paintSelected();
    paintVia();
  }

  /* ⚠ Select FIRST, enrich after. Finding out whether a host runs ACECM
     means waiting on a connection that, for a plain game server, only ends
     when it times out - seconds during which the card still showed the
     previous server and the click looked ignored. The address alone is
     enough to join, so commit to it immediately and fill in the name, track
     and cars if and when they arrive. */
  async function lookupAndSelect(target, quiet) {
    const t = (target || '').trim();
    if (!t) return null;
    const m = t.match(/^\s*(?:\w+:\/\/)?\[?([^\]\/\s]+?)\]?(?::(\d+))?\s*$/);
    if (!m) { toast(tt('Type an address, like 1.2.3.4:9700'), true); return null; }
    const ip = m[1], tcp = Number(m[2] || 9700);
    selectServer({ ip, tcp, udp: tcp, name: `${ip}:${tcp}`, cars: [],
                   pending: true });

    const r = await api('drive/direct', { target: t });
    if (!r || !r.ok) { toast((r && r.error) || tt('Could not read that'), true); return null; }
    // the user may have moved on while we were waiting
    if (sel.server_ip !== ip || Number(sel.server_tcp_port) !== tcp) return r;
    selectServer(r);
    if (!quiet) {
      toast(r.source === 'list' ? tt('Found in your list: {name}', { name: r.name })
        : r.source === 'acecm' ? tt('ACECM host: {name}', { name: r.name })
        : tt('Ready to join {name}. Its details are not known.', { name: `${r.ip}:${r.tcp}` }));
    }
    return r;
  }

  async function paintDirect() {
    directBox.style.display = sel.via === 'server' ? '' : 'none';
    if (sel.via !== 'server') return;
    if (!directBox.dataset.ready) {
      directBox.dataset.ready = '1';
      const row = el('div', 'row wrap');
      const inp = el('input');
      inp.placeholder = tt('Address, like 1.2.3.4:9700');
      inp.style.flex = '1';
      inp.style.minWidth = '12em';
      const go = el('button', 'sm primary', tt('Connect'));
      const star = el('button', 'sm', '☆');
      star.title = tt('Save to favourites');
      go.onclick = () => lookupAndSelect(inp.value);
      // Enter is what people actually press after typing an address
      inp.onkeydown = e => { if (e.key === 'Enter') go.onclick(); };
      star.onclick = async () => {
        const t = inp.value.trim()
          || (sel.server_ip ? `${sel.server_ip}:${sel.server_tcp_port}` : '');
        if (!t) { toast(tt('Type an address, like 1.2.3.4:9700'), true); return; }
        const r = await api('drive/fav/add', { target: t });
        if (!r || !r.ok) { toast((r && r.error) || tt('Could not save'), true); return; }
        favs = r.favourites || [];
        toast(tt('Saved to favourites'));
        paintOnlTabs();
      };
      row.append(inp, go, star);
      directBox.append(row);
    }
  }
  async function loadFavs() {
    if (favsLoading) return;
    favsLoading = true;
    const r = await api('drive/fav');
    favsLoading = false;
    favs = (r && r.favourites) || [];
    favsLoaded = true;
    paintOnlTabs();
    if (sel.via === 'server' && sel.favTab) paintServers();
  }

  /* Favourites are their own tab beside Public, like any server browser -
     they are joined exactly like a public server (by address), so the tab is
     via 'server' with favTab set, and everything downstream is unchanged. */
  function paintFavs(box) {
    favs.forEach(f => {
      const r = el('div', 'drive-row srv'
        + (sel.server_ip === f.ip
           && Number(sel.server_tcp_port) === Number(f.tcp) ? ' on' : ''));
      const t = el('div', 'grow');
      t.innerHTML = `<div class="name"><span class="nm">${esc(f.name)}</span></div>`
        + `<div class="tiny dim">${esc(f.ip)}:${esc(f.tcp)}</div>`;
      // ⚠ look it up again rather than trusting what was saved: the player
      // count and even the name will have moved on since it was pinned
      r.title = tt('Double click joins');
      r.onclick = () => {
        const go = twice(f.ip + ':' + f.tcp);
        lookupAndSelect(`${f.ip}:${f.tcp}`, true).then(() => { paintServers(); if (go) driveBtn.click(); });
      };
      /* Fetch what this server needs, without going to the browser page and
         finding it in a list. Content only comes from a host running ACECM,
         and we cannot know whether it is until we ask - so the button is
         always here and says so plainly when the answer is no. */
      const get = el('button', 'sm', tt('Get content'));
      get.title = tt('Download the tracks and mods this server needs');
      /* ⚠ Go through contentFrom, the SAME path the browser list uses.
         This used to ask drive/direct instead, which answers the question
         "what am I about to join?" - and for any server present in the
         captured list it answers from that list and returns early, without
         ever asking the host whether it runs ACECM. So it came back with no
         base, and a favourite was told its host "is not sharing content
         through ACECM" while the identical server, found by searching the
         browser, downloaded fine. Favouriting a server is how you get it
         into that list, so this failed for essentially every favourite. */
      get.onclick = async ev => {
        ev.stopPropagation();
        get.disabled = true;
        const was = get.textContent;
        get.textContent = tt('Checking…');
        try {
          await contentFrom({
            server_ip: f.ip,
            server_tcp_port: f.tcp,
            track: '',
          });
        } finally {
          get.disabled = false;
          get.textContent = was;
        }
      };
      const x = el('button', 'sm', '×');
      x.title = tt('Remove from favourites');
      x.onclick = async ev => {
        ev.stopPropagation();
        const res = await api('drive/fav/remove', { id: f.id });
        favs = (res && res.favourites) || [];
        paintOnlTabs();
        paintServers();
      };
      const acts = el('div', 'acts');
      acts.append(get, x);
      r.append(trackThumb(''), t, el('div', 'cell dim', ''),
               el('div', 'cell dim', ''), acts);
      box.append(r);
    });
  }

  /* Two panes in the right column rather than one long scroll with a folded
     section at the bottom. Assists is a thing you set, not a thing you read
     past, so it gets equal billing and is always fully open once selected. */
  goCol.innerHTML = '';
  const paneTabs = el('div', 'panetabs seg');
  const sessionPane = el('div', 'pane');
  const assistPane = el('div', 'pane');
  assistPane.style.display = 'none';
  [['session', tt('Session')], ['assists', tt('Assists')]].forEach(([k, lab]) => {
    const b = el('button', 'sm' + (k === 'session' ? ' primary' : ''), lab);
    b.dataset.pane = k;
    b.onclick = () => {
      paneTabs.querySelectorAll('button').forEach(x =>
        x.classList.toggle('primary', x.dataset.pane === k));
      sessionPane.style.display = k === 'session' ? '' : 'none';
      assistPane.style.display = k === 'assists' ? '' : 'none';
    };
    paneTabs.append(b);
  });
  const goBody = el('div', 'go-body'), goFoot = el('div', 'go-foot');
  goBody.append(sessionPane, assistPane);
  goCol.append(paneTabs, goBody, goFoot);
  const mode = el('select');
  (d.game_modes || []).forEach(m => {
    const o = el('option', null, esc(enumLabel(m)));
    o.value = m;
    if (m === sel.game_mode) o.selected = true;
    mode.append(o);
  });
  const weather = el('select');
  (d.weather || []).forEach(m => {
    const o = el('option', null, esc(enumLabel(m)));
    o.value = m;
    if (m === sel.weather) o.selected = true;
    weather.append(o);
  });
  /* ⚠ Three steps, not a slider. The game stores track grip as an enum -
     UIInitialGrip_GREEN / _FAST / _OPTIMUM - on the weather preset. The only
     continuous grip in the schema belongs to championship data, which this
     screen never writes, so a 0-100 slider here would be inventing a
     precision the save file cannot hold. */
  const grip = el('select');
  [['OPTIMUM', tt('Optimum')], ['FAST', tt('Fast')], ['GREEN', tt('Green')]].forEach(([v, lab]) => {
    const o = el('option', null, lab);
    o.value = v;
    if (v === sel.grip) o.selected = true;
    grip.append(o);
  });
  const hour = el('select');
  for (let h = 0; h < 24; h++) {
    const o = el('option', null, String(h).padStart(2, '0') + ':00');
    o.value = String(h);
    if (h === Number(sel.tod_hour)) o.selected = true;
    hour.append(o);
  }
  grip.title = tt('Optimum: rubbered in. Fast: some rubber. Green: dusty, low grip.');
  const mkf = (label, node) => {
    const l = el('label', 'f');
    l.append(el('span', null, label), node);
    return l;
  };
  const extras = el('div', 'drive-fields');
  /* ⚠ EXACTLY the values the game's own slider offers:
       <ks-slider values="[1,2,4,6,12,24,48]" data-setting="time_multiplier">
     Anything else makes the game show "undefined X" and apply no multiplier
     at all - which is what a free number field was doing here. */
  const tmult = el('select');
  [1, 2, 4, 6, 12, 24, 48].forEach(v => {
    const o = el('option', null, v + '×');
    o.value = String(v);
    if (Number(sel.time_mult) === v) o.selected = true;
    tmult.append(o);
  });
  if (![1, 2, 4, 6, 12, 24, 48].includes(Number(sel.time_mult))) {
    tmult.value = '1';
    sel.time_mult = 1;
  }
  tmult.title = tt('How fast the clock runs. These are the only values the game accepts.');
  tmult.onchange = () => { sel.time_mult = Number(tmult.value); };
  // two columns: one tall stack of six selects pushed Drive below the fold
  const sessGrid = el('div', 'sess-grid');
  sessGrid.append(mkf(tt('Game mode'), mode), mkf(tt('Weather'), weather),
                  mkf(tt('Track grip'), grip), mkf(tt('Time'), hour),
                  mkf(tt('Time multiplier'), tmult), extras);
  sessionPane.append(sessGrid);
  const driveBtn = el('button', 'primary go-btn', tt('Drive'));
  driveBtn.dataset.key = tt('Ctrl+Enter');
  // what the live feed said last: picking something else changes the button
  let lastJob = null;
  // a second click on the same server joins it. (Not ondblclick: the first
  // click paints the list anew, and the second lands on another row)
  let rowClick = { id: '', at: 0 };
  const twice = id => {
    const now = Date.now();
    const yes = rowClick.id === id && now - rowClick.at < 450;
    rowClick = { id, at: yes ? 0 : now };
    return yes;
  };
  /* Join the picked server in evoview instead of the game: the server's
     track loads by itself, the car is the one picked here (its exact
     mechanical preset), the evoview tab's settings and Driver name ride
     along. Online only. */
  const evoBtn = el('button', 'go-btn evo-join', tt('Join in evoview'));
  evoBtn.title = tt('Drive this server in evoview (ACECM\'s own viewer) instead of the game');
  evoBtn.style.display = 'none';
  const st = el('div', 'drive-status tiny dim');
  const pwField = el('label', 'f');
  pwField.style.display = 'none';
  const pwInp = el('input');
  pwInp.type = 'password';
  pwInp.placeholder = tt('Server password');
  pwInp.value = sel.password || '';
  pwInp.oninput = () => { sel.password = pwInp.value; };
  pwField.append(el('span', null, tt('Password')), pwInp);
  /* Free roam servers only: where evoview drops you in - the pit garage the
     server hands out, or a spot you saved in evoview with Esc > Places on
     that map. The game picks its own spawn, so this is for Join in evoview. */
  const frField = el('label', 'f');
  frField.style.display = 'none';
  const frSel = el('select');
  frSel.onchange = () => { sel.fr_place = frSel.value; };
  frField.title = tt('Spots come from evoview\'s Esc > Places > Save spot on this map');
  frField.append(el('span', null, tt('Start at (evoview)')), frSel);
  let frTrack = null;
  async function paintFreeRoam() {
    const s = sel.via === 'local' ? localOf() : (sel.via === 'server' ? serverOf() : null);
    const roam = !!s && (sel.via === 'local'
      ? String(s.game_mode || '').toUpperCase() === 'FREEROAM' : !!s.free_roam);
    frField.style.display = roam && evoBtn.style.display !== 'none' ? '' : 'none';
    if (!roam) return;
    const track = String(s.track || 'eifel').toLowerCase();
    if (frTrack === track) return;
    frTrack = track;
    let names = [];
    try { names = ((await api('evoview/places?track=' + encodeURIComponent(track))) || {}).places || []; } catch (e) { /* none saved */ }
    frSel.innerHTML = '';
    const opt = (v, lab) => { const o = el('option', null, esc(lab)); o.value = v; frSel.append(o); };
    opt('', tt('Pit garage (the server\'s)'));
    names.forEach(n => opt(n, '★ ' + n));
    if (!names.length) {
      const o = el('option', null, tt('No saved spots yet - Esc > Places in evoview'));
      o.disabled = true;
      frSel.append(o);
    }
    frSel.value = names.includes(sel.fr_place) ? sel.fr_place : '';
    sel.fr_place = frSel.value;
  }
  // the step checklist sits right under the button it reports on
  const stepsBox = el('div', 'jobsteps');
  stepsBox.hidden = true;
  // the same as in Settings, at hand for the day the setup needs a look first
  let goOut = true;
  const outBox = el('label', 'ctl go-out');
  const outChk = el('input');
  outChk.type = 'checkbox';
  outChk.checked = true;
  outBox.append(outChk, el('span', null, esc(tt('Go straight out onto the track'))));
  outBox.title = tt('Drive also presses Drive in the pit menu once every car has loaded. Turn it off to change the setup before going out.');
  outBox.hidden = true;
  const paintOut = () => { outChk.checked = goOut; if (st.textContent) st.textContent = goHint((lastJob || {}).game_running); };
  outChk.onchange = async () => {
    goOut = outChk.checked;
    const r = await api('config', { go_out: goOut });
    if (r && r.error) { toast(r.error, true); goOut = !goOut; }
    paintOut();
  };
  api('config', null, { quiet: true }).then(c => { if (c && c.go_out === false) { goOut = false; paintOut(); } });
  goFoot.append(pwField, frField, driveBtn, outBox, evoBtn, stepsBox, st);

  /* ---- Online: ONE panel, laid out like any server browser -------------
     Tabs and tools across the top, the list filling the middle, and what
     you are about to commit to - server, car, Join - in a bar along the
     bottom. It used to be five separate cards (car, selected server,
     Session/Assists, filters, list) and the list itself got one row.
     ⚠ It BORROWS the nodes Single player uses (search, list, filters, the
     two picks, Join, the checklist) instead of building its own, so every
     paint function keeps writing into the same elements whichever layout
     shows them. borrow()/giveBack() leave a marker so each goes home. */
  const onl = el('div', 'card onl');
  onl.style.display = 'none';
  const onlBar = el('div', 'onl-bar');
  const onlTabs = el('div', 'onl-tabs');
  const onlTools = el('div', 'onl-tools');
  const slotSearch = el('div', 'onl-search');
  const slotDirect = el('div', 'onl-direct');
  const filtBtn = el('button', 'sm', tt('Filters'));
  filtBtn.onclick = () => {
    onl.classList.toggle('filters-open');
    filtBtn.classList.toggle('on', onl.classList.contains('filters-open'));
  };
  const refreshBtn = el('button', 'sm', tt('Refresh'));
  refreshBtn.title = tt('Ask the lobby for the public list (a few seconds). If that cannot work, launches the game and reads it from Multiplayer');
  refreshBtn.onclick = async () => {
    const r = await api('drive/capture', {});
    if (!r.ok) { toast(r.error || tt('Could not start'), true); return; }
    liveKick();
  };
  // ⚠ onDrive() disables this while a job runs - through the outer binding
  pullBtn = refreshBtn;
  const manageBtn = el('button', 'sm', tt('Manage servers'));
  manageBtn.onclick = () => go('servers');
  const ipBtn = el('button', 'sm', tt('+ Add by IP'));
  ipBtn.title = tt('Join or save a server by its address');
  ipBtn.onclick = e => {
    e.stopPropagation();
    const open = !onl.classList.contains('direct-open');
    onl.classList.toggle('direct-open', open);
    ipBtn.classList.toggle('on', open);
    if (open) { const i = slotDirect.querySelector('input'); if (i) i.focus(); }
  };
  slotDirect.onclick = e => e.stopPropagation();
  // one document listener for the life of the app; it closes whichever
  // panel is current (a rebuild replaces driveScreen._closeIp)
  driveScreen._closeIp = () => {
    onl.classList.remove('direct-open');
    ipBtn.classList.remove('on');
  };
  if (!driveScreen._ipBound) {
    driveScreen._ipBound = true;
    document.addEventListener('click', () => driveScreen._closeIp && driveScreen._closeIp());
  }
  const ipWrap = el('div', 'onl-ipwrap');
  ipWrap.append(ipBtn, slotDirect);
  onlTools.append(slotSearch, filtBtn, refreshBtn, manageBtn, ipWrap);
  onlBar.append(onlTabs, onlTools);
  const onlBody = el('div', 'onl-body');
  /* Free roam alone: what the game's own free roam page offers. */
  const roamOpts = el('div', 'roam-opts');
  roamOpts.style.display = 'none';
  const roamFields = el('div', 'roam-fields');
  roamOpts.append(roamFields);
  function paintRoamOpts() {
    roamFields.innerHTML = '';
    const pickOne = (label, key, choices, num) => {
      const s = el('select');
      choices.forEach(([v, lab]) => {
        const o = el('option', null, esc(lab));
        o.value = String(v);
        if (String(v) === String(sel[key])) o.selected = true;
        s.append(o);
      });
      s.onchange = () => { sel[key] = num ? Number(s.value) : s.value; };
      const l = el('label', 'f');
      l.append(el('span', null, label), s);
      roamFields.append(l);
    };
    pickOne(tt('Time'), 'tod_hour', Array.from({ length: 24 }, (_, h) => [h, String(h).padStart(2, '0') + ':00']), true);
    pickOne(tt('Clock speed'), 'time_mult', [1, 2, 4, 6, 12, 24, 48].map(v => [v, v + '×']), true);
    pickOne(tt('Weather'), 'weather', (d.weather || ['CLEAR']).map(w => [w, enumLabel(w)]));
    pickOne(tt('Traffic'), 'fr_traffic', ['Off', 'Low', 'Medium', 'High'].map(v => [v, tt(v)]));
    pickOne(tt('Traffic mix'), 'fr_traffic_mode', [['Standard', tt('Standard')], ['Realistic', tt('By time of day')]]);
    pickOne(tt('Experience'), 'fr_experience', [['Easy', tt('Easy')], ['Realistic', tt('Realistic')]]);
    const cl = el('label', 'ctl');
    const cb = el('input');
    cb.type = 'checkbox';
    cb.checked = sel.fr_collisions;
    cb.onchange = () => { sel.fr_collisions = cb.checked; };
    cl.append(cb, el('span', null, tt('Traffic can hit you')));
    roamFields.append(cl);
  }
  paintRoamOpts();
  /* The map: Eifel, or one of your own. Shown only when there is one. */
  const roamMaps = d.fr_maps || [];
  if (sel.fr_map && !roamMaps.some(m => m.name === sel.fr_map)) sel.fr_map = '';
  const roamMap = el('label', 'f roam-map');
  const roamNote = el('div', 'tiny dim roam-note');
  let roamInfo = { map: '', spawns: d.fr_places || [], traffic: true };
  {
    const s = el('select');
    [['', 'Eifel']].concat(roamMaps.map(m => [m.name, m.name])).forEach(([v, lab]) => {
      const o = el('option', null, esc(lab));
      o.value = v;
      if (v === sel.fr_map) o.selected = true;
      s.append(o);
    });
    s.onchange = () => { sel.fr_map = s.value; sel.fr_start = ''; paintAlone(); paintSelected(); };
    roamMap.append(el('span', null, tt('Map')), s);
    roamMap.hidden = !roamMaps.length;
    roamOpts.prepend(roamMap);
  }
  onlBody.append(roamOpts, roamNote);
  const onlFoot = el('div', 'onl-foot');
  const footSel = el('div', 'onl-sel');
  const footCar = el('div', 'onl-car');
  const footGo = el('div', 'onl-go');
  const favBtn = el('button', 'onl-fav', '☆');
  function favOfSel() {
    return favs.find(f => f.ip === sel.server_ip
      && Number(f.tcp) === Number(sel.server_tcp_port));
  }
  function paintFavBtn() {
    const on = !!favOfSel();
    favBtn.textContent = on ? '★' : '☆';
    favBtn.classList.toggle('on', on);
    favBtn.title = on ? tt('Remove from favourites') : tt('Save to favourites');
    favBtn.style.display = sel.via === 'server' && sel.server_ip ? '' : 'none';
  }
  favBtn.onclick = async () => {
    const f = favOfSel();
    const r = f ? await api('drive/fav/remove', { id: f.id })
      : await api('drive/fav/add',
                  { target: `${sel.server_ip}:${sel.server_tcp_port}` });
    if (!r || r.ok === false) { toast((r && r.error) || tt('Could not save'), true); return; }
    favs = r.favourites || [];
    toast(f ? tt('Removed from favourites') : tt('Saved to favourites'));
    paintOnlTabs();
    if (sel.favTab) paintServers();
  };
  const assistBtn = el('button', '', tt('Assists'));
  assistBtn.title = tt('Driving assists - saved to your game profile');
  assistBtn.onclick = () => openAssists();
  onlFoot.append(footSel, footCar, footGo);
  onl.append(onlBar, onlBody, onlFoot);
  p.append(onl);

  const homes = new Map();
  function borrow(node, into) {
    if (!homes.has(node) && node.parentNode) {
      const m = document.createComment('home');
      node.parentNode.insertBefore(m, node);
      homes.set(node, m);
    }
    if (node.parentNode !== into) into.append(node);
  }
  function giveBack(node) {
    const m = homes.get(node);
    if (m && m.parentNode && node.nextSibling !== m)
      m.parentNode.insertBefore(node, m);
  }

  function paintOnlTabs() {
    onlTabs.innerHTML = '';
    const tab = sel.via === 'roam' ? 'alone' : sel.via === 'local' ? 'mine'
      : (sel.favTab ? 'favs' : 'public');
    (sel.roam
      ? [['public', tt('Servers'), (d.servers || []).filter(s => s.free_roam).length],
         ['alone', tt('Drive alone'), 0],
         ['mine', tt('Mine'), (d.local_servers || []).filter(isRoamServer).length]]
      : [['public', tt('Public'), (d.servers || []).length],
         ['favs', tt('Favourites'), favs.length],
         ['mine', tt('Mine'), (d.local_servers || []).length]]).forEach(([k, lab, n]) => {
      const b = el('button', k === tab ? 'on' : '');
      b.append(document.createTextNode(lab));
      if (n) b.append(el('span', 'n', String(n)));
      b.onclick = () => {
        sel.favTab = k === 'favs';
        if (sel.favTab && !favsLoaded) loadFavs();
        setVia(k === 'mine' ? 'local' : k === 'alone' ? 'roam' : 'server');
        paintTracks();
      };
      onlTabs.append(b);
    });
    if (!favsLoaded) loadFavs();
    const pub = tab === 'public';
    filtBtn.style.display = pub ? '' : 'none';
    refreshBtn.style.display = pub ? '' : 'none';
    manageBtn.style.display = tab === 'mine' ? '' : 'none';
    ipWrap.style.display = tab === 'mine' || tab === 'alone' ? 'none' : '';
    roamOpts.style.display = tab === 'alone' ? '' : 'none';
    if (tab !== 'alone') roamNote.style.display = 'none';
    paintFavBtn();
    if (!pub) {
      onl.classList.remove('filters-open');
      filtBtn.classList.remove('on');
    }
  }
  _onlReady = true;

  function openAssists() {
    const veil = el('div', 'pk-veil');
    const box = el('div', 'pk-box');
    const head = el('div', 'pk-head');
    const x = el('button', 'pk-x', '×');
    head.append(el('h3', null, tt('Assists')), x);
    const body = el('div', 'pk-body pk-pad');
    const was = assistPane.style.display;
    borrow(assistPane, body);
    assistPane.style.display = '';
    box.append(head, body);
    veil.append(box);
    document.body.append(veil);
    const close = () => {
      giveBack(assistPane);
      assistPane.style.display = was;
      veil.remove();
    };
    x.onclick = close;
    veil.onclick = e => { if (e.target === veil) close(); };
  }

  function layoutOnline(on) {
    wrap.style.display = on ? 'none' : '';
    onl.style.display = on ? '' : 'none';
    const parts = [[trkSearch, slotSearch], [directBox, slotDirect],
                   [srvBox, onlBody], [stepsBox, onlBody],
                   [trkHead, footSel], [favBtn, footSel], [carHead, footCar], [variantBox, footCar],
                   [pwField, footGo], [frField, footGo], [assistBtn, footGo], [driveBtn, footGo], [evoBtn, footGo],
                   [st, onlFoot]];
    evoBtn.style.display = on && sel.via !== 'roam' ? '' : 'none';
    if (on) {
      parts.forEach(([n, into]) => borrow(n, into));
      paintOnlTabs();
    } else {
      parts.forEach(([n]) => giveBack(n));
    }
  }
  // ⚠ computed BEFORE the assists block is added: it selects direct-child
  // label.f, and the assists fields live one level down so they cannot be
  // caught by the single-player show/hide.
  const spFields = sessionPane.querySelectorAll(':scope > .sess-grid > label.f');

  /* ---- assists ----------------------------------------------------------
     The game stores these in the profile (Saved Games\ACE\AssistSettings), so
     writing them is exactly what the in-game Assists page does: no patching,
     nothing in content.kspkg, and joining a server is unaffected because the
     server hashes CAR CONTENT, not the profile.
     ⚠ Damage is shown as a percentage because that is what the game shows;
     it is stored offset by one (0% == -1.0). assists.py does the conversion. */
  const asBadge = el('div', 'tiny dim assists-note');
  const asBody = el('div', 'assists-body');
  assistPane.append(asBadge, asBody);

  const penBox = el('div', 'sp-pen');
  assistPane.append(penBox);

  async function loadSpPenalties() {
    penBox.innerHTML = '';
    let pens = null;
    try {
      pens = await api('penalties');
    } catch (e) { return; }
    const info = pens && pens.client;
    if (!info) return;
    const isOff = info.state === 'off';
    const isOn = info.state === 'on';
    const head = el('div', 'sp-pen-head');
    head.innerHTML = `<b>${esc(tt('Single player penalties'))}</b><span class="tiny dim">`
      + esc(tt('now {state}', { state: isOff ? tt('off') : isOn ? tt('on') : String(info.state) })) + '</span>';
    penBox.append(head);
    penBox.append(el('div', 'tiny dim',
      tt('Cutting, speeding in the pits and so on, for your own offline sessions. This edits the game’s own content, so a Kunos update resets it.')));
    if (isOff || isOn) {
      const b = el('button', 'sm' + (isOn ? ' danger' : ''),
                   isOn ? tt('Turn penalties off') : tt('Turn penalties on'));
      b.onclick = async () => {
        b.disabled = true;
        const r = await api('penalties/set', { side: 'client', off: isOn });
        b.disabled = false;
        toast(r.ok ? tt('Single player penalties') + ': ' + tt(r.state || '')
                   : (r.error || tt('Failed')), !r.ok);
        loadSpPenalties();
      };
      penBox.append(b);
    }
  }

  const wallBox = el('div', 'sp-pen');
  assistPane.append(wallBox);

  /* Eifel free roam's invisible walls (map edge, GP ring, road blocks). The
     game's own collision, so a client-side archive edit, like penalties. */
  async function loadFreeroamWalls() {
    wallBox.innerHTML = '';
    let w = null;
    try { w = await api('freeroamwalls'); } catch (e) { return; }
    if (!w || !w.ok || !w.walls) return;
    const head = el('div', 'sp-pen-head');
    const label = w.state === 'off' ? tt('removed') : w.state === 'on' ? tt('in place')
      : tt('{n} of {total} removed', { n: w.removed, total: w.walls });
    head.innerHTML = `<b>${esc(tt('Free roam walls'))}</b><span class="tiny dim">`
      + esc(tt('now {state}', { state: label })) + '</span>';
    wallBox.append(head);
    wallBox.append(el('div', 'tiny dim',
      tt('The invisible walls that keep you inside the Eifel free roam map and off closed roads. Removing them lets you drive past the edge, where the map may simply end. A Kunos update puts them back.')));
    const removing = w.state !== 'off';
    const b = el('button', 'sm' + (removing ? ' danger' : ''),
                 removing ? tt('Remove walls') : tt('Put walls back'));
    b.onclick = async () => {
      b.disabled = true;
      const r = await api('freeroamwalls/set', { on: !removing });
      b.disabled = false;
      toast(r.ok ? (removing ? tt('Free roam walls removed') : tt('Free roam walls back in place'))
                 : (r.error || tt('Failed')), !r.ok);
      loadFreeroamWalls();
    };
    wallBox.append(b);
  }

  async function loadAssists() {
    const r = await api('assists', null, { quiet: true });
    asBody.innerHTML = '';
    if (!r || !r.ok) {
      asBadge.textContent = '';
      asBody.append(el('div', 'tiny dim', esc((r && r.error) || tt('Not available'))));
      return;
    }
    asBadge.textContent = tt('Applies to the game itself, not to a session - these are the same settings as the in-game Assists page.');
    const pending = {};
    const grid = el('div', 'assists-grid');
    function mkNum(key, label, val) {
      const l = el('label', 'f');
      const i = el('input');
      i.type = 'number'; i.min = '0'; i.max = '100'; i.value = val;
      i.onchange = () => { pending[key] = i.value; };
      l.append(el('span', null, label), i);
      return l;
    }
    grid.append(mkNum('damage_pct', tt('Damage %'), r.damage_pct),
                mkNum('stability_control', tt('Stability %'), r.stability_control));
    (r.toggles || []).forEach(t => {
      const l = el('label', 'f');
      const s = el('select');
      /* ⚠ Off/On only. RacingSetting has a third value, FREE (2), and it is
         the game's own name - but it belongs to the FIXED presets
         (Beginner/Rookie/Expert/Pro), where it means "this preset does not
         dictate this assist, use the driver's own". ACECM only ever writes
         the CUSTOM preset, which IS the driver's own setting, so offering
         Free here asked a question with no meaning. It is still shown if the
         file already holds it, rather than silently rewriting a value we did
         not put there. */
      const opts = [['off', tt('Off')], ['on', tt('On')]];
      if (t.value === 'free') opts.push(['free', tt('Free (from a preset)')]);
      opts.forEach(([v, lab]) => {
        const o = el('option', null, lab);
        o.value = v;
        if (v === t.value) o.selected = true;
        s.append(o);
      });
      s.onchange = () => { pending[t.name] = s.value; };
      l.append(el('span', null, esc(tt(t.label))), s);
      grid.append(l);
    });
    const save = el('button', 'sm primary', tt('Save assists'));
    save.onclick = async () => {
      if (!Object.keys(pending).length) { toast(tt('Nothing changed')); return; }
      save.disabled = true;
      const res = await api('assists', pending);
      save.disabled = false;
      if (!res || !res.ok) { toast((res && res.error) || tt('Could not save'), true); return; }
      toast(tt('Assists saved'));
      loadAssists();
    };
    asBody.append(grid, save);
    /* ⚠ Single-player penalties belong HERE, not on the Servers page. They
       are a property of your own client - "affects only your own
       singleplayer" - so sitting beside the dedicated-server switch made them
       read as a server setting. The server half stays on Servers, where it
       does belong. Appended last: it is a separate concern from the assists
       above it, and it writes to content.kspkg rather than the profile. */
    loadSpPenalties();
    loadFreeroamWalls();
  }

  /* ⚠ The grid's height is measured, never assumed. What sits above it is
     not a constant: the header can carry an attention banner, and the mode
     bar wraps to a second row in a narrow window - so every hard-coded
     subtraction was right at one size and wrong at the next, which is what
     made the page overflow on first open and while resizing. */
  function fitDrive() {
    // ⚠ _wanted too: _page is only set AFTER the page finishes building, so
    // every fit during the build bailed out here and the grid ran on the
    // calc() fallback - the page was never actually fitted except on resize
    if ((_wanted !== 'drive' && _wanted !== 'online') || !wrap.isConnected) return;
    const top = (wrap.style.display === 'none' ? onl : wrap)
      .getBoundingClientRect().top;
    // the .page bottom padding is the only thing below the grid
    const pad = parseFloat(getComputedStyle(p).paddingBottom) || 0;
    const h = Math.max(340, Math.round(innerHeight - top - pad));
    document.documentElement.style.setProperty('--drive-h', h + 'px');
  }
  // ⚠ Re-fit whenever anything ABOVE the grid changes size, not just the
  // window: the activity strip and the attention banner come and go on
  // their own, and a stale fit left the page scrolling by their height.
  // One observer per build, replacing the last - the old
  // addEventListener('resize') here added another listener every rebuild.
  if (driveScreen._ro) driveScreen._ro.disconnect();
  if (typeof ResizeObserver === 'function') {
    const ro = new ResizeObserver(() => fitDrive());
    ['header', '#activity', '#attention'].forEach(q => { const n = $(q); if (n) ro.observe(n); });
    driveScreen._ro = ro;
  }
  if (!driveScreen._onResize) {
    driveScreen._onResize = true;
    addEventListener('resize', () => driveScreen._fit && driveScreen._fit());
  }
  driveScreen._fit = fitDrive;
  requestAnimationFrame(fitDrive);

  loadAssists();

  function numInp(key, min, max) {
    const n = el('input');
    n.type = 'number';
    n.min = String(min);
    n.max = String(max);
    n.value = String(sel[key]);
    n.oninput = () => {
      const v = Number(n.value);
      if (!Number.isNaN(v)) sel[key] = v;
    };
    return n;
  }
  function editGrid() {
    openGrid({ cars: carModels(d.cars || []), grid: sel.grid, shuffle: sel.grid_shuffle, fill: sel.num_opponents,
      done: (grid, shuffle) => {
        sel.grid = grid;
        sel.grid_shuffle = shuffle;
        if (grid.length) sel.num_opponents = gridTotal(grid);
        if (extras.isConnected) paintExtras();
      } });
  }
  function paintExtras() {
    extras.innerHTML = '';
    const m = sel.game_mode;
    /* ⚠ The game's RACE TYPE toggle. A race is LAPS or TIME and the duration
       box has to follow it - we used to write LAPS unconditionally, so a
       timed race could not be set up here at all. */
    const raceBits = () => {
      const t = el('select');
      [['LAPS', tt('Laps')], ['TIME', tt('Time')]].forEach(([v, lab]) => {
        const o = el('option', null, lab);
        o.value = v;
        if (v === sel.race_type) o.selected = true;
        t.append(o);
      });
      t.onchange = () => { sel.race_type = t.value; paintExtras(); };
      return [mkf(tt('Race type'), t),
              sel.race_type === 'TIME'
                ? mkf(tt('Race (minutes)'), numInp('race_minutes', 1, 600))
                : mkf(tt('Race (laps)'), numInp('race_laps', 1, 200))];
    };
    const span = (label, node) => {
      const l = mkf(label, node);
      l.classList.add('span2');
      return l;
    };
    if (m === 'PRACTICE' || m === 'HOTLAP' || m === 'HOTSTINT' || m === 'TEST_DRIVE') {
      extras.append(span(tt('Duration (minutes)'), numInp('duration_min', 1, 600)));
    }
    if (aiModes.includes(m)) {
      extras.append(
        mkf(tt('Opponents\' cars'), (() => {
          const c = el('select');
          [['same', tt('Same car as you')], ['auto', tt('Of a similar level')], ['custom', tt('Your own grid')]].forEach(([v, lab]) => {
            const o = el('option', null, lab);
            o.value = v;
            if (sel.grid_mode === v) o.selected = true;
            c.append(o);
          });
          c.onchange = () => {
            sel.grid_mode = c.value;
            sel.single_make = c.value === 'same';
            paintExtras();
            if (c.value === 'custom' && !sel.grid.length) editGrid();
          };
          return c;
        })()),
        // the game's slider is min=1 max=32
        ...(sel.grid_mode === 'custom' ? [] : [mkf(tt('AI cars'), numInp('num_opponents', 1, 32))]),
        ...(sel.grid_mode === 'custom' ? [(() => {
          const l = el('div', 'f grid-f');
          l.append(el('span', null, tt('Grid')), gridField(sel.grid, editGrid));
          return l;
        })()] : []),
        // ⚠ the game's skill slider starts at 80, not 0 - anything lower has
        // no position on it
        mkf(tt('AI skill min'), numInp('skill_min', 80, 100)),
        mkf(tt('AI skill max'), numInp('skill_max', 80, 100)),
      );
      const agg = el('select');
      (d.aggressiveness || ['Safe', 'Normal', 'Competitive']).forEach(a => {
        const o = el('option', null, esc(tt(a)));
        o.value = a;
        if (a === sel.aggressiveness) o.selected = true;
        agg.append(o);
      });
      agg.onchange = () => { sel.aggressiveness = agg.value; };
      extras.append(span(tt('AI behaviour'), agg));
    }
    if (m === 'RACE_WEEKEND') {
      extras.append(
        mkf(tt('Practice (min)'), numInp('practice_min', 1, 240)),
        mkf(tt('Qualifying (min)'), numInp('quali_min', 1, 120)),
        mkf(tt('Warmup (min)'), numInp('warmup_min', 0, 60)),
        ...raceBits(),
      );
    }
    if (m === 'INSTANT_RACE') {
      extras.append(
        ...raceBits(),
        mkf(tt('Grid position (0=auto)'), numInp('starting_position', 0, 40)),
      );
    }
  }

  /* The chosen car, track or server, as a picture and two lines. ⚠ `open` is
     bound on EVERY paint, with the rest of it. */
  function paintHead(box, imgSrc, title, sub, open) {
    const has = !!imgSrc && !/[?&](id|folder)=(&|$)/.test(imgSrc);
    // (the same picture is left alone: made again it would blink)
    let pic = box.querySelector('img');
    if (!pic || box.dataset.pic !== imgSrc || !has) {
      box.dataset.pic = imgSrc;
      const none = () => el('div', 'dp-none', icon(box === carHead ? ICON.car : ICON.track, 44));
      pic = has ? el('img') : none();
      if (has) {
        pic.alt = '';
        pic.onerror = () => { const n = none(); pic.replaceWith(n); };
        pic.src = imgSrc;
      }
      box.replaceChildren(pic);
    }
    const old = box.querySelector('.dp-bar');
    if (old) old.remove();
    const bar = el('div', 'dp-bar');
    const t = el('div', 'grow');
    t.innerHTML = `<b>${esc(title || tt('Nothing selected'))}</b><div class="dp-sub">${esc(sub || '')}</div>`;
    t.firstChild.title = title || '';
    bar.append(t);
    if (open) bar.append(el('span', 'dp-kebab', tt(has ? 'Change' : 'Choose')));
    box.append(bar);
    box.onclick = open || null;
    box.title = open ? tt('Click to choose') : '';
    if (open) {
      box.tabIndex = 0;
      box.setAttribute('role', 'button');
      box.onkeydown = e => { if ((e.key === 'Enter' || e.key === ' ') && !e.ctrlKey) { e.preventDefault(); open(); } };
    } else {
      box.removeAttribute('tabindex');
      box.removeAttribute('role');
      box.onkeydown = null;
    }
  }

  /* The common list of cars, with only what may be driven where one is going. */
  function carChoices() {
    const allow = allowedCars();
    return carModels((d.cars || []).filter(c => !allow || carAllowed(c, allow)));
  }
  function pickCar() {
    const list = carsData.list = carChoices();
    const now = carOf(sel.car);
    openPicker(tt('Choose a car'), {
      ...carsList(() => list), id: 'pick-cars', now: now ? now.model || now.id : '',
      empty: x => (list.length ? carsEmpty(x) : { title: allowedCars() ? tt('No cars allowed on this server') : tt('No cars') }),
      open: m => chooseCar(m, true),
    });
  }
  /* byText: a version named in the filter ("kouki") is the one that is meant. */
  function chooseCar(m, byText) {
    const text = byText ? Query.norm(libState('pick-cars').text).split(' ').filter(Boolean) : [];
    const said = m.presets.find(x => x.variant && text.some(w => Query.norm(x.variant).includes(w)));
    // (the same car again keeps its version)
    const same = m.presets.find(x => x.id === sel.car);
    driveScreen.now.setCar((said || same || m.presets.find(x => x.id === carsData.variant[m.model]) || m.presets[0]).id);
  }
  function pickTrackDialog() {
    const list = tracksData.list = trackItems(d.tracks);
    const now = pickedTrack();
    openPicker(tt('Choose a track'), {
      ...tracksList(() => list), id: 'pick-tracks', now: now ? trackItems([now])[0].key : '',
      empty: x => (list.length ? tracksEmpty(x) : { title: d.tracks_error || tt('No tracks') }),
      open: x => driveScreen.now.setTrack(x),
    });
  }

  function ownTrack(s) {
    const map = (driveLocal && driveLocal.track_map) || {};
    const name = String(s.track || '').trim();
    return !name || !!map[name];
  }
  function ownCarOn(s) {
    const ids = new Set((driveLocal && driveLocal.car_ids) || []);
    const cars = s.cars || [];
    if (!cars.length) return true;
    return cars.some(id => {
      if (ids.has(id)) return true;
      const c = carOf(id);
      return !!(c && ((c.model && ids.has(c.model)) || ids.has(c.id)));
    });
  }
  function isAcecm(s) {
    const ip = s.server_ip || '';
    if (brTags[ip] && brTags[ip].hosted) return true;
    return /\[ACECM\]/i.test(String(s.name || ''));
  }
  /* A server the EvoForge directory told us about. Unlike isAcecm this is
     not guesswork from the name: drive sets source='evoforge' on the row when
     the directory matched it by address, and only those rows carry share_url
     - the operator's own http share for the modded track they run. */
  function isEvoforge(s) {
    return String(s.source || '') === 'evoforge';
  }
  function tagDriveIps(rows) {
    const ips = [...new Set(rows.map(s => s.server_ip).filter(Boolean))];
    const need = ips.filter(ip => !brTags[ip]);
    if (!need.length) return;
    need.slice(0, 72).forEach(ip => { brTags[ip] = { pending: true }; });
    (async () => {
      const batch = need.slice(0, 72);
      for (let i = 0; i < batch.length; i += 24) {
        const chunk = batch.slice(i, i + 24);
        try {
          const qs = chunk.map(ip => 'ip=' + encodeURIComponent(ip)).join('&');
          const r = await fetch('/api/browser/tag?' + qs).then(x => x.json());
          Object.assign(brTags, (r && r.hosts) || {});
        } catch (e) {}
        if (sel.via === 'server') paintServers();
        if (sel.via === 'local') paintLocal();
      }
    })();
  }

  function paintSrvFilters() {
    // shown with the server list, which is inline - only the car and the
    // single-player track use the card-and-dialog form
    srvFilters.style.display = sel.via === 'server' ? '' : 'none';
    // the Free roam tab lists free roam servers and nothing else
    if (srvFilters._mode) {
      srvFilters._mode.style.display = sel.roam ? 'none' : '';
      srvFilters._maps.style.display = sel.roam ? '' : 'none';
    }
    if (sel.via !== 'server' || srvFilters.dataset.ready) return;
    srvFilters.dataset.ready = '1';
    const sort = el('select');
    [['players', tt('Most players')], ['ping', tt('Lowest ping')],
     ['name', tt('Name')], ['track', tt('Track')]].forEach(([v, lab]) => {
      const o = el('option', null, lab);
      o.value = v;
      if (v === driveFilter.sort) o.selected = true;
      sort.append(o);
    });
    sort.onchange = () => { driveFilter.sort = sort.value; paintServers(); };
    const modeSel = srvFilters._mode = el('select');
    modeSel.style.display = sel.roam ? 'none' : '';
    modeSel.title = tt('Free roam servers are open maps to drive around; the rest run practice, qualifying and race sessions');
    [['', tt('All modes')], ['roam', tt('Free roam')], ['race', tt('Sessions')]].forEach(([v, lab]) => {
      const o = el('option', null, lab);
      o.value = v;
      if (v === (driveFilter.mode || '')) o.selected = true;
      modeSel.append(o);
    });
    modeSel.onchange = () => { driveFilter.mode = modeSel.value; paintServers(); };
    const pwSel = el('select');
    pwSel.setAttribute('aria-label', tt('Password'));
    [['', tt('With or without password')], ['no', tt('Without password')], ['yes', tt('Only with password')]].forEach(([v, lab]) => {
      const o = el('option', null, esc(lab));
      o.value = v;
      o.selected = v === driveFilter.password;
      pwSel.append(o);
    });
    pwSel.onchange = () => { driveFilter.password = pwSel.value; paintServers(); };
    const chk = (key, lab) => {
      const l = el('label', 'ctl');
      const c = el('input');
      c.type = 'checkbox';
      c.checked = !!driveFilter[key];
      c.onchange = () => { driveFilter[key] = c.checked; paintServers(); };
      l.append(c, el('span', null, lab));
      return l;
    };
    const maps = srvFilters._maps = chk('customMap', tt('Custom maps only'));
    maps.style.display = sel.roam ? '' : 'none';
    srvFilters.append(sort, modeSel, pwSel, maps,
      chk('hideFull', tt('Hide full')),
      chk('hasPlayers', tt('Has players')),
      chk('haveTrack', tt('Track I have')),
      chk('haveCar', tt('Car I have')),
      chk('acecmOnly', tt('ACECM only')),
      chk('evoforgeOnly', tt('EvoForge only')));
    if (!driveLocal) {
      api('browser/local').then(l => { driveLocal = l || {}; paintServers(); });
    }
    // The public list is fetched separately so the rest of Drive can draw
    // straight away - same late-load shape as browser/local above. Guarded
    // so the filter checkboxes repainting cannot start a second fetch.
    if (d.servers_pending && !d._srvFetch) loadServers();
  }
  function loadServers() {
    d._srvFetch = true;
    {
      api('drive/servers').then(r => {
        d._srvFetch = false;
        if (!r || r.error) {
          d.servers_pending = false;
          // ⚠ keep captured_at: without it the live feed's newer-list check
          // would fire again on every tick and refetch forever
          d.servers_meta = { error: (r && r.error) || tt('Could not load the list'),
                             captured_at: (d.servers_meta || {}).captured_at };
        } else {
          expandPool(r);
          d.servers = r.servers || [];
          d.servers_meta = r.servers_meta || {};
          d.servers_pending = false;
        }
        paintOnlTabs();
        // the user may have clicked away, or switched to a different source
        if (_wanted !== (online ? 'online' : 'drive') || !p.isConnected) return;
        defaultServer();
        // (the list on screen may be another tab's by now)
        if (sel.via === 'server') { paintServers(); paintVia(); }
        runRepeat();
      });
    }
  }

  /* A server row carries the same track photo the Single player track list
     uses - the track is how you recognise a server at a glance, and a wall of
     text rows was the thing that made this list hard to read. */
  function trackThumb(track) {
    const img = el('img');
    img.loading = 'lazy';
    img.alt = '';
    img.src = 'api/thumb/track?small=1&folder=' + encodeURIComponent(track || '');
    img.onerror = () => { img.style.visibility = 'hidden'; };
    return img;
  }

  function paintServers() {
    paintSrvFilters();
    delete trkList.dataset.built;
    trkCol.querySelector('h2').textContent = tt('Public servers');
    trkSearch.placeholder = tt('Filter name, track, car…');
    const q = (trkSearch.value || '').toLowerCase();
    driveFilter.server = trkSearch.value;
    trkList.innerHTML = '';
    if (sel.favTab) {
      trkSearch.placeholder = tt('Filter favourites…');
      if (!favs.length) {
        trkList.append(el('div', 'empty', favsLoaded
          ? tt('No favourites yet. Pick a server, or type an address in Add by IP, and press ☆.')
          : tt('Loading…')));
        if (!favsLoaded) loadFavs();
        return;
      }
      paintFavs(trkList);
      return;
    }
    const meta = d.servers_meta || {};
    if (!(d.servers || []).length) {
      // ⚠ "still coming" and "there are none" are different things to say.
      // Showing the empty-state while the fetch is in flight read as though
      // the list had failed, a moment before it appeared.
      // ⚠ el() sets innerHTML: the hint/error text comes from the lobby side
      trkList.append(el('div', 'empty', esc(
        d.servers_pending ? tt('Loading public servers…')
        : (tt(meta.hint || '') || meta.error
           || tt('No public list yet. Press Refresh.')))));
      return;
    }
    const num = v => (typeof v === 'number' ? v : 0);
    let rows = (d.servers || []).filter(s => {
      if (driveFilter.hideFull && num(s.players) >= num(s.max_players)
          && num(s.max_players) > 0) return false;
      if (driveFilter.password && !!s.locked !== (driveFilter.password === 'yes')) return false;
      const kind = sel.roam ? 'roam' : driveFilter.mode;
      if (kind === 'roam' && !s.free_roam) return false;
      if (kind === 'race' && s.free_roam) return false;
      if (sel.roam && driveFilter.customMap && String(s.track || '').toLowerCase() === 'eifel') return false;
      if (driveFilter.hasPlayers && num(s.players) < 1) return false;
      if (driveFilter.haveTrack && !ownTrack(s)) return false;
      if (driveFilter.haveCar && !ownCarOn(s)) return false;
      if (driveFilter.acecmOnly && !isAcecm(s)) return false;
      if (driveFilter.evoforgeOnly && !isEvoforge(s)) return false;
      if (!q) return true;
      const blob = [s.name, s.track, s.layout, s.game_mode, s.server_ip]
        .concat(s.cars || []).join(' ').toLowerCase();
      return blob.includes(q);
    });
    rows.sort((a, b) => {
      if (driveFilter.sort === 'ping')
        return (num(a.ping) || 9999) - (num(b.ping) || 9999);
      if (driveFilter.sort === 'track')
        return String(a.track || '').localeCompare(String(b.track || ''));
      if (driveFilter.sort === 'name')
        return String(a.name || '').localeCompare(String(b.name || ''));
      return num(b.players) - num(a.players);
    });
    if (!rows.length) {
      trkList.append(el('div', 'empty',
        tt('No matches. Loosen the filters above.')));
      return;
    }
    const shown = rows.slice(0, 250);
    trkList.append(srvHead(rows.length > shown.length
      ? tt('Showing {n} of {total}', { n: shown.length, total: rows.length }) : String(rows.length)));
    shown.forEach(s => {
      const on = (sel.server_id && s.id === sel.server_id)
        || (sel.server_ip && s.server_ip === sel.server_ip
            && Number(s.server_tcp_port) === Number(sel.server_tcp_port));
      const r = el('div', 'drive-row srv' + (on ? ' on' : ''));
      r.dataset.ip = s.server_ip || '';
      const t = el('div', 'grow');
      const name = el('div', 'name');
      name.append(el('span', 'nm',
        esc(s.name || tt('(unnamed)'))));
      if (s.locked) name.append(el('span', 'pill locked', tt('password')));
      if (s.free_roam && !sel.roam) name.append(el('span', 'pill roam', tt('Free roam')));
      if (sel.roam && String(s.track || '').toLowerCase() !== 'eifel') {
        const pill = el('span', 'pill roam', tt('Custom map'));
        pill.title = tt('You need this map installed to join');
        name.append(pill);
      }
      if (isAcecm(s)) {
        name.append(el('span', 'pill acecm', '<i class="dot"></i>ACECM'));
      }
      if (isEvoforge(s)) {
        const pill = el('span', 'pill evo', 'EvoForge');
        pill.title = s.share_url
          ? tt('shares its content at {url}', { url: s.share_url })
          : tt('listed in the EvoForge directory');
        name.append(pill);
      }
      const sub = el('div', 'tiny dim',
        [esc(s.track || tt('no data')), esc(s.layout || ''), s.ping ? esc(s.ping) + ' ms' : ''].filter(Boolean).join(' · '));
      t.append(name, sub);
      const full = num(s.max_players) > 0 && num(s.players) >= num(s.max_players);
      const pct = num(s.max_players) ? Math.min(100,
        Math.round(100 * num(s.players) / num(s.max_players))) : 0;
      const ply = el('div', 'cell ply' + (num(s.players) ? ' live' : '')
        + (full ? ' full' : ''),
        `<span><b>${esc(s.players || 0)}</b>/${esc(s.max_players || 0)}</span>`
        + `<i><u style="width:${pct}%"></u></i>`);
      const carsC = el('div', 'cell dim', esc(carsShort(s)));
      carsC.title = (s.cars || []).map(carLabel).join(', ');
      const get = el('button', 'sm', tt('Get content'));
      get.title = s.share_url
        ? tt('Download this track from {url}', { url: s.share_url })
        : tt('Ask this host\'s ACECM for anything you are missing');
      get.onclick = ev => {
        ev.stopPropagation();
        contentFrom({
          server_ip: s.server_ip,
          server_tcp_port: s.server_tcp_port,
          track: s.track || '',
          share_url: s.share_url || '',
          name: s.name || '',
        });
      };
      r.append(trackThumb(s.track), t, ply, carsC, get);
      r.title = tt('Double click joins');
      r.onclick = () => {
        const go = twice(s.id);
        sel.server_id = s.id;
        sel.server_ip = s.server_ip;
        sel.server_tcp_port = s.server_tcp_port;
        sel.server_udp_port = s.server_udp_port;
        const allow = allowedCars();
        if (allow && sel.car && !allow.has(sel.car)) sel.car = '';
        paintServers();
        paintSelected();
        paintVia();
        fitDrive();
        if (go) driveBtn.click();
      };
      trkList.append(r);
    });
    tagDriveIps(shown);
  }

  /* Column titles; Server and Players sort, like any server browser. */
  function srvHead(count) {
    const h = el('div', 'drive-row srv srv-head');
    const col = (lab, key) => {
      const c = el('div', 'cell' + (key ? ' sort' : '')
        + (key && driveFilter.sort === key ? ' on' : ''), lab);
      if (key) c.onclick = () => { driveFilter.sort = key; paintServers(); };
      return c;
    };
    h.append(el('div', 'cell dim', ''), col(esc(tt('Server · {n}', { n: count })), 'name'),
             col(tt('Players'), 'players'), col(tt('Cars')), el('div', 'cell', ''));
    return h;
  }

  const isRoamServer = s => String(s.game_mode || '').toUpperCase().endsWith('FREEROAM');

  /* The start places of the map picked: asked for once each time it changes. */
  async function loadRoamMap() {
    const map = sel.fr_map;
    roamInfo = { map, loading: true, spawns: [], traffic: true };
    let m;
    try { m = await api('freeroam/map?track=' + encodeURIComponent(map)); } catch (e) { m = null; }
    if (sel.fr_map !== map) return;
    roamInfo = Object.assign({ spawns: [], traffic: true }, m || { error: tt('Could not read this map') }, { map });
    if (sel.via === 'roam') { paintAlone(); paintSelected(); }
  }

  /* Free roam alone: pick where you start, the map's own places. */
  function paintAlone() {
    srvFilters.style.display = 'none';
    delete trkList.dataset.built;
    const q = (trkSearch.value || '').toLowerCase();
    const own = sel.fr_map;
    if (own && roamInfo.map !== own) loadRoamMap();
    const places = own ? roamInfo.spawns : (d.fr_places || []);
    const need = own ? d.fr_maps_need : '';
    roamNote.textContent = need || (own && !roamInfo.loading && !roamInfo.traffic
      ? tt('This map has no roads for traffic, so there is none.') : '');
    roamNote.classList.toggle('need', !!need);
    roamNote.style.display = roamNote.textContent ? '' : 'none';
    trkList.innerHTML = '';
    if (!places.length) {
      trkList.append(el('div', 'empty', own
        ? (roamInfo.loading ? tt('Reading the map…') : esc(roamInfo.error || tt('This map has no places to start from')))
        : tt('No start places found. They come with the dedicated server (free, on Steam): install it, or set its folder in Settings.')));
      return;
    }
    if (!places.includes(sel.fr_start)) sel.fr_start = places[0];
    places.filter(n => n.toLowerCase().includes(q)).forEach(n => {
      const r = el('div', 'drive-row' + (n === sel.fr_start ? ' on' : ''));
      const t = el('div', 'grow');
      t.append(el('div', 'name', esc(n)), el('div', 'tiny dim', esc(own || 'Eifel')));
      r.append(trackThumb(roamFolder()), t);
      r.onclick = () => { sel.fr_start = n; paintAlone(); paintSelected(); };
      trkList.append(r);
    });
  }

  function roamFolder() {
    const m = roamMaps.find(x => x.name === sel.fr_map);
    return m ? m.folder : 'Eifel';
  }

  function newRoamServer() {
    _newServer = { game_mode: 'FREEROAM', name: tt('Free roam') };
    go('servers');
  }

  function paintLocal() {
    srvFilters.style.display = 'none';
    delete trkList.dataset.built;
    trkCol.querySelector('h2').textContent = tt('My servers');
    trkSearch.placeholder = tt('Filter your servers…');
    const q = (trkSearch.value || '').toLowerCase();
    trkList.innerHTML = '';
    const rows = (d.local_servers || []).filter(s => {
      if (sel.roam && !isRoamServer(s)) return false;
      if (!q) return true;
      const blob = [s.name, s.track, s.layout, s.game_mode]
        .concat(s.cars || []).join(' ').toLowerCase();
      return blob.includes(q);
    });
    if (!rows.length) {
      const e = el('div', 'empty', sel.roam
        ? tt('No free roam server yet. Host Eifel, or any map you have installed.')
        : tt('No servers of your own yet. Create one in My servers, then come back.'));
      if (sel.roam) {
        sel.local_id = '';
        const b = el('button', 'primary', tt('New free roam server'));
        b.style.cssText = 'display:block;margin:12px auto 0';
        b.onclick = newRoamServer;
        e.append(b);
      }
      trkList.append(e);
      return;
    }
    if (rows[0] && !rows.some(s => s.id === sel.local_id)) sel.local_id = (rows.find(s => s.running) || rows[0]).id;
    rows.forEach(s => {
      const on = s.id === sel.local_id;
      const r = el('div', 'drive-row' + (on ? ' on' : ''));
      const t = el('div', 'grow');
      const name = el('div', 'name');
      name.append(document.createTextNode(s.name || tt('(unnamed)')));
      name.append(el('span', 'pill acecm', '<i class="dot"></i>ACECM'));
      if (s.running) name.append(el('span', 'pill on', tt('running')));
      if (s.no_lobby) name.append(el('span', 'pill warn', tt('private')));
      const sub = el('div', 'tiny dim',
        [esc(s.track || tt('no data')), esc(s.layout || ''), esc(carsLine(s)), esc(`${tt('port')} ${s.tcp_port}`),
          s.clients != null ? esc(`${s.clients}/${s.max_players || 0}`) : ''].filter(Boolean).join(' · '));
      t.append(name, sub);
      const listB = el('button', 'sm' + (s.listed ? '' : ' primary'),
                       s.listed ? tt('Listed') : tt('List in browser'));
      listB.title = tt('Write the lobby advertisement and start the proxy so this row appears in Multiplayer');
      listB.onclick = async ev => {
        ev.stopPropagation();
        const r = await api('drive/list', { id: s.id });
        toast(r.ok
          ? ((r.ad && r.ad.track)
            ? tt('Listed') + `: ${r.ad.name} · ${r.ad.track}`
            : tt('Listed in the lobby'))
          : (r.error || tt('Could not list')), !r.ok);
        if (r.ok) driveAgain();
      };
      r.append(trackThumb(s.track), t, listB);
      r.onclick = () => {
        sel.local_id = s.id;
        const allow = allowedCars();
        if (allow && sel.car && !carAllowed(carOf(sel.car) || {id: sel.car}, allow))
          sel.car = '';
        paintLocal();
        paintSelected();
        paintVia();
      };
      trkList.append(r);
    });
  }

  function paintTracks() {
    if (sel.via === 'server') { paintServers(); return; }
    if (sel.via === 'local') { paintLocal(); return; }
    if (sel.via === 'roam') { paintAlone(); return; }
    srvFilters.style.display = 'none';
    trkCol.querySelector('h2').textContent = tt('Track');
  }

  function paintSelected() {
    const c = carOf(sel.car);
    // ⚠ here, not on a row's onclick: the car can change through several
    // paths (row click, server filter clearing it, a restored pick) and only
    // this runs for all of them - hooking one click handler meant the picker
    // never appeared at all.
    if (paintSelected._lastCar !== sel.car) {
      paintSelected._lastCar = sel.car;
      drawSpecs(sel.car);
      drawLivery(sel.car);
    }
    paintVariants();
    if (driveScreen.now && driveScreen.now.panel) driveScreen.now.panel.paint();
    /* ⚠ make=1 and a bust token, for this ONE card only. A livery change
       asks for a picture that has never been rendered, so without make=1 the
       server falls back to the plain model render and you keep looking at the
       old colour under the words "saved". The token is what gets past the
       browser's own cache, since the URL is otherwise identical. */
    paintHead(carHead,
      'api/thumb/car?make=1&id=' + encodeURIComponent((c && (c.model || c.id)) || '')
        + '&preset=' + encodeURIComponent((c && c.id) || '')
        + (thumbBust ? '&t=' + thumbBust : '') + picV(),
      c ? c.base_label || c.label : tt('Pick a car'),
      carSub(), pickCar);
    paintSub();
    if (sel.via === 'server') {
      const s = serverOf();
      paintHead(trkHead,
        'api/thumb/track?folder=' + encodeURIComponent((s && s.track) || ''),
        s ? s.name : tt('Pick a public server'),
        // ⚠ A direct address we know nothing about must not borrow the
        // shape of a real entry - "0/0 · all cars" reads as an empty server
        // that allows everything, when the truth is we have not been told.
        s ? ((s.direct && !s.track && !s.max_players)
             ? `${s.server_ip}:${s.server_tcp_port} · ${tt('details unknown')}`
             : `${s.track || ''} · ${s.players || 0}/${s.max_players || 0}`
               + ` · ${carsLine(s)}`
               + (s.locked ? ' · ' + tt('password') : '')) : '',
        null);
      showTrackList(true);
      return;
    }
    if (sel.via === 'local') {
      const s = localOf();
      paintHead(trkHead,
        'api/thumb/track?folder=' + encodeURIComponent((s && s.track) || ''),
        s ? s.name : tt('Pick your server'),
        s ? `${s.track || ''} · ${tt('port')} ${s.tcp_port}`
          + ` · ${carsLine(s)}`
          + ' · ' + tt(s.running ? 'running' : 'stopped')
          + (s.no_lobby ? ' · ' + tt('private') : '') : '',
        null);
      showTrackList(true);
      return;
    }
    if (sel.via === 'roam') {
      paintHead(trkHead, 'api/thumb/track?folder=' + encodeURIComponent(roamFolder()),
                sel.fr_start || tt('Pick a start place'), (sel.fr_map || 'Eifel') + ' · ' + tt('free roam alone'), null);
      showTrackList(true);
      return;
    }
    const t = pickedTrack();
    const x = t && trackItems([t])[0];
    paintHead(trkHead,
      'api/thumb/track?folder=' + encodeURIComponent((t && t.track) || ''),
      t ? t.track : tt('Pick a track'),
      x ? [x.layout, x.length ? trackKm(x.length) : ''].filter(Boolean).join(' · ') : '',
      pickTrackDialog);
    paintLayouts(t);
    showTrackList(false);
  }

  /* The other layouts of the track, one click away. */
  function paintLayouts(now) {
    layoutBox.innerHTML = '';
    const all = now ? trackItems((d.tracks || []).filter(x => x.track === now.track)) : [];
    layoutBox.hidden = all.length < 2;
    if (layoutBox.hidden) return;
    const s = el('select');
    s.title = tt('Layout');
    s.setAttribute('aria-label', tt('Layout'));
    all.forEach((x, i) => { const o = el('option', null, esc(x.layout || x.track)); o.value = i; o.selected = x.raw === now; s.append(o); });
    s.onchange = () => driveScreen.now.setTrack(all[s.value]);
    layoutBox.append(s);
  }

  /* Servers keep the old inline list; a track uses the card + dialog.

     ⚠ Both live in the same column and the same three nodes, so whichever
     mode paints last decides what is on screen - leaving this to the picker
     alone meant switching from Public servers back to Single player left the
     server list sitting under the track card. */
  function showTrackList(inline) {
    srvBox.classList.toggle('has-list', !!inline);
    // ⚠ said HERE, on every repaint: whichever mode painted last decides
    srvFilters.style.display = sel.via === 'server' ? '' : 'none';
    trkSearch.style.display = inline ? '' : 'none';
    trkList.style.display = inline ? '' : 'none';
    trkSearch.placeholder = sel.via === 'server'
      ? tt('Filter name, track, car…')
      : (sel.via === 'local' ? tt('Filter your servers…')
        : tt('Filter places…'));
  }

  function paintVia() {
    paintDirect();
    if (_onlReady) paintFavBtn();
    paintSaved();
    const on = sel.via !== 'sp';
    spFields.forEach(n => { n.style.display = on ? 'none' : ''; });
    extras.style.display = on ? 'none' : '';
    outBox.hidden = on;
    layoutOnline(on);
    paintFreeRoam();
    if (sel.via === 'server') {
      const s = serverOf();
      driveBtn.textContent = tt('Join');
      pwField.style.display = (s && s.locked) ? '' : 'none';
    } else if (sel.via === 'local') {
      const s = localOf();
      driveBtn.textContent = s && !s.running ? tt('Start & Join') : tt('Join');
      pwField.style.display = (s && s.locked) ? '' : 'none';
    } else if (sel.via === 'roam') {
      pwField.style.display = 'none';
      driveBtn.textContent = tt('Drive');
    } else {
      pwField.style.display = 'none';
      driveBtn.textContent = tt('Drive');
      paintExtras();
    }
    paintTracks();
    paintSelected();
    if (lastJob) onDrive(lastJob);
  }

  let trkSearchT = 0;
  trkSearch.oninput = () => {
    clearTimeout(trkSearchT);
    trkSearchT = setTimeout(paintTracks, 80);
  };
  const changed = () => { if (driveScreen.now && driveScreen.now.panel) driveScreen.now.panel.paint(); };
  mode.onchange = () => { sel.game_mode = mode.value; paintExtras(); };
  weather.onchange = () => { sel.weather = weather.value; };
  grip.onchange = () => { sel.grip = grip.value; };
  hour.onchange = () => { sel.tod_hour = Number(hour.value); };
  // whatever changes in the session: is it still the saved combination?
  // (a microtask, after the handler of the field itself)
  for (const ev of ['input', 'change']) sessionPane.addEventListener(ev, () => queueMicrotask(changed));
  /* The fields say what sel holds, after a combination is put in. */
  function syncForm() {
    for (const [n, k] of [[mode, 'game_mode'], [weather, 'weather'], [grip, 'grip'], [hour, 'tod_hour'], [tmult, 'time_mult']]) {
      const v = String(sel[k]);
      if (![...n.options].some(o => o.value === v)) { const o = el('option', null, esc(enumLabel(v))); o.value = v; n.append(o); }
      n.value = v;
    }
    paintRoamOpts();
  }

  /* What POST /api/drive takes. */
  function body() {
    const out = {};
    for (const k of PICK_KEYS) out[k] = sel[k];
    return { ...out, custom_track: sel.custom_track || '', fr_place: sel.fr_start, password: sel.password };
  }
  /* The same, to keep: no password, and the names of what it points to. */
  function pickNow() {
    const { password, ...out } = body();
    const c = carOf(sel.car);
    if (c) out.car_name = c.label;
    if (sel.via === 'sp') { const x = pickedTrack(); if (x) Object.assign(out, { track: x.folder || x.track, layout: x.layout || '' }); }
    else if (sel.via !== 'roam') { const v = sel.via === 'local' ? localOf() : serverOf(); if (v) out.server_name = v.name; }
    return out;
  }
  const words = (pick, at) => pickWords(pick, { cars: carOf, anyCar: (d.cars || []).length > 0, tracks: d.tracks || [], at });

  /* The screen, for its lists, the palette and the keyboard. ⚠ Always asked
     for by driveScreen.now: a rebuild leaves the old one behind. */
  const now = driveScreen.now = {
    sel, words, pick: pickNow, sig: (x, at) => pickSig(x, d.tracks || [], at),
    page: online ? 'online' : 'drive',
    shown: () => p.isConnected && _wanted === now.page,
    setCar(id) { sel.car = id; const c = carOf(id); if (c && c.model) carsData.variant[c.model] = id; paintSelected(); },
    setTrack(x) { Object.assign(sel, trackPick(x)); paintSelected(); },
    repaint() { paintSelected(); },
    /* Put a pick in: what is said in it, the rest as it was. */
    apply(pick, o) {
      const put = pickToSel(pick, o);
      if (!online && !sel.roam && put.via === 'sp') {
        Object.assign(sel, put);
        settlePick();
        syncForm();
        paintVia();
      } else openPick(put);
    },
    /* Press the button. False: it cannot be pressed now, and why was said. */
    start() {
      if (driveBtn.disabled) { toast(tt('Something is already starting'), true); return false; }
      driveBtn.click();
      return true;
    },
    /* Put a pick in and start it, on whatever page that is. */
    repeat(pick, o) {
      const via = pick.via || 'sp', page = via === 'server' || via === 'local' ? 'online' : 'drive';
      if (via === 'sp' && !online && !sel.roam) { now.apply(pick, o); now.start(); return; }
      _repeat = { pick, page, at: Date.now() };
      openPick(pickToSel(pick, o));
    },
    canStart: () => !driveBtn.disabled && !jobBusy(lastJob),
    luck: drawLots,
    /* When the launch under way began, or 0. */
    launching: () => (lastJob && jobBusy(lastJob) && lastJob.kind !== 'capture' ? lastJob.started || 0 : 0),
  };

  /* ---- surprise me: from the views chosen, leaving what is locked ------ */
  const luckRow = el('div', 'luck');
  const luckBtn = el('button', null, icon(ICON.dice, 16) + `<span>${esc(tt('Surprise me'))}</span>`);
  const luckFrom = el('button', 'ghost');
  luckFrom.setAttribute('aria-haspopup', 'menu');
  luckRow.append(luckBtn, luckFrom);
  function paintLuck() {
    luckBtn.disabled = surprise.lockCar && surprise.lockTrack;
    luckBtn.title = luckBtn.disabled ? tt('The car and the track are both locked') : tt('Draws a car and a track. The lock keeps one of them.');
    const a = surprise.cars && surprise.label('cars'), b = surprise.tracks && surprise.label('tracks');
    luckFrom.innerHTML = `<span>${esc([a && tt('Cars: {view}', { view: a }), b && tt('Tracks: {view}', { view: b })].filter(Boolean).join(' · ') || tt('From everything'))}</span>` + icon(ICON.down, 13);
    luckFrom.title = tt('Choose which cars and tracks it draws from');
  }
  function drawLots() {
    const free = sel.via === 'sp';
    const got = {};
    if (!surprise.lockCar) {
      const all = surprise.from('cars', carChoices());
      const now = (carOf(sel.car) || {}).model;
      const rest = all.filter(m => m.model !== now);
      if (!all.length) { toast(allowedCars() ? tt('None of the cars it draws from is allowed on this server') : tt('There is no car in "{view}"', { view: surprise.label('cars') }), true); return false; }
      got.car = anyOf(anyOf(rest.length ? rest : all).presets).id;
    }
    if (free && !surprise.lockTrack) {
      const all = surprise.from('tracks', trackItems(d.tracks)), t = pickedTrack();
      const rest = all.filter(x => x.raw !== t);
      if (!all.length) { toast(tt('There is no track in "{view}"', { view: surprise.label('tracks') }), true); return false; }
      Object.assign(got, trackPick(anyOf(rest.length ? rest : all)));
    }
    if (!Object.keys(got).length) { toast(tt('The car and the track are both locked'), true); return false; }
    Object.assign(sel, got);
    paintSelected();
    return true;
  }
  luckBtn.onclick = drawLots;
  luckFrom.onclick = () => {
    const items = kind => surprise.choices(kind).map(v => {
      const schema = kind === 'cars' ? CAR_FIELDS : TRACK_FIELDS;
      return { label: v.name, on: Query.canon(v.q, schema) === Query.canon(surprise[kind], schema), run: () => { surprise[kind] = v.q; paintLuck(); } };
    });
    openMenu(luckFrom, [{ head: tt('Cars') }, ...items('cars'), { head: tt('Tracks') }, ...items('tracks')]);
  };
  paintLuck();

  if (!online) {
    now.panel = combosPanel(now);
    leftCol.append(luckRow, now.panel.root);
  }
  // no room for the lists in the other layouts: a menu
  const saved = el('button', null, `<span>${esc(tt('Combinations'))}</span>` + icon(ICON.down, 13));
  saved.setAttribute('aria-haspopup', 'menu');
  saved.onclick = () => combosMenu(saved, now);
  if (_wanted === now.page) $('#hdr').replaceChildren(saved);
  function paintSaved() { saved.hidden = !combos.ready || sel.via === 'sp'; }
  paintSaved();
  Promise.all([combos.load(), userMeta.load(), launches.load()]).then(() => {
    if (!p.isConnected) return;
    paintSaved();
    paintLuck();
    changed();
  });
  // the lists' figures, for the pickers and the views of "Surprise me"
  api('cars/specs', null, { quiet: true }).then(r => { if (r && r.specs && Object.keys(r.specs).length) carsData.specs = r.specs; });

  paintVia();

  /* What the button is going to do, or what it lacks. */
  function goHint(open) {
    const v = sel.via;
    if (v === 'local' && !(sel.car && localOf())) return tt('Pick your ACECM server and an allowed car, then Join.');
    if (v === 'server' && !(sel.car && (sel.server_ip || sel.server_id))) return tt('Pick a public server and an allowed car, then Join.');
    if (v === 'roam' && !(sel.car && sel.fr_start)) return tt('Pick a car and a start place, then Drive.');
    if (v === 'sp' && !(sel.car && pickedTrack())) return tt('Pick a car and track, then Drive.');
    if (open) return v === 'server' || v === 'local' ? tt('The game is open: Join takes it there.') : tt('The game is open: Drive goes on with it.');
    return v === 'local' ? tt('Starts your server if it is stopped, opens the game and joins.')
      : v === 'server' ? tt('Opens the game and joins with this car.')
      : v === 'roam' ? tt('Opens the game on the map, at the place you chose.')
      : goOut ? tt('Opens the game and takes you out onto the track.') : tt('Opens the game and leaves you in the pit menu, where you can change the setup.');
  }
  function idleLabel() {
    if (sel.via === 'local')
      return (localOf() && !localOf().running) ? tt('Start & Join') : tt('Join');
    return sel.via === 'server' ? tt('Join') : tt('Drive');
  }
  async function stopJob() {
    const x = await api('drive/cancel', {});
    if (!x.ok) toast(x.error || tt('Could not stop'), true);
    liveKick();
  }
  /* Is something else picked than what the running Drive goes to? Then the
     button takes you there instead: the one at work stops at its next step. */
  function elsewhere(r) {
    const p = r.to;
    if (!p || r.kind === 'capture' || r.stopping) return false;
    if (p.via !== sel.via || (sel.car && p.car !== sel.car)) return true;
    if (sel.via === 'server') {
      return p.server_id && sel.server_id ? p.server_id !== sel.server_id
        : p.server_ip !== sel.server_ip || Number(p.server_tcp_port) !== Number(sel.server_tcp_port);
    }
    if (sel.via === 'local') return p.local_id !== sel.local_id;
    if (sel.via === 'roam') return (p.fr_map || '') !== (sel.fr_map || '') || (p.fr_place || '') !== (sel.fr_start || '');
    return (p.custom_track || '') !== (sel.custom_track || '') || p.game_mode !== sel.game_mode
      || (!sel.custom_track && Number(p.track_index) !== Number(sel.track_index));
  }
  function paintGo(r) {
    if (driveScreen._sending) { driveBtn.disabled = true; driveBtn.textContent = tt('Starting…'); return; }
    const phase = r.phase || 'idle';
    const busy = jobBusy(r);
    const other = busy && elsewhere(r);
    driveBtn.disabled = busy && !other;
    driveBtn.textContent = other ? (sel.via === 'server' || sel.via === 'local' ? tt('Join this instead') : tt('Drive this instead'))
      : busy ? tt(JOB_STEP[phase] || 'Working') + '…' : idleLabel();
  }
  /* Everything the job reports arrives through the live feed now, so there
     is no Drive timer to arm, disarm or lose (see the live feed notes). */
  /* A launch begins and ends in the history: read it again then. */
  function noteJob(r) {
    const key = `${r.started || 0}|${jobBusy(r)}`;
    const was = driveScreen._job;
    driveScreen._job = key;
    // (what is under way in the list, or no longer)
    if (was !== key) changed();
    if (was !== undefined && was !== key && r.kind !== 'capture') setTimeout(() => launches.load().then(fresh => { if (fresh) changed(); }), jobBusy(r) ? 300 : 700);
  }
  function onDrive(r) {
    if (!r) return;
    const phase = r.phase || 'idle';
    const busy = jobBusy(r);
    lastJob = r;
    paintGo(r);
    noteJob(r);
    if (pullBtn) pullBtn.disabled = busy;
    paintJobSteps(stepsBox, r, {
      onStop: stopJob,
      onRetry: async () => {
        if (r.kind === 'capture') {
          const x = await api('drive/capture', {});
          if (!x.ok) toast(x.error || tt('Could not start'), true);
          liveKick();
        } else driveBtn.onclick();
      },
    });
    // the one-line status is only for "nothing running": the checklist
    // carries everything about a job
    if (phase === 'launched' && r.grid && driveScreen._gridSaid !== r.started) {
      driveScreen._gridSaid = r.started;
      const out = r.grid.missing || [];
      if (out.length) toast(tt('Left out of the grid, the AI cannot drive them: {names}', { names: out.map(m => { const c = (d.cars || []).find(x => x.model === m); return c ? c.label : m; }).join(', ') }), true);
      else if (r.grid.cut) toast(tt('This track takes fewer cars: {n} left out of the grid', { n: r.grid.cut }), true);
    }
    if (busy || !stepsBox.hidden) st.textContent = '';
    else st.textContent = goHint(r.game_running);
    // a finished list capture brings new servers: rebuild once for it
    if (r.kind === 'capture' && phase === 'launched' && (r.captured || 0) > 0
        && driveScreen._reloadedFor !== r.started) {
      driveScreen._reloadedFor = r.started;
      setTimeout(driveAgain, 500);
    }
  }

  /* What the list asked for: started if it is still what is chosen, and
     nothing is left for the user to say. */
  async function runRepeat() {
    if (!repeat || (sel.via === 'server' && d.servers_pending)) return;
    const { pick } = repeat;
    repeat = null;
    if (sel.via === 'server' && !(driveLocal && driveLocal.track_map)) driveLocal = await api('browser/local', null, { quiet: true }) || {};
    if (!now.shown() || pick.car !== sel.car || (pick.via || 'sp') !== sel.via) return;
    if (sel.via === 'server') {
      const s = serverOf();
      if (s && (pick.server_ip ? s.server_ip !== pick.server_ip : s.id !== pick.server_id)) return;
      if (!s) { toast(tt('That server is not in the list now. Refresh it, or press Join to try its address.'), true); return; }
      if (s.locked) {
        pwInp.focus();
        toast(tt('This server asks for a password'));
        return;
      }
    } else if (sel.via === 'local' && !localOf()) { toast(tt('That server of yours no longer exists'), true); return; }
    const allow = allowedCars();
    if (allow && !carAllowed(carOf(sel.car) || { id: sel.car }, allow)) { toast(tt('This server does not allow that car - pick one it does'), true); return; }
    now.start();
  }

  async function joinInEvoview(replace) {
    const s = sel.via === 'local' ? localOf() : serverOf();
    if (!s) { toast(tt('Pick a server first'), true); return; }
    const addr = sel.via === 'local' ? `127.0.0.1:${s.tcp_port}` : `${s.server_ip}:${s.server_tcp_port}`;
    const c = carOf(sel.car);
    if (!c || !c.model) { toast(tt('Pick a car first'), true); return; }
    const allow = allowedCars();
    if (allow && !carAllowed(c, allow)) { toast(tt('This server does not allow that car - pick one it does'), true); return; }
    // the evoview tab's saved profile: its knobs and Driver name, not changed
    // by this (the backend is told not to save it)
    const cfg = await api('config');
    const ep = Object.assign({ knobs: {} }, (cfg && cfg.evoview) || {});
    const env = (typeof evoEnv === 'function' && evoProf) ? evoEnv() : {};
    Object.assign(env, { EVOVIEW_MP: addr, EVOVIEW_MP_PRESET: c.id });
    const name = String((ep.online && ep.online.name) || (ep.knobs || {}).mp_name || '').trim();
    if (name) env.EVOVIEW_MP_NAME = name;
    // a locked server's password, as the game's join sends it
    if (s.locked && sel.password) env.EVOVIEW_MP_PASSWORD = sel.password;
    // free roam: start from a saved Places spot instead of the pit garage
    if (frField.style.display !== 'none' && sel.fr_place) env.EVOVIEW_MP_PLACE = sel.fr_place;
    // any track id will do: evoview loads the server's own track and layout
    const profile = Object.assign({}, ep, { car: c.model, track: ep.track || 'brands_hatch', layout: '', livery: '', setup: '' });
    evoBtn.disabled = true;
    const r = await api('evoview/launch', { profile, env, replace: !!replace, no_save: true });
    evoBtn.disabled = false;
    if (r && r.busy) {
      if (await ask(tt('evoview is already running ({why}).\n\nStop it and join {name} instead?',
        { why: r.error || '', name: s.name || addr }), tt('Restart'))) joinInEvoview(true);
      return;
    }
    if (!r || !r.ok) { toast((r && r.error) || tt('evoview could not start'), true); return; }
    toast(tt('Joining {name} in evoview - the server\'s track loads first', { name: s.name || addr }));
  }
  evoBtn.onclick = () => joinInEvoview(false);

  /* ⚠ One launch at a time, from the press until the feed knows of it: the
     feed repaints the button every second and the page may be made again
     meanwhile, and the answer can take seconds. */
  driveBtn.onclick = async () => {
    if (driveScreen._sending) return;
    driveScreen._sending = true;
    try { await launch(); }
    finally {
      driveScreen._sending = false;
      if (lastJob) paintGo(lastJob); else { driveBtn.disabled = false; driveBtn.textContent = idleLabel(); }
    }
  };
  async function launch() {
    if (!sel.car) { toast(tt('Pick a car first'), true); return; }
    if (sel.via === 'sp' && !pickedTrack()) { toast(tt('Pick a track first'), true); return; }
    if (sel.via === 'server' && !sel.server_ip && !sel.server_id) {
      toast(tt('Pick a public server first'), true); return;
    }
    if (sel.via === 'sp' && aiModes.includes(sel.game_mode) && sel.grid_mode === 'custom' && !sel.grid.length) {
      toast(tt('Your grid has no cars'), true); editGrid(); return;
    }
    const via = sel.via;
    if (via === 'local' && !sel.local_id) {
      toast(tt('Pick one of your ACECM servers first'), true); return;
    }
    // a map you do not have: say so before the game tries to load it
    if (via === 'server') {
      const s = serverOf();
      if (s && driveLocal && driveLocal.track_map && !ownTrack(s)
          && !await ask(tt('This server runs "{track}", and no map of that name is installed here.\n\nIf you have it under another name, go on. If not, use Get content on the server first.', { track: s.track }), tt('Join anyway'))) return;
    }
    driveBtn.disabled = true;
    driveBtn.textContent = tt('Starting…');
    const r = await api('drive', body(), { quiet: true });
    if (r.ok) await Promise.race([liveKick(), new Promise(done => setTimeout(done, 3000))]);
    else if (driveBtn.isConnected) st.innerHTML = `<b style="color:var(--red)">${esc(said(r.error) || r.error || tt('Failed'))}</b>`;
    else toast(said(r.error) || r.error || tt('Failed'), true);
  }
  // a capture that finished BEFORE this page was built must not trigger
  // the rebuild-once below on first paint
  if (live.snap && live.snap.drive && driveScreen._reloadedFor === undefined)
    driveScreen._reloadedFor = live.snap.drive.started;
  livePage('drive', s => {
    onDrive(s.drive);
    // a newer list landed (background refresh or Refresh list): swap it in
    // without the user having to leave and come back
    const lob = s.lobby || {};
    const shown = (d.servers_meta || {}).captured_at || 0;
    if (lob.at && lob.at > shown && !d._srvFetch && !d.servers_pending) {
      d.servers_meta = { ...(d.servers_meta || {}), captured_at: lob.at };
      loadServers();
    }
  });
  runRepeat();
}
