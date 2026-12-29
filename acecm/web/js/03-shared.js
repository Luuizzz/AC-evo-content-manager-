/* ACECM UI - shared. One of the ordered classic scripts listed in
   index.html; they share one global scope (see 01-core.js). */
/* ------------------------------------------------------------- shared -- */
/* PRACTICE / SCATTERED_CLOUDS -> Practice / Scattered clouds: the game's
   enum names, read as words. Anything already mixed-case is left alone. */
function enumLabel(s) {
  s = String(s);
  if (s !== s.toUpperCase()) return t(s.replace(/_/g, ' '));
  const w = s.replace(/_/g, ' ').toLowerCase();
  return t(w.charAt(0).toUpperCase() + w.slice(1));
}

/* ---- what the app says in English, in the user's language ----------------
   The program reports its steps and faults as English sentences. The known
   ones are in the dictionary; those with a name or a number in the middle are
   listed here. Null: not known. */
const SAID = [
  'launching {mode} at {track}', 'setting {car}', 'starting {name}', 'opening Multiplayer for {name}',
  'waiting for the public list… {n} so far', 'got {n} public servers', 'got {n} public servers in {s} s',
  'got {n} servers — closing the game', 'captured {n} public servers — game closed, Drive is ready', 'captured {n} public servers — Drive is ready',
  'the dedicated server process started but never opened TCP {port} — {more}',
  'ACECM thinks that server is running, but nothing is listening on 127.0.0.1:{port} — Stop it and Start & Join again',
  'Kunos\'s lobby shut your server down: port {port} (UDP and TCP) is not reachable from the internet. {more}',
  'the map could not be put into the game\'s list of maps: {why}', 'the map \'{name}\' is not installed any more. Pick another one',
  '{why}. You are still in your session', '{why}. OptiScaler is in the game folder: turn on "I use OptiScaler" in Settings and try again', 'Steam launch failed: {why}', '{why}. Press Drive again: it then starts the longer way',
  'the game is up and your session is set — press Start in the menu to go (ACECM could not: {why})',
  'this server does not allow {car} - pick a car it permits and try again', 'the server refused: {why}', 'free roam did not start: {why}',
  '{name} is not in the game (yet) - is it still being built, or was it removed?',
  'the in-game list never selected that server ({why})', 'Multiplayer never opened - the game stopped responding to ACECM (last {why})',
  'Single Player never stayed open — the game kept returning to the home menu (last {why})',
  'Start was pressed once but the session never loaded (still {why})', 'Start failed: {why}',
  'could not open Single Player: {why}', 'could not set car: {why}', 'could not set conditions: {why}',
  'the game does not have {track} in its list (it chose {other} instead), so Start was not pressed. Close the game once, then press Drive again.',
  'the game lost the track ({track}, now {other}), so Start was not pressed. Press Drive again.',
  'the menu never became ready — open the game and press {what} once',
  'the game launched but its menu inspector never came up on :{port}. {more}',
  'port {port} is held by {name} - close it (or change backend_port in Settings) and try again',
  '{track} has no {mode} session in its declaration - convert and install it again',
  '"{track}" ({layout}) is not in the game\'s track list - install the track again from Convert',
  'Found in that folder: {names} - pick one in Settings', '{n} profiles share port {port}: {names}',
  'Port {port} is already in use, and “{name}” wants it', '{n} car mod(s) are not installed cleanly',
].map(key => {
  const names = [];
  const rx = key.replace(/[.*+?^$()|[\]\\]/g, '\\$&').replace(/\{(\w+)\}/g, (m, k) => { names.push(k); return '(.+?)'; });
  return { key, names, rx: new RegExp('^' + rx + '$', 's') };
});
function said(text) {
  const s = String(text || '').trim();
  if (!s || langNow() !== 'es') return s;
  if (ES[s] !== undefined) return t(s);
  for (const x of SAID) {
    const m = x.rx.exec(s);
    if (!m) continue;
    const vars = {};
    x.names.forEach((k, i) => { vars[k] = k === 'mode' ? enumLabel(m[i + 1]) : k === 'why' ? said(m[i + 1]) || t('no more detail')
      : k === 'car' ? m[i + 1].replace(/^(ks|preset)_/, '').replace(/_/g, ' ') : m[i + 1]; });
    return t(x.key, vars);
  }
  return null;
}

/* ---- what needs attention ----------------------------------------------
   A strip under the header with what is wrong, and nothing when nothing is.
   What only matters to who hosts is said where one hosts. */
const ATTN_HOST = 'Dedicated server executable not found';
let _attnKey = '', _attn = [];
function paintAttention() {
  const host = $('#attention');
  if (!host) return;
  const att = _attn.filter(a => a.what !== ATTN_HOST || _wanted === 'servers');
  const key = JSON.stringify([att.map(a => [a.level, a.what, a.do]), langNow()]);
  if (key === _attnKey) return;          // nothing changed - leave the DOM be
  _attnKey = key;
  host.innerHTML = '';
  att.forEach(a => {
    const box = el('div', a.level === 'bad' ? 'err' : 'warn');
    box.append(el('div', 'grow', '<b>' + esc(said(a.what) || a.what) + '</b> ' + esc(said(a.do) || a.do)));
    if (/ in Settings\b/.test(a.do)) {
      const b = el('button', 'sm', esc(t('Open Settings')));
      b.onclick = () => go('settings');
      box.append(b);
    }
    host.append(box);
  });
}
async function refreshAttention() {
  paintAttention();
  const ov = await api('overview', null, { quiet: true });
  // ⚠ PROBLEMS only: a standing tip here would teach people to ignore it.
  if (ov && ov.attention) _attn = ov.attention.filter(a => a.level !== 'info');
  paintAttention();
}
