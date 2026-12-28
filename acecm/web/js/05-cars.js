/* ACECM UI - cars, on the library template (04b-library.js).

   ⚠ Two ids. The list, the pictures and what the user adds go by MODEL
   (ks_abarth_695_biposto); what the game drives and a server allows is a
   PRESET (preset_695b_mech_1), and one model may have several: its variants. */

const CAR_FIELDS = {
  brand: { type: 'text', alias: ['marca', 'make'], label: 'Brand' },
  power: { type: 'num', alias: ['potencia', 'hp', 'cv', 'bhp'], label: 'Power', unit: 'hp' },
  torque: { type: 'num', alias: ['par', 'nm'], label: 'Torque', unit: 'Nm' },
  weight: { type: 'num', alias: ['peso', 'kg', 'mass'], label: 'Weight', unit: 'kg' },
  pw: { type: 'num', alias: ['ratio'], label: 'Power to weight', unit: 'hp/t' },
  accel: { type: 'num', alias: ['0-100', 'aceleracion'], label: '0–100 km/h', unit: 's', digits: 1 },
  speed: { type: 'num', alias: ['velocidad', 'topspeed'], label: 'Top speed', unit: 'km/h' },
  drive: { type: 'enum', alias: ['traccion'], label: 'Drivetrain' },
  gears: { type: 'num', alias: ['marchas'], label: 'Gears' },
  revs: { type: 'num', alias: ['rpm', 'redline', 'regimen'], label: 'Rev limit', unit: 'rpm' },
  turbo: { type: 'num', alias: ['boost'], label: 'Turbo', unit: 'bar', digits: 2 },
  engine: { type: 'num', alias: ['cilindrada'], label: 'Engine size', unit: 'L', digits: 1 },
  pi: { type: 'num', alias: [], label: 'Performance index', digits: 1 },
  tag: { type: 'list', alias: ['etiqueta', 'tags'], label: 'Tags' },
  rating: { type: 'num', alias: ['nota'], label: 'Rating' },
  fav: { type: 'bool', alias: ['favorito', 'favourite'], label: 'Favourite', not: 'Not favourite' },
  mod: { type: 'bool', alias: ['mods'], label: 'Mod', not: 'Not a mod' },
  broken: { type: 'bool', alias: ['rotos', 'roto', 'errors'], label: 'Broken', not: 'Not broken' },
  driven: { type: 'num', alias: ['veces', 'lanzado'], label: 'Times driven' },
  notes: { type: 'text', alias: ['apuntes'], label: 'Notes' },
};
const DRIVE_WORD = { RWD: 'rear', FWD: 'front', AWD: 'all-wheel' };
const SPEC_OF = { power: 'power_hp', torque: 'torque_nm', weight: 'mass_kg', pw: 'hp_per_tonne', accel: 'accel_s',
  drive: 'drive', gears: 'gears', revs: 'redline_rpm', engine: 'displacement_l', pi: 'pi' };

const carsData = { list: [], specs: {}, counts: null, mods: new Map(), viewer: null, variant: {}, pending: false };

/* A value of a spec sheet, or undefined: what is missing is never 0. */
function specValue(spec, field) {
  if (!spec) return undefined;
  if (field === 'speed') return spec.top_speed_kmh || spec.top_speed_kmh_est || undefined;
  if (field === 'turbo') return spec.boost_bar === undefined ? undefined : Number(spec.boost_bar);
  return spec[SPEC_OF[field]] || undefined;
}
function specGuess(spec, field) {
  if (field === 'speed') return !spec.top_speed_kmh;
  return !spec.exact && ['power', 'torque', 'pw'].includes(field);
}
function carKey(m) { return 'car:' + m.model; }
function carGet(m, k) {
  if (k in SPEC_OF || k === 'speed' || k === 'turbo') return specValue(carsData.specs[m.model], k);
  const mine = userMeta.get(carKey(m));
  if (k === 'fav') return !!mine.fav;
  if (k === 'rating') return mine.rating || undefined;
  if (k === 'tag') return mine.tags || [];
  if (k === 'notes') return mine.notes || undefined;
  if (k === 'driven') return carsData.counts ? ((carsData.counts[carKey(m)] || {}).n || 0) : undefined;
  if (k === 'last') return carsData.counts ? (carsData.counts[carKey(m)] || {}).last : undefined;
  if (k === 'broken') return !!carIssue(m);
  return m[k];
}
function carNum(k, v, est) {
  const f = CAR_FIELDS[k];
  return (est ? '~' : '') + fmtNum(v, f.digits && (v % 1 || k === 'accel') ? f.digits : 0) + (f.unit ? '\u00a0' + t(f.unit) : '');
}

/* Why a mod does not work, in words, and what mends it.
   ⚠ A car that is only on the client is fine: it drives, it just cannot be
   hosted. That is said under "Mod files", not as a fault. */
function carIssue(m) {
  const a = m.audit;
  if (!a) return null;
  const has = side => (a.issues || []).find(i => i.startsWith(side + ': ')) || '';
  const why = s => (/kspkg/.test(s) ? t('Its .kspkg file is missing, so there is nothing to load.')
    : /json/.test(s) ? t('Its .json file is missing.') : s ? s.replace(/^\w+: /, '') : t('Its .json file cannot be read.'));
  if (a.client && !a.client_ok) return { title: t('This car will not appear in the game'), why: why(has('client')), fix: a.fix ? 'fix' : 'again' };
  if (!a.client && a.server) return { title: t('You cannot drive this car'), why: t('It is only on the server, not in your game.'), fix: 'copy' };
  if (a.server && !a.server_ok) return { title: t('Your server cannot load this car'), why: why(has('server')), fix: a.fix ? 'fix' : 'again' };
  return null;
}

/* Fill in car pictures that were never made, once per run of the app and only
   when some are missing: the server skips the ones it has. */
let carThumbBuild = false;
async function buildMissingCarThumbs(models) {
  if (carThumbBuild) return;
  const st = await api('thumbs/status');
  if (!st || st.error || st.state === 'running') return;
  const have = new Set((st.have || []).filter(h => !h.endsWith('@big')));
  const missing = models.filter(m => m.model && !have.has(m.model) && (!carsData.viewer || carsData.viewer.has(m.model)));
  if (!missing.length) return;
  carThumbBuild = true;
  toast(t('Rendering {n} missing car pictures in the background…', { n: missing.length }));
  const r = await api('thumbs/build', {});
  if (!r || r.error) carThumbBuild = false;
}

/* One entry per model, and one for a mod whose files are too broken for the
   game to list its car: it has to be somewhere to be mended. */
function carModels(cars, audit, side) {
  const models = new Map();
  for (const c of cars) {
    const id = c.model || c.id;
    if (!models.has(id)) models.set(id, { model: id, name: c.base_label || c.label || id, brand: c.brand || '', mod: !!c.mod, presets: [] });
    const m = models.get(id);
    m.presets.push(c);
    if (c.mod) m.mod = true;
  }
  const byPreset = new Map();
  for (const m of models.values()) for (const p of m.presets) byPreset.set(p.id, m);
  const inside = new Map(((side && side.mods) || []).map(x => [x.name, x.cars || []]));
  for (const a of (audit && audit.mods) || []) {
    const ids = [...(a.cars || []), ...(inside.get(a.name) || [])].map(c => c.id).concat(a.name);
    const own = [...new Set(ids.map(i => byPreset.get(i) || models.get(i)).filter(Boolean))];
    if (own.length) { for (const m of own) { m.audit = a; m.mod = true; } continue; }
    const label = ((a.cars || [])[0] || {}).label || a.name.replace(/_/g, ' ').replace(/(^| )\p{L}/gu, x => x.toUpperCase());
    models.set(a.name, { model: a.name, name: label, brand: '', mod: true, presets: [], audit: a });
  }
  return [...models.values()];
}

function carSorts() {
  const num = (id, desc) => ({ id, label: t(CAR_FIELDS[id].label), field: id, desc,
    show: m => { const v = carGet(m, id); return v == null ? null : carNum(id, v, specGuess(carsData.specs[m.model] || {}, id)); } });
  const power = num('power', true);
  return [
    { id: 'brand', label: t('Brand'), field: 'brand', group: m => m.brand || t('Mods'), show: power.show },
    { id: 'name', label: t('Name'), show: power.show },
    power, num('weight'), num('pw', true), num('accel'), num('speed', true), num('pi', true),
    { id: 'rating', label: t('Rating'), field: 'rating', desc: true, show: m => (carGet(m, 'rating') ? carGet(m, 'rating') + '/5' : '') },
    { id: 'driven', label: t('Times driven'), field: 'driven', desc: true, show: m => { const n = carGet(m, 'driven'); return n == null ? null : n + '×'; } },
    { id: 'last', label: t('Last driven'), field: 'last', desc: true, show: m => (carsData.counts ? (carGet(m, 'last') ? fmtAgo(carGet(m, 'last')) : '') : null) },
  ];
}

function carChip(x) {
  const f = CAR_FIELDS[x.key];
  if (!f) return x.raw;
  if (x.key === 'tag') return (x.neg ? t('No') + ' ' : '') + '#' + x.values.join(', #');
  if (f.type === 'bool') return t((x.yes === undefined || x.none ? false : x.yes !== x.neg) ? f.label : f.not);
  const no = x.neg ? t('No') + ' ' : '';
  if (x.key === 'driven' && x.exact && x.min === 0) return no + t('Never driven');
  const name = no + t(f.label);
  if (x.none) return name + ': ' + t('no data');
  if (f.type !== 'num') return name + ': ' + (x.key === 'drive' ? x.value.toUpperCase() : x.value);
  const u = f.unit ? '\u00a0' + t(f.unit) : '';
  const n = v => fmtNum(v, v % 1 ? 1 : 0);
  if (x.op !== ':') return `${name} ${({ '>=': '≥', '<=': '≤' })[x.op] || x.op} ${n(x.num)}${u}`;
  if (x.exact) return `${name}: ${n(x.min)}${u}`;
  if (x.min === -Infinity) return `${name} ≤ ${n(x.max)}${u}`;
  if (x.max === Infinity) return `${name} ≥ ${n(x.min)}${u}`;
  return `${name} ${n(x.min)}–${n(x.max)}${u}`;
}

/* The filter a click on a number writes: cars about like this one. */
function carsAlike(k, v) {
  if (k === 'gears' || k === 'drive') return `${k}:${String(v).toLowerCase()}`;
  const step = { power: 10, torque: 10, weight: 10, pw: 10, speed: 5, revs: 100, accel: 0.1, turbo: 0.1, engine: 0.1, pi: 1 }[k] || 1;
  const span = { accel: 0.3, turbo: 0.3 }[k] || v * ({ speed: 0.05, revs: 0.05 }[k] || 0.1);
  const d = step < 1 ? 1 : 0;
  const at = (x, f) => (f(x / step) * step).toFixed(d);
  return `${k}:${at(Math.max(0, v - span), Math.floor)}-${at(v + span, Math.ceil)}`;
}

function carsPanel(box, view) {
  const g = el('div', 'fp');
  const line = (label, node) => g.append(el('span', null, esc(label)), node);

  const brand = el('select');
  brand.setAttribute('aria-label', t('Brand'));
  const any = el('option', null, esc(t('Any')));
  any.value = '';
  brand.append(any);
  const cur = view.termOf('brand');
  [...new Set(carsData.list.map(m => m.brand).filter(Boolean))].sort((a, b) => a.localeCompare(b)).forEach(b => {
    const o = el('option', null, esc(b));
    o.value = b;
    o.selected = !!cur && cur.values.length === 1 && cur.values[0] === Query.norm(b);
    brand.append(o);
  });
  brand.onchange = () => view.addTerm('brand', brand.value && 'brand:' + Query.quote(brand.value));
  line(t('Brand'), brand);

  const seg = el('div', 'seg');
  const paintSeg = () => {
    const now = view.termOf('drive');
    seg.innerHTML = '';
    for (const d of ['RWD', 'AWD', 'FWD']) {
      const on = !!now && now.values.includes(d.toLowerCase());
      const b = el('button', on ? 'on' : null, d);
      b.title = t(DRIVE_WORD[d]);
      b.setAttribute('aria-pressed', String(on));
      b.onclick = () => { view.addTerm('drive', 'drive:' + d.toLowerCase()); paintSeg(); };
      seg.append(b);
    }
  };
  paintSeg();
  line(t('Drivetrain'), seg);

  for (const k of ['power', 'weight']) {
    const r = el('div', 'rng');
    const now = view.termOf(k);
    const lo = el('input'), hi = el('input');
    for (const [i, lab] of [[lo, 'from'], [hi, 'to']]) {
      i.inputMode = 'numeric';
      i.placeholder = t(lab);
      i.setAttribute('aria-label', `${t(CAR_FIELDS[k].label)}, ${t(lab)}`);
      i.oninput = () => {
        const a = lo.value.replace(/\D/g, ''), b = hi.value.replace(/\D/g, '');
        view.addTerm(k, '');
        if (a || b) view.addTerm(k, a && b ? `${k}:${a}-${b}` : a ? `${k}>=${a}` : `${k}<=${b}`);
      };
    }
    if (now) {
      const a = now.min !== undefined ? now.min : /^>/.test(now.op) ? now.num : null;
      const b = now.max !== undefined ? now.max : /^</.test(now.op) ? now.num : null;
      if (a != null && isFinite(a)) lo.value = a;
      if (b != null && isFinite(b)) hi.value = b;
    }
    r.append(lo, el('span', null, '–'), hi, el('span', null, esc(t(CAR_FIELDS[k].unit))));
    line(t(CAR_FIELDS[k].label), r);
  }

  const toggles = (label, list) => {
    const o = el('div', 'opts');
    for (const [name, key, raw] of list) {
      const b = el('button', 'tag' + (view.hasTerm(raw) ? ' on' : ''), esc(name));
      b.setAttribute('aria-pressed', String(view.hasTerm(raw)));
      b.onclick = () => { view.addTerm(key, view.hasTerm(raw) && key !== 'tag' ? '' : raw); redraw(); };
      o.append(b);
    }
    const redraw = () => [...o.children].forEach((b, i) => {
      b.classList.toggle('on', view.hasTerm(list[i][2]));
      b.setAttribute('aria-pressed', String(view.hasTerm(list[i][2])));
    });
    line(label, o);
  };
  toggles(t('Rating'), [3, 4, 5].map(n => [n + (n < 5 ? '+' : ''), 'rating', 'rating>=' + n]));
  const tags = allTags('car');
  if (tags.length) toggles(t('Tags'), tags.slice(0, 14).map(n => ['#' + n, 'tag', '#' + Query.quote(n)]));
  toggles(t('Only'), [[t('Favourites'), 'fav', 'fav:yes'], [t('Mods'), 'mod', 'mod:yes'], [t('Not driven yet'), 'driven', 'driven:0'], [t('Broken'), 'broken', 'broken:yes']]);

  g.append(el('div', 'full', esc(t('You can also type it: {ex}', { ex: '\u0001' })).replace('\u0001', '<br><code>brand:bmw power&gt;400 drive:rwd #gt3</code>')));
  box.append(g);
}

/* Drive with this car: the page takes over everything else from last time. */
function driveCar(m) {
  const p = carPreset(m);
  if (!p) return;
  _driveRoam = false;
  _driveSel = { ...(_driveSel || {}), via: 'sp', roam: false, car: p.id };
  go('drive');
}
function carPreset(m) { return m.presets.find(p => p.id === carsData.variant[m.model]) || m.presets[0] || null; }

async function carViewer(m, livery) {
  const r = await api('viewer/open', livery ? { id: m.model, livery } : { id: m.model });
  toast(r && r.ok ? t('Opening {name} in the viewer', { name: m.name }) : ((r && r.error) || t('Could not open the viewer')), !(r && r.ok));
}

function carDetail(m, box, view) {
  const preset = carPreset(m);
  const issue = carIssue(m);
  const has3d = !!carsData.viewer && carsData.viewer.has(m.model);
  const alive = () => box.isConnected && view.current() === m;

  const shot = el('div', 'dt-shot');
  const photo = force => 'api/thumb/car?big=1&id=' + encodeURIComponent(m.model)
    + (preset && preset !== m.presets[0] ? '&preset=' + encodeURIComponent(preset.id) : '')
    + (force ? '&force=1&t=' + Date.now() : picV());
  const noPhoto = () => {
    shot.innerHTML = '';
    const n = el('div', 'dt-none', icon(ICON.car, 56) + `<span>${esc(t('No photo yet'))}</span>`);
    if (has3d) {
      const b = el('button', 'sm', esc(t('Make the photo')));
      b.onclick = () => retake(b);
      n.append(b);
    }
    shot.append(n);
  };
  const show = src => new Promise(done => {
    const img = el('img');
    img.alt = m.name;
    img.onload = () => { if (alive()) shot.replaceChildren(img); done(true); };
    img.onerror = () => done(false);
    img.src = src;
  });
  const retake = async b => {
    if (b) { b.disabled = true; b.textContent = t('Drawing…'); }
    else toast(t('Drawing…'));
    const ok = await show(photo(true));
    if (ok) { toast(t('Photo updated')); refreshCarPics(); }
    else if (b) { b.disabled = false; b.textContent = t('Make the photo'); }
  };
  // the list's picture first, it is there already. ⚠ The big one may start the
  // renderer: only for a car you stay on, not for each one the arrows pass
  const quick = el('img');
  quick.alt = m.name;
  quick.onerror = () => quick.remove();
  quick.src = carThumb(m);
  shot.append(quick);
  setTimeout(async () => { if (alive() && !await show(photo(false)) && alive() && !quick.isConnected) noPhoto(); }, 220);
  box.append(shot);

  const body = el('div', 'dt-body');
  box.append(body);
  const top = el('div', 'dt-top');
  const star = starButton(carGet(m, 'fav'));
  star.onclick = () => view.toggleFav(m);
  top.append(el('h2', null, esc(m.name)), star);
  body.append(top);

  const sub = el('div', 'dt-sub');
  const link = (text, key, raw, tip) => {
    const b = el('button', 'link', esc(text));
    b.title = tip || t('Show cars like this one: {what}', { what: carChip(Query.parse(raw, CAR_FIELDS)[0]) });
    b.onclick = () => view.addTerm(key, raw);
    return b;
  };
  if (m.brand) sub.append(link(m.brand, 'brand', 'brand:' + Query.quote(m.brand)));
  sub.append(link(t(m.mod ? 'Mod' : 'From the game'), 'mod', 'mod:' + (m.mod ? 'yes' : 'no')));
  if (carsData.counts) {
    const c = carsData.counts[carKey(m)];
    sub.append(el('span', null, esc(!c ? t('Never driven') : c.n === 1 ? t('Launched once, {when}', { when: fmtAgo(c.last) })
      : t('Launched {n} times, last {when}', { n: c.n, when: fmtAgo(c.last) }))));
  }
  body.append(sub);

  const acts = el('div', 'dt-acts');
  const drive = el('button', 'primary', esc(t('Drive')));
  drive.title = t('Drive this car');
  drive.disabled = !preset || !!(m.audit && !m.audit.client_ok);
  drive.onclick = () => driveCar(m);
  const three = el('button', null, esc(t('View in 3D')));
  three.disabled = !has3d;
  if (!has3d) three.title = t('There is no 3D model for this car');
  three.onclick = async () => { three.disabled = true; await carViewer(m); three.disabled = false; };
  const more = el('button', 'icon', icon(ICON.more, 17));
  more.title = t('More');
  more.setAttribute('aria-label', t('More'));
  more.setAttribute('aria-haspopup', 'menu');
  more.onclick = () => openMenu(more, carMenu(m, { has3d, retake }));
  acts.append(drive, three, more);
  if (m.presets.length > 1) {
    const names = m.presets.map(p => p.variant || p.label);
    let pick;
    const choose = id => { carsData.variant[m.model] = id; view.drawDetail(); };
    if (names.join('').length < 34) {
      pick = el('div', 'seg');
      m.presets.forEach((p, i) => {
        const b = el('button', p === preset ? 'on' : null, esc(names[i]));
        b.setAttribute('aria-pressed', String(p === preset));
        b.onclick = () => choose(p.id);
        pick.append(b);
      });
    } else {
      pick = el('select');
      m.presets.forEach((p, i) => { const o = el('option', null, esc(names[i])); o.value = p.id; o.selected = p === preset; pick.append(o); });
      pick.onchange = () => choose(pick.value);
    }
    pick.setAttribute('aria-label', t('Variants'));
    pick.style.marginLeft = 'auto';
    acts.append(pick);
  }
  body.append(acts);

  if (issue) {
    const w = el('div', 'dt-issue', icon(ICON.warn, 18)
      + `<div class="grow"><b>${esc(issue.title)}</b><span class="dim">${esc(issue.why)}${issue.fix === 'again' ? ' ' + esc(t('Installing the mod again fixes it.')) : ''}</span></div>`);
    const b = el('button', null, esc(t({ fix: 'Fix', copy: 'Copy to the game', again: 'Install again' }[issue.fix])));
    b.onclick = async () => {
      if (issue.fix === 'again') { pickInstall(); return; }
      b.disabled = true;
      const r = issue.fix === 'fix' ? await api('mods/fix', { name: m.audit.name }) : await apiLong('mods/sync', { direction: 'to_client' });
      toast(r && r.ok ? (issue.fix === 'fix' ? t('Fixed: {name}', { name: m.name }) : t('Copied to the game')) : ((r && r.error) || t('Could not fix it')), !(r && r.ok));
      carsPage();
    };
    w.append(b);
    body.append(w);
  }

  const cols = el('div', 'dt-cols');
  const facts = el('dl', 'facts');
  const paintFacts = spec => {
    facts.innerHTML = '';
    for (const k of ['power', 'torque', 'weight', 'pw', 'accel', 'speed', 'drive', 'gears', 'revs', 'turbo', 'engine', 'pi']) {
      const v = specValue(spec, k);
      const cell = el('div');
      cell.append(el('dt', null, esc(t(CAR_FIELDS[k].label))));
      const dd = el('dd');
      if (v === undefined) dd.append(el('span', 'nodata', esc(carsData.pending && !spec ? t('Reading…') : t('no data'))));
      else if (k === 'turbo' && !v) { const b = link(t('no turbo'), 'turbo', 'turbo:0'); b.classList.add('nodata'); dd.append(b); }
      else {
        const est = specGuess(spec, k), raw = carsAlike(k, v);
        const b = link(k === 'drive' ? v : carNum(k, v, est), k, raw);
        if (k === 'drive') b.innerHTML = `${esc(v)} <small>${esc(t(DRIVE_WORD[v] || ''))}</small>`;
        if (est) b.title = t('Estimated from the torque curve and the car\'s files') + '\n' + b.title;
        dd.append(b);
      }
      cell.append(dd);
      facts.append(cell);
    }
  };
  paintFacts(carsData.specs[m.model]);
  // another variant has its own sheet
  if (preset && preset !== m.presets[0]) {
    api('car/specs?preset=' + encodeURIComponent(preset.id), null, { quiet: true }).then(r => {
      if (alive() && carPreset(m) === preset && r && r.specs && Object.keys(r.specs).length) paintFacts(r.specs);
    });
  }
  cols.append(facts);
  if (userMeta.ready) cols.append(mineBox(carKey(m), view, m));
  body.append(cols);

  const extra = el('div', 'dt-more');
  const fold = (name, note, fill) => {
    const d = el('details');
    d.append(el('summary', null, icon(ICON.chevron, 13) + `<span>${esc(name)}</span>` + (note ? `<span class="r">${esc(note)}</span>` : '')));
    const inn = el('div', 'in');
    d.append(inn);
    d.ontoggle = () => { if (d.open && !inn.dataset.done) { inn.dataset.done = '1'; fill(inn); } };
    extra.append(d);
  };
  if (m.audit) {
    const a = m.audit;
    const state = (there, ok) => t(!there ? 'not there' : ok ? 'complete' : 'incomplete');
    fold(t('Mod files'), a.size_mb ? fmtSize(a.size_mb) : '', inn => {
      inn.append(kvList([[t('File'), a.name + '.kspkg'], [t('Size'), a.size_mb ? fmtSize(a.size_mb) : t('no data')],
        [t('In the game'), state(a.client, a.client_ok)], [t('On your server'), state(a.server, a.server_ok)]]));
    });
  }
  if (has3d) fold(t('Looks in the viewer'), '', inn => carLooks(m, inn));
  fold(t('Identifiers'), '', inn => inn.append(kvList([[t('Model'), m.model], ...m.presets.map(p => [p.variant || t('Variants'), p.id])])));
  body.append(extra);
}

function fmtSize(size) { return size >= 1000 ? fmtNum(size / 1024, 1) + ' GB' : fmtNum(size, 0) + ' MB'; }
function kvList(list) {
  const d = el('dl', 'kvs');
  for (const [k, v] of list) d.append(el('dt', null, esc(k)), el('dd', null, esc(v)));
  return d;
}

/* The car's looks in the 3D viewer: evoview lists them, kept for the session. */
const liveryCache = {};
async function carLooks(m, box) {
  box.append(el('div', 'dim', esc(t('Reading…'))));
  const d = await (liveryCache[m.model] || (liveryCache[m.model] = api('viewer/liveries?id=' + encodeURIComponent(m.model), null, { quiet: true })));
  const list = (d && d.liveries) || [];
  box.innerHTML = '';
  if (list.length < 2) {
    if (d && d.error) delete liveryCache[m.model];
    box.append(el('div', 'dim', esc((d && d.error) || t('This car has a single look.'))));
    return;
  }
  const o = el('div', 'opts');
  list.forEach(l => {
    const b = el('button', 'tag', esc(l.name || l.stem));
    b.title = l.stem + (l.number ? '  #' + l.number : '');
    b.onclick = () => {
      o.querySelectorAll('.tag').forEach(x => x.classList.toggle('on', x === b));
      carViewer(m, l.stem);
    };
    o.append(b);
  });
  const note = el('div', 'tiny dim', esc(t('Opens the 3D viewer. It does not change the car in the game.')));
  note.style.marginTop = '10px';
  box.append(o, note);
}

function carMenu(m, x) {
  const items = [];
  if (x.has3d) items.push({ label: t('Take the photo again'), run: () => x.retake() });
  if (m.presets.length) items.push({ label: t('Allow on my servers…'), run: () => carServers(m) });
  items.push({ label: t('Copy the car\'s id'), run: () => copyText((carPreset(m) || m).id || m.model) });
  if (!m.audit) return items;
  const name = m.audit.name;
  const save = async format => {
    toast(t('Packing… a car takes 10 to 20 seconds'));
    const wait = apiLong('library/export', { kind: 'car', name, format });
    progKick();
    const r = await wait;
    if (r && r.ok) toast(t('Saved to {path}', { path: r.path || '' }));
  };
  items.push(null,
    { label: t('Export as .acemod'), run: () => save('acemod') },
    { label: t('Export as .zip'), run: () => save('zip') },
    { label: t('Copy the file path'), run: async () => {
      const r = await api('library/clip?kind=car&name=' + encodeURIComponent(name));
      if (r && r.path) copyText(r.path);
    } },
    null,
    { label: t('Uninstall…'), danger: true, run: async () => {
      if (!await ask(t('Uninstall {name}?\n\nIt is removed from the game and from your server.', { name: m.name }), t('Uninstall'))) return;
      const r = await apiLong('mods/remove', { name });
      const ok = r && !r.error && r.ok !== false;
      if (ok) toast(t('{name} uninstalled', { name: m.name }));
      carsPage();
    } });
  return items;
}

/* Which of your servers take this car. All its variants go together: half of
   them allowed looks the same as all in the game's own list. */
async function carServers(m) {
  const veil = el('div', 'pk-veil');
  const box = el('div', 'pk-box');
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  const head = el('div', 'pk-head');
  const x = el('button', 'icon ghost', icon(ICON.close, 16));
  x.setAttribute('aria-label', t('Close'));
  head.append(el('h3', null, esc(t('Allow {name}', { name: m.name }))), x);
  const body = el('div', 'pk-body pk-pad');
  box.append(head, body);
  veil.append(box);
  document.body.append(veil);
  const back = document.activeElement;
  const close = () => { veil.remove(); removeEventListener('keydown', key, true); if (back && back.isConnected) back.focus(); };
  const key = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
  addEventListener('keydown', key, true);
  x.onclick = close;
  veil.onclick = e => { if (e.target === veil) close(); };
  x.focus();
  const r = await api('profiles');
  const list = (r && r.profiles) || [];
  if (!list.length) {
    const none = el('div', 'empty', esc(t('You have no servers yet. Create one in Online.')) + '<br>');
    const b = el('button', null, esc(t('Create a server')));
    b.onclick = () => { close(); go('servers'); };
    none.append(b);
    body.append(none);
    return;
  }
  const ids = m.presets.map(p => p.id);
  for (const p of list) {
    const rule = p.car_policy || {};
    const always = m.mod ? (rule.mods || p.mods || 'all') === 'all' : p.allow_kunos !== false;
    const row = el('label', 'chk');
    const paint = () => {
      const on = always || ids.every(i => (p.cars || []).includes(i));
      row.innerHTML = `<span class="name"><b>${esc(p.name)}</b><div class="tiny dim">${esc(always
        ? t(m.mod ? 'All mods are already allowed' : 'All the game\'s cars are already allowed') : t(on ? 'Allowed' : 'Not allowed'))}</div></span>`;
      const c = el('input');
      c.type = 'checkbox';
      c.checked = on;
      c.disabled = always;
      c.onchange = async () => {
        const cars = new Set(p.cars || []);
        ids.forEach(i => (c.checked ? cars.add(i) : cars.delete(i)));
        const next = { ...p, cars: [...cars] };
        c.disabled = true;
        const s = await api('profiles/save', next);
        if (s && !s.error) p.cars = next.cars;
        paint();
      };
      row.append(c);
    };
    paint();
    body.append(row);
  }
}

function carThumb(m) { return 'api/thumb/car?small=1&id=' + encodeURIComponent(m.model) + picV(); }

function carsEmpty(x) {
  if (!carsData.list.length) return { title: t('No cars yet'), text: t('ACECM did not find the game\'s cars. Check the game folder in Settings, or install a mod.'), action: [t('Open Settings'), () => go('settings')] };
  const q = Query.canon(x.query, CAR_FIELDS);
  if (q === 'fav:yes') return { title: t('No favourites yet'), text: t('Mark a car with the star and it stays here.') };
  if (q === 'mod:yes') return { title: t('Your own cars show up here'), text: t('Drop a mod on the window, or use Install.'), action: [t('Install'), pickInstall] };
  if (q === 'broken:yes') return { title: t('Everything in order'), text: t('No mod is missing files.') };
  if (q === 'driven:0') return { title: t('You have driven them all'), text: t('Every car in your library has been launched from ACECM.') };
  return { title: t('Nothing matches'), action: [t('Clear filter'), x.clear] };
}

async function carsPage() {
  const quiet = { quiet: true };
  const metaLoad = userMeta.load();
  const [cat, audit, side] = await Promise.all([api('cars'), api('mods/audit'), api('mods?side=client'), metaLoad]);
  const p = $('#page');
  p.innerHTML = '';
  if (!cat || !cat.cars) {
    const e = el('div', 'empty', esc(t('Could not read the cars: {why}', { why: (cat && cat.error) || '' })) + '<br>');
    const b = el('button', null, esc(t('Try again')));
    b.onclick = () => carsPage();
    e.append(b);
    p.append(e);
    return;
  }
  carsData.list = carModels(cat.cars, audit, side);
  const list = carsData.list;

  const view = libraryView(p, {
    id: 'cars', scope: 'cars', label: t('Cars'), icon: ICON.car,
    schema: CAR_FIELDS, get: carGet, items: () => list,
    key: m => m.model, metaKey: carKey, name: m => m.name,
    plain: m => [m.name, m.brand, m.model, ...(carGet(m, 'tag') || []), ...m.presets.map(x => x.variant || '')].join(' '),
    issue: m => { const i = carIssue(m); return i && `${i.title}. ${i.why}`; },
    thumb: carThumb, sorts: carSorts(), chip: carChip, panel: carsPanel, detail: carDetail, open: driveCar, empty: carsEmpty,
    placeholder: t('Filter cars, for example {ex}', { ex: 'brand:bmw power>400 #gt3' }),
    count: (n, all) => (n === all ? (n === 1 ? t('1 car') : t('{n} cars', { n: fmtNum(n) })) : t('{n} of {total}', { n: fmtNum(n), total: t('{n} cars', { n: fmtNum(all) }) })),
    views: () => {
      const bad = list.filter(carIssue).length;
      return [{ name: t('All'), q: '' }, ...(userMeta.ready ? [{ name: t('Favourites'), q: 'fav:yes' }] : []), { name: t('Mods'), q: 'mod:yes' },
        ...(carsData.counts ? [{ name: t('Not driven yet'), q: 'driven:0' }] : []),
        ...(bad ? [{ name: t('Broken'), q: 'broken:yes', n: bad }] : [])];
    },
  });

  // the rest arrives on its own and finds its place waiting
  const here = () => view.root.isConnected;
  const specs = async tries => {
    const r = await api('cars/specs', null, quiet);
    if (!here()) return;
    const was = carsData.pending, had = Object.keys(carsData.specs).length;
    if (r && r.specs && Object.keys(r.specs).length) carsData.specs = r.specs;
    carsData.pending = !!(r && r.pending);
    if (was !== carsData.pending || had !== Object.keys(carsData.specs).length) view.refresh(true);
    if (carsData.pending && tries > 0) setTimeout(() => { if (here()) specs(tries - 1); }, 2500);
  };
  specs(80);
  api('history?limit=1', null, quiet).then(r => {
    if (!here() || !r || !r.counts) return;
    const changed = JSON.stringify(r.counts) !== JSON.stringify(carsData.counts);
    carsData.counts = r.counts;
    if (changed) view.refresh(true);
  });
  api('viewer/cars', null, { quiet: true }).then(r => {
    if (!here()) return;
    const first = !carsData.viewer;
    carsData.viewer = new Set(((r && r.cars) || []).map(c => c.id || c));
    if (first) view.drawDetail();
    buildMissingCarThumbs(list);
  });
}
