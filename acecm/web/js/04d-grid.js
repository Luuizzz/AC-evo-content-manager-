/* ACECM UI - your own grid: which cars the opponents drive, and how many of
   each. A grid is [{model, n}], kept in the pick (grid_mode 'custom'); the
   places and the drivers are given out when the race starts (drive.rs). */

const GRID_MOST = 32;
const gridTotal = grid => (grid || []).reduce((sum, g) => sum + g.n, 0);
const gridWords = grid => {
  const n = gridTotal(grid), m = grid.length;
  if (!n) return t('No cars yet');
  return `${n === 1 ? t('1 opponent') : t('{n} opponents', { n })} · ${m === 1 ? t('1 model') : t('{n} models', { n: m })}`;
};
function gridPic(model) {
  const box = el('span', 'th', icon(ICON.car, 20));
  const img = el('img');
  img.alt = '';
  img.loading = 'lazy';
  img.onload = () => box.classList.add('has');
  img.onerror = () => img.remove();
  img.src = carThumb({ model });
  box.append(img);
  return box;
}

/* The field on Drive: what the grid is, and the way into it. */
function gridField(grid, open) {
  const b = el('button', 'grid-sum');
  b.type = 'button';
  const pics = el('span', 'grid-pics');
  for (const g of grid.slice(0, 4)) pics.append(gridPic(g.model));
  const txt = el('span', 'grow', esc(gridWords(grid)));
  b.append(...(grid.length ? [pics] : []), txt, el('span', 'dim', esc(t(grid.length ? 'Edit' : 'Choose the cars'))));
  b.onclick = open;
  return b;
}

/* o: {cars: the list to choose from, grid, shuffle, most, done(grid, shuffle)}.
   Every change counts at once: closing is not cancelling. */
function openGrid(o) {
  let grid = o.grid.map(g => ({ ...g })), shuffle = !!o.shuffle, view = null;
  const most = Math.min(GRID_MOST, o.most || GRID_MOST);
  const byModel = new Map(o.cars.map(m => [m.model, m]));
  const nameOf = model => (byModel.get(model) ? byModel.get(model).name : model);
  Object.assign(libState('grid-cars'), { text: '', top: 0, sel: '' });
  const tabs = el('div', 'pk-tabs');
  const dlg = openDialog(t('Your grid'), { cls: 'pk-list pk-grid', head: [tabs], pad: false,
    onClose: () => { if (view) view.off(); o.done(grid, shuffle); }, onEscape: () => !!view && view.closeSide() });
  const left = el('div', 'grid-lib');
  const side = el('div', 'grid-side');
  dlg.body.append(left, side);

  const head = el('div', 'grid-head');
  const count = el('b');
  count.setAttribute('aria-live', 'polite');
  const clear = el('button', 'sm ghost', esc(t('Empty')));
  head.append(count, clear);
  const list = el('div', 'grid-list');
  const foot = el('div', 'grid-foot');
  side.append(head, list, foot);

  const room = () => most - gridTotal(grid);
  const full = () => toast(t('The grid is full: {n} opponents', { n: most }), true);
  const add = (model, n) => {
    const k = Math.min(n, room());
    if (k <= 0) return false;
    const g = grid.find(x => x.model === model);
    if (g) g.n += k; else grid.push({ model, n: k });
    return true;
  };
  function paint(focus) {
    count.textContent = t('{n} of {total} places', { n: gridTotal(grid), total: most });
    clear.disabled = !grid.length;
    const top = list.scrollTop;
    list.replaceChildren(...grid.map((g, i) => {
      const r = el('div', 'grid-r');
      const nm = el('span', 'nm', esc(nameOf(g.model)));
      nm.title = nameOf(g.model);
      const step = (label, sign, what, off) => {
        const b = el('button', 'icon ghost', sign);
        b.title = label;
        b.setAttribute('aria-label', `${label}: ${nameOf(g.model)}`);
        b.disabled = !!off;
        b.dataset.k = `${g.model}|${sign.length > 3 ? 'x' : sign}`;
        b.onclick = () => { what(); paint(b.dataset.k); };
        return b;
      };
      const n = el('span', 'n', String(g.n));
      r.append(gridPic(g.model), nm,
        step(t('One less'), '−', () => { g.n--; if (!g.n) grid.splice(i, 1); }), n,
        step(t('One more'), '+', () => add(g.model, 1), room() <= 0),
        step(t('Remove'), icon(ICON.close, 14), () => grid.splice(i, 1)));
      return r;
    }));
    if (!grid.length) list.append(el('div', 'grid-none', `<b>${esc(t('No cars yet'))}</b>${esc(t('Press a car in the list to put it on the grid. Press it again for one more.'))}`));
    list.scrollTop = top;
    if (focus) {
      const b = [...list.querySelectorAll('button')].find(x => x.dataset.k === focus && !x.disabled) || (view && view.input);
      if (b) b.focus({ preventScroll: true });
    }
  }

  const fill = el('button', null, icon(ICON.dice, 15) + `<span>${esc(t('Fill at random'))}</span>`);
  fill.title = t('With any of the cars in the list on the left: filter it first, for example #gt3');
  const upTo = el('input');
  upTo.type = 'number';
  upTo.min = '1';
  upTo.max = String(most);
  upTo.value = String(Math.min(most, Math.max(gridTotal(grid), o.fill || 10)));
  upTo.setAttribute('aria-label', t('Opponents'));
  fill.onclick = () => {
    const want = Math.min(most, Math.max(1, Math.round(+upTo.value) || 1));
    let left = want - gridTotal(grid);
    if (left <= 0) { toast(t('The grid already has {n}', { n: gridTotal(grid) })); return; }
    const from = view.visible();
    if (!from.length) { toast(t('No car matches the filter'), true); return; }
    // every car once before any comes twice
    let bag = [];
    while (left-- > 0) {
      if (!bag.length) {
        bag = [...from];
        for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
        const fresh = bag.filter(m => !grid.some(g => g.model === m.model));
        if (fresh.length) bag = fresh;
      }
      add(bag.pop().model, 1);
    }
    paint();
  };
  const fillRow = el('div', 'row grid-fill');
  fillRow.append(fill, el('span', 'dim', esc(t('up to'))), upTo);
  const mix = el('label', 'grid-mix');
  const mixBox = el('input');
  mixBox.type = 'checkbox';
  mixBox.checked = shuffle;
  mixBox.onchange = () => { shuffle = mixBox.checked; };
  mix.append(mixBox, el('span', null, esc(t('Another starting order every time'))));
  const ok = el('button', 'primary', esc(t('Done')));
  ok.onclick = () => dlg.close();
  foot.append(fillRow, mix, el('div', 'tiny dim', esc(t('If the game\'s AI cannot drive one of them, it is left out and ACECM tells you.'))), ok);
  clear.onclick = () => {
    const had = grid;
    grid = [];
    paint();
    toast(t('Grid emptied'), false, [t('Undo'), () => { grid = had; if (dlg.box.isConnected) paint(); else o.done(grid, shuffle); }]);
  };

  const list_ = () => o.cars;
  view = libraryView(left, { ...carsList(list_), id: 'grid-cars', pick: true, tabs: n => tabs.append(n),
    empty: x => (o.cars.length ? carsEmpty(x) : { title: t('No cars') }),
    open: m => { if (add(m.model, 1)) paint(); else full(); } });
  paint();
  view.input.focus({ preventScroll: true });
  return dlg;
}
