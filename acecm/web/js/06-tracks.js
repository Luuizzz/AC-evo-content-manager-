/* ACECM UI - tracks, on the library template (04b-library.js). One entry per
   layout, grouped by track: a layout is what one drives, rates and measures.

   ⚠ Its key is track:<folder>/<layout>, the folder being the name for the
   game's own tracks: the same as the history writes (drive.rs, known_as). */

const TRACK_FIELDS = {
  track: { type: 'text', alias: ['pista', 'circuito'], label: 'Track' },
  layout: { type: 'text', alias: ['trazado'], label: 'Layout' },
  // in km; nobody means a 3000 km track, so from 100 on it is metres
  length: { type: 'num', alias: ['longitud', 'km', 'largo'], label: 'Length', unit: 'km', read: n => (n >= 100 ? n / 1000 : n) },
  tag: { type: 'list', alias: ['etiqueta', 'tags'], label: 'Tags' },
  rating: { type: 'num', alias: ['nota'], label: 'Rating' },
  fav: { type: 'bool', alias: ['favorito', 'favourite'], label: 'Favourite', not: 'Not favourite' },
  mod: { type: 'bool', alias: ['mods'], label: 'Mod', not: 'Not a mod' },
  driven: { type: 'num', alias: ['veces', 'lanzado'], label: 'Times launched' },
  notes: { type: 'text', alias: ['apuntes'], label: 'Notes' },
};
const tracksData = { list: [], raw: [], folders: null, covers: null };

/* What /api/tracks and /api/drive list, as the objects of the library. */
function trackItems(raw) {
  return (raw || []).map(x => ({
    key: `track:${x.folder || x.track}/${x.layout || ''}`, track: x.track, raw: x, mod: !!x.mod,
    layout: String(x.layout || '').replace(/^layout_/, '').replace(/_/g, ' '),
    length: x.length_m ? x.length_m / 1000 : undefined, index: x.index, custom: x.custom_track || '',
  }));
}
const trackName = x => (x.layout ? `${x.track} ${x.layout}` : x.track);
const trackPic = x => 'api/thumb/track?small=1&folder=' + encodeURIComponent(x.track);
const trackKm = v => fmtNum(v, 2) + '\u00a0km';
const trackGet = (x, k) => (k === 'track' || k === 'layout' || k === 'length' || k === 'mod' ? x[k] : mineGet(x.key, k));
const trackPlain = x => [x.track, x.layout, x.raw.folder || '', ...(trackGet(x, 'tag') || [])].join(' ');
const trackPick = x => ({ track_index: x.index, custom_track: x.custom });
function driveTrack(x) { driveWith(trackPick(x)); }

function trackSorts() {
  const km = x => (x.length ? trackKm(x.length) : null);
  return [
    { id: 'track', label: t('Track'), field: 'track', group: x => x.track, show: km },
    { id: 'length', label: t('Length'), field: 'length', desc: true, show: km },
    ...mineSorts(trackGet),
  ];
}
function tracksPanel(box, view) {
  const f = filterPanel(box, view, TRACK_FIELDS);
  f.range('length');
  f.mine('track');
  f.toggles(t('Only'), [[t('Favourites'), 'fav', 'fav:yes'], [t('Mods'), 'mod', 'mod:yes'], [t('Not launched yet'), 'driven', 'driven:0']]);
  f.example(t('length>5 mod:no #drift'));
}
function tracksEmpty(x) {
  if (!tracksData.list.length) return { title: t('No tracks yet'), text: t('ACECM did not find the game\'s tracks. Check the game folder in Settings, or install a mod.'), action: [t('Open Settings'), () => go('settings')] };
  const q = Query.canon(x.query, TRACK_FIELDS);
  if (q === 'fav:yes') return { title: t('No favourites yet'), text: t('Mark a layout with the star and it stays here.') };
  if (q === 'mod:yes') return { title: t('Your own tracks show up here'), text: t('Drop a mod on the window, or use Install.'), action: [t('Install'), pickInstall] };
  if (q === 'driven:0') return { title: t('You have launched them all'), text: t('Every layout has been launched from ACECM.') };
  return { title: t('Nothing matches'), action: [t('Clear filter'), x.clear] };
}

/* The list of layouts for libraryView, on its page and where one is chosen. */
function tracksList(items) {
  const many = new Map();
  for (const x of items()) many.set(x.track, (many.get(x.track) || 0) + 1);
  return {
    id: 'tracks', scope: 'tracks', label: t('Tracks'), icon: ICON.track,
    schema: TRACK_FIELDS, get: trackGet, items, key: x => x.key, metaKey: x => x.key, name: trackName, plain: trackPlain,
    rowName: (x, grouped) => (grouped ? esc(x.layout || x.track) : `<b>${esc(x.track)}</b>` + (x.layout ? ' ' + esc(x.layout) : '')),
    groupNote: g => (many.get(g) > 1 ? t('{n} layouts', { n: many.get(g) }) : ''),
    thumb: trackPic, sorts: trackSorts(), chip: x => fieldChip(TRACK_FIELDS, x), panel: tracksPanel, empty: tracksEmpty,
    placeholder: t('Filter tracks, for example {ex}', { ex: t('nurburgring length>5 #drift') }),
    count: (n, all) => (n === all ? (n === 1 ? t('1 layout') : t('{n} layouts', { n })) : t('{n} of {total}', { n, total: t('{n} layouts', { n: all }) })),
    views: readyViews,
  };
}

function trackDetail(x, box, view) {
  const alive = () => box.isConnected && view.current() === x;
  const shot = el('div', 'dt-shot');
  const img = el('img');
  img.alt = x.track;
  img.src = trackPic(x);
  const none = () => { if (alive()) shot.replaceChildren(el('div', 'dt-none', icon(ICON.track, 56) + `<span>${esc(t('No photo yet'))}</span>`)); };
  img.onerror = none;
  shot.append(img);
  // (the big one may have to be decoded: only for a track you stay on)
  setTimeout(() => {
    if (!alive()) return;
    const big = el('img');
    big.alt = x.track;
    big.onload = () => { if (alive()) shot.replaceChildren(big); };
    big.src = 'api/thumb/track?folder=' + encodeURIComponent(x.track);
  }, 220);
  box.append(shot);

  const body = el('div', 'dt-body');
  box.append(body);
  const top = el('div', 'dt-top');
  const star = starButton(trackGet(x, 'fav'));
  star.onclick = () => view.toggleFav(x);
  top.append(el('h2', null, `<b>${esc(x.track)}</b>` + (x.layout ? ' ' + esc(x.layout) : '')), star);
  body.append(top);

  const link = (text, key, raw) => {
    const b = el('button', 'link', esc(text));
    b.title = t('Show the ones like this: {what}', { what: fieldChip(TRACK_FIELDS, Query.parse(raw, TRACK_FIELDS)[0]) });
    b.onclick = () => view.addTerm(key, raw);
    return b;
  };
  const sub = el('div', 'dt-sub');
  sub.append(link(t(x.mod ? 'Mod' : 'From the game'), 'mod', 'mod:' + (x.mod ? 'yes' : 'no')));
  if (launches.counts) sub.append(el('span', null, esc(launches.text(x.key))));
  body.append(sub);

  const acts = el('div', 'dt-acts');
  const drive = el('button', 'primary', esc(t('Drive')));
  drive.title = t('Choose this track and go to Drive (Enter)');
  drive.onclick = () => driveTrack(x);
  const folder = x.raw.folder || (tracksData.folders || {})[x.track] || '';
  const three = el('button', null, esc(t('View in 3D')));
  three.disabled = !folder;
  if (!folder) three.title = t('ACECM does not know the folder of this track');
  three.onclick = async () => {
    three.disabled = true;
    const r = await api('viewer/open_track', { folder }, { quiet: true });
    three.disabled = false;
    toast(r && r.ok ? t('Opening {name} in the viewer', { name: x.track }) : ((r && r.error) || t('Could not open the viewer')), !(r && r.ok));
  };
  const more = el('button', 'icon', icon(ICON.more, 17));
  more.title = t('More');
  more.setAttribute('aria-label', t('More'));
  more.setAttribute('aria-haspopup', 'menu');
  more.onclick = () => openMenu(more, trackMenu(x));
  acts.append(drive, three, more);
  body.append(acts);

  const cols = el('div', 'dt-cols');
  const facts = el('dl', 'facts');
  const fact = (label, node) => {
    const c = el('div'), dd = el('dd');
    dd.append(node);
    c.append(el('dt', null, esc(label)), dd);
    facts.append(c);
  };
  fact(t('Length'), x.length ? link(trackKm(x.length), 'length', `length:${Math.max(0, x.length * 0.8).toFixed(1)}-${(x.length * 1.2).toFixed(1)}`) : el('span', 'nodata', esc(t('no data'))));
  const count = launches.counts ? launches.n(x.key) : null;
  fact(t('Times launched'), count == null ? el('span', 'nodata', esc(t('no data'))) : el('span', null, fmtNum(count)));
  const others = tracksData.list.filter(o => o.track === x.track);
  const wrap = el('div', 'dt-main');
  wrap.append(facts);
  if (others.length > 1) {
    const o = el('div', 'dt-others');
    o.append(el('h3', null, esc(t('Layouts of {name}', { name: x.track }))));
    for (const y of others) {
      const b = el('button', 'pickrow' + (y === x ? ' on' : ''), `<span>${esc(y.layout || y.track)}</span><span class="r">${y.length ? trackKm(y.length) : esc(t('no data'))}</span>`);
      b.setAttribute('aria-pressed', String(y === x));
      // (it may be hidden by the filter: then it is looked for by its track)
      b.onclick = () => { if (!view.visible().includes(y)) view.setQuery('track:' + Query.quote(y.track)); view.select(y.key); };
      o.append(b);
    }
    wrap.append(o);
  }
  cols.append(wrap);
  if (userMeta.ready) cols.append(mineBox(x.key, view, x));
  body.append(cols);

  const extra = el('div', 'dt-more');
  const d = el('details');
  d.append(el('summary', null, icon(ICON.chevron, 13) + `<span>${esc(t('Identifiers'))}</span>`));
  const inn = el('div', 'in');
  inn.append(kvList([[t('Number in the game\'s table'), x.index >= 10000 ? t('no data') : String(x.index)], [t('Layout'), x.raw.layout || t('no data')],
    [t('Folder'), folder || t('no data')]]));
  d.append(inn);
  extra.append(d);
  body.append(extra);
}

function trackMenu(x) {
  const items = [{ label: t('Host a server here'), run: () => {
    _newServer = { name: x.track, ...(x.custom ? { custom_track: x.custom } : { track_index: x.index }) };
    go('servers');
  } }];
  const name = x.raw.folder;
  if (!x.mod || !name) return items;
  const save = async format => {
    toast(t('Packing… a track can take a minute'));
    const wait = apiLong('library/export', { kind: 'track', name, format });
    progKick();
    const r = await wait;
    if (r && r.ok) toast(t('Saved to {path}', { path: r.path || '' }));
  };
  items.push(null,
    { label: t('Export as .acemod'), run: () => save('acemod') },
    { label: t('Export as .zip'), run: () => save('zip') },
    null,
    { label: t('Uninstall…'), danger: true, run: async () => {
      if (!await ask(t('Uninstall {name}?\n\nThe track and all its layouts are removed from the game.', { name: x.track }), t('Uninstall'))) return;
      const r = await apiLong('library/remove', { kind: 'track', name });
      if (r && r.ok) toast(t('{name} uninstalled', { name: x.track }));
      tracksPage();
    } });
  return items;
}

/* The photos the game ships are compressed textures: each is decoded the first
   time it is seen. All at once is for who does not want to wait for them. */
async function decodeCovers(force) {
  const r = await api('thumbs/covers', { force });
  if (!r || !r.ok) { if (r && !r.error) toast(t('Could not start'), true); return; }
  toast(t('Preparing the track photos in the background…'));
  liveWatch(s => s.covers, j => j.state === 'running', () => {
    toast(t('Track photos ready'));
    if (_wanted === 'tracks') tracksPage();
  });
}
function trackTable() {
  const { body } = openDialog(t('The game\'s track table'), { cls: 'pk-wide' });
  const tb = el('table');
  tb.innerHTML = `<thead><tr><th>#</th><th>${esc(t('Track'))}</th><th>${esc(t('Layout'))}</th><th>${esc(t('Length'))}</th><th>${esc(t('Folder'))}</th></tr></thead><tbody>`
    + tracksData.list.map(x => `<tr><td class="dim">${x.index >= 10000 ? '' : esc(x.index)}</td><td>${esc(x.track)}</td><td>${esc(x.raw.layout)}</td><td>${x.length ? trackKm(x.length) : ''}</td>`
      + `<td class="dim">${esc(x.raw.folder || (tracksData.folders || {})[x.track] || '')}</td></tr>`).join('') + '</tbody>';
  body.append(tb);
}

async function tracksPage() {
  const quiet = { quiet: true };
  const [d] = await Promise.all([api('tracks'), userMeta.load()]);
  const p = $('#page');
  p.innerHTML = '';
  if (!d || !d.tracks) {
    const e = el('div', 'empty', esc(t('Could not read the tracks: {why}', { why: (d && d.error) || '' })) + '<br>');
    const b = el('button', null, esc(t('Try again')));
    b.onclick = () => tracksPage();
    e.append(b);
    p.append(e);
    return;
  }
  const list = tracksData.list = trackItems(d.tracks);

  const tools = el('button', 'icon', icon(ICON.more, 17));
  tools.title = t('More');
  tools.setAttribute('aria-label', t('Photos and track table'));
  tools.setAttribute('aria-haspopup', 'menu');
  tools.onclick = () => {
    const c = tracksData.covers || { n: 0, have: 0 }, left = Math.max(0, c.n - c.have);
    openMenu(tools, [
      { label: t('Prepare all the photos'), note: left ? t('{n} left', { n: left }) : '', disabled: !c.n || !left, run: () => decodeCovers(false) },
      { label: t('Make all the photos again'), disabled: !c.have, run: () => decodeCovers(true) },
      null, { label: t('The game\'s track table'), disabled: !list.length, run: trackTable },
    ], { right: true });
  };
  const note = el('div', 'lib-note');
  note.hidden = true;
  const view = libraryView(p, { ...tracksList(() => list), detail: trackDetail, open: driveTrack, tools: [tools], note });

  const here = () => view.root.isConnected;
  launches.load().then(fresh => { if (fresh && here()) view.refresh(true); });
  api('thumbs/status', null, quiet).then(s => { if (s && s.covers) tracksData.covers = { n: s.covers.length, have: (s.covers_have || []).length }; });
  api('browser/local?refresh=1', null, quiet).then(l => {
    const first = !tracksData.folders;
    tracksData.folders = (l && l.track_map) || {};
    if (first && here()) view.refresh(true);
  });
  /* A game update replaces its track table and forgets the imported tracks,
     whose files are still there. */
  api('tracks/missing', null, quiet).then(m => {
    if (!here() || !m || !m.ok || !(m.count > 0)) return;
    note.innerHTML = icon(ICON.warn, 16) + `<div><b>${esc(m.count === 1 ? t('The game forgot 1 track of yours') : t('The game forgot {n} tracks of yours', { n: m.count }))}</b>`
      + `<span>${esc(t('It happens when the game updates. The files are still here. Close the game first; each takes about 15 s.'))}</span></div>`;
    const b = el('button', null, esc(t('Restore')));
    b.onclick = async () => {
      b.disabled = true;
      const r = await api('tracks/restore', {});
      if (!r || !r.ok) { b.disabled = false; return; }
      toast(t('Restoring the tracks…'));
      progKick();
    };
    note.append(b);
    note.hidden = false;
  });
}
