/* ACECM UI - nav. One of the ordered classic scripts listed in
   index.html; they share one global scope (see 01-core.js). */
/* ----------------------------------------------------------------- nav --- */
/* page: [title, function]. The names are what #links and bookmarks say. */
const PAGES = {
  drive: ['Drive', drivePage],
  cars: ['Cars', carsPage],
  tracks: ['Tracks', tracksPage],
  online: ['Online', onlinePage],
  servers: ['Online', serversPage],
  evoreplays: ['Replays', evoReplaysPage],
  convert: ['Workshop', convertPage],
  maps: ['Workshop', mapsPage],
  content: ['Workshop', contentPage],
  evodrive: ['Workshop', evoDrivePage],
  evoonline: ['Workshop', evoOnlinePage],
  evocontrols: ['Workshop', evoControlsPage],
  evographics: ['Workshop', evoGraphicsPage],
  settings: ['Settings', settingsPage],
  gamesettings: ['Settings', gameSettingsPage],
  backend: ['Settings', backendPage],
  logs: ['Settings', logsPage],
};
/* ---- sections: the things you have, then the tools ----------------------
   Above, what you use to drive: Drive itself, cars, tracks, other people and
   what you recorded. Below, what you do now and then. A section with more
   than one page shows them as tabs; one of those may hold pages of its own. */
const SECTIONS = [
  { id: 'drive', label: 'Drive', pages: [['drive', 'Drive']] },
  { id: 'cars', label: 'Cars', pages: [['cars', 'Cars']], install: true },
  { id: 'tracks', label: 'Tracks', pages: [['tracks', 'Tracks']], install: true },
  { id: 'online', label: 'Online', pages: [['online', 'Join'], ['servers', 'My servers']] },
  { id: 'replays', label: 'Replays', pages: [['evoreplays', 'Replays']] },
];
const SIDE_SECTIONS = [
  { id: 'workshop', label: 'Workshop', pages: [['convert', 'Convert'], ['maps', 'Track editor'],
    ['content', 'Mods and sharing'],
    ['evodrive', 'evoview', [['evodrive', 'Drive'], ['evoonline', 'evoview servers'],
                             ['evocontrols', 'Controls'], ['evographics', 'Graphics']]]] },
  { id: 'settings', label: 'Settings', pages: [['settings', 'ACECM'], ['gamesettings', 'Game'],
                                               ['backend', 'Lobby proxy'], ['logs', 'Log']] },
];
const _ico = d => icon(d, 18);
const SECTION_ICON = {
  drive: _ico('<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="2.2"/><path d="M12 14.2v6.2M9.9 11.4 3.8 9.7M14.1 11.4l6.1-1.7"/>'),
  cars: _ico(ICON.car),
  tracks: _ico(ICON.track),
  online: _ico('<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.6 2.5 3.6 5.2 3.6 8.5s-1 6-3.6 8.5c-2.6-2.5-3.6-5.2-3.6-8.5s1-6 3.6-8.5z"/>'),
  replays: _ico('<path d="M4.5 12a7.5 7.5 0 1 0 2.4-5.5L4.5 8.7"/><path d="M4.5 4.5v4.2h4.2"/><path d="m10.5 9.3 4.3 2.7-4.3 2.7z"/>'),
  workshop: _ico('<path d="M14.5 6.7a3.9 3.9 0 0 1 5-2.5l-2.3 2.3.3 2 2 .3 2.3-2.3"/><path d="M21.8 6.5a4 4 0 0 1-5.5 4.7l-8 8a2.05 2.05 0 0 1-2.9-2.9l8-8a4 4 0 0 1 1.1-1.6" />'),
  settings: _ico('<path d="M4 7h9M18 7h2M4 12h2M11 12h9M4 17h8M17 17h3"/><circle cx="15.5" cy="7" r="2.2"/><circle cx="8.5" cy="12" r="2.2"/><circle cx="14.5" cy="17" r="2.2"/>'),
};
/* Names pages had before, and the ones people type. Old links keep working. */
const PAGE_ALIAS = { home: 'drive', play: 'drive', garage: 'cars', host: 'servers', join: 'online',
                     replays: 'evoreplays', workshop: 'convert', mods: 'content', evoview: 'evodrive',
                     diagnostics: 'backend', log: 'logs' };
const subPages = p => p[2] || [p];
function sectionOf(page) {
  return [...SECTIONS, ...SIDE_SECTIONS].find(sec =>
    sec.pages.some(p => subPages(p).some(([n]) => n === page))) || SECTIONS[0];
}
// the page you were last on inside each section, so clicking Content takes
// you back to Cars if that is where you were
const _lastInSection = {};
/* ---- keep the view where the user left it -------------------------------
   Every page rebuilds itself wholesale (`p.innerHTML = ''`) and most actions
   finish by calling their page function again. That threw the scroll back to
   the top mid-task, and blanking to "Loading…" first made it flick as well -
   which is the jumping around: the list you were reading is briefly gone, then
   back at the top.

   So: remember the scroll position per page, restore it after a rebuild, and
   only show the placeholder when actually NAVIGATING somewhere new. A page
   refreshing itself now keeps its old content on screen until the new content
   is ready.                                                                */
/* ⚠ #page is what scrolls (overflow:auto; body is overflow:hidden), NOT the
   document. This used to track document.scrollingElement, whose scrollTop
   is always 0 here - so "keep the scroll position" never did anything. */
const scroller = () => $('#page') || document.scrollingElement;
const _scrollPos = {};
let _page = '';
// scroll does not bubble, so listen in the capture phase for #page's own
addEventListener('scroll', e => {
  if (_page && e.target && e.target.id === 'page')
    _scrollPos[_page] = e.target.scrollTop;
}, { passive: true, capture: true });

// ⚠ One render at a time, per page. Every page function clears #page and then
// awaits its data, so two overlapping calls both clear an empty page and then
// both append - and the whole dashboard appears TWICE. It only became visible
// when a page grew an extra await, but the race was always there.
const _rendering = {};
// the page the user last asked for, so a late render cannot overwrite it
let _wanted = '';

/* ---- rebuild without losing your place ----------------------------------
   Pages rebuild themselves wholesale after most actions (~65 call sites):
   clear #page, await data, build it again. That flashed blank on every
   refresh, and threw away whatever you were in the middle of - the filter
   you had typed, the section you had opened, where a list was scrolled to,
   the box you were typing in.

   So a SELF-refresh is double-buffered, for every page at once: the rebuild
   goes into a fresh #page laid out off-screen, the old one stays visible,
   and when the new one is ready it inherits the old one's filters, open
   sections, focus and inner scroll positions before being swapped in.

   ⚠ Only FILTER boxes are carried over, never form fields. A rebuild after
   Save shows what the server now holds; putting back what was typed would
   hide a value the server rejected or normalised.                          */
// filter/search boxes, plus anything a page opts in with data-keep="1"
// (an address or path you are typing that is not a saved setting)
const FILTER_INPUT = 'input[type=search], input[placeholder*="ilter" i], '
  + 'input[placeholder*="earch" i], input[data-keep], textarea[data-keep]';
function uiKey(n) {
  // stable enough across a rebuild: which card it is in, what it is
  const card = n.closest('.card, .pane, .drive-col');
  const head = card && card.querySelector('h2, h3');
  const sum = n.tagName === 'DETAILS' && n.querySelector('summary');
  const what = n.id || n.getAttribute('name') || n.getAttribute('placeholder')
    || n.getAttribute('aria-label') || (sum && sum.textContent)
    || n.className || '';
  return [(head && head.textContent || '').trim().slice(0, 40), n.tagName,
          n.type || '', String(what).trim().slice(0, 60)].join('|');
}
function keyed(nodes) {
  const seen = {};
  return nodes.map(n => {
    const k = uiKey(n);
    seen[k] = (seen[k] || 0) + 1;
    return [k + '#' + seen[k], n];
  });
}
function captureUi(root) {
  const st = { inputs: {}, details: {}, scroll: {}, focus: null };
  for (const [k, n] of keyed([...root.querySelectorAll(FILTER_INPUT)]))
    if (n.value) st.inputs[k] = n.value;
  for (const [k, n] of keyed([...root.querySelectorAll('details')]))
    st.details[k] = n.open;
  const scrolled = [...root.querySelectorAll('*')].filter(n => n.scrollTop > 0);
  for (const [k, n] of keyed(scrolled)) st.scroll[k] = n.scrollTop;
  st.focus = captureFocus(root);
  return st;
}
function captureFocus(root) {
  const a = document.activeElement;
  if (a && root.contains(a) && a.matches('input, textarea, select')) {
    const hit = keyed([...root.querySelectorAll(a.tagName)]).find(([, n]) => n === a);
    let s = null, e = null;
    try { s = a.selectionStart; e = a.selectionEnd; } catch (x) {}
    if (hit) return { k: hit[0], tag: a.tagName, s, e };
  }
  return null;
}
function restoreUi(root, st) {
  for (const [k, n] of keyed([...root.querySelectorAll(FILTER_INPUT)])) {
    const v = st.inputs[k];
    // only into a box the rebuild left empty - never over a real value
    if (v && !n.value) {
      n.value = v;
      n.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }
  for (const [k, n] of keyed([...root.querySelectorAll('details')]))
    if (k in st.details && n.open !== st.details[k]) n.open = st.details[k];
  // inner scroll after layout, or there is nothing to scroll yet
  requestAnimationFrame(() => {
    const cands = [...root.querySelectorAll('*')]
      .filter(n => n.scrollHeight > n.clientHeight + 1);
    for (const [k, n] of keyed(cands)) if (st.scroll[k]) n.scrollTop = st.scroll[k];
  });
  if (st.focus) {
    const hit = keyed([...root.querySelectorAll(st.focus.tag)])
      .find(([k]) => k === st.focus.k);
    if (hit) {
      const n = hit[1];
      try {
        n.focus({ preventScroll: true });
        if (st.focus.s != null && n.setSelectionRange) n.setSelectionRange(st.focus.s, st.focus.e);
      } catch (e) {}
    }
  }
}
let _buffer = null;
function bufferBegin() {
  const old = $('#page');
  if (!old || !old.childNodes.length) return null;
  const r = old.getBoundingClientRect();
  const neu = old.cloneNode(false);
  // laid out for real (so pages that measure themselves get real sizes),
  // just not visible or clickable until it is ready
  neu.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;`
    + `width:${r.width}px;height:${r.height}px;visibility:hidden;pointer-events:none;z-index:-1`;
  old.id = 'page-old';
  old.after(neu);
  // ⚠ old.scrollTop, not scroller(): #page is already the NEW node here
  _buffer = { old, neu, state: captureUi(old), y: old.scrollTop };
  return _buffer;
}
function bufferEnd(buf, ok) {
  if (!buf || buf.done) return;
  buf.done = true;
  if (_buffer === buf) _buffer = null;
  // ⚠ a page that returned early without drawing anything must not blank
  // the screen - keep what was there
  if (!ok || !buf.neu.childNodes.length) {
    buf.neu.remove();
    buf.old.id = 'page';
    return;
  }
  // ⚠ visible FIRST: focus() is refused inside visibility:hidden. All of
  // this runs in one task, so nothing paints between the swap and restore.
  buf.neu.style.cssText = '';
  // (who was writing has gone on doing it while the page was made)
  buf.state.focus = captureFocus(buf.old);
  buf.old.remove();
  restoreUi(buf.neu, buf.state);
  // ⚠ Parts of a page land AFTER its function returns (Drive's server list,
  // thumbnails), so at swap time it can be too short and the browser clamps
  // the scroll. Keep re-applying for a moment as it grows - and stop the
  // instant the user scrolls, since that is no longer our position to hold.
  const neu = buf.neu, y = buf.y;
  neu.scrollTop = y;
  if (neu.scrollTop < y - 1 && typeof ResizeObserver === 'function') {
    // re-apply whenever the page grows, for up to 5 s, unless the user acts
    const ro = new ResizeObserver(() => {
      if (!neu.isConnected) return stop();
      neu.scrollTop = y;
      if (neu.scrollTop >= y - 1) stop();
    });
    const mine = () => stop();
    const stop = () => {
      ro.disconnect();
      clearTimeout(t);
      ['wheel', 'keydown', 'pointerdown', 'touchstart'].forEach(
        ev => neu.removeEventListener(ev, mine, true));
    };
    ['wheel', 'keydown', 'pointerdown', 'touchstart'].forEach(
      ev => neu.addEventListener(ev, mine, true));
    const t = setTimeout(stop, 5000);
    for (const c of neu.children) ro.observe(c);
  }
}
// navigating away mid-refresh: drop the half-built page, keep the real one
function bufferAbandon() {
  if (_buffer) bufferEnd(_buffer, false);
}

const _queued = {};
function keepPlace(name, fn) {
  const wrapped = async function (...args) {
    // ⚠ QUEUE, do not drop. go() has already swapped the title, moved the
    // nav highlight and blanked #page to "Loading..." by the time we get here,
    // so returning early left the header saying one page while the body showed
    // the previous one - or nothing at all until you clicked away and back.
    // Drive polls every 1200ms, so it almost always had a render in flight for
    // a click to collide with, which is why it was the one that "broke".
    if (_rendering[name]) { _queued[name] = args; return; }
    _rendering[name] = true;
    // a self-refresh should come back to where the user was, a fresh
    // navigation should start at the top
    const want = _page === name ? (_scrollPos[name] || 0) : 0;
    // a page refreshing ITSELF builds off-screen and keeps your place
    const buf = _page === name ? bufferBegin() : null;
    let ok = false;
    try {
      const r = await fn.apply(this, args);
      ok = true;
      return r;
    } finally {
      bufferEnd(buf, ok && _wanted === name);
      _rendering[name] = false;
      // ⚠ NO `return` anywhere in this finally block. A return here swallows
      // an exception thrown by the page function, and go() depends on
      // catching that to report the error instead of leaving a blank screen -
      // silently eaten errors are what made several of these bugs so hard to
      // find in the first place.
      const requeue = _queued[name];
      if (requeue) {
        // a click that landed mid-render runs now, rather than being lost
        delete _queued[name];
        setTimeout(() => wrapped(...requeue), 0);
      } else if (_wanted && _wanted !== name) {
        // ⚠ A page function clears #page, awaits, then appends. If the user
        // navigated away during that await, the OLD page finishes by painting
        // itself over the NEW one: you click Dashboard, a slow Cars render
        // lands a moment later, and the dashboard you asked for is gone. The
        // header and nav still say Dashboard, so it reads as a blank page
        // rather than as the wrong page. Repaint what was actually asked for.
        const spec = PAGES[_wanted];
        if (spec) { const again = spec[1]; setTimeout(() => again(), 0); }
      } else {
        _page = name;
        requestAnimationFrame(() => {
          if (want) scroller().scrollTop = want;
        });
      }
    }
  };
  return wrapped;
}
Object.entries(PAGES).forEach(([name, spec]) => {
  const orig = spec[1];
  const wrapped = keepPlace(name, orig);
  spec[1] = wrapped;
  // pages call themselves by name after an action, so rebind the global too -
  // otherwise only navigation would be covered and the common case would not
  if (orig.name) window[orig.name] = wrapped;
});

function go(name) {
  name = PAGE_ALIAS[name] || name;
  bufferAbandon();
  // page-level live subscriptions belong to the page being left
  livePageClear();
  if (name !== 'servers') stopAllLogFollows();
  if (!PAGES[name]) name = 'drive';
  _wanted = name;
  const [title, fn] = PAGES[name];
  $('#ttl').textContent = t(title);
  document.title = t(title) + ' · ACECM';
  closeMenu();
  pageTabs(null);
  paintNav(name);
  // ⚠ Only blank when the page is actually changing. Blanking on a refresh is
  // what makes the content flick away and come back.
  if (name !== _page) {
    // ⚠ A FRESH container, not the same one blanked. A page still rendering
    // when you leave it holds a reference to its #page and appends to it
    // after its await - that used to land on the page you had just opened
    // (switch quickly and each page briefly showed the previous one). Now it
    // lands in a detached node nobody can see.
    const old = $('#page');
    const fresh = old.cloneNode(false);
    fresh.innerHTML = '<div class="empty">' + esc(t('Loading…')) + '</div>';
    old.replaceWith(fresh);
  }
  fn().then(() => {
    const p = $('#page');
    if (p) { p.dataset.booted = '1'; markClamps(p); }
  })
    .catch(e => { $('#page').innerHTML = ''; toast(String(e), true); });
  location.hash = name;
  refreshAttention();
}
/* The section links are built from SECTIONS rather than written out in the
   HTML, so adding a page cannot leave the nav out of step with it. */
function buildSections() {
  const main = $('#sections'), side = $('#sections2');
  main.innerHTML = ''; side.innerHTML = '';
  const add = (box, sec) => {
    const a = el('a', null, (SECTION_ICON[sec.id] || '') + '<span>'
      + esc(t(sec.label)) + '</span>');
    a.dataset.section = sec.id;
    a.href = '#' + sec.pages[0][0];
    a.title = t(sec.label);
    a.onclick = e => { e.preventDefault(); go(_lastInSection[sec.id] || sec.pages[0][0]); };
    box.append(a);
  };
  const find = el('button', 'side-find', icon(ICON.search, 16) + `<span>${esc(t('Find'))}</span><kbd>${esc(t('Ctrl+K'))}</kbd>`);
  find.title = `${t('Find a car, a track, a page or an action')} (${t('Ctrl+K')})`;
  find.setAttribute('aria-label', t('Find'));
  find.onclick = () => palette.open();
  main.append(find);
  SECTIONS.forEach(sec => add(main, sec));
  SIDE_SECTIONS.forEach(sec => add(side, sec));
}
function paintNav(page) {
  const sec = sectionOf(page);
  _lastInSection[sec.id] = page;
  document.querySelectorAll('#sections a, #sections2 a').forEach(a => {
    a.classList.toggle('on', a.dataset.section === sec.id);
    if (a.dataset.section === sec.id) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const tabs = (box, pages) => {
    box.innerHTML = '';
    box.hidden = pages.length < 2;
    if (box.hidden) return;
    for (const p of pages) {
      const on = subPages(p).some(([n]) => n === page);
      const a = el('a', on ? 'on' : null, esc(t(p[1])));
      a.href = '#' + p[0];
      if (on) a.setAttribute('aria-current', 'page');
      a.onclick = e => { e.preventDefault(); go(p[2] && _lastInSection[p[1]] || p[0]); };
      box.append(a);
    }
  };
  const parent = sec.pages.find(p => subPages(p).some(([n]) => n === page));
  if (parent && parent[2]) _lastInSection[parent[1]] = page;
  tabs($('#subnav'), sec.pages);
  tabs($('#subnav2'), (parent && parent[2]) || []);
  const hdr = $('#hdr');
  hdr.innerHTML = '';
  if (sec.install) {
    const b = el('button', null, esc(t('Install')));
    b.title = t('Install a car or track file. You can also drop it anywhere in the window.');
    b.onclick = pickInstall;
    hdr.append(b);
  }
}
/* A page's own tabs (the views of a list), in the header like a section's.
   ⚠ page: whose they are. One left while it was still reading its data must
   not put them over the page that is open now. */
function pageTabs(node, page) {
  if (node && page !== _wanted) return;
  const box = $('#pagetabs');
  box.replaceChildren(...(node ? [node] : []));
  box.hidden = !node;
}
buildSections();
/* Back / Forward. go() sets the hash; a hash we did not set (the buttons, a
   pasted link) navigates. Without this the app ignored both. */
addEventListener('hashchange', () => {
  const want = PAGE_ALIAS[location.hash.slice(1)] || location.hash.slice(1);
  if (want && PAGES[want] && want !== _wanted) go(want);
});

/* Section descriptions show two lines (redesign.css); mark the ones that
   were actually cut so only those get the click-to-expand cursor. Pages
   that paint late are caught by a second look a moment later. */
function markClamps(root) {
  const run = () => root.querySelectorAll(':scope > .card > .tiny.dim')
    .forEach(d => d.classList.toggle('clamped',
      d.classList.contains('open') || d.scrollHeight > d.clientHeight + 2));
  run();
  setTimeout(run, 600);
}
document.addEventListener('click', e => {
  if (e.target.closest('a,button,input,select,label')) return;
  const d = e.target.closest('#page > .card > .tiny.dim.clamped');
  if (d) d.classList.toggle('open');
});

/* ---- themes ----
   The accent only, picked in Settings. Ember is the style sheet's own, so it
   is the absence of data-theme. index.html applies the saved one before first
   paint and maps the names of themes that are gone (OLD_THEME there). */
const THEMES = [
  ['ember', 'Ember', '#c4502a'], ['graphite', 'Graphite', '#e2e2e2'], ['red', 'Red', '#c23b3b'],
  ['green', 'Green', '#2f7d4f'], ['blue', 'Blue', '#3a6fc4'], ['purple', 'Purple', '#7a5bc0'],
];
function currentTheme() { return document.documentElement.dataset.theme || 'ember'; }
function setTheme(name) {
  if (name === 'ember') delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = name;
  try { localStorage.setItem('acecm.theme', name); } catch (e) {}
  // ⚠ and in config, so it survives the profile wipe an update performs
  api('config', { ui_theme: name }).catch(() => {});
}
function themeSwatches() {
  const box = el('div', 'swatches');
  const paint = () => {
    box.innerHTML = '';
    for (const [id, name, colour] of THEMES) {
      const on = id === currentTheme();
      const b = el('button', 'swatch' + (on ? ' on' : ''));
      b.style.background = colour;
      b.title = t(name);
      b.setAttribute('aria-label', t(name));
      b.setAttribute('aria-pressed', String(on));
      b.onclick = () => { setTheme(id); paint(); box.querySelector('.on').focus(); };
      box.append(b);
    }
  };
  paint();
  return box;
}
/* The old palette button of the header, for whoever still finds it by id. */
$('#themebtn').onclick = () => {
  const m = $('#thememenu');
  m.replaceChildren(themeSwatches());
  m.hidden = !m.classList.toggle('open');
};
$('#brand').onclick = e => { e.preventDefault(); go('drive'); };

/* The language is in config; what storage remembered only avoids a flash. */
async function setLang(pref) {
  if (!await loadLang(pref)) { toast(t('Could not load that language'), true); return false; }
  api('config', { ui_lang: pref, ui_language: CATALOGUES[pref] ? pref : 'en' });
  if (useLang(pref)) { buildSections(); go(_wanted); }
  return true;
}
api('config', null, { quiet: true }).then(async c => {
  if (c && c.ui_lang && await loadLang(c.ui_lang) && useLang(c.ui_lang)) { buildSections(); go(_wanted); }
});

// the live feed first, so the first page subscribes to a running stream
liveStart();
go((location.hash || '#drive').slice(1));
// problems are worth noticing wherever you are, but they do not change
// often - a slow tick is plenty and costs one small request.
setInterval(() => { if (!document.hidden) refreshAttention(); }, 20000);
// installing content is the one job that runs for minutes - show it wherever
// the user happens to be, not only on the page that started it
startProgressWatch();
bindDropAnywhere();
