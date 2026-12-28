/* ACECM UI - backend. One of the ordered classic scripts listed in
   index.html; they share one global scope (see 01-core.js). */
/* -------------------------------------------------------------- backend -- */
async function backendPage() {
  const b = await api('backend');
  const p = $('#page');
  p.innerHTML = '';

  const c = el('div', 'card');
  c.innerHTML = '<h2>' + t('Status') + '</h2>'
    + '<div class="tiny dim" style="margin-bottom:12px">'
    + t('The game joins servers through a lobby, so ACECM runs one on this PC. <b>Proxy</b> passes everything on to Kunos and adds your servers: your account and the public list stay. <b>Offline</b> replaces the Kunos lobby completely.')
    + '</div>';
  const row = el('div', 'row wrap');
  const proxy = el('button', b.listening ? '' : 'primary', t('Start proxy'));
  proxy.onclick = async () => { const r = await api('backend/start', { mode: 'proxy' }); if (r.ok) toast(t('Proxy running on port {port}', { port: b.port })); backendPage(); };
  const alone = el('button', null, t('Start offline'));
  alone.onclick = async () => { const r = await api('backend/start', { mode: 'standalone' }); if (r.ok) toast(t('Offline lobby running')); backendPage(); };
  const stop = el('button', 'danger', t('Stop'));
  stop.onclick = async () => { await api('backend/stop', {}); toast(t('Lobby proxy stopped')); backendPage(); };
  row.append(proxy, alone, stop);
  c.append(row);
  c.append(el('div', 'row wrap', `<span class="pill ${b.listening ? 'on' : 'off'}">`
    + `<i class="dot"></i>${esc(b.listening ? t('running on port {port}', { port: b.port }) : t('stopped (port {port})', { port: b.port }))}</span>`
    + `<span class="pill ${b.have_cert ? 'on' : 'warn'}" title="TLS · backend/gencert.sh"><i class="dot"></i>`
    + `${esc(b.have_cert ? t('certificate ready') : t('no certificate: run backend/gencert.sh'))}</span>`
    + `<span class="pill ${b.client_patched ? 'on' : 'off'}" title="rdata"><i class="dot"></i>`
    + `${esc(b.client_patched ? t('game points to this PC') : t('game still points to Kunos'))}</span>`
    + `<span class="pill ${b.inspector_patched ? 'on' : 'off'}" title="Gameface inspector"><i class="dot"></i>`
    + `${esc(b.inspector_patched ? t('menu control ready (port {port})', { port: b.inspector_port || 9444 })
                             : t('menu control off: Drive cannot start'))}</span>`));

  const seen = (b.game_backend || {}).url;
  if (seen) {
    const local = /localhost|127\.0\.0\.1/.test(seen);
    c.append(el('div', local ? 'tiny dim' : 'warn',
      local
        ? t('According to the game log, it talks to <code>{url}</code>', { url: esc(seen) })
        : t('According to the game log, it still talks to <code>{url}</code>. Close the game and open it from ACECM so the address is rewritten.', { url: esc(seen) })));
  }

  const cu = b.client_url || {};
  const red = el('div');
  red.style.marginTop = '12px';
  red.innerHTML = '<div class="tiny dim" style="margin-bottom:8px">'
    + t('<b>Needed on a new install:</b> point the game at this PC and turn on menu control. Opening the game from ACECM does both if it is closed, and starts Steam if needed.')
    + ' ' + t('Address: <code>{url}</code>', { url: esc(b.launch_backend || cu.intended || '') })
    + (cu.slot ? ` &middot; <span title="slot">${esc(cu.slot)}</span>` : '')
    + '</div>';
  const rrow = el('div', 'row wrap');
  const ap = el('button', b.client_patched ? '' : 'primary', t('Point the game here'));
  ap.onclick = async () => {
    const r = await api('backend/redirect', { action: 'apply' });
    toast(r.ok ? (r.already ? t('It already points here') : t('The game now points here'))
               : (r.error || t('Could not change the game')), !r.ok);
    backendPage();
  };
  const rs = el('button', null, t('Restore the Kunos address'));
  rs.onclick = async () => {
    if (!await ask(t('Put the official lobby address back in the game?'), t('Restore'))) return;
    const r = await api('backend/redirect', { action: 'restore' });
    toast(r.ok ? (r.already ? t('It already uses Kunos') : t('Official address restored'))
               : (r.error || t('Could not restore it')), !r.ok);
    backendPage();
  };
  rrow.append(ap, rs);
  red.append(rrow);
  c.append(red);
  p.append(c);

  const l = el('div', 'card');
  l.innerHTML = '<h2>' + t('Proxy log') + '</h2>';
  const pre = el('pre', 'log', esc(t('(nothing yet)')));
  l.append(pre);
  p.append(l);
  const r = await api('backend/log?mode=proxy');
  pre.textContent = (r.lines || []).join('\n') || t('(nothing yet)');
  pre.scrollTop = pre.scrollHeight;
}
