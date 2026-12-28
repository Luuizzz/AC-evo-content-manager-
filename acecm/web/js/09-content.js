/* ACECM UI - content. One of the ordered classic scripts listed in
   index.html; they share one global scope (see 01-core.js). */
/* -------------------------------------------------------------- content -- */
/* Tracks this machine can hand to a joining player.

   ⚠ There was no way to DO this from the UI. Publishing only ever happened as
   a side effect of deploying a track, yet the dashboard tells you to "publish
   from Content" - so the one instruction the app gives had no matching button.
   Sharing is also the thing that makes a modded server joinable at all, which
   makes it too important to be a side effect. */
async function shareCard(p) {
  // ⚠ refresh: content changes often (imports, updates, deletions) and a
  // cached map shows tracks that are gone or misses ones just added.
  const loc = await api('browser/local?refresh=1');
  const reg = await api('registry');
  const shared = {};
  (reg.servers || []).forEach(e => (e.required_tracks || []).forEach(
    t => { shared[t] = e; }));

  const imported = new Set(loc.tracks || []);
  const rows = Object.entries(loc.track_map || {})
    .filter(([, folder]) => imported.has(folder))
    .sort((a, b) => a[0].localeCompare(b[0]));

  const share = await api('share');
  // which servers pull in which track, so each row can say WHY it is shared
  const autoInfo = await api('share/auto');
  const autoWho = {};
  ((autoInfo && autoInfo.servers) || []).forEach(sv => {
    ((sv.needs && sv.needs.tracks) || []).forEach(t => {
      (autoWho[t] = autoWho[t] || []).push(sv.name || tt('a server'));
    });
  });
  const c = el('div', 'card');
  c.innerHTML = '<h2>' + tt('Shared for download') + '</h2>'
    + '<div class="tiny dim" style="margin-bottom:10px">'
    + tt('A player without your track cannot join, and the game will not send it. Share what they need and give them the link: they paste it under <b>Get content from another ACECM</b>. The track of a server you host starts shared.')
    + '</div>';
  // ⚠ TWO links, labelled by who they are for. Handing out one LAN address and
  // telling people to "swap in your public IP" is how a share link that cannot
  // possibly work gets sent to a friend on another network - the server list
  // reaches them through the lobby without touching this PC, so everything
  // looks fine right up until the download.
  function linkRow(label, url, note, primary) {
    const wrap = el('div');
    wrap.style.marginBottom = '10px';
    wrap.append(el('div', 'tiny dim', label));
    const box = el('div', 'row wrap');
    const inp = el('input');
    inp.readOnly = true;
    inp.value = url;
    inp.style.minWidth = '18em';
    inp.onclick = () => inp.select();
    const copy = el('button', 'sm', tt('Copy'));
    copy.onclick = async () => {
      try { await navigator.clipboard.writeText(url); } catch (e) {}
      toast(tt('Copied {what}', { what: url }));
    };
    box.append(inp, copy);
    wrap.append(box);
    if (note) wrap.append(el('div', 'tiny dim', note));
    return wrap;
  }

  if (share.public_url) {
    c.append(linkRow(tt('For anyone outside your network'), share.public_url,
      share.public_note ? esc(tt('They also need TCP {port} forwarded to this PC on your router.', { port: share.port })) : '', true));
  } else if (share.public_note) {
    c.append(el('div', 'tiny dim', esc(share.public_note)));
  }
  if (share.lan_url) {
    c.append(linkRow(tt('For someone on your own network'), share.lan_url,
      tt('They need <b>TCP {port}</b> open in Windows Firewall. ACECM must stay open while they download.', { port: esc(share.port) }), !share.public_url));
  }
  if (share.lan_url || share.public_url) {
    c.append(el('div', 'tiny dim',
      tt('Joining also needs the game server: <b>TCP+UDP 9700</b>. From the internet, forward <b>{port}</b> and <b>9700</b> to this PC.', { port: esc(share.port) })));
  }
  if (!rows.length) {
    c.append(el('div', 'empty', tt('No imported tracks yet')));
  } else {
    rows.forEach(([name, folder]) => {
      const row = el('div', 'chk');
      const auto = (autoWho[folder] || []);
      const on = auto.length || !!shared[folder];
      const why = auto.length
        ? tt('shared for {who}', { who: auto.join(', ') })
        : (shared[folder] ? tt('shared by you') : tt('no server needs it yet'));
      row.innerHTML = `<span class="name"><b>${esc(name)}</b>`
        + `<div class="tiny dim">${esc(folder)} — ${esc(why)}</div></span>`
        + `<span class="pill ${on ? 'on' : 'off'}"><i class="dot"></i>`
        + `${esc(on ? tt('shared') : tt('not shared'))}</span>`;
      row.append(shareTrackBtn(folder, name, on));
      c.append(row);
    });
  }

  // ⚠ Cars too. A modded car is as much a reason a join is refused as a
  // missing track - the backend even answers with `missing_cars` - and the
  // delivery side already handled them; there was simply no way to say "share
  // this one", so nobody could ever download a car from you.
  const mods = [...new Set([].concat(
    ((await api('mods?side=client')).mods || []).map(m => m.name),
    ((await api('mods?side=server')).mods || []).map(m => m.name)))].sort();
  const sharedMods = {};
  (reg.servers || []).forEach(e => (e.required_mods || []).forEach(
    m => { sharedMods[m] = e; }));

  c.append(el('div', 'tiny dim', '<b style="color:var(--fg)">' + tt('Car mods') + '</b>'));
  if (!mods.length) {
    c.append(el('div', 'empty', tt('No car mods')));
  } else {
    mods.forEach(name => {
      const row = el('div', 'chk');
      const on = !!sharedMods[name];
      row.innerHTML = `<span class="name"><b>${esc(name)}</b></span>`
        + `<span class="pill ${on ? 'on' : 'off'}"><i class="dot"></i>`
        + `${esc(on ? tt('shared') : tt('not shared'))}</span>`;
      const b = el('button', on ? 'sm danger' : 'sm',
                   on ? tt('Stop sharing') : tt('Share'));
      b.onclick = async () => {
        if (on) {
          const e = sharedMods[name];
          const keep = (e.required_mods || []).filter(m => m !== name);
          // an entry that shared only this car has nothing left to offer
          if (!keep.length && !(e.required_tracks || []).length) {
            await api('registry/delete', { id: e.id });
          } else {
            await api('registry/save', { ...e, required_mods: keep });
          }
          toast(tt('No longer shared'));
        } else {
          const r = await api('registry/save', {
            name: `${name} (car mod)`,
            description: `Car mod ${name} shared by this host`,
            required_mods: [name], public: true,
          });
          toast(r && r.error ? r.error : tt('{name} can now be downloaded', { name }),
                !!(r && r.error));
        }
        contentPage();
      };
      row.append(b);
      c.append(row);
    });
  }
  p.append(c);
}

async function copyText(text, label) {
  const v = String(text || '');
  if (!v) { toast(t('Nothing to copy'), true); return; }
  try {
    await navigator.clipboard.writeText(v);
    toast(t('Copied {what}', { what: label || v }));
  } catch (e) {
    toast(t('Could not copy'), true);
  }
}

/* api() for handlers that run long (archive rewrites, downloads, installs):
   api() gives up after 12 s while the server keeps working, and the page
   then reported a still-running job as failed - or as done. */
async function apiLong(path, body, ms) {
  const opt = body ? { method: 'POST', body: JSON.stringify(body) } : {};
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms || 30 * 60 * 1000);
  const tok = adminToken();
  const headers = tok ? { 'X-ACECM-Token': tok } : {};
  try {
    const r = await fetch('/api/' + path, { ...opt, headers, signal: ctrl.signal });
    const j = await r.json().catch(() => ({ error: 'bad response' }));
    if (r.status === 401 && j && j.need_token) {
      if (askForToken()) return apiLong(path, body, ms);
      return j;
    }
    if (j && j.error && !j.need_confirm) toast(j.error, true);
    return j;
  } catch (e) {
    const late = !!(e && e.name === 'AbortError');
    const msg = late ? t('{path} timed out', { path }) : String(e && e.message || e);
    return { error: msg, timeout: late };
  } finally {
    clearTimeout(timer);
  }
}

function dropId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}

/* ⚠ Our OWN confirmation, because window.confirm() is not reliable here.
   The embedded webview returns FALSE from confirm() without ever showing a
   dialog, so every `if (!await ask(...)) return;` in this file silently did
   nothing - delete a profile, deploy a track, restore a backup, launch the
   game: all dead, with no error to explain it. This renders a real element,
   so it cannot be suppressed by the host.
   Returns a promise; call it as `if (!await ask(msg)) return;`. */
function ask(msg, okLabel) {
  return new Promise(resolve => {
    const veil = el('div', 'pk-veil ask-veil');
    const box = el('div', 'pk-box ask-box');
    const body = el('div', 'ask-msg');
    // the messages carry newlines and bullets - keep them readable
    body.textContent = String(msg == null ? '' : msg);
    const row = el('div', 'row ask-row');
    const no = el('button', 'sm', t('Cancel'));
    const yes = el('button', 'sm primary', esc(okLabel || t('OK')));
    let done = false;
    const close = (val) => {
      if (done) return;
      done = true;
      removeEventListener('keydown', onKey, true);
      veil.remove();
      resolve(val);
    };
    const onKey = (e) => {
      if (topVeil() !== veil || !['Escape', 'Enter', 'Tab'].includes(e.key)) return;
      // ⚠ this dialog's alone: once it is closed the key would mean something else below
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') close(false);
      else if (e.key === 'Tab') (document.activeElement === yes ? no : yes).focus();
      // held down it was pressed for something else, and Ctrl+Enter is not a yes
      else if (!e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) close(document.activeElement !== no);
    };
    no.onclick = () => close(false);
    yes.onclick = () => close(true);
    veil.onclick = (e) => { if (e.target === veil) close(false); };
    addEventListener('keydown', onKey, true);
    row.append(no, yes);
    box.append(body, row);
    veil.append(box);
    document.body.append(veil);
    yes.focus();
  });
}

// the .acemod install preview: what the package is, what it becomes
function acemodPrompt(r) {
  const a = r.acemod || {};
  const what = { name: a.name || r.name };
  let msg = (a.kind === 'track' ? t('Install the track "{name}" from this .acemod?', what) : t('Install the car "{name}" from this .acemod?', what))
    + '\n\n' + t('Package {from} → {to} once rebuilt ({n} files).', { from: mb(a.size || 0), to: mb(a.out_bytes || 0), n: a.file_count || 0 })
    + (a.from_game ? ' ' + t('{n} are taken from your game.', { n: a.from_game }) : '');
  if (a.same_game_build === false) {
    msg += '\n\n' + t('It was made with another game version. If a file it needs changed, the install stops; then ask for the .zip export.');
  }
  if (r.exists) {
    msg += '\n\n' + (r.same ? t('It is already installed (same size) and will be replaced.') : t('Another copy is installed and will be replaced.'));
  }
  return ask(msg, t('Install'));
}

function overwritePrompt(r) {
  if (r && r.preview && r.acemod) return acemodPrompt(r);
  const name = (r && (r.label || r.name)) || t('this');
  if (r && r.same) {
    return ask(t('"{name}" is already installed and these files are the same.\n\nOverwrite it anyway?', { name }), t('Overwrite'));
  }
  return ask(t('"{name}" is already installed, but these files are different.\n\nOverwrite the installed copy?', { name }), t('Overwrite'));
}

async function finishIngest(payload) {
  let r = await apiLong('drop', payload);
  if (r && r.need_confirm) {
    if (!await overwritePrompt(r)) {
      if (payload.id) await api('drop', { id: payload.id, cancel: true });
      toast(t('Install cancelled'));
      return { ok: false, cancelled: true };
    }
    r = await apiLong('drop', { ...payload, overwrite: true });
  }
  return r;
}

/* ---- drop progress ------------------------------------------------------
   A dropped track is a gigabyte or more. It used to show one toast and then
   nothing at all for minutes, which is indistinguishable from the app having
   hung - so people drop the file again, and now two installs are running.

   ⚠ fetch() cannot report UPLOAD progress; only XMLHttpRequest exposes
   upload.onprogress. That is the whole reason this is not a fetch call.      */
function dropProgress() {
  let box = $('#dropprog');
  if (!box) {
    box = el('div');
    box.id = 'dropprog';
    box.innerHTML = '<div class="dp-what"></div>'
      + '<div class="dp-track"><div class="dp-bar"></div></div>'
      + '<div class="dp-detail tiny dim"></div>';
    document.body.append(box);
  }
  const bar = box.querySelector('.dp-bar');
  return {
    show(what) {
      box.classList.add('on');
      box.querySelector('.dp-what').textContent = what;
      bar.style.width = '0%';
      bar.classList.remove('indet');
      box.querySelector('.dp-detail').textContent = '';
    },
    set(frac, detail) {
      bar.classList.remove('indet');
      bar.style.width = Math.max(0, Math.min(1, frac)) * 100 + '%';
      if (detail != null) box.querySelector('.dp-detail').textContent = detail;
    },
    // the server side gives no byte-level feedback, so say so honestly with a
    // moving bar rather than a percentage we would be inventing
    busy(what, detail) {
      box.querySelector('.dp-what').textContent = what;
      bar.style.width = '100%';
      bar.classList.add('indet');
      if (detail != null) box.querySelector('.dp-detail').textContent = detail;
    },
    hide() { box.classList.remove('on'); },
  };
}

const sizeMb = n => (n >= 1000 ? fmtNum(n / 1000, 1) + '\u00a0GB' : fmtNum(n) + '\u00a0MB');
function mb(n) { return (n / 1048576).toFixed(1) + ' MB'; }

/* ---- the bar the whole app shows ---------------------------------------
   Installing content is the one thing here that runs for minutes, and it was
   only visible on the page that started it: navigate away mid-download and
   there was nothing anywhere saying the app was busy, which is why a working
   install read as a hang.

   ⚠ OWNERSHIP. A window-drop drives this bar directly from the upload's own
   byte counter, which is better than anything the server can tell us about
   that phase. So the poller stands aside while a local job holds it, rather
   than the two writing over each other every second.                       */
let _progOwner = null;      // 'local' while a drop is uploading
let _progRate = { done: 0, at: 0, v: 0 };

function progClaim(who) { _progOwner = who; }
function progRelease(who) { if (_progOwner === who) _progOwner = null; }

// fed from the live snapshot (liveOn in startProgressWatch), not its own poll
function pollProgress(p) {
  if (_progOwner) return;                       // a drop is driving it
  const prog = dropProgress();
  if (!p || !p.active) {
    // ⚠ hide unconditionally, not only after a run this poller saw start. A
    // drop drives the bar itself and hands it back; if that job finished
    // between two ticks the bar would otherwise stay on screen for ever.
    pollProgress._was = false;
    prog.hide();
    return;
  }
  const done = p.done || 0, total = p.total || 0;
  const now = Date.now();
  if (!pollProgress._was) {
    pollProgress._was = true;
    // ⚠ Seed the baseline with what is ALREADY done, not zero. We usually
    // arrive part-way through - the first poll of a download that has moved
    // 100 MB would otherwise divide all of it by one interval and claim
    // 100 GB/s. No rate until there are two samples to compare.
    _progRate = { done, at: now, v: 0 };
    prog.show(p.phase === 'download' ? t('Downloading content…')
      : p.phase === 'export' ? t('Exporting…') : t('Installing…'));
  }
  if (done > _progRate.done) {
    const inst = (done - _progRate.done) / Math.max(0.001, (now - _progRate.at) / 1000);
    _progRate.v = _progRate.v ? _progRate.v * 0.7 + inst * 0.3 : inst;
    _progRate.done = done; _progRate.at = now;
  }
  const left = (_progRate.v > 0 && total > done) ? (total - done) / _progRate.v : 0;
  const detail = [
    p.what,
    total ? t('{done} of {total}', { done: mb(done), total: mb(total) }) : null,
    _progRate.v > 0 ? `${mb(_progRate.v)}/s` : null,
    left > 2 ? t('{n} s left', { n: Math.ceil(left) }) : null,
  ].filter(Boolean).join(' · ');
  if (total) prog.set(done / total, detail);
  // no byte count for this phase - move the bar rather than invent a number
  else prog.busy(p.phase === 'download' ? t('Downloading content…')
                 : p.phase === 'export' ? t('Exporting…') : t('Installing…'),
                 p.what || '');
}

function startProgressWatch() {
  if (startProgressWatch._on) return;
  startProgressWatch._on = true;
  // ⚠ The bar used to run its own poller (0.7 s busy, 2.5 s idle). It now
  // reads the one live feed like everything else, so it cannot drift out of
  // step with the rest of the app or keep polling on its own.
  liveOn(s => pollProgress(s.progress));
}

/* Refresh NOW rather than on the next push. Without this the bar lagged
   behind the button that started the job, which reads as the click not
   having worked. */
function progKick() {
  liveKick();
}

function putFile(url, file, onProgress) {
  return new Promise(resolve => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    // ⚠ Carry the admin token like api() does. Without this, dragging a car
    // or track onto a server managed over Tailscale is refused with 401 - the
    // one upload path that bypassed the shared helper and so bypassed auth.
    const _tok = adminToken();
    if (_tok) xhr.setRequestHeader('X-ACECM-Token', _tok);
    xhr.upload.onprogress = e => {
      if (e.lengthComputable) onProgress(e.loaded, e.total);
    };
    xhr.onload = () => {
      let j;
      try { j = JSON.parse(xhr.responseText); }
      catch (e) { j = { error: t('Upload failed') + ' (' + xhr.status + ')' }; }
      resolve(j);
    };
    xhr.onerror = () => resolve({ error: t('Upload failed: connection lost') });
    xhr.onabort = () => resolve({ error: t('Upload cancelled') });
    xhr.send(file);
  });
}

async function uploadDropped(files) {
  const id = dropId();
  const prog = dropProgress();
  const total = files.reduce((n, f) => n + (f.size || 0), 0);
  let done = 0;
  const started = Date.now();
  prog.show(t('Copying {n} file(s)…', { n: files.length }));
  // the upload's own byte counter beats anything the server can report for
  // this phase, so hold the bar until the files are actually up
  progClaim('local');
  try {
    for (const f of files) {
      const r = await putFile(
        '/api/drop/part?id=' + encodeURIComponent(id)
        + '&name=' + encodeURIComponent(f.name),
        f,
        (loaded) => {
          const secs = Math.max(0.001, (Date.now() - started) / 1000);
          const rate = (done + loaded) / secs;
          const left = rate > 0 ? (total - done - loaded) / rate : 0;
          prog.set(total ? (done + loaded) / total : 0,
            t('{name}: {done} of {total}', { name: f.name, done: mb(done + loaded), total: mb(total) })
            + (rate ? ` · ${mb(rate)}/s` : '')
            + (left > 2 ? ' · ' + t('{n} s left', { n: Math.ceil(left) }) : ''));
        });
      if (!r.ok) { prog.hide(); return r; }
      done += f.size || 0;
    }
    // ⚠ Unpacking is the SLOW half for a big track - thousands of files and
    // several GB - and it used to show a bare "Installing…" for minutes,
    // which reads as a hang. Hand the bar back here: the upload is done, and
    // from now on only the server knows what is happening, which is exactly
    // what the global watcher reports. It also means the bar survives
    // navigating away mid-install.
    prog.busy(t('Installing…'), t('unpacking and registering the content'));
    progRelease('local');
    progKick();                     // hand straight over, no gap
    try {
      return await finishIngest({ id });
    } finally {
      // let the watcher paint the finished state rather than yanking the bar
      // out from under it
      progKick();
    }
  } finally {
    progRelease('local');
  }
}

function collectDropped(dt) {
  return new Promise(resolve => {
    const items = dt && dt.items ? [...dt.items] : [];
    const files = [];
    let pending = 0;
    const finish = () => { if (!pending) resolve(files); };
    const walk = (entry) => {
      if (!entry) return;
      if (entry.isFile) {
        pending++;
        entry.file(f => { files.push(f); pending--; finish(); },
                   () => { pending--; finish(); });
      } else if (entry.isDirectory) {
        const reader = entry.createReader();
        pending++;
        reader.readEntries(ents => {
          pending--;
          if ((ents || []).length > 40) files.tooMany = true;
          else (ents || []).forEach(walk);
          finish();
        }, () => { pending--; finish(); });
      }
    };
    const entries = items
      .map(i => i.webkitGetAsEntry && i.webkitGetAsEntry())
      .filter(Boolean);
    if (entries.length) {
      entries.forEach(walk);
      finish();
    } else {
      resolve([...(dt.files || [])]);
    }
  });
}

function refreshOpenPage() {
  if (_page === 'drive' || _page === 'online') driveAgain();
  else if (_page === 'content') contentPage();
  else if (_page === 'cars') carsPage();
  else if (_page === 'tracks') tracksPage();
  else if (_page === 'servers') serversPage();
}

function ingestToast(r) {
  if (r && r.cancelled) return;
  if (r && r.need_confirm) return;
  if (!r || r.error) {
    toast((r && (r.error || r.warning)) || t('Install failed'), true);
    return;
  }
  if (r.kind === 'map') {
    toast(t('The track editor opens the map'));
    return;
  }
  if (r.kind === 'track') {
    toast(t('Installed {name}', { name: r.display_name || r.folder }) + (r.warning ? ': ' + r.warning : ''), !!r.warning);
    refreshOpenPage();
    return;
  }
  const n = (r.installed || []).length;
  toast(r.warning || t('Installed {n} file(s) in the game and the server', { n }), !!r.warning);
  refreshOpenPage();
}

/* The Install button: the same as dropping the file on the window. */
function pickInstall() {
  const inp = el('input');
  inp.type = 'file';
  inp.multiple = true;
  inp.accept = '.acemod,.acemap,.zip,.tar,.kspkg,.json,.tgz';
  inp.onchange = async () => {
    const files = [...(inp.files || [])];
    if (!files.length) return;
    toast(t('Installing {name}…', { name: files.map(f => f.name).join(', ') }));
    ingestToast(await uploadDropped(files));
  };
  inp.click();
}

function bindDropAnywhere() {
  const veil = $('#dropveil');
  if (!veil || veil.dataset.bound) return;
  veil.dataset.bound = '1';
  let depth = 0;
  const hasFiles = (e) => {
    const dt = e.dataTransfer;
    return !!(dt && [...(dt.types || [])].includes('Files'));
  };
  document.addEventListener('dragenter', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    depth++;
    const say = veil.querySelector('div');
    if (say) say.textContent = t(_page === 'convert'
      ? 'Drop an Assetto Corsa mod .zip to convert it'
      : 'Drop a car mod or track pack to install');
    veil.classList.add('on');
  });
  document.addEventListener('dragover', e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'copy';
  });
  document.addEventListener('dragleave', e => {
    if (!hasFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) veil.classList.remove('on');
  });
  document.addEventListener('drop', async e => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    e.stopPropagation();
    depth = 0;
    veil.classList.remove('on');
    const files = await collectDropped(e.dataTransfer);
    if (files.tooMany || files.length > 40) {
      toast(t('A track folder is too big to drop: export a .tar and drop that'), true);
      return;
    }
    if (!files.length) { toast(t('Nothing to install'), true); return; }
    // on Convert, an archive is an AC1 mod to convert, not an EVO mod to install
    if (_page === 'convert' && files.every(cvIsArchive)) { await cvDropImport(files); return; }
    // AMD's FSR / NVIDIA's DLSS DLLs (or their zip) belong beside evoview,
    // from any page
    if (evoIsUpscalerDrop(files)) { await evoAddDlls(files); return; }
    toast(t('Installing {name}…', { name: files.map(f => f.name).join(', ') }));
    const r = await uploadDropped(files);
    ingestToast(r);
    if (r && r.ok && _page === 'content') contentPage();
  });
}

function shareTrackBtn(folder, label, on) {
  const b = el('button', on ? 'sm danger' : 'sm',
               on ? t('Stop sharing') : t('Share'));
  b.onclick = async (ev) => {
    if (ev) ev.stopPropagation();
    const r = await api('share/track', {
      folder, share: !on, label: label || folder,
    });
    if (!(r && r.error)) {
      toast(on ? t('No longer shared') : t('{name} can now be downloaded', { name: label || folder }));
    }
    contentPage();
  };
  return b;
}

/* The game's own words for what is wrong with a mod, in the user's language. */
function issueText(i) {
  const m = /^(server|client): (.*)$/.exec(i);
  if (m) return (m[1] === 'server' ? t('Server') : t('Game')) + ': ' + t(m[2]);
  return t(i);
}

/* Why a mod in the library does not work, or null. Cars follow the Cars page:
   one that is only in the game is fine, it just cannot be hosted. */
function libIssue(item, audit) {
  if (item.kind === 'car') {
    const a = audit.get(item.name);
    if (a) return carIssue({ audit: a });
    return item.error ? { title: t('Broken'), why: item.error, fix: 'again' } : null;
  }
  if (item.ok !== false && !item.error) return null;
  return { title: t('This track is incomplete'), why: item.error || (item.issues || []).map(issueText).join(' · '), fix: 'again' };
}

function libRow(item, shareUrl, acemod, audit) {
  const row = el('div', 'chk');
  const isCar = item.kind === 'car';
  const issue = libIssue(item, audit);
  const cars = (item.cars || []).map(x => x.label || x.id).join(', ');
  const sub = (isCar
    ? [sizeMb(item.size_mb || 0), cars, item.client_ok && !item.server_ok && !issue ? t('only in your game, not on the server') : '']
    : [item.size_mb ? sizeMb(item.size_mb) : '', item.folder || item.name, item.layout || '',
       item.files ? t('{n} files', { n: item.files }) : '']).filter(Boolean).map(esc).join(' · ');
  row.innerHTML =
    `<span class="name"><b>${esc(item.label || item.name)}</b>`
    + ` <span class="pill ${isCar ? 'off' : 'acecm'}">${esc(isCar ? t('car') : t('track'))}</span>`
    + (item.shared ? ` <span class="pill on">${esc(t('shared'))}</span>` : '')
    + `<div class="tiny dim">${sub}`
    + (issue ? `<br><span style="color:var(--gold)">${esc(issue.title)}. ${esc(issue.why)}</span>` : '')
    + `</div></span>`
    + (issue ? `<span class="pill warn"><i class="dot"></i>${esc(t('broken'))}</span>` : '');
  const act = el('div', 'lib-act');
  const doExport = async (format) => {
    toast(format === 'acemod'
      ? t('Packing {name}: a car takes 10 to 20 seconds, a track longer…', { name: item.name })
      : t('Exporting: a track pack can take a minute…'));
    const pending = apiLong('library/export',
                            { kind: item.kind, name: item.name, format });
    progKick();                     // the bar shows the packing steps
    const r = await pending;
    if (r && r.ok) {
      toast(t('Saved to {path}', { path: r.path || 'Downloads' })
        + (r.size && r.raw_bytes
          ? ` (${mb(r.raw_bytes)} → ${mb(r.size)}, ${r.secs} s)` : ''));
      copyText(r.path, r.path);
    }
  };
  const clip = () => api('library/clip?kind=' + encodeURIComponent(item.kind)
    + '&name=' + encodeURIComponent(item.name));
  const remove = async () => {
    const what = isCar
      ? t('Delete car "{name}" from the game and the server?', { name: item.name })
      : t('Delete track "{name}"?\n\nRemoves the imported files. The game\'s own tracks are not touched.', { name: item.label });
    if (!await ask(what, t('Delete'))) return;
    const r = await apiLong('library/remove',
                            { kind: item.kind, name: item.name });
    toast(r && r.ok ? t('Deleted {name}', { name: item.name }) : (r.error || t('Could not delete it')),
          !(r && r.ok));
    contentPage();
  };
  const plain = item.kind === 'track' ? '.tar' : '.zip';
  const exp = el('button', 'sm', t('Export'));
  exp.title = acemod
    ? t('Save a compressed .acemod to Downloads: what the game already has is left out and rebuilt on install')
    : (item.kind === 'track'
      ? t('Save the multiplayer .tar (the same file Get content downloads)')
      : t('Save a zip of .kspkg + .json'));
  exp.onclick = (ev) => { ev.stopPropagation(); doExport(acemod ? 'acemod' : 'zip'); };
  // one or two actions on the row, the rest in the menu
  if (issue && isCar) {
    const fix = el('button', 'sm', esc(t({ fix: 'Fix', copy: 'Copy to the game', again: 'Install again' }[issue.fix])));
    fix.onclick = async () => {
      if (issue.fix === 'again') { pickInstall(); return; }
      fix.disabled = true;
      const r = issue.fix === 'fix' ? await api('mods/fix', { name: item.name })
        : await apiLong('mods/sync', { direction: 'to_client' });
      toast(r && r.ok ? (issue.fix === 'fix' ? t('Fixed: {name}', { name: item.name }) : t('Copied to the game'))
        : ((r && r.error) || t('Could not fix it')), !(r && r.ok));
      contentPage();
    };
    act.append(fix);
  } else {
    if (!isCar) act.append(shareTrackBtn(item.folder || item.name, item.label || item.name, !!item.shared));
    act.append(exp);
  }
  const kebab = el('button', 'icon', icon(ICON.more, 17));
  kebab.title = t('More');
  kebab.setAttribute('aria-label', t('More'));
  kebab.setAttribute('aria-haspopup', 'menu');
  kebab.onclick = (ev) => {
    ev.stopPropagation();
    openMenu(kebab, [
      issue && isCar ? { label: t('Export'), run: () => doExport(acemod ? 'acemod' : 'zip') } : false,
      acemod ? { label: t('Export as {ext}', { ext: plain }), note: t('without ACECM'), run: () => doExport('zip') } : false,
      // name first — that is what a pack / share entry uses
      { label: t('Copy name'), run: async () => {
        const v = ((await clip()) || {}).variants || {};
        await copyText(v.name || item.name, v.name || item.name);
      } },
      { label: t('Copy install path'), run: async () => {
        const r = await clip();
        await copyText((r && r.path) || item.path, t('path'));
      } },
      item.shared && shareUrl ? { label: t('Copy share link'), run: () => copyText(shareUrl, shareUrl) } : false,
      null,
      { label: t('Delete…'), danger: true, run: remove },
    ].filter(x => x !== false), { right: true });
  };
  act.append(kebab);
  row.append(act);
  return row;
}

let libTab = 'all';
async function libraryCard(p, au) {
  const lib = await api('library');
  const audit = new Map(((au && au.mods) || []).map(m => [m.name, m]));
  const c = el('div', 'card');
  const cars = lib.cars || [];
  const tracks = lib.tracks || [];
  const all = cars.concat(tracks);
  const bad = all.filter(x => libIssue(x, audit));
  c.innerHTML = `<h2>${esc(t('Installed mods'))} · ${esc(lib.total ?? all.length)}</h2>`
    + '<div class="tiny dim" style="margin-bottom:10px">'
    + t('Drag a car or track file onto the window to install it. <b>Export</b> saves a small <code>.acemod</code> to Downloads; the menu also saves the plain files for people without ACECM.')
    + '</div>';
  const tools = el('div', 'row wrap lib-tabs');
  const pick = el('button', 'primary', t('Install from file'));
  const inp = el('input');
  inp.type = 'file';
  inp.multiple = true;
  inp.accept = '.acemod,.acemap,.zip,.tar,.kspkg,.json,.tgz';
  inp.style.display = 'none';
  pick.onclick = () => inp.click();
  inp.onchange = async () => {
    const files = [...(inp.files || [])];
    if (!files.length) return;
    toast(t('Installing {name}…', { name: files.map(f => f.name).join(', ') }));
    const r = await uploadDropped(files);
    ingestToast(r);
    contentPage();
  };
  const views = [['all', t('All'), all], ['car', t('Cars'), cars], ['track', t('Tracks'), tracks],
    ...(bad.length ? [['broken', t('Broken'), bad]] : [])];
  if (!views.some(v => v[0] === libTab)) libTab = 'all';
  const list = el('div');
  const tabs = el('div', 'seg');
  const buttons = views.map(([id, label, rows]) => {
    const b = el('button', 'sm', `${esc(label)} <span class="n">${rows.length}</span>`);
    b.onclick = () => setTab(id);
    tabs.append(b);
    return [id, b, rows];
  });
  const setTab = (name) => {
    libTab = name;
    list.innerHTML = '';
    for (const [id, b, rows] of buttons) {
      b.className = id === name ? 'sm primary' : 'sm';
      if (id !== name) continue;
      if (!rows.length) {
        list.append(el('div', 'empty', esc(name === 'track' ? t('No imported tracks')
          : name === 'car' ? t('No car mods') : t('Nothing installed yet: drop a mod file'))));
      } else rows.forEach(it => list.append(libRow(it, lib.share_url, !!lib.acemod, audit)));
    }
  };
  tools.append(pick, inp, tabs);
  c.append(tools, list);
  p.append(c);
  setTab(libTab);
}

async function contentPage() {
  const p = $('#page');
  p.innerHTML = '';

  // the library first (install, export, delete), then what comes from and
  // goes to other people
  await libraryCard(p, await api('mods/audit'));
  p.append(fetchHostCard());
  await shareCard(p);
  // --- custom track deploy -------------------------------------------------
  const td = await api('trackdeploy');

  /* Tracks you already imported, deployable straight to the server.

     ⚠ This is the normal case and it had no button anywhere: the list below
     only shows slot-borrow packages, so a track imported in EvoForge could
     not be hosted from the UI at all - while the server refused to start,
     telling you to "deploy it from Content". */
  const ic = el('div', 'card');
  const imported = (td.imported || []).filter(x => x.ok);
  ic.innerHTML = `<h2>${esc(t('Put a track on the server'))} &middot; ${imported.length}</h2>`
    + '<div class="tiny dim" style="margin-bottom:10px">' + t('Tracks you imported (EvoForge or Get content). Installing one adds it to the server under its own name, without touching the game’s tracks, and shares it for download.') + '</div>'
    + `<div class="row wrap" style="margin-bottom:10px">`
    + `<span class="pill ${td.server_running ? 'bad' : 'on'}"><i class="dot"></i>`
    + `${esc(td.server_running ? t('server running: stop it first') : t('server stopped'))}</span>`
    + `<span class="pill ${td.backup ? 'on' : 'off'}"><i class="dot"></i>`
    + `${esc(td.backup ? t('backup ready') : t('no backup yet'))}</span></div>`;
  if (!imported.length) {
    ic.append(el('div', 'empty',
      t('No imported tracks in Saved Games\\ACE\\mods')));
  } else {
    imported.forEach(x => {
      const row = el('div', 'chk');
      row.innerHTML = `<span class="name"><b>${esc(x.display_name)}</b>`
        + `<div class="tiny dim">${esc(x.folder)} · ${esc(x.layout || '?')} · ${esc(t('{n} files', { n: x.files }))}</div></span>`;
      const go = el('button', 'sm', t('Install on the server'));
      go.disabled = td.server_running;
      go.title = td.server_running
        ? t('Stop the server first: it keeps content.kspkg open')
        : t('Install at its own paths and publish it for download');
      go.onclick = async () => {
        if (!await ask(t('Install "{name}" on the server?\n\nIt goes in under its own name, so no game track is overwritten, and players can download it.', { name: x.display_name }), t('Install')))
          return;
        toast(t('Installing: this rewrites a 300 MB file, please wait…'));
        const r = await apiLong('trackdeploy/deploy',
                                { path: x.path, native: 1 });
        toast(r.ok ? t('Installed as "{name}": {n} game modes', { name: r.display_name, n: r.modes })
                   : (r.error || t('Install failed')), !r.ok);
        contentPage();
      };
      row.append(go);
      ic.append(row);
    });
  }
  const rrow = el('div', 'row');
  rrow.style.marginTop = '10px';
  const rest = el('button', 'sm danger', t('Undo last install'));
  rest.disabled = !td.backup;
  rest.title = t('Put the server content back the way it was before the last install');
  rest.onclick = async () => {
    if (!await ask(t('Restore the server content from the backup made before installing?'), t('Restore')))
      return;
    const r = await apiLong('trackdeploy/restore', {});
    toast(r.ok ? t('Server content restored') : (r.error || t('Could not restore it')), !r.ok);
    contentPage();
  };
  rrow.append(rest);
  const redec = el('button', 'sm', t('Register tracks again (server)'));
  redec.title = t('A game update replaces content.kspkg and forgets your tracks (tracks.table), though their files stay. This registers them again.');
  redec.onclick = async () => {
    toast(t('Looking for tracks the last update forgot…'));
    const dry = await api('trackdeploy/redeclare', { dry_run: 1 });
    if (!dry.ok && !dry.candidates) {
      toast(dry.error || t('Could not check the track list'), true);
      return;
    }
    const n = (dry.candidates || []).length;
    if (n === 0) {
      toast(t('Nothing to do: every track is already registered'));
      return;
    }
    const names = dry.candidates.map(c => c.display_name).join(', ');
    if (!await ask(t('{n} track(s) are missing from the track list:\n\n{names}\n\nRegister them now? This rewrites a 300 MB file.', { n, names }), t('Register')))
      return;
    toast(t('Registering, please wait…'));
    const r = await apiLong('trackdeploy/redeclare', {});
    if (r.error) { toast(r.error, true); contentPage(); return; }
    const okN = (r.redeclared || []).length;
    const failN = (r.failed || []).length;
    toast(failN === 0
      ? t('{n} track(s) registered', { n: okN })
      : t('{n} registered, {bad} failed: see the log', { n: okN, bad: failN }), failN > 0);
    contentPage();
  };
  rrow.append(redec);
  const redecC = el('button', 'sm', t('Register tracks again (game)'));
  redecC.title = t('The game has its own track list: single player reads it, not the server one.');
  redecC.onclick = async () => {
    toast(t('Looking for tracks the last update forgot…'));
    const dry = await api('trackdeploy/redeclare_client', { dry_run: 1 });
    if (!dry.ok && !dry.candidates) {
      toast(dry.error || t('Could not check the track list'), true);
      return;
    }
    const n = (dry.candidates || []).length;
    if (n === 0) {
      toast(t('Nothing to do: every track is already registered'));
      return;
    }
    if (!await ask(t('{n} track(s) are missing from the game’s track list:\n\n{names}\n\nRegister them now?', { n, names: dry.candidates.join(', ') }), t('Register')))
      return;
    toast(t('Registering, please wait…'));
    const r = await apiLong('trackdeploy/redeclare_client', {});
    if (r.error) { toast(r.error, true); return; }
    const okN = (r.redeclared || []).length;
    const failN = (r.failed || []).length;
    toast(failN === 0
      ? t('{n} track(s) registered', { n: okN })
      : t('{n} registered, {bad} failed: see the log', { n: okN, bad: failN }), failN > 0);
  };
  rrow.append(redecC);
  ic.append(rrow);
  p.append(ic);

  // --- cross-side audit ----------------------------------------------------
  // Cars need the same .kspkg + .json on BOTH sides. They drift apart easily,
  // and the symptom (car missing from the list) does not point at the cause.
  const au = await api('mods/audit');
  const ac = el('div', 'card');
  ac.innerHTML = `<h2>${esc(t('Game and server'))} &middot; `
    + `${esc(au.problems ? t('{n} difference(s)', { n: au.problems }) : t('they match'))}</h2>`
    + `<div class="tiny dim" style="margin-bottom:10px">`
    + `${esc(t('Server'))} <code>${esc(au.server_dir || '')}</code><br>`
    + `${esc(t('Game'))} <code>${esc(au.client_dir || '')}</code><br>`
    + t('To join, both need the same <code>.kspkg</code> + <code>.json</code>. Copying does not overwrite a file of a different size. Stop the dedicated server first if a file is locked.')
    + `</div>`;
  const syncRow = el('div', 'row wrap');
  syncRow.style.marginBottom = '10px';
  const sSrv = el('button', 'sm', t('Copy to the server'));
  sSrv.title = t('Copy your game’s mods to the dedicated server');
  sSrv.onclick = async () => {
    const r = await apiLong('mods/sync', { direction: 'to_server' });
    toast(r.ok
      ? t('Copied {n} file(s), {left} difference(s) left', { n: (r.copied || []).length, left: r.problems_after })
      : (r.error || (r.errors || []).join('; ') || t('Could not copy')), !r.ok);
    contentPage();
  };
  const sCli = el('button', 'sm', t('Copy to the game'));
  sCli.onclick = async () => {
    const r = await apiLong('mods/sync', { direction: 'to_client' });
    toast(r.ok
      ? t('Copied {n} file(s), {left} difference(s) left', { n: (r.copied || []).length, left: r.problems_after })
      : (r.error || (r.errors || []).join('; ') || t('Could not copy')), !r.ok);
    contentPage();
  };
  const sBoth = el('button', 'sm', t('Fill the gaps on both'));
  sBoth.onclick = async () => {
    const r = await apiLong('mods/sync', { direction: 'both' });
    toast(r.ok
      ? t('Copied {n} file(s), {left} difference(s) left', { n: (r.copied || []).length, left: r.problems_after })
      : (r.error || (r.errors || []).join('; ') || t('Could not copy')), !r.ok);
    contentPage();
  };
  syncRow.append(sSrv, sCli, sBoth);
  ac.append(syncRow);
  (au.mods || []).forEach(m => {
    const row = el('div', 'chk');
    row.innerHTML = `<span class="name"><b>${esc(m.name)}</b>`
      + `<div class="tiny dim">${esc(sizeMb(m.size_mb))}`
      + (m.issues || []).map(i => `<br><span style="color:var(--gold)">${esc(issueText(i))}</span>`).join('')
      + `</div></span>`
      + `<span class="pill ${m.server_ok ? 'on' : 'off'}"><i class="dot"></i>${esc(t('server'))}</span>`
      + `<span class="pill ${m.client_ok ? 'on' : 'off'}"><i class="dot"></i>${esc(t('game'))}</span>`;
    if (m.fix) {
      const fx = el('button', 'sm', t('Fix'));
      fx.title = t(m.fix.what);
      fx.onclick = async () => {
        const r = await api('mods/fix', { name: m.name });
        toast(r.ok ? t(r.what || 'Fixed') : (r.error || t('Could not fix it')), !r.ok);
        contentPage();
      };
      row.append(fx);
    }
    ac.append(row);
  });
  if (!(au.mods || []).length) ac.append(el('div', 'empty', t('No mods on either side')));
  p.append(ac);

  // --- install from a path (folders cannot be uploaded) --------------------
  const inst = el('div', 'card');
  inst.innerHTML = '<h2>' + t('Install from a folder or file path') + '</h2>'
    + '<div class="tiny dim" style="margin-bottom:10px">' + t('If dragging does not work, paste a path: an <code>.acemod</code>; for cars, a folder or zip with <code>.kspkg</code> + <code>.json</code>; for tracks, a <code>.tar</code> or a track folder.') + '</div>';
  const rowi = el('div', 'row');
  const inp = el('input');
  inp.placeholder = t('C:\\path\\to\\mod.acemod, mod.zip, track.tar or a folder');
  inp.dataset.keep = '1';   // survives the page rebuilding under you
  const goPath = el('button', 'sm', t('Install'));
  rowi.append(inp, goPath);
  inst.append(rowi);
  goPath.onclick = async () => {
    const r = await finishIngest({ path: inp.value });
    ingestToast(r);
    contentPage();
  };
  p.append(inst);

  // --- AI lines ------------------------------------------------------------
  const sp = await api('splines');
  const sc = el('div', 'card');
  sc.innerHTML = `<h2>${esc(t('AI lines'))} &middot; `
    + `${esc(t('{n}/{total} tracks ready', { n: sp.ready_folders ?? 0, total: sp.folders ?? 0 }))}</h2>`
    + '<div class="tiny dim" style="margin-bottom:10px">' + t('The dedicated server comes without racing lines. This copies them from the game and from your imported tracks, so AI cars work on every track you host.') + '</div>'
    + `<div class="row wrap" style="margin-bottom:10px">`
    + `<span class="pill ${sp.server ? 'on' : 'off'}"><i class="dot"></i>`
    + `${esc(t('{n} on the server', { n: sp.server || 0 }))}</span>`
    + `<span class="pill"><i class="dot"></i>${esc(t('{n} in imports', { n: sp.imported || 0 }))}</span>`
    + `<span class="pill"><i class="dot"></i>${esc(t('{n} in the game files', { n: sp.archive || 0 }))}</span>`
    + `<span class="pill ${sp.missing ? 'warn' : 'on'}"><i class="dot"></i>`
    + `${esc(t('{n} not copied yet', { n: sp.missing || 0 }))}</span></div>`;
  const shipAll = el('button', 'sm',
    esc(sp.missing ? t('Copy {n} missing line(s) to the server', { n: sp.missing }) : t('Copy AI lines again')));
  shipAll.onclick = async () => {
    toast(t('Copying AI lines: the first time reads the game files…'));
    const r = await apiLong('splines/ship', { all: 1 });
    toast(r.ok
      ? t('Copied {n}, {there} already there', { n: r.copied_n || 0, there: r.skipped_n || 0 })
      : (r.error || (r.errors || []).join('; ') || t('Could not copy')), !r.ok);
    contentPage();
  };
  sc.append(shipAll);
  if ((sp.missing_imports || []).length) {
    sc.append(el('div', 'tiny dim',
      esc(t('Imported tracks still missing on the server: {what}', { what: sp.missing_imports.join(', ') }))));
  }
  p.append(sc);

  // --- tracks --------------------------------------------------------------
  const inst2 = await api('tracks/installed');
  const tc = el('div', 'card');
  tc.innerHTML = '<h2>' + t('Tracks on the server') + '</h2>'
    + '<div class="tiny dim" style="margin-bottom:10px">' + t('AI cars need both line files for each layout, loose on disk: the server cannot see them inside a .kspkg.') + '</div>';
  (inst2.tracks || []).forEach(tr => {
    tr.layouts.forEach(l => {
      tc.append(el('div', 'chk',
        `<span class="name">${esc(tr.track)} <span class="dim">/ ${esc(l.layout)}</span></span>`
        + `<span class="pill ${l.ai_ready ? 'on' : 'warn'}"><i class="dot"></i>`
        + `${esc(l.ai_ready ? t('AI ready') : (l.ideal_line ? t('no pit lane line') : t('no ideal line')))}</span>`));
    });
  });
  if (!(inst2.tracks || []).length) tc.append(el('div', 'empty', t('No tracks found')));
  p.append(tc);

}
