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
async function gameSettingsPage() {
  const p = $('#page');
  p.innerHTML = '';
  const d = await api('gamesettings?decodable=1');

  if (d.game_running)
    p.append(el('div', 'err', t('The game is <b>running</b>. It rewrites these files when it closes, so changes saved now would be lost. Close it first.')));

  // file picker
  const pick = el('div', 'card');
  pick.innerHTML = `<div class="tiny dim" style="margin-bottom:9px" title="protobuf">${esc(d.dir || '')}</div>`;
  const sel = el('select');
  sel.setAttribute('aria-label', t('Settings file'));
  (d.files || []).filter(f => f.decodable).forEach(f => {
    const o = el('option', null, esc(f.label ? t(f.label) + ' · ' + f.file : f.file));
    o.value = f.file;
    if (f.file === gsFile) o.selected = true;
    sel.append(o);
  });
  sel.onchange = () => { gsFile = sel.value; gameSettingsPage(); };
  const search = el('input');
  search.type = 'search';
  search.placeholder = t('Search settings…');
  search.setAttribute('aria-label', t('Search settings…'));
  search.value = gsQuery;
  const top = el('div', 'grid g2');
  top.append(sel, search);
  pick.append(top);
  p.append(pick);

  // ---- backup / share ----------------------------------------------------
  const share = el('div', 'card');
  share.innerHTML = '<h2>' + t('Backup and share') + '</h2>'
    + '<div class="tiny dim" title="JSON">' + t('Saves your settings as a readable file you can take to another PC. Importing first backs up what it replaces.') + '</div>';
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
  srow.append(bAll, bOne, bImp, bBack, devs);
  const snote = el('div', 'tiny dim');
  share.append(srow, snote);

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

  const r = await api('gamesettings/read?file=' + encodeURIComponent(gsFile));
  if (!r.ok) { p.append(el('div', 'card').appendChild(
      el('div', 'empty', esc(r.error || t('Could not read that')))).parentElement); p.append(share); return; }

  const card = el('div', 'card');
  const known = (d.files || []).find(f => f.file === gsFile);
  card.innerHTML = `<h2 title="${esc(r.message)}">${esc(known && known.label ? t(known.label) : r.message)}</h2>`;
  const none = el('div', 'empty', esc(t('No setting matches')));
  none.hidden = true;
  const draft = JSON.parse(JSON.stringify(r.values || {}));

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
      const q = Query.norm(gsQuery).split(/\s+/).filter(Boolean);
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
  const filter = () => { gsQuery = search.value; none.hidden = sift(fieldsBox); };
  search.oninput = filter;
  filter();

  const row = el('div', 'row');
  const save = el('button', 'primary', t('Save to game'));
  save.disabled = !!d.game_running;
  save.onclick = async () => {
    const res = await api('gamesettings/write', { file: gsFile, values: draft });
    toast(res.ok ? t('Saved (a backup was kept)') : (res.error || t('Failed')),
          !res.ok);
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
  p.append(card, share);
}
