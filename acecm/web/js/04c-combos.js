/* ACECM UI - combinations: a car, a track and a session under a name
   (api/presets), what was launched (api/history) and "Surprise me".

   A `pick` here is the body of POST /api/drive without its password, plus the
   names of what it points to (car_name, track, layout, server_name).
   ⚠ The names are not decoration: the number of a track moves when the game
   or a mod adds one, so a track is looked for by its name first. */

const PICK_KEYS = ['via', 'local_id', 'server_id', 'server_ip', 'server_tcp_port', 'server_udp_port', 'car', 'track_index', 'custom_track',
  'game_mode', 'weather', 'grip', 'tod_hour', 'num_opponents', 'skill_min', 'skill_max', 'aggressiveness', 'single_make', 'grid_mode', 'grid', 'grid_shuffle', 'duration_min',
  'practice_min', 'quali_min', 'warmup_min', 'race_laps', 'race_type', 'race_minutes', 'time_mult', 'starting_position',
  'fr_place', 'fr_map', 'fr_traffic', 'fr_traffic_mode', 'fr_experience', 'fr_collisions'];

const combos = {
  list: [], ready: false,
  async load() {
    const r = await api('presets', null, { quiet: true });
    this.ready = !!(r && r.presets);
    if (this.ready) this.list = r.presets;
    return this.ready;
  },
  async op(body) {
    const r = await api('presets', body, { quiet: true });
    if (r && r.ok) { this.list = r.presets || []; return true; }
    toast(t('Could not save') + (r && r.error ? ': ' + r.error : ''), true);
    return false;
  },
  get(id) { return this.list.find(p => p.id === id) || null; },
  /* The new one, or null. */
  async save(name, pick) {
    const had = new Set(this.list.map(p => p.id));
    return await this.op({ op: 'save', name, pick }) ? this.list.find(p => !had.has(p.id)) || null : null;
  },
  async remove(p, after) {
    if (!await this.op({ op: 'delete', id: p.id })) return;
    after();
    toast(t('"{name}" deleted', { name: p.name }), false, [t('Undo'), async () => { await this.op({ op: 'restore', preset: p }); after(); }]);
  },
  export(list) {
    const data = { acecm_combinations: 1, presets: list.map(p => ({ name: p.name, pick: p.pick })) };
    const a = el('a');
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    a.download = (list.length === 1 ? list[0].name.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'ACECM' : 'ACECM - ' + t('Combinations')) + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  },
  import(after) {
    const i = el('input');
    i.type = 'file';
    i.accept = '.json,application/json';
    i.onchange = async () => {
      const f = i.files[0];
      if (!f) return;
      let got = null;
      try {
        const v = f.size < 9e6 ? JSON.parse((await f.text()).replace(/^\uFEFF/, '')) : null;
        got = Array.isArray(v) ? v : v && v.presets;
      } catch (e) { /* not JSON */ }
      const good = Array.isArray(got) && got.length && got.every(p => p && typeof p.name === 'string' && p.name.trim() && p.pick && typeof p.pick === 'object' && !Array.isArray(p.pick));
      if (!good) { toast(t('That file has no ACECM combinations'), true); return; }
      const had = new Set(this.list.map(p => p.id));
      if (!await this.op({ op: 'import', presets: got.map(p => ({ name: p.name, pick: p.pick })) })) return;
      after();
      const fresh = this.list.filter(p => !had.has(p.id));
      toast(fresh.length === 1 ? t('1 combination imported') : t('{n} combinations imported', { n: fresh.length }), false, [t('Undo'), async () => {
        for (const p of fresh) if (!await this.op({ op: 'delete', id: p.id })) break;
        after();
      }]);
    };
    i.click();
  },
};

/* The track a pick means, among those there are now. at: {track, layout} from
   the history, whose track is a folder when it has one. */
function pickTrack(pick, tracks, at) {
  const low = s => String(s || '').toLowerCase();
  if (pick && pick.custom_track) return tracks.find(x => x.custom_track === pick.custom_track) || null;
  const name = at || (pick && pick.track ? pick : null);
  if (name && name.track) {
    return tracks.find(x => [x.track, x.folder, x.custom_track].some(n => n && low(n) === low(name.track)) && low(x.layout) === low(name.layout)) || null;
  }
  return pick ? tracks.find(x => !x.custom_track && x.index === pick.track_index) || null : null;
}

/* What makes two picks the same: only what counts for that kind of session. */
const PICK_AI = ['skill_min', 'skill_max', 'aggressiveness'];
function pickSig(pick, tracks, at) {
  const keys = ['via', 'car'];
  const out = [];
  if (pick.via === 'server') keys.push('server_ip', 'server_tcp_port');
  else if (pick.via === 'local') keys.push('local_id');
  else if (pick.via === 'roam') keys.push('fr_map', 'fr_place', 'fr_traffic', 'fr_traffic_mode', 'fr_experience', 'fr_collisions', 'weather', 'tod_hour', 'time_mult');
  else {
    const x = pickTrack(pick, tracks, at), m = pick.game_mode;
    out.push(x ? `${x.track}/${x.layout}` : pick.custom_track || `${pick.track || pick.track_index}/${pick.layout || ''}`);
    keys.push('game_mode', 'weather', 'grip', 'tod_hour', 'time_mult');
    if (m === 'RACE_WEEKEND' || m === 'INSTANT_RACE') {
      // (one saved before there were grids has single_make alone)
      const who = pick.grid_mode || (pick.single_make === false ? 'auto' : 'same');
      out.push(who, who === 'custom' ? (pick.grid || []).map(g => `${g.model}*${g.n}`).join() + !!pick.grid_shuffle : String(pick.num_opponents ?? ''));
    }
    if (m === 'RACE_WEEKEND' || m === 'INSTANT_RACE') keys.push(...PICK_AI, 'race_type', pick.race_type === 'TIME' ? 'race_minutes' : 'race_laps');
    else keys.push('duration_min');
    if (m === 'RACE_WEEKEND') keys.push('practice_min', 'quali_min', 'warmup_min');
    if (m === 'INSTANT_RACE') keys.push('starting_position');
  }
  return JSON.stringify([...out, ...keys.map(k => String(pick[k] ?? ''))]);
}

/* Words for a pick. o: {cars: id -> car, tracks, at} */
function pickWords(pick, o) {
  const car = o.cars(pick.car), via = pick.via || 'sp';
  const x = via === 'sp' ? pickTrack(pick, o.tracks, o.at) : null;
  const carName = (car && car.label) || pick.car_name || (pick.car ? String(pick.car).replace(/^preset_/, '').replace(/_mech_\d+$/, '').replace(/_/g, ' ') : t('No car'));
  const at = o.at || pick;
  const place = via === 'roam' ? [pick.fr_map || 'Eifel', pick.fr_place].filter(Boolean).join(', ')
    : via !== 'sp' ? pick.server_name || (at.track ? `${at.track} ${at.layout || ''}`.trim() : via === 'local' ? t('Your server') : pick.server_ip || t('A public server'))
    : x ? trackName(trackItems([x])[0]) : pick.custom_track || (at.track ? `${at.track} ${at.layout || ''}`.trim() : t('No track'));
  const mode = via === 'sp' ? enumLabel(pick.game_mode || 'PRACTICE') : t(via === 'roam' ? 'Free roam' : 'Online');
  const sky = (via === 'sp' || via === 'roam') && pick.weather && pick.weather !== 'CLEAR' ? enumLabel(pick.weather) : '';
  // said beside the place, when it is not the usual: practice, clear sky
  const extra = [via !== 'sp' || (pick.game_mode || 'PRACTICE') !== 'PRACTICE' ? (pick.game_mode === 'RACE_WEEKEND' ? t('Weekend') : mode) : '',
    sky].filter(Boolean).join(', ');
  const lost = !pick.car || car || !o.anyCar ? '' : t('You no longer have this car: {name}', { name: carName });
  const gone = via !== 'sp' || x || !o.tracks.length ? '' : t('You no longer have this track: {name}', { name: place });
  return { car: carName, place, mode, sky, extra, lost: [lost, gone].filter(Boolean).join('\n'), model: car ? car.model || car.id : '' };
}

/* Any car or track, of a view and unless it is locked. */
const surprise = {
  lockCar: false, lockTrack: false, cars: '', tracks: '',
  from(kind, list) {
    const [schema, get, plain] = kind === 'cars' ? [CAR_FIELDS, carGet, carPlain] : [TRACK_FIELDS, trackGet, trackPlain];
    return list.filter(Query.matcher(this[kind], schema, get, plain));
  },
  /* The views to draw from, and what is filtered on the page of that kind. */
  choices(kind) {
    const schema = kind === 'cars' ? CAR_FIELDS : TRACK_FIELDS;
    const out = [...readyViews(), ...userMeta.views.filter(v => v.scope === kind)];
    const same = q => out.some(v => Query.canon(v.q, schema) === Query.canon(q, schema));
    for (const id of [kind, 'pick-' + kind]) {
      const st = _libState[id], q = st ? [...st.terms, st.text].join(' ').trim() : '';
      if (q && !same(q)) out.push({ name: t('Filter: {q}', { q }), q });
    }
    if (!same(this[kind])) out.push({ name: t('Filter: {q}', { q: this[kind] }), q: this[kind] });
    return out;
  },
  label(kind) {
    const schema = kind === 'cars' ? CAR_FIELDS : TRACK_FIELDS, q = Query.canon(this[kind], schema);
    return (this.choices(kind).find(v => Query.canon(v.q, schema) === q) || {}).name || '';
  },
};

/* Time of a launch: the hour while it says something. */
function fmtWhen(iso) {
  const at = new Date(iso), day = fmtAgo(iso);
  if (isNaN(at) || (Date.now() - at > 2 * 86400000)) return day;
  return `${day}, ${at.toLocaleTimeString(langNow() === 'es' ? 'es' : 'en', { hour: '2-digit', minute: '2-digit' })}`;
}

/* The two lists of Drive. dr is the open Drive screen (driveScreen.now). */
function combosPanel(dr) {
  const root = el('div', 'runs');
  const col = (title, tip) => {
    const c = el('section', 'runs-col'), h = el('div', 'runs-head'), l = el('div', 'runs-list');
    c.setAttribute('aria-label', title);
    const b = el('h2', null, esc(title));
    if (tip) b.title = tip;
    h.append(b);
    c.append(h, l);
    root.append(c);
    return { c, h, l };
  };
  const mine = col(t('Combinations'));
  const past = col(t('Recent'));
  past.h.append(el('span', 'tiny dim', esc(t('launches, not laps'))));
  past.h.lastChild.title = t('ACECM knows what it launched. The game does not tell it how many laps you did.');

  const save = el('button', 'ghost sm');
  const more = el('button', 'icon ghost sm', icon(ICON.more, 16));
  more.title = t('Import and export');
  more.setAttribute('aria-label', more.title);
  more.setAttribute('aria-haspopup', 'menu');
  more.onclick = () => openMenu(more, comboFileItems(paint), { right: true });
  mine.h.append(el('div', 'grow'), save, more);

  let naming = null;
  /* A name typed in the list itself. */
  function askName(value, fresh, done) {
    const i = el('input');
    i.value = value;
    i.maxLength = 80;
    i.placeholder = t('Name');
    i.setAttribute('aria-label', t('Name of the combination'));
    let over = false;
    nameKeys(i, ok => {
      if (over) return;
      over = true;
      naming = null;
      const name = i.value.trim();
      paint();
      if (ok && name && (fresh || name !== value)) done(name);
    });
    return i;
  }
  function saveNew() {
    const w = dr.words(dr.pick());
    const add = async name => {
      const p = await combos.save(name, dr.pick());
      if (p) { dr.sel.combo = p.id; toast(t('"{name}" saved', { name: p.name })); }
      paint();
    };
    naming = { id: '', node: askName(`${w.car}, ${w.place}`.slice(0, 80), true, add) };
    paint();
  }
  async function saveOver(p) {
    if (await combos.op({ op: 'save', id: p.id, name: p.name, pick: dr.pick() })) toast(t('"{name}" updated', { name: p.name }));
    paint();
  }
  /* The one in use: the one applied, or one that is just this. */
  function inUse() {
    const now = dr.sig(dr.pick());
    const asked = combos.get(dr.sel.combo);
    const p = asked || combos.list.find(x => dr.sig(x.pick) === now) || null;
    // a car that is no longer here cannot be put back: that is not a change of yours
    const gone = p && !dr.sel.car && dr.words(p.pick).lost;
    return { p, changed: !!p && !gone && dr.sig(p.pick) !== now };
  }

  function row(pick, at, o) {
    const w = dr.words(pick, at);
    const r = el('div', 'run' + (o.on ? ' on' : '') + (w.lost ? ' lost' : ''));
    const b = el('button', 'run-b');
    b.innerHTML = `<span class="th">${icon(ICON.car, 22)}</span><span class="tx"><span class="nm"><span>${esc(o.title || w.car)}</span>${o.when ? `<span class="wh">${esc(o.when).replace(/, .*/, '<span class="ck">$&</span>')}</span>` : ''}</span><span class="sb"></span></span>`;
    b.querySelector('.sb').innerHTML = `<span>${w.lost ? esc(w.lost.split('\n').join('. ')) : o.both ? `<span class="ca">${esc(w.car)} · </span>${esc(w.place)}` : esc(o.sub(w))}</span>${!w.lost && w.extra ? `<span class="xt">${esc(w.extra)}</span>` : ''}`;
    b.title = w.lost || [w.car, w.place, w.mode, w.sky, o.tip].filter(Boolean).join('\n');
    if (w.lost) b.querySelector('.th').innerHTML = icon(ICON.warn, 17);
    else if (w.model) {
      const img = el('img');
      img.alt = '';
      img.decoding = 'async';
      img.onerror = () => img.remove();
      img.src = 'api/thumb/car?small=1&id=' + encodeURIComponent(w.model) + picV();
      b.firstChild.append(img);
    }
    if (o.flag) b.querySelector('.nm').append(el('span', 'flag', esc(o.flag)));
    b.onclick = () => dr.apply(pick, { at, combo: o.id || '' });
    r.append(b);
    if (!w.lost) {
      const go1 = el('button', 'icon ghost run-go', icon(ICON.play, 15));
      go1.title = t({ server: 'Join now', local: 'Join now' }[pick.via] || 'Drive it now');
      go1.setAttribute('aria-label', `${go1.title}: ${o.title || w.car}, ${w.place}`);
      go1.onclick = () => dr.repeat(pick, { at, combo: o.id || '' });
      r.append(go1);
    }
    return r;
  }

  let drawn = '';
  function paint() {
    // ⚠ only what is new: leaving a field repaints between the press and the
    // release of the mouse, and a row made anew there loses its click
    const key = JSON.stringify([dr.sig(dr.pick()), dr.sel.combo, combos.list, combos.ready, launches.seen, dr.launching(), naming && naming.id, picV()]);
    if (key === drawn) return;
    drawn = key;
    const { p: used, changed } = inUse();
    save.innerHTML = icon(ICON.plus, 14) + `<span>${esc(t('Save'))}</span>`;
    save.title = t('Save what is chosen as a combination');
    save.disabled = !combos.ready || !dr.sel.car;
    save.onclick = () => {
      if (!used || !changed) { saveNew(); return; }
      openMenu(save, [{ label: t('Update "{name}"', { name: used.name }), run: () => saveOver(used) }, { label: t('Save as a new one…'), run: saveNew }], { right: true });
    };
    mine.c.hidden = !combos.ready;
    more.hidden = !combos.ready;
    // ⚠ a name being typed: taking its box out of the page would end it
    if (!(naming && naming.node.isConnected)) paintMine(used, changed);
    paintPast();
  }
  function paintMine(used, changed) {
    const keep = mine.l.scrollTop;
    mine.l.replaceChildren();
    if (naming && !naming.id) mine.l.append(nameRow(naming.node));
    for (const p of [...combos.list].sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }))) {
      if (naming && naming.id === p.id) { mine.l.append(nameRow(naming.node)); continue; }
      const on = p === used;
      const r = row(p.pick, null, { id: p.id, title: p.name, on, flag: on && changed ? t('changed') : '', sub: w => `${w.car} · ${w.place}`, both: true });
      const m = el('button', 'icon ghost run-more', icon(ICON.more, 16));
      m.title = t('Options');
      m.setAttribute('aria-label', `${t('Options')}: ${p.name}`);
      m.setAttribute('aria-haspopup', 'menu');
      m.onclick = () => openMenu(m, [
        ...(on && changed ? [{ label: t('Save the changes'), run: () => saveOver(p) }, { label: t('Discard the changes'), run: () => dr.apply(p.pick, { combo: p.id }) }, null] : []),
        { label: t('Rename…'), run: () => { naming = { id: p.id, node: askName(p.name, false, async name => { await combos.op({ op: 'rename', id: p.id, name }); paint(); }) }; paint(); } },
        { label: t('Export…'), run: () => combos.export([p]) },
        { label: t('Delete'), danger: true, run: () => combos.remove(p, paint) },
      ], { right: true });
      r.insertBefore(m, r.querySelector('.run-go'));
      mine.l.append(r);
    }
    if (!mine.l.children.length) mine.l.append(el('div', 'runs-none', esc(t('Save the car, the track and the session you have chosen, and come back to them with one click.'))));
    mine.l.scrollTop = keep;
  }
  function paintPast() {
    const seen = new Set();
    past.l.replaceChildren();
    // the one under way has no end written, like one that was stopped
    const began = dr.launching(), top = began && launches.items[0];
    const under = top && top.ok === null && Date.parse(top.at) / 1000 > began - 5 ? top : null;
    for (const h of launches.items) {
      if (!h.pick) continue;
      const at = h.track ? { track: h.track, layout: h.layout } : null, sig = dr.sig(h.pick, at);
      if (seen.has(sig)) continue;
      seen.add(sig);
      const when = fmtWhen(h.at), bad = h.ok === false ? t('did not start') : h === under ? t('running') : h.ok === null ? t('stopped') : '';
      past.l.append(row(h.pick, at, { when, sub: w => [bad, w.place].filter(Boolean).join(' · '), tip: [bad, when].filter(Boolean).join(', ') }));
      if (seen.size >= 30) break;
    }
    if (!past.l.children.length) past.l.append(el('div', 'runs-none', esc(launches.counts ? t('What you launch from ACECM will be here, to repeat it.') : t('This ACECM does not keep what you launch.'))));
  }
  function nameRow(i) {
    const r = el('div', 'run naming');
    r.append(i);
    if (!i.dataset.on) { i.dataset.on = '1'; requestAnimationFrame(() => { i.focus(); i.select(); }); }
    return r;
  }
  paint();
  return { root, paint, saveNew };
}

function comboFileItems(after) {
  return [
    { label: t('Import…'), run: () => combos.import(after) },
    { label: t('Export all…'), disabled: !combos.list.length, run: () => combos.export(combos.list) },
  ];
}

/* The same as a menu, for the layouts that have no room for the lists. */
function combosMenu(btn, dr) {
  const used = combos.get(dr.sel.combo);
  openMenu(btn, [
    ...combos.list.slice(0, 14).map(p => ({ label: p.name, note: dr.words(p.pick).car, on: p === used, run: () => dr.apply(p.pick, { combo: p.id }) })),
    ...(combos.list.length ? [null] : []),
    { label: t('Save what is chosen…'), on: false, disabled: !dr.sel.car, run: () => comboSaveDialog(dr) },
  ], { right: true });
}
function comboSaveDialog(dr) {
  const w = dr.words(dr.pick());
  const dlg = openDialog(t('Save combination'), { cls: 'ask-box-h' });
  const i = el('input');
  i.value = `${w.car}, ${w.place}`.slice(0, 80);
  i.maxLength = 80;
  i.setAttribute('aria-label', t('Name of the combination'));
  const ok = el('button', null, esc(t('Save')));
  ok.onclick = async () => {
    const name = i.value.trim();
    if (!name) { i.focus(); return; }
    ok.disabled = true;
    const p = await combos.save(name, dr.pick());
    ok.disabled = false;
    if (!p) return;
    dr.sel.combo = p.id;
    dlg.close();
    toast(t('"{name}" saved', { name: p.name }));
    dr.repaint();
  };
  i.onkeydown = e => { if (e.key === 'Enter') ok.click(); };
  const r = el('div', 'row');
  r.append(i, ok);
  dlg.body.append(r);
  i.focus();
  i.select();
}
