/* ACECM UI - the library template: a dense list on the left, one object on the
   right, one filter for both. A page gives it its objects, fields and detail
   (05-cars.js); this file owns the list, the filter, the views, the keyboard
   and what the user adds to an object (star, rating, tags, notes). */

const icon = (d, size) => `<svg width="${size || 16}" height="${size || 16}" viewBox="0 0 24 24" fill="none" stroke="currentColor" `
  + `stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICON = {
  star: '<path d="m12 3.6 2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.6 9.7l5.8-.8z"/>',
  search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  filter: '<path d="M4 7h16M7 12h10M10 17h4"/>',
  close: '<path d="m7 7 10 10M17 7 7 17"/>',
  more: '<path d="M5.5 12h.01M12 12h.01M18.5 12h.01" stroke-width="2.6"/>',
  warn: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17h.01"/>',
  check: '<path d="m5 12.5 4.5 4.5L19 7.5"/>',
  chevron: '<path d="m9.5 6 6 6-6 6"/>',
  down: '<path d="m7 10 5 5 5-5"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  track: '<path d="M7 19.5h9.5a4 4 0 0 0 0-8H10a2.7 2.7 0 0 1 0-5.4h6"/><circle cx="5" cy="19.5" r="1.7"/><circle cx="18" cy="6.1" r="1.7"/>',
  dice: '<rect x="4" y="4" width="16" height="16" rx="3.5"/><path d="M8.6 8.6h.01M15.4 8.6h.01M12 12h.01M8.6 15.4h.01M15.4 15.4h.01" stroke-width="2.3"/>',
  lock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5"/>',
  unlock: '<rect x="5.5" y="10.5" width="13" height="9.5" rx="2"/><path d="M8.5 10.5V7.4a3.5 3.5 0 0 1 6.7-1.4"/>',
  play: '<path d="M8 5.2v13.6L19 12z"/>',
  page: '<path d="M6 3.8h8l4 4v12.4H6z"/><path d="M14 3.8v4h4"/>',
  bolt: '<path d="M13 3.5 5.5 13.5H11l-1 7 7.5-10H12z"/>',
  car: '<path d="M3 16.5v-3.2l2.4-.9L7.6 8.6A2 2 0 0 1 9.3 7.5h4.9a2 2 0 0 1 1.5.7l3.2 3.8 1.6.6a1.4 1.4 0 0 1 .9 1.3v2.6h-2.2M8.6 16.5h6.8"/><circle cx="6.8" cy="16.7" r="1.8"/><circle cx="17.2" cy="16.7" r="1.8"/>',
};

/* ---- what the user adds: api/meta ----
   items is what is shown: what is written (_saved) with the changes that have
   no answer yet (_wait) on top. */
const userMeta = {
  items: {}, views: [], ready: false,
  _saved: {}, _wait: new Map(), _writes: 0, _views: Promise.resolve(),
  async load() {
    const at = this._writes;
    const r = await api('meta', null, { quiet: true });
    // ⚠ asked for before something was written: it may not have it
    if (!r || !r.items || (this.ready && at !== this._writes)) return this.ready;
    this.ready = true;
    this._saved = r.items;
    this.items = { ...r.items };
    for (const key of this._wait.keys()) this._show(key);
    this.views = r.views || [];
    return true;
  },
  get(key) { return this.items[key] || {}; },
  _show(key) {
    const wait = this._wait.get(key) || [];
    if (wait.length || this._saved[key]) this.items[key] = Object.assign({}, this._saved[key], ...wait.map(x => x.patch));
    else delete this.items[key];
  },
  /* Shown at once, and written in the order it was asked for: one at a time
     for each object. What could not be written, and only that, is put back. */
  async patch(key, patch) {
    if (!this.ready) { toast(t('Could not save'), true); return false; }
    const wait = this._wait.get(key) || [], last = wait[wait.length - 1];
    let sent = null;
    const x = { patch, send: () => sent || (sent = api('meta', { key, patch }, { quiet: true, keepalive: true })) };
    x.done = last ? last.done.then(x.send) : x.send();
    this._wait.set(key, [...wait, x]);
    this._show(key);
    const r = await x.done;
    this._writes++;
    const left = this._wait.get(key).filter(o => o !== x);
    if (left.length) this._wait.set(key, left); else this._wait.delete(key);
    const ok = !!(r && r.ok);
    if (ok) this._saved[key] = r.item || { ...this._saved[key], ...patch };
    this._show(key);
    if (!ok) toast(t('Could not save') + (r && r.error ? ': ' + r.error : ''), true);
    return ok;
  },
  /* The window is closing: what waits for its turn goes now. */
  flush() { for (const wait of this._wait.values()) for (const x of wait) x.send(); },
  /* One view changed (add, update, delete, restore), the others as they are in
     the file: another window may have its own. The answer, or null. */
  editView(body) {
    if (!this.ready) { toast(t('Could not save'), true); return Promise.resolve(null); }
    const run = this._views.then(async () => {
      const r = await api('meta/views', body, { quiet: true, keepalive: true });
      this._writes++;
      if (r && r.ok) { this.views = r.views || []; return r; }
      toast(t('Could not save') + (r && r.error ? ': ' + r.error : ''), true);
      return null;
    });
    this._views = run;
    return run;
  },
};

/* Notes being written. ⚠ Here and not in their box: the page is made again
   under who writes, and what could not be saved must not be lost with it. */
const noteDrafts = {
  _text: new Map(), _timer: new Map(), _sent: new Map(),
  get(key) { return this._text.has(key) ? this._text.get(key) : userMeta.get(key).notes || ''; },
  put(key, text) {
    this._text.set(key, text);
    clearTimeout(this._timer.get(key));
    this._timer.set(key, setTimeout(() => this.save(key), 700));
  },
  /* end: nobody is in the box any more. */
  async save(key, end) {
    clearTimeout(this._timer.get(key));
    this._timer.delete(key);
    if (!this._text.has(key)) return;
    const text = this._text.get(key), v = text.trim();
    if (this._sent.get(key) === v) return;
    if (v !== (userMeta.get(key).notes || '')) {
      this._sent.set(key, v);
      const ok = await userMeta.patch(key, { notes: v });
      if (this._sent.get(key) === v) this._sent.delete(key);
      if (!ok) return;
    }
    // (a space at the end is not saved, but more is about to follow it)
    if (this._text.get(key) === text && (end || text === v)) this._text.delete(key);
  },
};
addEventListener('pagehide', () => {
  for (const key of [...noteDrafts._text.keys()]) noteDrafts.save(key);
  userMeta.flush();
});

/* A name being typed in the page. Enter keeps it and Esc does not; a click
   elsewhere on the page keeps it too. ⚠ Going to another page, another window
   or a repaint also take the focus away: those say nothing about the name. */
function nameKeys(i, end) {
  i.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); end(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); end(false); }
  };
  i.onfocus = () => { i.dataset.live = '1'; };
  i.onblur = e => {
    const to = e.relatedTarget;
    if (to && to.closest('.side, #subnav, #subnav2, .pk-veil')) { delete i.dataset.live; return; }
    if (!document.hasFocus()) return;
    setTimeout(() => { if (i.isConnected && document.activeElement !== i) end(true); }, 0);
  };
}

/* ---- what was launched: api/history ----
   ⚠ Launches, not laps: the game does not say how a session went. */
const launches = {
  items: [], counts: null,
  /* true when something is new. */
  async load() {
    const r = await api('history?limit=80', null, { quiet: true });
    if (!r || !r.counts) return false;
    const now = JSON.stringify([r.counts, r.items]);
    const fresh = now !== this.seen;
    this.seen = now;
    this.counts = r.counts;
    this.items = r.items || [];
    return fresh;
  },
  n(key) { return this.counts ? (this.counts[key] || {}).n || 0 : undefined; },
  last(key) { return this.counts ? (this.counts[key] || {}).last : undefined; },
  text(key) {
    const c = this.counts[key];
    return !c ? t('Never launched') : c.n === 1 ? t('Launched once, {when}', { when: fmtAgo(c.last) })
      : t('Launched {n} times, last {when}', { n: c.n, when: fmtAgo(c.last) });
  },
};

/* ---- dialogs ---- */
const topVeil = () => [...document.querySelectorAll('.pk-veil')].pop() || null;
/* A box over the page: closes with Esc, its cross or a click outside, keeps
   the focus inside and gives it back. head: more nodes for its title bar.
   onEscape: true if Esc closed something inside instead. */
function openDialog(title, opts) {
  opts = opts || {};
  closeMenu();
  const back = document.activeElement;
  const veil = el('div', 'pk-veil');
  const box = el('div', 'pk-box ' + (opts.cls || ''));
  box.setAttribute('role', 'dialog');
  box.setAttribute('aria-modal', 'true');
  box.setAttribute('aria-label', title);
  const head = el('div', 'pk-head');
  const x = el('button', 'icon ghost', icon(ICON.close, 16));
  x.title = t('Close');
  x.setAttribute('aria-label', t('Close'));
  head.append(el('h3', null, esc(title)), ...(opts.head || []), x);
  const body = el('div', 'pk-body' + (opts.pad === false ? '' : ' pk-pad'));
  if (!opts.bare) box.append(head);
  box.append(body);
  veil.append(box);
  let open = true;
  const close = () => {
    if (!open) return;
    open = false;
    removeEventListener('keydown', key, true);
    if (opts.onClose) opts.onClose();
    veil.remove();
    if (back && back.isConnected) back.focus({ preventScroll: true });
  };
  const key = e => {
    if (topVeil() !== veil || _menuClose) return;
    if (e.key === 'Escape') {
      if (e.target.matches && e.target.matches('.view-name')) return;
      e.preventDefault();
      e.stopPropagation();
      if (!(opts.onEscape && opts.onEscape())) close();
    } else if (e.key === 'Tab') {
      const all = [...box.querySelectorAll('button, input, select, textarea, a[href], [tabindex="0"]')].filter(n => !n.disabled && n.tabIndex >= 0 && n.offsetParent);
      const a = document.activeElement, to = e.shiftKey ? all[all.length - 1] : all[0];
      if (all.length && (!box.contains(a) || a === (e.shiftKey ? all[0] : all[all.length - 1]))) { e.preventDefault(); to.focus(); }
    }
  };
  addEventListener('keydown', key, true);
  x.onclick = close;
  veil.onpointerdown = e => { if (e.target === veil) { e.preventDefault(); close(); } };
  document.body.append(veil);
  if (!opts.bare) x.focus({ preventScroll: true });
  return { veil, box, head, body, close };
}

/* ---- menus ---- */
let _menuClose = null;
function closeMenu() { if (_menuClose) _menuClose(); }
function openFloat(anchor, box, opts) {
  closeMenu();
  const back = document.activeElement;
  document.body.append(box);
  const place = () => {
    const a = anchor.getBoundingClientRect(), w = box.offsetWidth, h = box.offsetHeight;
    const right = opts && opts.right;
    let x = right ? a.right - w : a.left, y = a.bottom + 6;
    x = Math.max(8, Math.min(x, innerWidth - w - 8));
    const up = y + h > innerHeight - 8 && a.top - h - 6 > 8;
    if (up) y = a.top - h - 6;
    box.style.left = x + 'px';
    box.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px';
    box.style.setProperty('--ox', right ? '100%' : '0');
    box.style.setProperty('--oy', up ? '100%' : '0');
  };
  place();
  anchor.setAttribute('aria-expanded', 'true');
  const away = e => { if (!box.contains(e.target) && !anchor.contains(e.target)) closeMenu(); };
  const key = e => {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeMenu(); }
  };
  addEventListener('pointerdown', away, true);
  addEventListener('keydown', key, true);
  addEventListener('resize', closeMenu);
  _menuClose = () => {
    _menuClose = null;
    removeEventListener('pointerdown', away, true);
    removeEventListener('keydown', key, true);
    removeEventListener('resize', closeMenu);
    anchor.setAttribute('aria-expanded', 'false');
    const had = box.contains(document.activeElement);
    box.remove();
    if (had && back && back.isConnected) back.focus({ preventScroll: true });
    if (opts && opts.onClose) opts.onClose();
  };
  return place;
}
/* items: {label, run, danger, note, on}, {head} for a title, or null for a line. */
function openMenu(anchor, items, opts) {
  if (anchor.getAttribute('aria-expanded') === 'true') { closeMenu(); return; }
  const box = el('div', 'menu');
  box.setAttribute('role', 'menu');
  const ticks = items.some(i => i && i.on !== undefined);
  for (const it of items) {
    if (!it) { box.append(el('hr')); continue; }
    if (it.head) { box.append(el('div', 'mh', esc(it.head))); continue; }
    const b = el('button', it.danger ? 'danger' : null);
    b.setAttribute('role', 'menuitem');
    if (ticks) b.append(el('span', 'tick', it.on ? icon(ICON.check, 14) : ''));
    b.append(el('span', null, esc(it.label)));
    if (it.note) b.append(el('span', 'r', esc(it.note)));
    b.disabled = !!it.disabled;
    b.onclick = () => { closeMenu(); it.run(); };
    box.append(b);
  }
  box.addEventListener('keydown', e => {
    const all = [...box.querySelectorAll('button:not(:disabled)')], i = all.indexOf(document.activeElement);
    const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (to === undefined || !all.length) return;
    e.preventDefault();
    e.stopPropagation();
    all[(to + all.length) % all.length].focus();
  });
  openFloat(anchor, box, opts);
  const first = box.querySelector('button:not(:disabled)');
  if (first) first.focus({ preventScroll: true });
}

function starButton(on, label) {
  const b = el('button', 'star' + (on ? ' on' : ''), icon(ICON.star, 16));
  b.title = label || t(on ? 'Remove from favourites' : 'Add to favourites');
  b.setAttribute('aria-label', b.title);
  b.setAttribute('aria-pressed', String(!!on));
  return b;
}

/* ---- the template ----
   cfg: id (the page's name), scope, schema, get(item, key), plain(item), key(item), items(),
        name(item), issue(item), thumb(item) -> url, views() -> [{id, name, q}],
        sorts: [{id, label, field, desc, group(item), show(item) -> text}],
        chip(term) -> label, panel(box, api), detail(item, box, api),
        open(item), placeholder, count(n, total), empty(api) -> {title, text, action}
        optional: rowName(item, grouped) -> html, groupNote(name, n) -> text (the groups are what one looks for),
        tools: nodes for the filter bar, note: a node under the list,
        pick: true for a list to choose from (openPicker): no detail, one click
        opens, tabs(node) places the views.
   State survives the page being rebuilt. */
const _libState = {};
function libState(id) { return _libState[id] || (_libState[id] = { terms: [], text: '', sort: '', flip: false, sel: '', view: '', top: 0 }); }
/* Go to one object of a page, whatever was filtered there. */
function libGoto(id, key) {
  Object.assign(libState(id), { terms: [], text: '', view: '', sel: key, reveal: true });
  go(id);
}
let _lib = null;
const LIB_ROW = 40, LIB_GROUP = 28;

function libraryView(host, cfg) {
  const st = libState(cfg.id);
  if (!st.sort) st.sort = cfg.sorts[0].id;
  const root = el('div', 'lib' + (userMeta.ready ? '' : ' no-mine') + (cfg.pick ? ' lib-pick' : '') + (cfg.groupNote ? ' lib-named' : ''));
  const bar = el('div', 'lib-bar');
  const left = el('div', 'lib-left');
  const right = el('div', 'lib-right');
  root.append(bar, left);
  if (!cfg.pick) root.append(right);

  // the filter field
  const field = el('div', 'qf');
  const input = el('input');
  input.type = 'search';
  input.spellcheck = false;
  input.autocomplete = 'off';
  input.placeholder = cfg.placeholder;
  input.setAttribute('aria-label', t('Filter'));
  input.setAttribute('aria-controls', 'lib-list');
  input.value = st.text;
  field.innerHTML = icon(ICON.search, 15);
  const slash = el('kbd', null, '/');
  field.append(input, slash);
  field.onpointerdown = e => { if (e.target === field) { e.preventDefault(); input.focus(); } };
  const panelBtn = el('button', null, icon(ICON.filter, 15) + `<span>${esc(t('Filter'))}</span>`);
  bar.append(field, panelBtn, ...(cfg.tools || []));

  // the list
  const head = el('div', 'lib-head');
  const count = el('span');
  count.setAttribute('aria-live', 'polite');
  const sortBtn = el('button');
  head.append(count, sortBtn);
  const lv = el('div', 'lv');
  lv.id = 'lib-list';
  lv.tabIndex = 0;
  lv.setAttribute('role', 'listbox');
  lv.setAttribute('aria-label', cfg.label);
  const stick = el('div', 'lv-stick lv-g');
  const inner = el('div', 'lv-in');
  lv.append(stick, inner);
  const none = el('div', 'lib-empty');
  none.hidden = true;
  left.append(head, lv, none);
  if (cfg.note) left.append(cfg.note);

  let onlyMods = false, rows = [], order = [], height = 0, shown = new Map(), byId = new Map(), frame = 0;
  const full = () => [...st.terms, st.text].join(' ').trim();
  const sort = () => cfg.sorts.find(s => s.id === st.sort) || cfg.sorts[0];

  function compare(s) {
    const dir = (s.desc ? -1 : 1) * (st.flip ? -1 : 1);
    return (a, b) => {
      if (s.field) {
        const x = cfg.get(a, s.field), y = cfg.get(b, s.field);
        const nx = x == null || x === '', ny = y == null || y === '';
        // what is not known goes last, whichever way it is sorted
        if (nx !== ny) return nx ? 1 : -1;
        if (!nx) {
          const c = typeof x === 'number' ? x - y : String(x).localeCompare(String(y), undefined, { sensitivity: 'base' });
          if (c) return c * dir;
        }
      }
      return cfg.name(a).localeCompare(cfg.name(b), undefined, { numeric: true, sensitivity: 'base' }) * (s.field === undefined ? dir : 1);
    };
  }

  const kindOf = x => (cfg.get(x, 'converted') ? 'converted' : 'mod');
  function build() {
    const all = cfg.items();
    const s = sort();
    order = all.filter(Query.matcher(full(), cfg.schema, cfg.get, cfg.plain)).sort(compare(s));
    onlyMods = order.length > 0 && order.every(x => cfg.get(x, 'mod') && kindOf(x) === kindOf(order[0]));
    rows = [];
    byId = new Map();
    let y = 0, g = null, gr = null;
    for (const item of order) {
      if (s.group) {
        const name = s.group(item);
        if (name !== g) { g = name; gr = { group: name, top: y, h: LIB_GROUP, n: 0 }; rows.push(gr); y += LIB_GROUP; }
        gr.n++;
      }
      const r = { item, id: cfg.key(item), group: g, top: y, h: LIB_ROW, n: byId.size };
      byId.set(r.id, r);
      rows.push(r);
      y += LIB_ROW;
    }
    height = y;
    inner.style.height = height + 'px';
    stick.hidden = !s.group || !order.length;
    for (const n of shown.values()) n.remove();
    shown = new Map();
    count.textContent = cfg.count(order.length, all.length);
    sortBtn.innerHTML = `<span>${esc(t('Order: {what}', { what: s.label }))}</span>` + icon(ICON.down, 13);
    const nothing = !order.length;
    lv.hidden = nothing;
    none.hidden = !nothing;
    if (nothing) paintNone();
    paint();
  }

  function paintNone() {
    const e = cfg.empty({ query: full(), clear: () => setQuery('') });
    none.innerHTML = `<b>${esc(e.title)}</b>${esc(e.text || '')}`;
    if (e.action) {
      const b = el('button', null, esc(e.action[0]));
      b.onclick = e.action[1];
      none.append(el('br'), b);
    }
  }

  function fill(n, r) {
    const { item } = r;
    const on = r.id === st.sel;
    n.className = 'lv-r' + (on ? ' on' : '');
    n.setAttribute('aria-selected', String(on));
    const s = sort();
    const val = s.show(item);
    const kv = n.querySelector('.kv');
    kv.textContent = val == null ? t('no data') : val;
    kv.classList.toggle('no', val == null);
    // (not when the list is of mods and nothing else)
    n.querySelector('.md').textContent = cfg.get(item, 'mod') && !onlyMods ? t(kindOf(item)) : '';
    const issue = cfg.issue && cfg.issue(item);
    const nm = n.querySelector('.nm');
    const label = cfg.rowName ? cfg.rowName(item, !!s.group) : esc(cfg.name(item));
    if (nm.dataset.k !== label + '|' + (issue || '')) {
      nm.dataset.k = label + '|' + (issue || '');
      nm.innerHTML = label + (issue ? icon(ICON.warn, 13) : '');
      nm.title = issue || cfg.name(item);
    }
    const fav = !!cfg.get(item, 'fav');
    const star = n.querySelector('.star');
    star.classList.toggle('on', fav);
    star.title = t(fav ? 'Remove from favourites' : 'Add to favourites');
    star.setAttribute('aria-label', star.title);
  }

  const groupHtml = r => `<span>${esc(r.group)}</span>` + (cfg.groupNote ? `<span class="n">${esc(cfg.groupNote(r.group, r.n) || '')}</span>` : '');
  function make(r) {
    if (!r.item) {
      const g = el('div', 'lv-g', groupHtml(r));
      g.style.top = r.top + 'px';
      return g;
    }
    const n = el('div');
    n.id = 'lv-' + r.n;
    n.setAttribute('role', 'option');
    n.setAttribute('aria-setsize', order.length);
    n.setAttribute('aria-posinset', r.n + 1);
    n.style.top = r.top + 'px';
    n.innerHTML = `<span class="th">${icon(cfg.icon, 22)}</span><span class="nm"></span><span class="md"></span><span class="kv"></span>`;
    const url = cfg.thumb(r.item);
    if (url) {
      const img = el('img');
      img.alt = '';
      img.decoding = 'async';
      img.onerror = () => { img.style.visibility = 'hidden'; };
      img.src = url;
      n.firstChild.append(img);
    }
    const star = starButton(false);
    star.tabIndex = -1;
    n.append(star);
    n.onclick = e => {
      if (e.target.closest('.star')) { toggleFav(r.item); lv.focus({ preventScroll: true }); return; }
      select(r.id);
      if (cfg.pick) cfg.open(r.item);
    };
    if (!cfg.pick) n.ondblclick = e => { if (!e.target.closest('.star')) cfg.open(r.item); };
    fill(n, r);
    return n;
  }

  function firstAt(y) {
    let a = 0, b = rows.length - 1, hit = 0;
    while (a <= b) {
      const m = (a + b) >> 1;
      if (rows[m].top <= y) { hit = m; a = m + 1; } else b = m - 1;
    }
    return hit;
  }

  function paint() {
    frame = 0;
    if (!rows.length) return;
    const y = lv.scrollTop, h = lv.clientHeight || 800;
    const keep = new Set();
    for (let i = firstAt(y - 240); i < rows.length && rows[i].top < y + h + 240; i++) {
      const r = rows[i];
      keep.add(r);
      if (!shown.has(r)) { const n = make(r); shown.set(r, n); inner.append(n); }
    }
    for (const [r, n] of shown) if (!keep.has(r)) { n.remove(); shown.delete(r); }
    if (!stick.hidden) {
      const g = rows[firstAt(y)].group;
      if (stick.dataset.g !== g) { stick.dataset.g = g; stick.innerHTML = groupHtml(rows.find(r => !r.item && r.group === g)); }
    }
  }
  lv.addEventListener('scroll', () => { st.top = lv.scrollTop; if (!frame) frame = requestAnimationFrame(paint); }, { passive: true });

  /* The first look at a list opened on one object: that one in sight. */
  function showSel() {
    if (!st.reveal && !cfg.pick) return;
    st.reveal = false;
    const r = byId.get(st.sel);
    if (r) lv.scrollTop = Math.max(0, r.top - Math.max(LIB_GROUP, (lv.clientHeight - LIB_ROW) / 2));
  }
  function refill() { for (const [r, n] of shown) if (r.item) fill(n, r); }

  function reveal(r) {
    const cover = stick.hidden ? 0 : LIB_GROUP;
    if (r.top - cover < lv.scrollTop) lv.scrollTop = r.top - cover;
    else if (r.top + r.h > lv.scrollTop + lv.clientHeight) lv.scrollTop = r.top + r.h - lv.clientHeight;
  }

  function select(id, quiet) {
    const r = byId.get(id);
    if (!r) return;
    const same = st.sel === id;
    st.sel = id;
    if (!quiet) reveal(r);
    paint();
    refill();
    lv.setAttribute('aria-activedescendant', 'lv-' + r.n);
    if (!same || quiet) drawDetail();
  }

  function move(by, abs) {
    if (!order.length) return;
    const cur = byId.get(st.sel);
    const n = abs !== undefined ? abs : cur ? cur.n + by : 0;
    select(cfg.key(order[Math.max(0, Math.min(order.length - 1, n))]));
  }

  const current = () => cfg.items().find(x => cfg.key(x) === st.sel) || null;
  let detailFor = '', owed = false, blank = false;
  function drawDetail() {
    if (cfg.pick) return;
    owed = false;
    // nothing in the list, nothing beside it
    blank = !order.length;
    const item = blank ? null : current();
    if (detailFor !== st.sel) right.scrollTop = 0;
    detailFor = st.sel;
    right.innerHTML = '';
    if (item) cfg.detail(item, right, self);
  }

  /* The same when only its data changed. ⚠ Never under someone who is writing
     in it: then, once they leave. */
  const writing = () => right.contains(document.activeElement) && document.activeElement.matches('input, textarea');
  function freshDetail() { if (writing()) owed = true; else drawDetail(); }
  // (a moment later: what they clicked must still be there for the click)
  right.addEventListener('focusout', () => setTimeout(() => { if (owed && root.isConnected) freshDetail(); }, 400));

  // the filter
  function commit(all) {
    const words = Query.parse(st.text, cfg.schema);
    const stay = [];
    for (const w of words) {
      if (w.key && w.state !== 'open' && (all || !w.last)) st.terms.push(w.raw);
      else stay.push(w.raw);
    }
    if (stay.length === words.length) return false;
    st.text = stay.join(' ');
    input.value = st.text;
    return true;
  }
  function paintChips() {
    field.querySelectorAll('.qchip').forEach(n => n.remove());
    st.terms.forEach((raw, i) => {
      const x = Query.parse(raw, cfg.schema)[0];
      const c = el('span', 'qchip' + (x && x.state === 'ok' ? '' : ' bad'));
      const name = el('button', null, esc(x && x.state === 'ok' ? cfg.chip(x) : raw));
      name.title = x && x.state === 'ok' ? t('Edit this filter') : t('Unknown filter');
      name.onclick = () => {
        st.terms.splice(i, 1);
        st.text = (raw + (st.text ? ' ' + st.text : ''));
        input.value = st.text;
        changed();
        input.focus();
        input.setSelectionRange(raw.length, raw.length);
      };
      const x2 = el('button', null, icon(ICON.close, 13));
      x2.title = t('Remove');
      x2.setAttribute('aria-label', t('Remove') + ': ' + name.textContent);
      x2.onclick = () => { st.terms.splice(i, 1); changed(); input.focus(); };
      c.append(name, x2);
      field.insertBefore(c, input);
    });
    const any = !!(st.terms.length || st.text);
    field.classList.toggle('has', any);
    input.placeholder = st.terms.length ? '' : cfg.placeholder;
    let clear = field.querySelector('.star');
    if (any && !clear) {
      clear = el('button', 'star', icon(ICON.close, 15));
      clear.title = t('Clear filter');
      clear.setAttribute('aria-label', clear.title);
      clear.onclick = () => { setQuery(''); input.focus(); };
      field.append(clear);
    } else if (!any && clear) clear.remove();
  }
  function changed() {
    paintChips();
    paintViews();
    lv.scrollTop = 0;
    build();
    if (!byId.has(st.sel) && order.length) select(cfg.key(order[0]));
    if (blank !== !order.length) drawDetail();
  }
  function setQuery(q, view) {
    st.terms = [];
    st.text = q;
    if (view !== undefined) st.view = view;
    if (!q) st.view = '';
    input.value = q;
    commit(true);
    changed();
  }
  /* What a click on a datum does: add the filter, or replace the one on the
     same field. The list and the field say what happened. */
  function addTerm(key, raw) {
    const mine = r => { const x = Query.parse(r, cfg.schema)[0]; return x && x.key === key && !x.neg; };
    const had = st.terms.includes(raw);
    st.terms = st.terms.filter(r => (key === 'tag' ? r !== raw : !mine(r)));
    if (raw && !had) st.terms.push(raw);
    changed();
  }
  const hasTerm = raw => st.terms.includes(raw);
  const termOf = key => st.terms.map(r => Query.parse(r, cfg.schema)[0]).find(x => x && x.key === key && !x.neg) || null;

  input.oninput = () => { st.text = input.value; commit(false); changed(); };
  input.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); if (commit(true)) changed(); else if (cfg.pick && current() && byId.has(st.sel)) cfg.open(current()); else lv.focus(); }
    else if (e.key === 'Backspace' && !input.value && st.terms.length) { st.terms.pop(); changed(); }
    else if (e.key === 'Escape') { e.preventDefault(); if (full()) setQuery(''); else input.blur(); }
  };

  /* True if it was open. */
  function closeSide() {
    const side = root.querySelector(':scope > .lib-side');
    if (!side) return false;
    const had = side.contains(document.activeElement);
    side.remove();
    root.classList.remove('with-side');
    panelBtn.setAttribute('aria-expanded', 'false');
    panelBtn.classList.remove('on');
    if (had) panelBtn.focus({ preventScroll: true });
    return true;
  }
  panelBtn.setAttribute('aria-haspopup', 'dialog');
  panelBtn.onclick = () => {
    if (closeSide()) return;
    if (panelBtn.getAttribute('aria-expanded') === 'true') { closeMenu(); return; }
    const box = el('div', cfg.pick ? 'lib-side' : 'menu panel');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-label', t('Filter'));
    cfg.panel(box, self);
    // in a dialog it goes beside the list: over it, one filters blind
    if (cfg.pick) {
      closeMenu();
      root.append(box);
      root.classList.add('with-side');
      panelBtn.setAttribute('aria-expanded', 'true');
      panelBtn.classList.add('on');
    } else openFloat(panelBtn, box, { right: true });
    const f = box.querySelector('select, input, button');
    if (f) f.focus({ preventScroll: true });
  };
  sortBtn.title = t('Order by');
  sortBtn.onclick = () => openMenu(sortBtn, [
    ...cfg.sorts.map(s => ({ label: s.label, on: s.id === sort().id, run: () => { st.sort = s.id; st.flip = false; resort(); } })),
    null, { label: t('Reverse'), on: st.flip, run: () => { st.flip = !st.flip; resort(); } },
  ], { right: true });
  function resort() { lv.scrollTop = 0; build(); const r = byId.get(st.sel); if (r) reveal(r); lv.focus({ preventScroll: true }); }

  // the views: ready-made filters and the user's own, as tabs of the page
  const tabs = el('nav', 'tabs');
  const mineViews = () => userMeta.views.filter(v => v.scope === cfg.scope);
  /* st.naming: the name being typed, {id: of the view or '', node}. It goes on
     if the page is made again; not if one has been elsewhere. */
  if (st.naming && (cfg.pick || _page !== cfg.id)) st.naming = null;
  if (st.naming) nameKeys(st.naming.node, endName);
  function paintViews() {
    const q = Query.canon(full(), cfg.schema);
    const same = v => Query.canon(v.q, cfg.schema) === q;
    const ready = cfg.views(), own = mineViews();
    const hit = own.find(v => v.id === st.view && same(v)) || ready.find(same) || own.find(same);
    const last = own.find(v => v.id === st.view);
    tabs.innerHTML = '';
    for (const v of [...ready, ...own]) {
      const b = el('button', v === hit ? 'on' : null, esc(v.name) + (v.n ? ` <span class="n">${v.n}</span>` : ''));
      b.setAttribute('aria-pressed', String(v === hit));
      b.onclick = () => setQuery(v.q, own.includes(v) ? v.id : '');
      if (own.includes(v)) b.oncontextmenu = e => { e.preventDefault(); viewMenu(b, v); };
      tabs.append(b);
      if (v === hit && own.includes(v)) {
        const m = el('button', null, icon(ICON.more, 15));
        m.title = t('View options');
        m.setAttribute('aria-label', m.title);
        m.style.marginLeft = '-14px';
        m.onclick = () => viewMenu(m, v);
        tabs.append(m);
      }
    }
    if (st.naming) {
      const i = st.naming.node;
      tabs.append(i);
      if (i.dataset.live && i.isConnected) i.focus({ preventScroll: true });
      return;
    }
    if (q && !hit && userMeta.ready) {
      const s = el('button', 'add', icon(ICON.plus, 13) + `<span>${esc(t('Save view'))}</span>`);
      s.onclick = () => {
        if (!last) { askName(); return; }
        openMenu(s, [
          { label: t('Update "{name}"', { name: last.name }), run: () => editView({ op: 'update', id: last.id, q: full() }) },
          { label: t('Save as a new view…'), run: () => askName() },
        ]);
      };
      tabs.append(s);
    }
  }
  /* (the page may have been made again since: the one there now is painted) */
  async function editView(body) {
    const r = await userMeta.editView(body);
    if (r && body.op === 'add') st.view = r.id;
    paintViews();
    if (_lib && _lib !== self && !cfg.pick) _lib.paintViews();
    return !!r;
  }
  function viewMenu(anchor, v) {
    openMenu(anchor, [
      { label: t('Rename…'), run: () => askName(v) },
      { label: t('Delete view'), danger: true, run: async () => {
        const index = userMeta.views.findIndex(x => x.id === v.id);
        if (await editView({ op: 'delete', id: v.id })) toast(t('View deleted'), false, [t('Undo'), () => editView({ op: 'restore', view: v, index })]);
      } },
    ]);
  }
  /* v: the view to rename; none, a new one. */
  function askName(v) {
    const i = el('input', 'view-name');
    i.value = v ? v.name : '';
    i.maxLength = 40;
    i.placeholder = t('View name');
    i.setAttribute('aria-label', t('View name'));
    st.naming = { id: v ? v.id : '', was: i.value, node: i };
    nameKeys(i, endName);
    paintViews();
    i.focus();
    i.select();
  }
  function endName(ok) {
    if (!st.naming) return;
    const { id, was, node } = st.naming, name = node.value.trim();
    st.naming = null;
    paintViews();
    if (!ok || !name || name === was) return;
    editView(id ? { op: 'update', id, name } : { op: 'add', view: { name, scope: cfg.scope, q: full() } });
  }

  async function toggleFav(item) {
    const key = cfg.metaKey(item);
    const p = userMeta.patch(key, { fav: !userMeta.get(key).fav });
    self.touch(item);
    if (!await p) self.touch(item);
  }

  function onKey(e) {
    if (!root.isConnected) return;
    const veil = topVeil();
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || (veil && !veil.contains(root)) || _menuClose) return;
    const a = document.activeElement;
    const typing = a && a.matches('input, textarea, select');
    if (e.key === '/' && !typing) { e.preventDefault(); input.focus(); input.select(); return; }
    if (typing && a !== input) return;
    const free = !a || a === document.body || a === lv || a === input;
    if (!free) return;
    const page = Math.max(1, Math.floor(lv.clientHeight / LIB_ROW) - 1);
    const by = { ArrowDown: 1, ArrowUp: -1, PageDown: page, PageUp: -page }[e.key];
    if (by) { e.preventDefault(); move(by); return; }
    if (a === input) return;
    if (e.key === 'Home' || e.key === 'End') { e.preventDefault(); move(0, e.key === 'Home' ? 0 : order.length - 1); }
    else if (e.key === 'Enter' && a === lv) { e.preventDefault(); const it = current(); if (it) cfg.open(it); }
    else if ((e.key === 'f' || e.key === 'F') && a === lv) { const it = current(); if (it) toggleFav(it); }
  }

  let seen = 0;
  const ro = new ResizeObserver(() => {
    if (!root.isConnected) { ro.disconnect(); return; }
    // the first real height arrives after the page is put on screen
    if (!seen && lv.clientHeight) { seen = 1; if (st.top) lv.scrollTop = st.top; showSel(); }
    paint();
  });
  ro.observe(lv);
  const off = () => { removeEventListener('keydown', onKey); ro.disconnect(); };
  // (one that arrives when its page has been left is never heard)
  if (cfg.pick || _wanted === cfg.id) {
    addEventListener('keydown', onKey);
    if (!cfg.pick) pageOff('lib-' + cfg.id, off);
  }

  const self = {
    root, off, closeSide, paintViews, select, setQuery, addTerm, hasTerm, termOf, toggleFav, current, drawDetail, freshDetail, query: full, visible: () => order, input, picking: !!cfg.pick,
    /* One object changed: its row, the views' counts and its detail's star. */
    touch(item) {
      refill();
      paintViews();
      const star = right.querySelector('.dt-top .star');
      if (star && current() === item) {
        const on = !!cfg.get(item, 'fav');
        star.classList.toggle('on', on);
        star.setAttribute('aria-pressed', String(on));
        star.title = t(on ? 'Remove from favourites' : 'Add to favourites');
        star.setAttribute('aria-label', star.title);
      }
    },
    /* Data arrived or changed: same place, same selection. */
    refresh(detailToo) {
      const y = lv.scrollTop;
      build();
      lv.scrollTop = y;
      paint();
      paintViews();
      if (!st.sel || (!byId.has(st.sel) && !current())) { if (order.length) select(cfg.key(order[0]), true); }
      else if (detailToo || blank !== !order.length) freshDetail();
    },
  };
  host.append(root);
  if (cfg.pick) cfg.tabs(tabs); else pageTabs(tabs, cfg.id);
  paintChips();
  build();
  paintViews();
  if (!current() && order.length) st.sel = cfg.key(order[0]);
  refill();
  drawDetail();
  _lib = self;
  return self;
}

/* What a filter says, in words. The same for every kind of object. */
function fieldChip(fields, x) {
  const f = fields[x.key];
  if (!f) return x.raw;
  const no = x.neg ? t('No') + ' ' : '';
  if (x.key === 'tag') return no + '#' + x.values.join(', #');
  if (f.type === 'bool') return t((x.yes === undefined || x.none ? false : x.yes !== x.neg) ? f.label : f.not);
  if (x.key === 'driven' && x.exact && x.min === 0) return no + t('Never launched');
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
/* The fields every object has, from what the user adds and what was launched. */
function mineGet(key, k) {
  const mine = userMeta.get(key);
  if (k === 'fav') return !!mine.fav;
  if (k === 'rating') return mine.rating || undefined;
  if (k === 'tag') return mine.tags || [];
  if (k === 'notes') return mine.notes || undefined;
  if (k === 'driven') return launches.n(key);
  if (k === 'last') return launches.last(key);
  return undefined;
}
function mineSorts(get) {
  return [
    { id: 'rating', label: t('Rating'), field: 'rating', desc: true, show: m => (get(m, 'rating') ? get(m, 'rating') + '/5' : '') },
    { id: 'driven', label: t('Times launched'), field: 'driven', desc: true, show: m => { const n = get(m, 'driven'); return n == null ? null : n + '×'; } },
    { id: 'last', label: t('Last launched'), field: 'last', desc: true, show: m => (launches.counts ? (get(m, 'last') ? fmtAgo(get(m, 'last')) : '') : null) },
  ];
}
/* The filter panel: lines that write the same words one can type. */
function filterPanel(box, view, fields) {
  const g = el('div', 'fp');
  box.append(g);
  const line = (label, node) => g.append(el('span', null, esc(label)), node);
  return {
    line,
    range(k) {
      const r = el('div', 'rng');
      const now = view.termOf(k);
      const lo = el('input'), hi = el('input');
      for (const [i, lab] of [[lo, 'from'], [hi, 'to']]) {
        i.inputMode = 'decimal';
        i.placeholder = t(lab);
        i.setAttribute('aria-label', `${t(fields[k].label)}, ${t(lab)}`);
        i.oninput = () => {
          const num = v => (v.replace(',', '.').match(/^\s*(\d+(\.\d+)?)/) || [])[1] || '';
          const a = num(lo.value), b = num(hi.value);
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
      r.append(lo, el('span', null, '–'), hi, el('span', null, esc(t(fields[k].unit))));
      line(t(fields[k].label), r);
    },
    /* list: [name, field, filter] */
    toggles(label, list) {
      const o = el('div', 'opts');
      const redraw = () => [...o.children].forEach((b, i) => {
        b.classList.toggle('on', view.hasTerm(list[i][2]));
        b.setAttribute('aria-pressed', String(view.hasTerm(list[i][2])));
      });
      for (const [name, key, raw] of list) {
        const b = el('button', 'tag', esc(name));
        b.onclick = () => { view.addTerm(key, view.hasTerm(raw) && key !== 'tag' ? '' : raw); redraw(); };
        o.append(b);
      }
      redraw();
      line(label, o);
    },
    mine(kind) {
      this.toggles(t('Rating'), [3, 4, 5].map(n => [n + (n < 5 ? '+' : ''), 'rating', 'rating>=' + n]));
      const tags = allTags(kind);
      if (tags.length) this.toggles(t('Tags'), tags.slice(0, 14).map(n => ['#' + n, 'tag', '#' + Query.quote(n)]));
    },
    example(ex) {
      g.append(el('div', 'full', esc(t('You can also type it: {ex}', { ex: '\u0001' })).replace('\u0001', `<br><code>${esc(ex)}</code>`)));
    },
  };
}

/* The common list in a dialog, to choose one. cfg as for libraryView; open
   gets what was chosen. Keeps its filter for the next time, not its text. */
function openPicker(title, cfg) {
  const st = libState(cfg.id);
  Object.assign(st, { text: '', top: 0, sel: cfg.now || '' });
  const tabs = el('div', 'pk-tabs');
  const dlg = openDialog(title, { cls: 'pk-list', head: [tabs], pad: false, onClose: () => view && view.off(), onEscape: () => !!view && view.closeSide() });
  const luck = el('button', null, icon(ICON.dice, 15) + `<span>${esc(t('Random'))}</span>`);
  luck.title = t('Any of the ones in the list');
  let view = null;
  const choose = item => { dlg.close(); cfg.open(item); };
  luck.onclick = () => {
    const all = view.visible(), rest = all.filter(x => cfg.key(x) !== cfg.now);
    if (all.length) choose(anyOf(rest.length ? rest : all));
  };
  view = libraryView(dlg.body, { ...cfg, pick: true, open: choose, tabs: n => tabs.append(n), tools: [luck] });
  view.input.focus({ preventScroll: true });
  return { view, close: dlg.close };
}
/* The views every library starts with. */
function readyViews() {
  return [{ name: t('All'), q: '' }, ...(userMeta.ready ? [{ name: t('Favourites'), q: 'fav:yes' }] : []), { name: t('Mods'), q: 'mod:yes' },
    ...(launches.counts ? [{ name: t('Not launched yet'), q: 'driven:0' }] : [])];
}
const anyOf = list => list[Math.floor(Math.random() * list.length)];

/* What the user adds to an object, the same on every detail. */
function mineBox(key, view, item) {
  const box = el('div', 'mine');
  const line = (label, node, top) => {
    const l = el('div', 'ln' + (top ? ' top' : ''));
    l.append(el('span', null, esc(label)), node);
    box.append(l);
  };
  const rate = el('div', 'rate');
  rate.setAttribute('role', 'group');
  rate.setAttribute('aria-label', t('Rating'));
  const paintRate = () => {
    const n = userMeta.get(key).rating || 0;
    [...rate.children].forEach((b, i) => { b.classList.toggle('on', i < n); b.setAttribute('aria-pressed', String(i + 1 === n)); });
  };
  for (let i = 1; i <= 5; i++) {
    const b = el('button', null, icon(ICON.star, 16));
    b.title = t('{n} of 5', { n: i });
    b.setAttribute('aria-label', b.title);
    b.onclick = async () => {
      const p = userMeta.patch(key, { rating: userMeta.get(key).rating === i ? 0 : i });
      paintRate();
      await p;
      paintRate();
      view.touch(item);
    };
    rate.append(b);
  }
  paintRate();
  line(t('Rating'), rate);

  const tags = el('div', 'tags');
  const paintTags = () => {
    // ⚠ taking it out of the page blurs it, and its blur adds a tag
    const old = tags.querySelector('input');
    if (old) old.onblur = null;
    tags.innerHTML = '';
    const list = userMeta.get(key).tags || [];
    for (const name of list) {
      const c = el('span', 'qchip');
      const f = el('button', null, esc(name));
      f.title = '#' + name;
      f.onclick = () => view.addTerm('tag', '#' + Query.quote(name));
      const x = el('button', null, icon(ICON.close, 13));
      x.title = t('Remove tag {name}', { name });
      x.setAttribute('aria-label', x.title);
      x.onclick = () => save(list.filter(v => v !== name));
      c.append(f, x);
      tags.append(c);
    }
    const i = el('input');
    i.placeholder = t('Add tag');
    i.setAttribute('aria-label', t('Add tag'));
    i.maxLength = 40;
    i.setAttribute('list', 'all-tags');
    const add = () => {
      const v = i.value.replace(/^#/, '').trim();
      if (v && !list.some(o => Query.norm(o) === Query.norm(v))) return save([...list, v]);
      i.value = '';
      return null;
    };
    i.onkeydown = e => {
      if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); tags.dataset.focus = '1'; if (!add()) delete tags.dataset.focus; }
      else if (e.key === 'Backspace' && !i.value && list.length) { tags.dataset.focus = '1'; save(list.slice(0, -1)); }
    };
    i.onblur = () => { if (i.isConnected && i.value.trim()) add(); };
    tags.append(i);
    if (tags.dataset.focus) { delete tags.dataset.focus; i.focus({ preventScroll: true }); }
  };
  const save = list => {
    const p = userMeta.patch(key, { tags: list });
    paintTags();
    p.then(ok => { if (!ok) paintTags(); view.touch(item); });
    return p;
  };
  const known = el('datalist');
  known.id = 'all-tags';
  known.innerHTML = allTags(key.split(':')[0]).map(v => `<option value="${esc(v)}">`).join('');
  box.append(known);
  paintTags();
  line(t('Tags'), tags);

  const notes = el('textarea');
  notes.value = noteDrafts.get(key);
  notes.maxLength = 4000;
  notes.rows = 2;
  notes.placeholder = t('Setup hints, what to try next…');
  notes.setAttribute('aria-label', t('Notes'));
  notes.oninput = () => noteDrafts.put(key, notes.value);
  // (taken out of the page is not leaving it)
  notes.onblur = () => { if (notes.isConnected) noteDrafts.save(key, true); };
  line(t('Notes'), notes, true);
  return box;
}
function allTags(kind) {
  const all = new Map();
  for (const [k, v] of Object.entries(userMeta.items))
    if (k.startsWith(kind + ':')) for (const one of v.tags || []) all.set(Query.norm(one), one);
  return [...all.values()].sort((a, b) => a.localeCompare(b));
}
