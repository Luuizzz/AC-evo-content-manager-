/* ACECM UI - settings. One of the ordered classic scripts listed in
   index.html; they share one global scope (see 01-core.js). */
// config keys in words; the key itself stays beside it
const CONFIG_NAMES = {
  game_dir: 'Game folder', game_exe: 'Game program', server_dir: 'Dedicated server folder', server_exe: 'Dedicated server program',
  ace_dir: 'Game saved folder', ace_server_dir: 'Server saved folder', client_mods: 'Game mods folder', server_mods: 'Server mods folder',
  viewer_exe: 'evoview program', tools_dir: 'Tools folder', web_port: 'ACECM port', port: 'ACECM port', backend_port: 'Lobby proxy port',
  share_port: 'Sharing port', update_token: 'Update token', admin_token: 'Admin token',
};
/* ------------------------------------------------------------- settings -- */
async function settingsPage() {
  const cfg = await api('config');
  const p = $('#page');
  p.innerHTML = '';
  // config.json did not parse: say so, rather than let saves fail one by one
  if (cfg && cfg.config_error) {
    const bad = el('div', 'card');
    bad.append(el('h2', null, t('Settings file problem')), el('div', 'tiny', esc(cfg.config_error)));
    p.append(bad);
  }

  const look = el('div', 'card');
  look.append(el('h2', null, t('Look and language')));
  const lang = el('select');
  const langs = (box, all) => all.forEach(([v, lab]) => {
    const o = el('option', null, lab);
    o.value = v;
    box.append(o);
  });
  langs(lang, [['auto', t('As in Windows')], ['es', 'Español'], ['en', 'English']]);
  const partly = el('optgroup');
  partly.label = t('Partly translated, the rest in English');
  langs(partly, Object.entries(CATALOGUES));
  lang.append(partly);
  lang.value = langPref;
  lang.onchange = async () => { if (!await setLang(lang.value)) lang.value = langPref; };
  const opts = el('div', 'look');
  const field = (label, node, tag) => {
    const l = el(tag, 'f');
    l.append(el('span', null, label), node);
    return l;
  };
  opts.append(field(t('Language'), lang, 'label'), field(t('Accent colour'), themeSwatches(), 'div'));
  look.append(opts);
  p.append(look);

  /* ---- disk space ------------------------------------------------------
     EVO content is enormous - about 600 MB a car, several GB a track - so a
     modest collection runs to tens of gigabytes. Windows can store it
     compressed and decompress on read, which the game never notices.
     Measured on a real folder: 46.3 GB held in 11.6 GB, 4.0 to 1.

     ⚠ The readout has to be LOGICAL vs ON-DISK. A file's size does not
     change when it is compressed, so printing file sizes would show the same
     number before and after and look broken - the whole point is the gap
     between what the content weighs and what it occupies. */
  const diskCard = el('div', 'card');
  diskCard.innerHTML = '<h2>' + t('Disk space') + '</h2>';
  const diskLine = el('div', 'tiny dim', t('Measuring the mods folder…'));
  diskCard.append(diskLine);
  const diskRow = el('div', 'row');
  diskCard.append(diskRow);

  const fmtDiskGB = b => (Number(b || 0) / 1e9).toFixed(2) + ' GB';
  const paintDisk = (m) => {
    diskRow.innerHTML = '';
    if (!m || !m.ok) {
      /* ⚠ "measuring" is not a failure: the walk takes longer than the
         browser waits, so it runs in the background and we poll. Saying
         "could not measure" here made a working feature look broken. */
      if (m && m.measuring) {
        diskLine.textContent = t('Measuring the mods folder…');
        // (not after you have left the page)
        setTimeout(() => { if (diskLine.isConnected) api('compress').then(paintDisk).catch(() => {}); }, 3000);
        return;
      }
      diskLine.textContent = (m && m.supported === false)
        ? t('Disk compression is a Windows feature: not available here.')
        : ((m && m.error) || t('Could not measure the mods folder'));
      return;
    }
    const pct = m.logical ? Math.round((1 - m.on_disk / m.logical) * 100) : 0;
    diskLine.innerHTML =
      t('<b>{size}</b> of mods take <b>{used}</b> on disk', { size: fmtDiskGB(m.logical), used: fmtDiskGB(m.on_disk) })
      + (m.ratio >= 1.05
          ? ' · ' + t('saving {saved} ({pct}%)', { saved: fmtDiskGB(m.saved), pct })
          : ' · ' + t('not compressed yet'))
      + '<br><span class="dim">' + esc(m.path) + ' · '
      + esc(t('{n} files', { n: fmtNum(m.files) })) + '</span>';
    const go = el('button', null,
                  m.ratio >= 1.05 ? t('Compress again') : t('Compress mods folder'));
    go.title = t('Windows stores the files compressed and opens them on the fly. The game sees ordinary files.');
    go.onclick = async () => {
      if (!await ask(t('Compress the mods folder?\n\n{size} in {n} files. It takes a while, and the game should be closed.\n\nThe content does not change, only the disk space it uses, and it can be undone.',
          { size: fmtDiskGB(m.logical), n: fmtNum(m.files) }), t('Compress'))) return;
      const r = await api('compress/start', {});
      if (!r.ok) { toast(r.error || t('Could not start'), true); return; }
      watchCompress();
    };
    diskRow.append(go);
    if (m.ratio >= 1.05) {
      const un = el('button', 'sm', t('Undo'));
      un.title = t('Store the files uncompressed again');
      un.onclick = async () => {
        if (!await ask(t('Store the mods folder uncompressed again?\n\nThat needs about {size} of free space.', { size: fmtDiskGB(m.logical) }), t('Undo'))) return;
        const r = await api('compress/start', { undo: true });
        if (!r.ok) { toast(r.error || t('Could not start'), true); return; }
        watchCompress();
      };
      diskRow.append(un);
    }
  };
  const watchCompress = () => {
    diskRow.innerHTML = '';
    diskLine.textContent = t('Working… this can take a while on a large folder. You can leave this page.');
    // from the live feed; page-scoped, and a revisit picks it up again below
    let sawActive = false, ended = false;
    const off = livePage('compress', s => {
      if (ended) return;
      const st = s.compress || {};
      if (st.active) { sawActive = true; return; }
      // ⚠ a snapshot from just BEFORE Start shows the last run's result
      if (!sawActive) return;
      ended = true;
      setTimeout(() => off(), 0);
      if (st.phase === 'error') {
        toast(st.error || t('Compression failed'), true);
        api('compress?refresh=1').then(paintDisk);
        return;
      }
      if (st.phase === 'done') {
        const b = st.before || {}, a = st.after || {};
        toast(t('Mods folder: {before} → {after} ({freed} freed)', { before: fmtDiskGB(b.on_disk), after: fmtDiskGB(a.on_disk),
          freed: fmtDiskGB(Math.max(0, (b.on_disk || 0) - (a.on_disk || 0))) }));
        paintDisk(a);
        return;
      }
    });
    liveKick();
  };
  /* measured lazily: walking ~90k files costs seconds and must not hold up
     the rest of Settings */
  api('compress').then(paintDisk).catch(() => {});
  api('compress/status').then(st => {
    if (st && st.ok && st.active) watchCompress();
  }).catch(() => {});

  /* ---- the mods on the disk of the game (modshome.rs) ----
     Shown when there is something to do: another disk, or already there. */
  const homeCard = el('div', 'card');
  homeCard.hidden = true;
  homeCard.append(el('h2', null, t('Where the mods are kept')));
  const homeText = el('div', 'tiny dim'), homeBar = el('div', 'home-bar', '<i></i>'), homeRow = el('div', 'row');
  homeCard.append(homeText, homeRow);
  const disk = path => (/^[a-z]:/i.test(path || '') ? path.slice(0, 2).toUpperCase() : path || '');
  const paintHome = h => {
    if (!h || !h.ok) return;
    const j = h.job || {};
    homeCard.hidden = !(h.can || j.active || h.left);
    if (j.active) return paintMove(j);
    homeBar.remove();
    homeRow.innerHTML = '';
    const size = fmtDiskGB(h.bytes), short = h.free != null && h.free < h.bytes + 1073741824;
    homeText.innerHTML = h.linked
      ? t('<b>{size}</b> of mods are on {disk}, beside the game. The game still finds them through a folder link.', { size, disk: esc(disk(h.linked)) }) + '<br>' + esc(h.linked)
      : t('<b>{size}</b> of mods are on {disk}, and the game is on {game}. The game only looks in its saves folder; ACECM can keep the files beside the game and leave a folder link there.', { size, disk: esc(disk(h.path)), game: esc(disk(h.home)) }) + '<br>' + esc(h.path);
    if (h.left) homeText.innerHTML += '<br>' + esc(t('A copy could not be deleted: {path}', { path: h.left }));
    if (!h.can) return;
    const to = disk(h.linked ? h.path : h.home);
    const go = el('button', null, esc(t('Move them to {disk}', { disk: to })));
    go.disabled = short;
    if (short) homeRow.append(el('span', 'tiny', esc(t('{disk} needs {need} free and has {free}', { disk: to, need: fmtDiskGB(h.bytes + 1073741824), free: fmtDiskGB(h.free) }))));
    go.onclick = async () => {
      if (!await ask(t('Move {size} of mods to {disk}?\n\nEvery file is copied and compared with the original before that is deleted. Close the game first. It can take several minutes, and it can be undone here.', { size, disk: to }), t('Move'))) return;
      const r = await api('modshome/start', { back: !!h.linked });
      if (!r || !r.ok) { toast(t((r && r.error) || 'Could not start'), true); return; }
      watchHome();
    };
    homeRow.prepend(go);
  };
  const paintMove = j => {
    homeCard.hidden = false;
    if (!homeBar.isConnected) homeText.after(homeBar);
    const pct = j.total ? Math.floor(j.done / j.total * 100) : 0;
    homeText.textContent = t('Moving the mods: {pct}%. You can leave this page, but do not close ACECM.', { pct });
    homeBar.firstChild.style.width = pct + '%';
    if (homeRow.dataset.on === 'stop' && homeRow.firstChild) return;
    homeRow.dataset.on = 'stop';
    const stop = el('button', 'sm', esc(t('Stop')));
    stop.title = t('The mods stay where they were');
    stop.onclick = () => { stop.disabled = true; api('modshome/cancel', {}); };
    homeRow.replaceChildren(stop);
  };
  const readHome = () => api('modshome', null, { quiet: true }).then(h => { delete homeRow.dataset.on; paintHome(h); });
  const watchHome = () => {
    let was = false;
    livePage('modshome', s => {
      const j = s.modshome || {};
      if (j.active) { was = true; paintMove(j); return; }
      if (!was) return;
      was = false;
      if (j.ok) toast(t('The mods are on their new disk'));
      else if (j.error !== 'stopped') toast(t('The mods were not moved: {why}', { why: t(j.error) }), true);
      readHome();
      api('compress?refresh=1').then(paintDisk);
    });
    liveKick();
  };
  readHome();
  watchHome();

  /* ---- launch the game, on its own -------------------------------------
     ⚠ Deliberately NOT on Drive. Drive writes a session and then launches;
     this just starts the game with nothing set up, which is only useful for
     poking at menus and reading what the game writes back. Putting it on the
     page you use every day is how it gets pressed by accident, so it lives
     at the top of Settings - somewhere you have to mean to go - and asks
     before it does anything. */
  const lc = el('div');
  lc.append(el('div', 'tiny dim', t('Opens the game on its own, with no session prepared. To drive, use Drive.')));
  const lrow = el('div', 'row');
  const lbtn = el('button', 'sm', t('Open the game'));
  const lnote = el('span', 'tiny dim');
  lbtn.onclick = async () => {
    if (!await ask(t('Open Assetto Corsa EVO now? No session is prepared: the game starts with what it had last.'), t('Open the game'))) return;
    opti.disabled = lbtn.disabled = true;
    lnote.textContent = t('opening…');
    try {
      const r = await apiLong('game/launch', {}, 120000);
      lnote.textContent = r && r.ok
        ? t('opened') + (r.via ? ' (' + r.via + ')' : '')
        : ((r && r.error) || t('Could not open the game'));
      if (!r || !r.ok) toast((r && r.error) || t('Could not open the game'), true);
    } finally {
      opti.disabled = lbtn.disabled = false;
    }
  };
  lrow.append(lbtn, lnote);
  lc.append(lrow);

  // (The "More" card that linked Game settings, Backend and Logs is gone:
  // Game settings is a tab beside this page, the other two are Diagnostics.)


  // ---- faster start ------------------------------------------------------
  const boot = el('div', 'card');
  boot.innerHTML = '<h2>' + t('Starting and switching') + '</h2>'
    + '<div class="tiny dim" style="margin-bottom:10px">' + t('Small changes to the game’s program. ACECM keeps a copy and puts them back after a game update. Close the game before changing the first three.') + '</div>';
  const mods = [
    ['fast', t('Start the game faster'),
      t('The game reads your mods once and keeps what it has prepared. With 47 car mods you are on track in about 22 seconds.')],
    ['skip', t('Drive goes straight to the track'),
      t('Drive starts or joins from the loading screen; the menu opens when you leave. It also stops closing after 40 seconds without input.')],
    ['live', t('Add new cars and tracks while the game runs'),
      t('What you convert, build or install goes into the open game once you are in the garage. A car already there needs a restart to change. Free roam alone on your own maps needs this too.')],
  ];
  const mboxes = {};
  for (const [id, name, about] of mods) {
    const lab = el('label', 'ctl');
    const box = el('input');
    box.type = 'checkbox';
    box.disabled = true;
    const note = el('div', 'tiny dim', about);
    note.style.margin = '2px 0 10px';
    mboxes[id] = { box, note };
    box.onchange = async () => {
      const on = box.checked;
      box.disabled = true;
      const r = await apiLong('startmods', { mod: id, on }, 60000);
      box.disabled = false;
      if (!r || !r.ok) {
        box.checked = !on;
        toast((r && r.error) || t('Could not change the game'), true);
        return;
      }
      toast(name + ': ' + (on ? t('On') : t('Off')));
    };
    lab.append(box, document.createTextNode(' ' + name));
    boot.append(lab, note);
  }
  api('startmods').then(r => {
    for (const id in mboxes) {
      const m = mboxes[id];
      const st = (r && r[id]) || { error: (r && r.error) || t('no answer') };
      m.box.checked = !!st.applied;
      m.box.disabled = !st.available;
      if (!st.available) {
        m.note.textContent = t('Not possible with this version of the game: {why}.', { why: st.error || t('unknown') });
      }
    }
  });

  // (no change to the game's file, so it works without the three above)
  const klab = el('label', 'ctl');
  const kbox = el('input');
  kbox.type = 'checkbox';
  kbox.checked = cfg.keep_game !== false;
  kbox.onchange = async () => {
    const r = await api('config', { keep_game: kbox.checked });
    if (r && r.error) { toast(r.error, true); kbox.checked = !kbox.checked; return; }
    toast(kbox.checked ? t('Drive keeps the game open') : t('Drive starts the game anew'));
  };
  const knote = el('div', 'tiny dim', t('Drive changes car, track or server in the open game, in a few seconds. It restarts the game when that does not work or your mods have changed.'));
  knote.style.margin = '2px 0 10px';
  klab.append(kbox, document.createTextNode(' ' + t('Keep the game open between drives')));
  boot.append(klab, knote);

  const olab = el('label', 'ctl');
  const obox = el('input');
  obox.type = 'checkbox';
  obox.checked = cfg.go_out !== false;
  obox.onchange = async () => {
    const r = await api('config', { go_out: obox.checked });
    if (r && r.error) { toast(r.error, true); obox.checked = !obox.checked; return; }
    toast(obox.checked ? t('Drive takes you onto the track') : t('Drive stops at the pit menu'));
  };
  const onote = el('div', 'tiny dim', t('Drive also presses Drive in the pit menu once every car has loaded. Turn it off to change the setup before going out.'));
  onote.style.margin = '2px 0 10px';
  olab.append(obox, document.createTextNode(' ' + t('Go straight out onto the track')));
  boot.append(olab, onote);

  const dlab = el('label', 'ctl');
  const dbox = el('input');
  dbox.type = 'checkbox';
  dbox.checked = cfg.direct_start !== false;
  dbox.onchange = async () => {
    const r = await api('config', { direct_start: dbox.checked });
    if (r && r.error) { toast(r.error, true); dbox.checked = !dbox.checked; return; }
    toast(dbox.checked ? t('Known sessions skip the garage') : t('Drive always loads the garage first'));
  };
  const dhint = el('div', 'tiny dim', t('A single player session you have driven before skips the garage, about 13 seconds sooner. In practice a known car and track are enough. A race keeps last time’s rivals.'));
  dhint.style.margin = '2px 0 10px';
  dlab.append(dbox, document.createTextNode(' ' + t('Straight onto the track when it is known')));
  boot.append(dlab, dhint);

  const slab = el('label', 'ctl');
  const opti = el('input');
  opti.type = 'checkbox';
  opti.id = 'use-optiscaler';
  opti.checked = cfg.optiscaler === true;
  const optiTip = el('div', 'tiny opti-tip', t('OptiScaler is in your game folder. If the game closes while it starts, turn this on.'));
  const paintOpti = () => {
    dbox.disabled = opti.checked;
    optiTip.hidden = !cfg.optiscaler_found || opti.checked;
  };
  opti.onchange = async () => {
    const on = opti.checked;
    opti.disabled = lbtn.disabled = dbox.disabled = true;
    const r = await api('config', { optiscaler: on });
    if (!r || r.error || r.optiscaler !== on) {
      opti.checked = !on;
      toast((r && r.error) || t('Could not save'), true);
    }
    paintOpti();
    opti.disabled = lbtn.disabled = false;
  };
  paintOpti();
  const ohint = el('div', 'tiny dim', t('Starts EVO through Steam and skips the intro. Drive then goes through the game menu, so the track comes up a little later. Your OptiScaler files are not touched.'));
  ohint.style.margin = '2px 0 10px';
  slab.append(opti, document.createTextNode(' ' + t('I use OptiScaler')));
  boot.append(slab, ohint, optiTip, lc);

  // ---- in-game HUD -------------------------------------------------------
  const hud = el('div', 'card');
  hud.innerHTML = '<h2>' + t('While driving') + '</h2>'
    + '<div class="tiny dim" style="margin-bottom:10px">' + t('The game only shows km/h. This redraws the speedometer in mph while it runs, without changing any file.') + '</div>';
  const hrow = el('div', 'row wrap');
  const hlab = el('label', 'ctl');
  const hbox = el('input');
  hbox.type = 'checkbox';
  hbox.checked = !!cfg.hud_mph;
  hbox.onchange = async () => {
    const r = await api('config', { hud_mph: hbox.checked });
    if (r && r.error) { toast(r.error, true); hbox.checked = !hbox.checked; return; }
    // apply straight away if a session is up, rather than at the next poll
    const now = await api('hud/mph', { on: hbox.checked });
    toast(now && now.ok
      ? (hbox.checked ? t('Speedometer in mph') : t('Speedometer back in km/h'))
      : (hbox.checked ? t('Saved: applies when the dashboard is up') : t('Saved')));
  };
  hlab.append(hbox, document.createTextNode(' ' + t('Speedometer in mph')));
  hrow.append(hlab);
  hud.append(hrow);

  // ---- back to pits on a button -----------------------------------------
  hud.append(el('h3', 'evo-sub', t('Back to pits')));
  hud.append(el('div', 'tiny dim', t('Sends the car to the pit lane at once, even at speed, without pausing. Assign a wheel or controller button.')));
  const prow = el('div', 'row wrap');
  prow.style.marginTop = '8px';
  const bound = el('span', 'pill ' + (cfg.pit_btn_mask ? 'on' : 'off'));
  bound.innerHTML = '<i class="dot"></i>'
    + esc(cfg.pit_btn_label || t('no button'));
  const bind = el('button', 'sm', t('Assign a button'));
  bind.onclick = async () => {
    const was = bind.textContent;
    bind.disabled = true;
    bind.textContent = t('Press it now…');
    const r = await apiLong('pit/capture', { seconds: 6 }, 20000);
    bind.disabled = false;
    bind.textContent = was;
    if (!r || !r.ok) { toast((r && r.error) || t('Nothing was pressed'), true); return; }
    const s = await api('pit/bind',
      { kind: r.kind, id: r.id, mask: r.mask, label: r.label });
    if (s && s.error) { toast(s.error, true); return; }
    toast(t('Assigned: {what}', { what: r.label }));
    settingsPage();
  };
  const clear = el('button', 'sm', t('Remove'));
  clear.onclick = async () => {
    await api('pit/bind', { kind: '', id: '', mask: 0, label: '' });
    toast(t('Button removed'));
    settingsPage();
  };
  const test = el('button', 'sm', t('Test now'));
  test.title = t('Send the car to the pits right now');
  test.onclick = async () => {
    const r = await api('pit/go', {});
    toast(r && r.ok ? t('Sent to the pits')
                    : ((r && r.error) || t('Not in a session')), !(r && r.ok));
  };
  prow.append(bound, bind, clear, test);
  hud.append(prow);

  const krow = el('div', 'row wrap');
  krow.style.marginTop = '8px';
  const kin = el('input');
  kin.value = cfg.pit_key || '';
  kin.placeholder = 'ctrl+y';
  kin.style.maxWidth = '10em';
  const ksave = el('button', 'sm', t('Save key'));
  ksave.onclick = async () => {
    const r = await api('config', { pit_key: kin.value.trim() });
    toast(r && r.error ? r.error
          : (kin.value.trim() ? t('Keyboard shortcut set') : t('Keyboard shortcut off')),
          !!(r && r.error));
  };
  krow.append(el('span', 'tiny dim', t('Keyboard') + ' '), kin, ksave);
  hud.append(krow);
  hud.append(el('div', 'tiny dim', t('The key only works while the game is in front; the wheel button always works. Leave the key empty to turn it off.')));
  hud.append(el('div', 'tiny dim', t('Tested in single player. Online the server decides, so it may do nothing.')));
  p.append(boot);
  p.append(hud);

  // Install to a permanent folder + Start Menu shortcut, so the exe never has
  // to be hunted down again.
  const ins = await api('install');
  const ic = el('div', 'card');
  ic.innerHTML = '<h2>' + t('Install ACECM') + '</h2>';
  if (!ins.frozen) {
    ic.append(el('div', 'tiny dim', esc(ins.note || '')));
  } else if (ins.running_installed) {
    ic.append(el('div', 'tiny dim',
      t('This is the installed copy: <code>{path}</code>', { path: esc(ins.installed_exe) })));
  } else {
    ic.append(el('div', 'tiny dim',
      t('Running from <code>{from}</code>. Installing puts a copy in <code>{to}</code> with a Start menu shortcut. Your servers and settings stay as they are.',
        { from: esc(ins.running_exe || '?'), to: esc(ins.install_dir) })));
  }
  const irow = el('div', 'row wrap');
  if (ins.frozen) {
    const go = el('button', 'primary sm',
      ins.installed ? t('Reinstall and repair shortcuts') : t('Install and add shortcut'));
    go.onclick = async () => {
      const r = await api('install/run', { desktop: true });
      toast(r.ok ? t('Installed in {path}', { path: r.exe }) : (r.error || t('Install failed')),
            !r.ok);
      settingsPage();
    };
    irow.append(go);
    if (ins.installed) {
      const rm = el('button', 'sm danger', t('Remove shortcuts'));
      rm.onclick = async () => {
        if (!await ask(t('Remove the Start menu and desktop shortcuts?\n\nYour servers and settings are kept.'), t('Remove'))) return;
        const r = await api('install/remove', {});
        toast(r.ok ? t('Shortcuts removed') : (r.error || t('Failed')), !r.ok);
        settingsPage();
      };
      irow.append(rm);
    }
  }
  irow.append(el('span', 'pill ' + (ins.start_menu ? 'on' : 'off'),
    '<i class="dot"></i>' + t('Start menu')));
  irow.append(el('span', 'pill ' + (ins.desktop ? 'on' : 'off'),
    '<i class="dot"></i>' + t('Desktop')));
  ic.append(irow);
  const pc = el('div', 'card');
  pc.innerHTML = '<h2>' + t('Network') + '</h2>'
    + '<div class="tiny dim" style="margin-bottom:8px">' + t('The game talks to Kunos through the lobby proxy. The public server list and Join need it.') + '</div>';
  const pl = el('label', 'ctl');
  const pbox = el('input');
  pbox.type = 'checkbox';
  pbox.checked = cfg.auto_proxy !== false;
  pbox.onchange = async () => {
    const on = pbox.checked;
    await api('config', { auto_proxy: on });
    if (on) {
      const r = await api('backend/start', { mode: 'proxy' });
      toast(r.ok
        ? t('The proxy will start with ACECM and stop when you close it')
        : (r.error || t('Saved, but the proxy did not start')), !r.ok);
    } else {
      toast(t('The proxy is manual: it will not start or stop with ACECM'));
    }
  };
  pl.append(pbox, el('span', null, t('Start the lobby proxy when ACECM opens, and stop it when ACECM closes')));
  pc.append(pl);
  // servers this PC hosts (game and evoview) open their ports on the router
  const ul = el('label', 'ctl');
  const ubox = el('input');
  ubox.type = 'checkbox';
  ubox.checked = cfg.upnp !== false;
  ubox.onchange = async () => {
    await api('config', { upnp: ubox.checked });
    toast(ubox.checked ? t('Servers will open their ports on your router (UPnP)')
                       : t('UPnP off: open the server ports on your router yourself'));
  };
  ul.append(ubox, el('span', null,
    t('Open server ports on my router automatically (UPnP), so players outside my network can join')));
  pc.append(ul);
  // grouped: the game, the network, then this PC
  p.append(pc, homeCard, diskCard, ic);

  const c = el('div', 'card');
  c.innerHTML = '<h2>' + t('Folders and ports') + '</h2>';
  const g = el('div', 'grid g2');
  const draft = {};
  Object.entries(cfg).forEach(([k, v]) => {
    if (k === 'auto_proxy' || k === 'update_token_set' || typeof v === 'boolean') return;
    const l = el('label', 'f', CONFIG_NAMES[k]
      ? `<span>${esc(t(CONFIG_NAMES[k]))} <span class="dim tiny">${esc(k)}</span></span>` : `<span>${esc(k)}</span>`);
    const i = el('input');
    if (k === 'update_token' && cfg.update_token_set) {
      i.placeholder = t('(token saved: leave empty to keep it)');
    }
    i.value = v;
    i.oninput = () => { draft[k] = typeof v === 'number' ? Number(i.value) : i.value; };
    l.append(i);
    g.append(l);
  });
  c.append(g);
  const save = el('button', 'primary', t('Save folders and ports'));
  save.onclick = async () => {
    const r = await api('config', draft);
    if (r && r.error) return; // api() already showed why
    toast(t('Saved: restart ACECM to apply the ports'));
  };

  // ---- detected locations -----------------------------------------------
  const dc = el('div', 'card');
  dc.innerHTML = '<h2>' + t('Detected folders') + '</h2>'
    + '<div class="tiny dim">' + t('Found through Steam and Windows, also on other drives. Leave a folder below empty to use the detected one; what you type wins.') + '</div>';
  const drow = el('div', 'row wrap');
  drow.style.margin = '10px 0';
  const redo = el('button', 'sm', t('Detect again'));
  const dnote = el('span', 'tiny dim');
  drow.append(redo, dnote);
  const dlist = el('div');
  dc.append(drow, dlist);
  p.append(dc);

  async function showPaths(refresh) {
    dnote.textContent = refresh ? t('searching…') : '';
    const r = await api('detect' + (refresh ? '?refresh=1' : ''));
    dnote.textContent = `Steam: ${r.steam || t('not found')} · `
      + t('{n} libraries', { n: (r.libraries || []).length });
    dnote.title = `${r.took_ms} ms`;
    dlist.innerHTML = '';
    Object.entries(r.paths || {}).forEach(([k, v]) => {
      dlist.append(el('div', 'chk',
        `<span class="name">${esc(CONFIG_NAMES[k] ? t(CONFIG_NAMES[k]) : k)} <span class="dim tiny">${esc(k)}</span>`
        + `<div class="tiny dim">${esc(v.path || t('not found'))}</div></span>`
        + `<span class="pill ${v.exists ? 'on' : (v.pending ? '' : 'off')}">`
        + `<i class="dot"></i>${esc(v.exists ? t(v.source)
             : (v.pending ? t('created on first use') : t('missing')))}</span>`));
    });
  }
  redo.onclick = () => showPaths(true);
  showPaths(false);

  c.append(save);
  p.append(c);
}
