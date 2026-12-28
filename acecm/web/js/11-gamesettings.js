/* ACECM UI - gamesettings. One of the ordered classic scripts listed in
   index.html; they share one global scope (see 01-core.js). */
/* --------------------------------------------------------- game settings -- */
let gsFile = 'input_settings.inputsettings';
/* Fields we can name. Everything else keeps the game's own name: better than
   a guess. No ranges or units: the files do not say them. */
const GS_NAMES = {
  steering_lock: 'Steering lock', ffb_gain: 'Force feedback gain', min_force: 'Minimum force', damper_gain: 'Damper gain',
  road_effects: 'Road effects', kerb_effects: 'Kerb effects', invert_ffb: 'Invert force feedback', speed_sensitivity: 'Speed sensitivity',
  enabled: 'Enabled', amount: 'Amount', deadzones: 'Dead zones', width: 'Width', height: 'Height', fullscreen: 'Full screen', vsync: 'Vsync',
  frame_limit: 'Frame limit', fov: 'Field of view', upscaler: 'Upscaler', quality: 'Quality', textures: 'Textures', shadows: 'Shadows',
  reflections: 'Reflections', motion_blur: 'Motion blur', master: 'Master volume', engine: 'Engine', tyres: 'Tyres', ui: 'Interface',
  mute_in_background: 'Mute when the game is not in front', devices: 'Devices', bindings: 'Bindings',
};
/* Other words people look for them by, in both languages. */
const GS_ALSO = {
  steering_lock: 'volante direccion giro grados rotacion wheel rotation degrees', ffb_gain: 'fuerza volante ffb fuerza del volante wheel strength intensidad',
  min_force: 'volante ffb force feedback wheel', damper_gain: 'volante ffb dureza resistencia wheel', road_effects: 'volante ffb vibracion baches bumps wheel',
  kerb_effects: 'volante ffb vibracion bordillos curbs wheel', invert_ffb: 'fuerza volante ffb al reves wheel', speed_sensitivity: 'volante direccion steering',
  deadzones: 'zona muerta pedales', bindings: 'botones teclas asignaciones buttons keys', devices: 'volante mando pedales wheel gamepad',
  width: 'resolucion resolution pantalla screen', height: 'resolucion resolution pantalla screen', fullscreen: 'ventana window display', vsync: 'sincronizacion vertical',
  frame_limit: 'fps fotogramas frames', fov: 'campo de vision angulo camara camera', upscaler: 'dlss fsr escalado', quality: 'graficos graphics', motion_blur: 'desenfoque',
  master: 'sonido audio sound', engine: 'sonido motor sound', tyres: 'sonido ruedas gomas sound tires', ui: 'sonido menus sound', mute_in_background: 'sonido silencio sound',
};
const gsWords = k => Query.norm([k, k.replace(/_/g, ' '), GS_NAMES[k], gsName(k), GS_ALSO[k]].join(' '));
const gsName = k => (GS_NAMES[k] ? t(GS_NAMES[k]) : k);
// the readable name, and under it the name the game uses
const gsLabel = (k, extra) => `<span>${esc(gsName(k))}${extra || ''}${GS_NAMES[k] ? ` <span class="key">${esc(k)}</span>` : ''}</span>`;
let gsQuery = '';
let gsSection = 'picture';
/* What was changed and not saved: file -> {path: value}. It outlives a rebuild
   of the page; only Save and Discard clear it. */
const gsEdits = {};
let gsAidEdits = {};
const gsHas = (o, k) => o !== null && typeof o === 'object' && k in o;
const gsGet = (o, path) => path.split('.').reduce((x, k) => (gsHas(x, k) ? x[k] : undefined), o);
const gsPut = (o, path, v) => {
  const ks = path.split('.'), last = ks.pop();
  const at = ks.reduce((x, k) => (gsHas(x, k) ? x[k] : undefined), o);
  if (at === null || typeof at !== 'object') return false;
  at[last] = v;
  return true;
};
// (the game spells one of its Off with a zero)
const gsWord = w => (w === '0ff' ? t('Off') : GS_WORDS[w] ? t(GS_WORDS[w]) : /^\d+$/.test(w) ? w + ' %' : w.replace(/_/g, ' '));
const gsRound = n => Math.round(n * 1e4) / 1e4;

/* Windows key code -> what is printed on the key. */
function gsKey(c) {
  if (GS_KEYS[c]) return t(GS_KEYS[c]);
  if ((c >= 48 && c <= 57) || (c >= 65 && c <= 90)) return String.fromCharCode(c);
  if (c >= 96 && c <= 105) return t('Numpad {key}', { key: c - 96 });
  if (c >= 112 && c <= 135) return 'F' + (c - 111);
  // (the signs move with the keyboard layout, so the number is all there is)
  return t('Key {n}', { n: c });
}
/* An action of the game in words, or null for one of its own tools. */
function gsAction(a) {
  if (typeof (a && a.input) !== 'string') return null;
  const raw = a.input.replace(/^Input(Action|Axis)_/, '');
  if (/^(Editor|Dev|AIDev|CarDev|Terrain|Weather|Showroom|Reload)_/.test(raw)) return null;
  const [, id, multi] = raw.match(/^(.*?)(_X_\d+)?$/);
  const name = GS_ACTIONS[id] ? t(GS_ACTIONS[id]) : id.replace(/_/g, ' ');
  if (id === 'Car_Paddle_Gear' && (a.payload === 1 || a.payload === 2)) return t(a.payload === 1 ? 'Gear up' : 'Gear down');
  return multi && a.payload ? name + ' · ' + a.payload : name;
}

async function gameSettingsPage() {
  const p = $('#page');
  p.innerHTML = '';
  const names = Object.keys(GS_FILE);
  const [d, aids, ...files] = await Promise.all([api('gamesettings?decodable=1'), api('assists', null, { quiet: true }),
    ...names.map(n => api('gamesettings/read?file=' + encodeURIComponent(GS_FILE[n]), null, { quiet: true }))]);
  const data = {};
  names.forEach((n, i) => { if (files[i] && files[i].ok) data[n] = files[i].values || {}; });
  if (!GS_CATALOG.some(s => s.id === gsSection)) gsSection = 'picture';

  const top = el('div', 'gs-top');
  const search = el('input');
  search.type = 'search';
  search.placeholder = t('Search settings…');
  search.setAttribute('aria-label', t('Search settings…'));
  search.value = gsQuery;
  top.append(search);
  p.append(top);
  if (d.game_running)
    p.append(el('div', 'err', t('The game is <b>running</b>. It rewrites these files when it closes, so changes saved now would be lost. Close it first.')));

  const layout = el('div', 'gs-page');
  const nav = el('nav', 'gs-nav');
  nav.setAttribute('aria-label', t('Game settings'));
  const body = el('div', 'gs-body');
  layout.append(nav, body);
  const bar = el('div', 'gs-bar');
  bar.hidden = true;
  p.append(layout, bar);

  const count = () => Object.values(gsEdits).reduce((n, e) => n + Object.keys(e).length, Object.keys(gsAidEdits).length);
  function paintBar() {
    const n = count();
    bar.hidden = !n;
    bar.innerHTML = '';
    if (!n) return;
    const save = el('button', 'primary', esc(t('Save to game')));
    save.disabled = !!d.game_running;
    save.onclick = () => saveAll(save);
    const drop = el('button', null, esc(t('Discard')));
    drop.onclick = () => { gsForget(); paintBar(); show(); };
    bar.append(el('span', null, esc(n === 1 ? t('1 change not saved') : t('{n} changes not saved', { n }))),
      el('span', 'tiny dim grow', esc(d.game_running ? t('Close the game to save') : t('A dated backup is kept first.'))), drop, save);
  }
  const gsForget = () => { Object.keys(gsEdits).forEach(k => delete gsEdits[k]); gsAidEdits = {}; };

  /* ⚠ Read again just before writing, and only what you changed is put in:
     the game may have rewritten the file since the page was opened. */
  async function saveAll(btn) {
    btn.disabled = true;
    const bad = [];
    for (const f of Object.keys(gsEdits)) {
      const file = GS_FILE[f], now = await api('gamesettings/read?file=' + encodeURIComponent(file));
      const values = now && now.ok && now.values;
      if (!values || !Object.entries(gsEdits[f]).every(([path, v]) => gsPut(values, path, v))) { bad.push((now && now.error) || file); continue; }
      const r = await api('gamesettings/write', { file, values });
      if (r && r.ok) delete gsEdits[f];
      else bad.push((r && r.error) || file);
    }
    if (Object.keys(gsAidEdits).length) {
      const r = await api('assists', gsAidEdits);
      if (r && r.ok) gsAidEdits = {};
      else bad.push((r && r.error) || t('Driving aids'));
    }
    toast(bad.length ? t('Not saved: {why}', { why: bad.join(' · ') }) : t('Saved (a backup was kept)'), !!bad.length);
    gameSettingsPage();
  }

  function edit(it, v) {
    const e = gsEdits[it.f] = gsEdits[it.f] || {};
    const put = (path, val) => { if (val === gsGet(data[it.f], path)) delete e[path]; else e[path] = val; };
    put(it.p, v);
    // the distances the game keeps beside its preset go with it
    if (it.p === 'graphics.viewDistance.quality') {
      const at = 'graphics.viewDistance.', set = gsGet(data.video, at + 'presets.' + v.split('_').pop().toLowerCase());
      const own = gsGet(data.video, at + 'quality') === v;
      Object.keys(set || {}).forEach(k => { if (gsGet(data.video, at + k) !== undefined) { if (own) delete e[at + k]; else put(at + k, set[k]); } });
    }
    if (!Object.keys(e).length) delete gsEdits[it.f];
    paintBar();
  }

  /* One setting: its name and what it does, then its control. */
  function rowOf(name, desc) {
    const r = el('div', 'gs-row');
    const w = el('div', 'gs-what', `<b>${esc(name)}</b><span>${esc(desc || '')}</span>`);
    const c = el('div', 'gs-ctl');
    r.append(w, c);
    return [r, c, w];
  }
  function slider(name, val, step, max, unit, set) {
    const box = el('div', 'gs-num');
    const n = el('input');
    n.type = 'number'; n.step = 'any'; n.value = val;
    n.setAttribute('aria-label', name);
    if (max) {
      const s = el('input');
      s.type = 'range'; s.min = 0; s.max = Math.max(max, val); s.step = step; s.value = val;
      s.setAttribute('aria-label', name);
      s.oninput = () => { n.value = s.value; set(Number(s.value)); };
      n.oninput = () => { if (n.value !== '') { s.value = n.value; set(Number(n.value)); } };
      box.append(s);
    } else n.oninput = () => { if (n.value !== '') set(Number(n.value)); };
    box.append(n, el('span', 'u', esc(unit || '')));
    return box;
  }
  function settingRow(it) {
    const was = gsGet(data[it.f], it.p);
    // (a part the game has never written has no values to show, and writing it
    // would put zeros in the rest of it)
    if (was === undefined || was === null) return null;
    const e = gsEdits[it.f], val = e && it.p in e ? e[it.p] : was;
    const [r, c, w] = rowOf(it.name || t(it.n), t(it.d));
    const name = w.firstChild.textContent;
    const word = v => (it.k === 'sel' ? gsWord(it.e ? String(v).replace(it.e + '_', '') : String(v)) : it.k === 'sw' ? t(v ? 'On' : 'Off')
      : it.k === 'pct' ? fmtNum(gsRound(v * 100), v * 100 % 1 ? 1 : 0) + ' %' : fmtNum(gsRound(v), v % 1 ? 2 : 0) + (it.u ? ' ' + it.u : ''));
    const mark = v => {
      r.classList.toggle('changed', v !== was);
      old.textContent = v === was ? '' : t('It was: {value}', { value: word(was) });
    };
    const old = el('em');
    const set = v => { edit(it, v); mark(v); };
    if (it.k === 'size' || it.k === 'text') {
      c.append(el('span', 'gs-fixed', esc(it.k === 'size' ? `${was} × ${gsGet(data[it.f], it.p2)}` : was || t('no data'))));
      return r;
    }
    if (it.k === 'sel') {
      const s = el('select'), full = o => (it.e ? it.e + '_' + o : o);
      const opts = it.o.split(' ').map(full);
      [was, val].forEach(v => { if (!opts.includes(v)) opts.push(v); });
      opts.forEach(v => {
        const o = el('option', null, esc(word(v)));
        o.value = v;
        const need = it.has && it.has[String(v).split('_').pop()];
        if (need && gsGet(data[it.f], need) !== true && v !== was) { o.disabled = true; o.textContent += ' · ' + t('not on this PC'); }
        s.append(o);
      });
      s.value = val;
      s.setAttribute('aria-label', name);
      // (the numbers of an unknown value go back as numbers)
      s.onchange = () => set(String(was) === s.value ? was : s.value);
      c.append(s);
    } else if (it.k === 'sw') {
      const b = el('input');
      b.type = 'checkbox'; b.checked = !!val;
      b.setAttribute('aria-label', name);
      b.onchange = () => set(b.checked);
      c.append(b);
    } else if (it.k === 'pct') {
      c.append(slider(name, gsRound(val * 100), 1, 100, '%', n => set(n === gsRound(was * 100) ? was : gsRound(n / 100))));
    } else {
      c.append(slider(name, gsRound(val), 1, 0, it.u, n => set(n === gsRound(was) ? was : Number.isInteger(was) && /frame_rate_limit|max_(ahead|behind)/.test(it.p) ? Math.round(n) : n)));
    }
    c.append(old);
    mark(val);
    return r;
  }
  function aidRows() {
    if (!aids || !aids.ok) return [];
    const make = (id, name, kind, was) => {
      const val = id in gsAidEdits ? gsAidEdits[id] : was;
      const [r, c] = rowOf(name, GS_AIDS[id] ? t(GS_AIDS[id]) : '');
      const old = el('em');
      const word = v => t(v === 'free' ? 'Free (from a preset)' : v === 'on' ? 'On' : 'Off');
      const mark = v => { r.classList.toggle('changed', v !== was); old.textContent = v === was ? '' : t('It was: {value}', { value: kind === 'pct' ? was + ' %' : word(was) }); };
      const set = v => { if (v === was) delete gsAidEdits[id]; else gsAidEdits[id] = v; mark(v); paintBar(); };
      if (kind === 'pct') c.append(slider(name, val, 1, 100, '%', n => set(Math.min(100, Math.max(0, Math.round(n))))));
      else if (was === 'free') {
        const s = el('select');
        ['off', 'on', 'free'].forEach(v => { const o = el('option', null, esc(word(v))); o.value = v; s.append(o); });
        s.value = val;
        s.setAttribute('aria-label', name);
        s.onchange = () => set(s.value);
        c.append(s);
      } else {
        const b = el('input');
        b.type = 'checkbox'; b.checked = val === 'on';
        b.setAttribute('aria-label', name);
        b.onchange = () => set(b.checked ? 'on' : 'off');
        c.append(b);
      }
      c.append(old);
      mark(val);
      return { node: r, q: Query.norm(name + ' ' + (GS_AIDS[id] ? t(GS_AIDS[id]) : '') + ' ' + id + ' ayudas assists') };
    };
    return [make('damage_pct', t('Damage'), 'pct', aids.damage_pct), make('stability_control', t('Stability control'), 'pct', aids.stability_control),
      ...(aids.toggles || []).map(x => make(x.name, t(x.label), 'sw', x.value))];
  }

  /* ---- keys and buttons: read, never written --------------------------- */
  function bindRows() {
    const out = [];
    const add = (device, action, how) => {
      const same = out.find(x => x.device === device && x.action === action);
      if (same) { if (!same.how.includes(how)) same.how.push(how); } else out.push({ device, action, how: [how] });
    };
    let hidden = 0;
    const kb = t('Keyboard');
    ((data.keys || {}).keyboard_commands || []).forEach(k => {
      const a = gsAction(k.action);
      if (!a) { hidden++; return; }
      add(kb, a, [...(k.required_modifiers || []), k.key].map(gsKey));
    });
    ((data.pads || {}).input_controllers || []).forEach(c => {
      const who = (c.controller || {}).product_name || t('Controller'), x = (c.controller || {}).xinput;
      (c.axii || []).forEach(a => {
        const n = gsAction({ input: a.input });
        if (n) add(who, n, [x && GS_PAD_AXES[a.index] ? t(GS_PAD_AXES[a.index]) : t('Axis {n}', { n: a.index + 1 })]); else hidden++;
      });
      (c.commands || []).forEach(b => {
        const n = gsAction(b.action), btn = x && GS_PAD[b.index] ? t(GS_PAD[b.index]) : t('Button {n}', { n: b.index + 1 });
        if (n) add(who, n, b.require_shift ? [t('Shift button'), btn] : [btn]); else hidden++;
      });
    });
    out.forEach(x => { x.how = x.how.filter((h, i) => x.how.findIndex(y => y.join() === h.join()) === i); x.q = Query.norm([x.device, x.action, ...x.how.flat(), 'botones teclas asignaciones bindings buttons keys'].join(' ')); });
    return { rows: out, hidden };
  }
  function bindTables(rows, box) {
    [...new Set(rows.map(r => r.device))].forEach(dev => {
      box.append(el('h3', null, esc(dev)));
      const tb = el('table', 'gs-keys'), b = el('tbody');
      rows.filter(r => r.device === dev).forEach(r => b.append(el('tr', null, `<td>${esc(r.action)}</td><td>`
        + r.how.map(h => h.map(k => `<kbd>${esc(k)}</kbd>`).join(' + ')).join(`<span class="dim"> ${esc(t('or'))} </span>`) + '</td>')));
      tb.append(b);
      box.append(tb);
    });
  }

  const itemsOf = g => {
    if (!g.list) return g.items;
    return (gsGet(data[g.list.f], g.list.p) || []).map((_, i) => ({ ...g.list, p: `${g.list.p}.${i}`, name: t(g.list.n, { n: i + 1 }) }));
  };
  const itemWords = (it, g, s) => Query.norm([it.name || t(it.n), it.n, t(it.d), g.head && t(g.head), g.head, t(s.label), s.label, it.q, it.p.split('.').pop().replace(/_/g, ' '),
    ...it.p.split('.').map(k => GS_ALSO[k])].filter(Boolean).join(' '));

  function sectionInto(s, words) {
    let any = false;
    const hit = q => !words || words.every(w => q.includes(w));
    const box = el('section', 'gs-part');
    box.append(el('h2', null, esc(t(s.label))));
    s.groups.forEach(g => {
      const rows = itemsOf(g).filter(it => hit(itemWords(it, g, s))).map(settingRow).filter(Boolean);
      if (!rows.length) return;
      any = true;
      if (g.head) box.append(el('h3', null, esc(t(g.head))));
      if (g.note) box.append(el('p', 'dim', esc(t(g.note))));
      box.append(...rows);
    });
    if (s.aids) {
      const rows = aidRows().filter(r => hit(r.q));
      if (rows.length) { any = true; box.append(...rows.map(r => r.node)); }
      else if (!words) box.append(el('div', 'empty', esc((aids && aids.error) || t('Not available'))));
      if (rows.length && !words) box.append(el('p', 'dim', esc(t('They are the same as in Drive > Assists, and they apply to the whole game.'))));
    }
    if (s.binds) {
      const { rows, hidden } = bindRows(), some = rows.filter(r => hit(r.q));
      if (some.length || !words) {
        any = true;
        if (!words) box.append(el('p', 'dim', esc(t('To change one, use the controls page of the game: it has to hear the key or the button.'))));
        if (some.length) bindTables(some, box);
        else box.append(el('div', 'empty', esc(t('The game has not saved any yet. Open it once and come back.'))));
        const idle = ((data.pads || {}).input_controllers || []).filter(c => !(c.commands || []).length && !(c.axii || []).length).map(c => (c.controller || {}).product_name).filter(Boolean);
        if (!words && idle.length) box.append(el('p', 'dim', esc(t('Seen by the game, with nothing assigned: {names}', { names: [...new Set(idle)].join(', ') }))));
        if (!words && hidden) box.append(el('p', 'dim', esc(t('{n} more belong to the game\'s own tools; they are in Advanced.', { n: hidden }))));
      }
    }
    if (!any && !words && s.groups.length) box.append(el('div', 'empty', esc(t('The game has not saved any yet. Open it once and come back.'))));
    return any || !words ? box : null;
  }

  let run = 0;
  async function show() {
    const mine = ++run;
    const words = Query.norm(gsQuery).split(/\s+/).filter(Boolean);
    nav.querySelectorAll('button').forEach(b => {
      const on = !words.length && b.dataset.id === gsSection;
      b.classList.toggle('on', on);
      if (on) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    if (words.length) {
      const found = GS_CATALOG.map(s => (s.groups.length || s.binds || s.aids ? sectionInto(s, words) : null)).filter(Boolean);
      body.replaceChildren(...(found.length ? found : [el('div', 'empty', esc(t('No setting matches')))]));
      return;
    }
    const s = GS_CATALOG.find(x => x.id === gsSection);
    if (s.id !== 'copies' && s.id !== 'raw') { body.replaceChildren(sectionInto(s)); return; }
    const box = el('section', 'gs-part');
    box.append(el('h2', null, esc(t(s.label))));
    await (s.id === 'raw' ? gsRaw : gsShare)(box, d);
    if (mine === run) body.replaceChildren(box);
  }
  GS_CATALOG.forEach(s => {
    const b = el('button', null, esc(t(s.label)));
    b.dataset.id = s.id;
    b.onclick = () => { gsSection = s.id; gsQuery = search.value = ''; show(); scroller().scrollTop = 0; };
    nav.append(b);
  });
  search.oninput = () => { gsQuery = search.value; show(); };
  paintBar();
  await show();
}

/* The file the two last sections work on. */
function gsFilePick(d) {
  const sel = el('select');
  sel.setAttribute('aria-label', t('Settings file'));
  (d.files || []).filter(f => f.decodable).forEach(f => {
    const o = el('option', null, esc(f.label ? t(f.label) + ' · ' + f.file : f.file));
    o.value = f.file;
    if (f.file === gsFile) o.selected = true;
    sel.append(o);
  });
  sel.onchange = () => { gsFile = sel.value; gameSettingsPage(); };
  return sel;
}

/* Take the settings elsewhere, or go back to an earlier copy. */
async function gsShare(share, d) {
  share.append(el('p', 'dim', t('Saves your settings as a readable file you can take to another PC. Importing first backs up what it replaces.')));
  const srow = el('div', 'row wrap');
  srow.style.margin = '10px 0';
  const bAll = el('button', 'sm', t('Export all settings'));
  const bOne = el('button', 'sm', t('Export this file only'));
  const bImp = el('button', 'sm', t('Import settings…'));
  const devs = el('label', 'row tiny dim');
  const devChk = el('input');
  devChk.type = 'checkbox';
  devs.append(devChk, document.createTextNode(' ' + t('include controller bindings')));
  devs.title = t('Bindings belong to specific hardware, so they are left out unless you ask for them');
  const bBack = el('button', 'sm', t('Backups of this file…'));
  srow.append(bAll, bImp, devs);
  const snote = el('div', 'tiny dim');
  const one = el('div', 'row wrap');
  one.append(bOne, bBack);
  share.append(srow, el('h3', null, esc(t('One file'))), gsFilePick(d), one, snote);

  function download(name, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 2)],
                          { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }
  const stamp = () => new Date().toISOString().slice(0, 10);

  bAll.onclick = async () => {
    snote.textContent = t('exporting…');
    const b = await api('gamesettings/export');
    download(`ace-settings-${stamp()}.json`, b);
    snote.textContent = t('{n} file(s) exported', { n: Object.keys(b.files || {}).length })
      + (Object.keys(b.skipped || {}).length
         ? ', ' + t('{n} skipped', { n: Object.keys(b.skipped).length }) : '');
  };
  bOne.onclick = async () => {
    const b = await api('gamesettings/export?file=' + encodeURIComponent(gsFile));
    download(`ace-${gsFile.replace(/[^a-z0-9]+/gi, '-')}-${stamp()}.json`, b);
    snote.textContent = t('Exported {name}', { name: gsFile });
  };
  bImp.onclick = () => {
    const inp = document.createElement('input');
    inp.type = 'file';
    inp.accept = 'application/json,.json';
    inp.onchange = async () => {
      const f = inp.files && inp.files[0];
      if (!f) return;
      let bundle;
      try { bundle = JSON.parse(await f.text()); }
      catch (e) { toast(t('That file is not a settings file'), true); return; }
      const names = Object.keys(bundle.files || {});
      if (!await ask(t('Apply {n} settings file(s) from {name}?\n\nWhat they replace is backed up first.', { n: names.length, name: f.name }), t('Apply'))) return;
      const r = await api('gamesettings/import',
        { bundle, include_devices: devChk.checked });
      snote.innerHTML = r.ok
        ? esc(t('{n} file(s) applied', { n: (r.applied || []).length }))
          + ((r.skipped && Object.keys(r.skipped).length)
             ? ', ' + esc(t('{n} skipped (controller bindings)', { n: Object.keys(r.skipped).length })) : '')
        : `<b>${esc(r.error || t('Import failed'))}</b>`;
      if (r.failed && Object.keys(r.failed).length)
        snote.innerHTML += '<pre class="log">' + esc(JSON.stringify(r.failed, null, 2)) + '</pre>';
      toast(r.ok ? t('Settings imported') : t('Import failed'), !r.ok);
      if (r.ok) setTimeout(gameSettingsPage, 900);
    };
    inp.click();
  };
  bBack.onclick = async () => {
    const r = await api('gamesettings/backups?file=' + encodeURIComponent(gsFile));
    const list = r.backups || [];
    if (!list.length) { snote.textContent = t('No backups of this file yet'); return; }
    snote.innerHTML = '';
    list.forEach(b => {
      const row = el('div', 'chk',
        `<span class="name">${esc(b.name)}<div class="tiny dim">`
        + `${esc(new Date(b.mtime * 1000).toLocaleString(langNow()))} · ${esc(t('{n} bytes', { n: b.size }))}</div></span>`);
      const rb = el('button', 'sm', t('Restore'));
      rb.onclick = async () => {
        if (!await ask(t('Restore {name}?', { name: b.name }), t('Restore'))) return;
        const res = await api('gamesettings/restore_backup',
                              { file: gsFile, name: b.name });
        toast(res.ok ? t('Restored') : (res.error || t('Failed')), !res.ok);
        if (res.ok) setTimeout(gameSettingsPage, 800);
      };
      row.append(rb);
      snote.append(row);
    });
  };

}

/* Every field of one file, with the game's own names. */
async function gsRaw(p, d) {
  p.append(el('p', 'dim', esc(t('Everything the game saves, with its own names. Change something here only if you know what it does.')) + ` <span title="protobuf">${esc(d.dir || '')}</span>`));
  const r = await api('gamesettings/read?file=' + encodeURIComponent(gsFile));
  p.append(gsFilePick(d));
  if (!r.ok) { p.append(el('div', 'empty', esc(r.error || t('Could not read that')))); return; }

  const card = p;
  const search = el('input');
  search.type = 'search';
  search.placeholder = t('Filter this file…');
  search.setAttribute('aria-label', t('Filter this file…'));
  search.value = '';
  p.append(search);
  const none = el('div', 'empty', esc(t('No setting matches')));
  none.hidden = true;
  const draft = r.values || {};
  const touched = new Map();

  // Render nested objects as sections; scalars as typed inputs. Lists and deep
  // structures (controller bindings) are shown read-only as JSON rather than
  // pretending a form can safely edit them.
  const render = (obj, parent, path) => {
    Object.entries(obj).forEach(([k, v]) => {
      const here = path.concat([k]);
      if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
        const sec = el('div', 'gs-sec');
        sec.style.gridColumn = '1 / -1';
        sec.dataset.q = gsWords(k);
        sec.append(el('div', 'tiny dim',
          `<b>${esc(gsName(k))}</b>` + (GS_NAMES[k] ? ` <span class="key">${esc(k)}</span>` : '')));
        const g = el('div', 'gs-in');
        sec.append(g);
        parent.append(sec);
        render(v, g, here);
        return;
      }
      if (Array.isArray(v)) {
        const l = el('label', 'f', gsLabel(k, ' <span class="dim">· ' + esc(t('{n} item(s), read only', { n: v.length })) + '</span>'));
        l.dataset.q = gsWords(k);
        const ta = el('input');
        ta.value = JSON.stringify(v).slice(0, 120);
        ta.disabled = true;
        l.append(ta);
        parent.append(l);
        return;
      }
      if (typeof v === 'boolean') {
        const l = el('label', 'ctl');
        const cb = el('input'); cb.type = 'checkbox'; cb.checked = v;
        cb.onchange = () => setAt(draft, here, cb.checked);
        l.append(el('span', null, gsLabel(k)), cb);
        l.dataset.q = gsWords(k);
        parent.append(l);
        return;
      }
      const l = el('label', 'f', gsLabel(k));
      l.dataset.q = gsWords(k);
      const inp = el('input');
      const numeric = typeof v === 'number';
      inp.type = numeric ? 'number' : 'text';
      if (numeric) inp.step = 'any';
      inp.value = v;
      inp.oninput = () => setAt(draft, here, numeric ? Number(inp.value) : inp.value);
      l.append(inp);
      parent.append(l);
    });
  };
  const setAt = (o, path, val) => {
    if (o === draft) touched.set(path.join('\n'), [path, val]);
    let cur = o;
    for (let i = 0; i < path.length - 1; i++) cur = cur[path[i]];
    cur[path[path.length - 1]] = val;
  };
  const fieldsBox = el('div', 'gs-fields');
  card.append(fieldsBox, none);
  render(draft, fieldsBox, []);
  // hides what does not match; a section that matches by name stays whole
  const sift = box => {
    let any = false;
    for (const n of box.children) {
      const q = Query.norm(search.value).split(/\s+/).filter(Boolean);
      let hit = q.every(w => (n.dataset.q || '').includes(w));
      const inner = n.classList.contains('gs-sec') ? n.lastElementChild : null;
      if (inner) {
        if (hit) inner.querySelectorAll('[data-q]').forEach(x => { x.hidden = false; });
        else hit = sift(inner);
      }
      n.hidden = !hit;
      any = any || hit;
    }
    return any;
  };
  const filter = () => { none.hidden = sift(fieldsBox); };
  search.oninput = filter;
  filter();

  const row = el('div', 'row');
  // (the bar below has the main button while other changes wait)
  const save = el('button', Object.keys(gsEdits).length || Object.keys(gsAidEdits).length ? null : 'primary', t('Save to game'));
  save.disabled = !!d.game_running;
  save.onclick = async () => {
    if (!touched.size) { toast(t('Nothing changed')); return; }
    // (onto the file as it is now, as the sections above do)
    const now = await api('gamesettings/read?file=' + encodeURIComponent(gsFile));
    if (!now.ok) { toast(now.error || t('Failed'), true); return; }
    try { for (const [path, val] of touched.values()) setAt(now.values, path, val); }
    catch (e) { toast(t('The file changed meanwhile: open this page again'), true); return; }
    const res = await api('gamesettings/write', { file: gsFile, values: now.values });
    toast(res.ok ? t('Saved (a backup was kept)') : (res.error || t('Failed')),
          !res.ok);
    if (res.ok) gameSettingsPage();
  };
  const rest = el('button', 'sm danger', t('Restore backup'));
  rest.onclick = async () => {
    if (!await ask(t('Restore this file from the ACECM backup?'), t('Restore'))) return;
    const res = await api('gamesettings/restore', { file: gsFile });
    toast(res.ok ? t('Restored') : (res.error || t('Failed')), !res.ok);
    gameSettingsPage();
  };
  const note = el('div', 'tiny dim grow', t('Every save backs up first and keeps a dated copy.'));
  row.append(save, rest, note);
  card.append(row);
}
