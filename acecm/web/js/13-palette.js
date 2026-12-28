/* ACECM UI - the keyboard: Ctrl+K finds anything, Ctrl+Enter drives, ? says
   what the keys are. Every key here is also written where its button is. */

const palette = {
  dlg: null, cars: null, tracks: null,
  /* Asked for each time it opens; the last ones do meanwhile. */
  async load(done) {
    const quiet = { quiet: true };
    const [c, k] = await Promise.all([api('cars', null, quiet), api('tracks', null, quiet), combos.load(), userMeta.load()]);
    if (c && c.cars) this.cars = carModels(c.cars);
    if (k && k.tracks) this.tracks = trackItems(k.tracks);
    done();
  },
  pages() {
    const out = [];
    for (const sec of [...SECTIONS, ...SIDE_SECTIONS]) for (const p of sec.pages) for (const [id, label] of subPages(p)) {
      const path = [t(sec.label), t(p[1]), t(label)].filter((x, i, a) => a.indexOf(x) === i);
      out.push({ kind: 'page', id, name: path[path.length - 1], more: path.slice(0, -1).join(' · '), text: path.join(' ') + ' ' + label, icon: ICON.page, run: () => go(id) });
    }
    return out;
  },
  actions() {
    const dr = driveScreen.now, here = dr && dr.shown();
    const act = (name, run, ic, more, text, launch) => ({ kind: 'action', name, run, icon: ic || ICON.bolt, more: more || '', text: `${name} ${text || ''}`, launch: !!launch });
    return [
      ...(here && _wanted === 'drive' && dr.canStart() && dr.sel.car ? [act(t('Drive now'), () => dr.start(), ICON.play, dr.words(dr.pick()).car, 'drive start', true)] : []),
      ...(here ? [act(t('Surprise me'), () => dr.luck(), ICON.dice, '', 'random surprise azar'),
        ...(combos.ready && dr.sel.car ? [act(t('Save combination'), () => comboSaveDialog(dr), ICON.plus, dr.words(dr.pick()).car, 'save')] : [])]
        : [act(t('Surprise me'), async () => { go('drive'); await palette.driveReady(); driveScreen.now.luck(); }, ICON.dice, '', 'random surprise azar')]),
      act(t('Install a mod'), pickInstall, ICON.plus, '', 'install'),
      ...(combos.ready ? [act(t('Import combinations'), () => combos.import(palette.repaint), ICON.plus, '', 'import')] : []),
      act(t('Keyboard shortcuts'), keysHelp, ICON.page, '?', 'help keys ayuda'),
    ];
  },
  repaint() { if (driveScreen.now && driveScreen.now.shown()) driveScreen.now.repaint(); },
  /* Resolves when the Drive screen asked for is the one there. */
  async driveReady() {
    for (let i = 0; i < 100; i++) {
      if (_page === 'drive' && _wanted === 'drive' && driveScreen.now && driveScreen.now.shown()) return;
      await new Promise(ok => setTimeout(ok, 50));
    }
  },
  objects() {
    const words = p => pickWords(p, { cars: id => this.byPreset().get(id) || null, anyCar: !!this.cars, tracks: (this.tracks || []).map(x => x.raw) });
    return [
      ...combos.list.map(p => {
        const w = words(p.pick);
        return { kind: 'combo', id: p.id, name: p.name, more: w.lost ? w.lost.split('\n')[0] : `${w.car} · ${w.place}`, text: `${p.name} ${w.car} ${w.place}`, icon: ICON.star, pic: w.model && 'api/thumb/car?small=1&id=' + encodeURIComponent(w.model) + picV(),
          run: () => openPick(pickToSel(p.pick, { combo: p.id })) };
      }),
      ...(this.cars || []).map(m => ({ kind: 'car', id: m.model, name: m.name, more: m.brand, text: carPlain(m), icon: ICON.car, pic: carThumb(m), run: () => libGoto('cars', m.model), alt: m.presets.length ? () => driveCar(m) : null })),
      ...(this.tracks || []).map(x => ({ kind: 'track', id: x.key, name: trackName(x), more: x.length ? trackKm(x.length) : '', text: trackPlain(x), icon: ICON.track, pic: trackPic(x), run: () => libGoto('tracks', x.key), alt: () => driveTrack(x) })),
    ];
  },
  byPreset() {
    const out = new Map();
    for (const m of this.cars || []) for (const p of m.presets) out.set(p.id, p);
    return out;
  },
  /* Every word is somewhere in it; how it starts says how good it is. */
  score(x, words) {
    const name = Query.norm(x.name), text = name + ' ' + Query.norm(x.text);
    if (!words.every(w => text.includes(w))) return 0;
    const q = words.join(' ');
    return name === q ? 5 : name.startsWith(q) ? 4 : (' ' + name).includes(' ' + q) ? 3 : words.every(w => name.includes(w)) ? 2 : 1;
  },

  open() {
    if (this.dlg) { this.dlg.close(); return; }
    if (topVeil()) return;
    const dlg = this.dlg = openDialog(t('Find'), { cls: 'pal', bare: true, pad: false, onClose: () => { this.dlg = null; } });
    dlg.veil.classList.add('pal-veil');
    const field = el('div', 'pal-q', icon(ICON.search, 16));
    const input = el('input');
    input.type = 'text';
    input.spellcheck = false;
    input.autocomplete = 'off';
    input.placeholder = t('Find a car, a track, a page or an action');
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-expanded', 'true');
    input.setAttribute('aria-controls', 'pal-list');
    input.setAttribute('aria-label', input.placeholder);
    field.append(input);
    const list = el('div', 'pal-list');
    list.id = 'pal-list';
    list.setAttribute('role', 'listbox');
    const foot = el('div', 'pal-foot');
    dlg.body.append(field, list, foot);
    const KIND = { action: t('Actions'), combo: t('Combinations'), page: t('Pages'), car: t('Cars'), track: t('Tracks') };
    let rows = [], at = 0;
    const choose = (x, alt) => { dlg.close(); (alt && x.alt ? x.alt : x.run)(); };
    const idOf = x => x.kind + ':' + (x.id || x.name);
    /* n: -1, none. */
    const mark = (n, scroll) => {
      at = Math.min(rows.length - 1, n);
      const all = list.querySelectorAll('.pal-r');
      all.forEach((b, i) => { b.classList.toggle('on', i === at); b.setAttribute('aria-selected', String(i === at)); });
      if (rows[at]) input.setAttribute('aria-activedescendant', 'pal-' + at); else input.removeAttribute('aria-activedescendant');
      if (scroll && all[at]) all[at].scrollIntoView({ block: at ? 'nearest' : 'end' });
      const x = rows[at];
      foot.innerHTML = !x ? '' : `<span><kbd>${esc(t('Enter'))}</kbd>${esc(t({ car: 'open its sheet', track: 'open its sheet', combo: 'put it in Drive', page: 'go', action: 'do it' }[x.kind]))}</span>`
        + (x.alt ? `<span><kbd>${esc(t('Shift+Enter'))}</kbd>${esc(t('choose it for Drive'))}</span>` : '');
    };
    /* keep: what is marked stays marked, wherever it is now. */
    const paint = keep => {
      const was = keep && rows[at] ? idOf(rows[at]) : '';
      const words = Query.norm(input.value).split(/\s+/).filter(Boolean);
      const all = [...this.actions(), ...this.objects(), ...this.pages()];
      const max = { action: 6, combo: 6, page: 6, car: 7, track: 7 };
      const groups = ['action', 'combo', 'page', 'car', 'track'].map(kind => {
        let hit = all.filter(x => x.kind === kind);
        // nothing typed: what there is little of; the rest is found by typing
        if (!words.length) hit = kind === 'car' || kind === 'track' ? [] : hit.slice(0, kind === 'page' ? 5 : 6);
        else hit = hit.map((x, i) => [this.score(x, words), i, x]).filter(x => x[0]).sort((a, b) => b[0] - a[0] || a[1] - b[1]).slice(0, max[kind]);
        return { kind, best: words.length && hit.length ? hit[0][0] : 0, hit: words.length ? hit.map(x => x[2]) : hit };
      }).filter(g => g.hit.length);
      groups.sort((a, b) => b.best - a.best);
      rows = [];
      list.innerHTML = '';
      for (const g of groups) {
        list.append(el('div', 'mh', esc(KIND[g.kind])));
        for (const x of g.hit) {
          const n = rows.push(x) - 1;
          const b = el('div', 'pal-r', `<span class="th">${icon(x.icon, 17)}</span><span class="nm">${esc(x.name)}</span><span class="r">${esc(x.more || '')}</span>`);
          b.id = 'pal-' + n;
          b.setAttribute('role', 'option');
          if (x.pic) { const i = el('img'); i.alt = ''; i.onerror = () => i.remove(); i.src = x.pic; b.firstChild.append(i); }
          b.onpointermove = () => { if (at !== n) mark(n); };
          b.onclick = e => choose(x, e.shiftKey);
          list.append(b);
        }
      }
      if (!rows.length) list.append(el('div', 'empty', esc(t('Nothing matches'))));
      list.scrollTop = 0;
      const same = was ? rows.findIndex(x => idOf(x) === was) : -1;
      // ⚠ what launches the game is never marked on its own, unless its whole
      // name was typed: Enter is pressed before reading
      const q = words.join(' ');
      if (same >= 0) mark(same, true);
      else mark(rows.findIndex(x => !x.launch || Query.norm(x.name) === q));
    };
    input.oninput = () => paint();
    input.onkeydown = e => {
      const by = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[e.key];
      if (by) { e.preventDefault(); mark(Math.abs(by) > 1 ? Math.max(0, at + by) : at < 0 ? (by > 0 ? 0 : rows.length - 1) : (at + by + rows.length) % Math.max(1, rows.length), true); }
      else if (e.key === 'Enter' && !e.ctrlKey) { e.preventDefault(); if (!e.repeat && rows[at]) choose(rows[at], e.shiftKey); }
    };
    paint();
    input.focus();
    this.load(() => { if (this.dlg === dlg) paint(true); });
  },
};

const KEYS = [
  ['Anywhere', [['Ctrl+K', 'Find a car, a track, a page or an action'], ['?', 'These shortcuts'], ['Esc', 'Close, or clear the filter']]],
  ['In Drive', [['Ctrl+Enter', 'Drive with what is chosen']]],
  ['In a list', [['/', 'Write a filter'], ['↑ ↓', 'Go through the list'], ['Enter', 'Choose it for Drive'], ['F', 'Favourite, yes or no']]],
];
function keysHelp() {
  const { body } = openDialog(t('Keyboard shortcuts'));
  for (const [title, list] of KEYS) {
    body.append(el('h4', 'keys-h', esc(t(title))));
    const d = el('dl', 'keys');
    for (const [k, what] of list) d.append(el('dt', null, t(k).split(' ').map(x => x.split('+').map(y => `<kbd>${esc(y)}</kbd>`).join('')).join(' ')), el('dd', null, esc(t(what))));
    body.append(d);
  }
}

/* Is somebody writing? (A list of options or a tick box is not writing.) */
function typingNow() {
  const a = document.activeElement;
  return !!a && (a.isContentEditable || a.matches('textarea, input:not([type=checkbox]):not([type=radio]):not([type=range]):not([type=button])'));
}
addEventListener('keydown', e => {
  if (e.defaultPrevented || e.isComposing || e.altKey) return;
  const ctrl = e.ctrlKey || e.metaKey;
  if (ctrl && !e.shiftKey && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    if (!e.repeat) palette.open();
  } else if (ctrl && e.key === 'Enter') {
    const dr = driveScreen.now;
    if (e.repeat || _wanted !== 'drive' || typingNow() || topVeil() || _menuClose || !dr || !dr.shown() || !dr.canStart()) return;
    e.preventDefault();
    dr.start();
  } else if (!ctrl && e.key === '?' && !typingNow() && !topVeil() && !_menuClose) {
    e.preventDefault();
    keysHelp();
  }
});
