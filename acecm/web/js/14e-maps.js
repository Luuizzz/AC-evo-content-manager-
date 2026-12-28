/* ACECM UI - maps. One of the ordered classic scripts listed in
   index.html; they share one global scope (see 01-core.js). */
/* ------------------------------------------------------- track editor ---- */
// a build started here, and what the button that started it was for
let mapsTimer = null;

function mapsAgo(secs) {
  const d = Date.now() / 1000 - secs;
  if (d < 90) return t('just now');
  if (d < 5400) return t('{n} minutes ago', { n: Math.round(d / 60) });
  if (d < 129600) return t('{n} hours ago', { n: Math.round(d / 3600) });
  return t('{n} days ago', { n: Math.round(d / 86400) });
}

async function mapsPage() {
  const p = $('#page');
  if (mapsTimer) { clearInterval(mapsTimer); mapsTimer = null; }
  const [d, job] = await Promise.all([api('maps'), api('convert/status')]);
  p.innerHTML = '';
  if (!d || !d.ok) {
    p.append(el('div', 'err', esc((d && d.error) || t('Could not load your maps'))));
    return;
  }
  const maps = d.maps || [];
  const head = el('div', 'card');
  const row = el('div', 'row list-head');
  const txt = el('div', 'grow');
  txt.append(el('h2', null, t('Your maps')), el('div', 'tiny dim',
    t('Draw a new map or change one you have: roads, pits, cameras, scenery, people. Build puts it in the game. Someone sent you a map (.acemap)? Drop it on this window.')));
  const add = el('button', 'primary', t('New map'));
  add.onclick = () => mapsNew(d);
  row.append(txt, add);
  head.append(row);
  if (!d.editor) {
    head.append(el('div', 'tiny dim', t('The editor comes with the next evoview; until then maps can be created but not opened.')));
  }
  p.append(head);

  if (!maps.length) {
    p.append(el('div', 'card').appendChild(el('div', 'empty',
      t('No maps yet. New map starts one: from empty land, a template, one of the game\'s tracks or a map you have installed.'))).parentElement);
  }
  const running = job && job.state === 'running';
  for (const m of maps) {
    const c = el('div', 'card');
    const r = el('div', 'row');
    if (m.preview) {
      const img = el('img', 'map-pic');
      img.alt = '';
      img.loading = 'lazy';
      img.src = 'api/maps/preview?folder=' + encodeURIComponent(m.folder) + '&t=' + m.edited;
      img.onerror = () => img.remove();
      r.append(img);
    }
    const info = el('div', 'grow');
    info.append(el('b', null, esc(m.name || m.folder)));
    const facts = [m.base ? t('changes {name}', { name: m.base }) : t('{n} road(s)', { n: m.roads }),
                   t('{n} object(s) placed', { n: m.objects }),
                   t('changed {when}', { when: mapsAgo(m.edited) })];
    info.append(el('div', 'tiny dim meta', facts.map(x => `<span>${esc(x)}</span>`).join('')));
    r.append(info, el('span', 'pill ' + (m.installed && !m.stale ? 'on' : 'off'),
      '<i class="dot"></i>' + esc(m.installed ? (m.stale ? t('older version in the game') : t('in the game')) : t('not built'))));
    c.append(r);
    const acts = el('div', 'row wrap');
    acts.style.marginTop = '10px';
    const edit = el('button', 'sm', t('Edit'));
    edit.disabled = !d.editor;
    edit.onclick = () => mapsOpen(m, false);
    const build = el('button', 'sm', m.installed ? t('Build again') : t('Build'));
    build.title = t('Make the map and put it in the game');
    build.disabled = !d.builder || running;
    build.onclick = async () => {
      build.disabled = true;
      const x = await api('maps/build', { folder: m.folder, install: true });
      if (!x.ok) { toast(x.error || t('Could not build it'), true); build.disabled = false; return; }
      if (d.game) toast(t('The new version goes into the open game. If you are on this map, it goes back to the garage first.'));
      mapsPage();
    };
    acts.append(edit, build);
    if (m.installed) {
      const drive = el('button', 'sm', t('Drive'));
      drive.title = t('A practice session on it, with the car you drove last');
      drive.disabled = running;
      drive.onclick = async () => {
        const x = await api('drive', { via: 'sp', custom_track: m.name, game_mode: 'PRACTICE' });
        if (!x.ok) { toast(x.error || t('Could not start'), true); return; }
        _driveRoam = false;
        if (_driveSel) Object.assign(_driveSel, { via: 'sp', roam: false, custom_track: m.name });
        go('drive');
      };
      acts.append(drive);
      const host = el('button', 'sm', t('Host as free roam'));
      host.onclick = () => {
        _newServer = { game_mode: 'FREEROAM', name: t('{track} (free roam)', { track: m.name }), fr_map: m.name };
        go('servers');
      };
      acts.append(host);
    }
    const rm = el('button', 'sm', t('Remove'));
    rm.onclick = async () => {
      if (!await ask(t('Remove the project "{name}"?\n\nIt is moved to the folder _removed beside your maps.', { name: m.name })
                     + (m.installed ? ' ' + t('The built map stays in the game (Convert or Mods and sharing takes it out).') : ''), t('Remove'))) return;
      const x = await api('maps/remove', { folder: m.folder });
      toast(x.ok ? t('Moved to {path}', { path: x.kept }) : (x.error || t('Could not remove it')), !x.ok);
      mapsPage();
    };
    acts.append(el('div', 'grow'), rm);
    c.append(acts);
    if (job && String(job.car || '') === 'map:' + m.id && job.state !== 'idle') c.append(mapsJob(job));
    p.append(c);
  }
  p.append(el('div', 'tiny dim', esc(t('Your maps are in {path}', { path: d.root }))));

  if (running) {
    mapsTimer = setInterval(async () => {
      if (_page !== 'maps') { clearInterval(mapsTimer); mapsTimer = null; return; }
      const s = await api('convert/status');
      if (!s || s.state === 'running') {
        const box = document.querySelector('.map-job');
        if (box && s) box.replaceWith(mapsJob(s));
        return;
      }
      clearInterval(mapsTimer);
      mapsTimer = null;
      const res = s.result || {};
      toast(res.ok ? t('The map is in the game') : (res.error || t('The map could not be built')), !res.ok);
      mapsPage();
    }, 1200);
  }
}

function mapsJob(j) {
  const box = el('div', 'map-job tiny');
  const last = (j.lines || []).filter(l => !/^ACECM:/.test(l)).slice(-1)[0] || '';
  const res = j.result || {};
  if (j.state === 'running') {
    box.append(el('span', null, `${esc(t('Building, {n} s.', { n: Math.round(j.secs) }))} ${esc(last.replace(/^! /, ''))}`));
    const stop = el('button', 'sm', t('Stop'));
    stop.onclick = async () => { stop.disabled = true; await api('convert/cancel', {}); };
    box.append(stop);
  } else if (!res.ok) {
    box.classList.add('bad');
    box.append(el('span', null, esc(res.error || j.state)));
    if ((j.lines || []).length) {
      const det = el('details');
      det.append(el('summary', null, t('Details')), el('pre', null, esc(j.lines.slice(-80).join('\n'))));
      box.append(det);
    }
  }
  return box;
}

async function mapsOpen(m, replace) {
  const r = await api('maps/open', { folder: m.folder, replace });
  if (r && r.busy) {
    if (await ask(t('evoview is already running.\n\nStop it and open the editor instead?'), t('Open the editor'))) mapsOpen(m, true);
    return;
  }
  toast(r && r.ok ? t('The editor is starting') : ((r && r.error) || t('The editor could not start')), !(r && r.ok));
}

function mapsNew(d) {
  const veil = el('div', 'pk-veil');
  const box = el('div', 'pk-box ask-box');
  const head = el('div', 'pk-head');
  const x = el('button', 'pk-x', '×');
  head.append(el('h3', null, t('New map')), x);
  const body = el('div', 'pk-body pk-pad');
  const f = (label, node) => {
    const l = el('label', 'f', `<span>${label}</span>`);
    l.append(node);
    body.append(l);
  };
  const name = el('input');
  name.maxLength = 40;
  name.placeholder = t('My map');
  f(t('Name'), name);
  const from = el('select');
  const grp = (label, items) => {
    const g = el('optgroup');
    g.label = label;
    items.forEach(([v, lab]) => {
      const o = el('option', null, esc(lab));
      o.value = v;
      g.append(o);
    });
    from.append(g);
  };
  grp(t('Start from'), (d.templates || []).map(([k, lab]) => ['t:' + k, t(lab)]));
  if ((d.stock || []).length) grp(t("Change one of the game's tracks"), d.stock.map(b => ['g:' + b.folder + '/' + b.layout, b.name]));
  if ((d.bases || []).length) grp(t('Change a map you have'), d.bases.map(b => ['b:' + b.folder, b.name]));
  f(t('Start with'), from);
  const note = el('div', 'tiny dim');
  const say = () => {
    note.textContent = { b: t('Your changes make a new map. The one you start from stays as it is.'),
      g: t("Your changes make a new track with this name. The game's own track is not touched.") }[from.value[0]] || '';
  };
  from.onchange = say;
  const goB = el('button', 'primary', t('Create'));
  goB.style.marginTop = '12px';
  const close = () => veil.remove();
  goB.onclick = async () => {
    const v = from.value;
    goB.disabled = true;
    const [folder, layout] = v.slice(2).split('/');
    const r = await api('maps/new', { name: name.value, ...(v[0] === 't' ? { template: folder } : { base: folder, layout }) });
    goB.disabled = false;
    if (!r.ok) { toast(r.error || t('Could not create the map'), true); return; }
    close();
    await mapsPage();
    if (d.editor) mapsOpen(r, false);
  };
  name.onkeydown = e => { if (e.key === 'Enter') goB.click(); };
  body.append(note, goB);
  box.append(head, body);
  veil.append(box);
  document.body.append(veil);
  x.onclick = close;
  veil.onclick = e => { if (e.target === veil) close(); };
  name.focus();
}
