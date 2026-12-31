// Modo CAMPEONATO: interface + rede (PeerJS). O organizador é o hub (hub.js); os demais se conectam a ele.
// Reaproveita a partida existente (startGame do game.js): este módulo só gerencia inscrições, chave e resultados.
import { Hub } from './hub.js';
import * as TN from './tournament.js';
import { PEER_OPTS } from './ice.js';

const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PFX = 'jogodaonca-camp-', SAVE_H = 'onca-camp-hub', SAVE_C = 'onca-camp-cli', LAST = 'onca-camp-last';
const ls = {
  get(k) { try { return JSON.parse(localStorage.getItem(k)); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
  del(k) { try { localStorage.removeItem(k); } catch (e) {} },
};
const tok = (() => { let t = ls.get('onca-token'); if (!t) { t = Math.random().toString(36).slice(2) + Date.now().toString(36); ls.set('onca-token', t); } return t; })();

let K = {}, peer = null, hub = null, conns = {}, cc = null, role = null, view = null, code = '', myName = '', myPid = null;
let closed = true, joined = false, tries = 0, pingT = null, monT = null, resOpen = false, pending = null, hubAttempts = 0;

const MSG = {
  win: { normal: ['🏆 Vitória!', 'Você está classificado para a próxima fase!'], forfeit: ['Participante desistiu!', 'Vitória por desistência. Você está classificado para a próxima fase!'],
    absent: ['Tempo limite de conexão esgotado!', 'Vitória por ausência. Você está classificado para a próxima fase!'] },
  lose: { normal: ['Derrota', 'Você foi eliminado do campeonato.'], forfeit: ['Você desistiu da partida', 'Você foi eliminado do campeonato.'],
    absent: ['Tempo limite de conexão esgotado!', 'Derrota por ausência. Você foi eliminado do campeonato.'] },
};
const HOW = { normal: '', forfeit: ' (desistência)', absent: ' (ausência / tempo limite)' };

/* ---------- rede ---------- */
const out = (pid, msg) => {
  if (hub && pid === hub.self) { setTimeout(() => cmsg(msg), 0); return; }
  const c = conns[pid]; try { c && c.open && c.send(msg); } catch (e) {}
};
function csend(d) { if (role === 'hub') { if (myPid) setTimeout(() => hub && hub.msg(myPid, d), 0); } else try { cc && cc.open && cc.send(d); } catch (e) {} }

function hubStart(saved) {
  peer = new Peer(PFX + code.toLowerCase(), PEER_OPTS);
  peer.on('open', () => {
    hubAttempts = 0;
    const T = saved || TN.create($('cp-name').value, Number($('cp-n').value));
    hub = new Hub({ T, code, selfToken: tok, out,
      onBind: (pid, c) => { if (!c) return; const old = conns[pid]; conns[pid] = c; c._pid = pid; if (old && old !== c) try { old.close(); } catch (e) {} }, save: (t) => ls.set(SAVE_H, { code, T: t, nick: myName }) });
    if (saved) T.players.forEach((p) => { hub.last[p.id] = Date.now(); });
    clearInterval(monT); monT = setInterval(() => hub && hub.tick(), 1000);
    hub.hello(tok, myName);
    showView('main');
  });
  peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) {} });
  peer.on('error', (e) => {
    if (e.type === 'unavailable-id') {
      try { peer.destroy(); } catch (x) {}
      if (!saved && hubAttempts++ < 6) { code = 'CAMP-' + (1000 + Math.floor(Math.random() * 9000)); hubStart(null); }
      else if (saved && hubAttempts++ < 10) setTimeout(() => !closed && hubStart(saved), 2500);
      else $('cp-err').textContent = 'Não foi possível abrir o campeonato. Tente de novo.';
    } else if (e.type !== 'peer-unavailable') $('cp-err').textContent = 'Erro de conexão: ' + e.type;
  });
  peer.on('connection', (c) => {
    c.on('data', (d) => {
      if (!hub || !d || typeof d !== 'object') return;
      if (d.t === 'hello') {
        const token = String(d.id || '').slice(0, 60); if (!token) return;
        const r = hub.hello(token, d.name, c);
        if (!r.ok) { try { c.send({ t: 'err', msg: r.err }); } catch (e) {} return; }
      } else if (c._pid && conns[c._pid] === c) hub.msg(c._pid, d);
    });
    c.on('close', () => { if (c._pid && conns[c._pid] === c) { delete conns[c._pid]; hub && hub.drop(c._pid); } });
    c.on('error', () => {});
  });
}

function join(c, name, resumed) {
  code = c; myName = name; role = 'client'; closed = false; joined = false; tries = 0;
  peer = new Peer(undefined, PEER_OPTS);
  peer.on('open', dial);
  peer.on('disconnected', () => { try { peer.reconnect(); } catch (e) {} });
  peer.on('error', (e) => {
    if (closed) return;
    if (e.type === 'peer-unavailable') { if (joined || resumed || ++tries < 2) retry(); else fail('Campeonato não encontrado. Confira o código.'); }
    else $('cp-jerr').textContent = 'Erro de conexão: ' + e.type;
  });
  clearInterval(pingT); pingT = setInterval(() => { try { cc && cc.open && cc.send({ t: 'ping' }); } catch (e) {} }, 3000);
  if (!resumed) setTimeout(() => { if (!closed && !joined) fail('Tempo esgotado ao conectar. Tente de novo.'); }, 20000);
}
function dial() {
  if (closed || !peer || peer.destroyed) return;
  const c = peer.connect(PFX + code.toLowerCase(), { reliable: true }); cc = c;
  c.on('open', () => c.send({ t: 'hello', id: tok, name: myName }));
  c.on('data', cmsg);
  c.on('close', () => { if (cc !== c) return; cc = null; if (!closed) { if (joined) conn(false); retry(); } });
  c.on('error', () => {});
}
const retry = () => setTimeout(() => { if (!closed && (!cc || !cc.open)) dial(); }, 3000);
function fail(m) { $('cp-jerr').textContent = m; leave(false); showView('join'); }
function conn(ok) { const g = K.getG && K.getG(); if (g && g.mode === 'camp') K.setBanner(ok ? '' : 'Reconectando ao campeonato…'); }

function leave(notify) {
  if (notify) csend({ t: 'bye' });
  closed = true; const p = peer;
  setTimeout(() => { try { p && p.destroy(); } catch (e) {} }, 300);
  clearInterval(monT); clearInterval(pingT);
  peer = hub = cc = null; conns = {}; role = null; view = null; joined = false; myPid = null; pending = null;
  ls.del(SAVE_H); ls.del(SAVE_C);
}

/* ---------- mensagens recebidas ---------- */
function cmsg(d) {
  if (!d || typeof d !== 'object') return;
  switch (d.t) {
    case 'welcome': joined = true; myPid = d.pid; conn(true); if (role === 'client') ls.set(SAVE_C, { code, name: myName }); if (role === 'client') showView('main'); break;
    case 'T':
      view = d.T;
      if (view.status === 'done') { ls.set(LAST, view); ls.del(SAVE_H); ls.del(SAVE_C); }
      render(); break;
    case 'match': startMatch(d); break;
    case 'mstate': { const g = K.getG(); if (g && g.mode === 'camp' && g.matchId === d.id) K.setState(d.state); break; }
    case 'cd': K.setBanner(`⏳ ${d.who} está desconectado. Tempo para reconectar: ${Math.ceil(d.left / 1000)}s`); break;
    case 'cdoff': K.setBanner(''); break;
    case 'result': showResult(d); break;
    case 'wmatch': startWatch(d); break;
    case 'wstate': { const g = K.getG(); if (g && g.watch && g.matchId === d.id) K.setState(d.state); break; }
    case 'wend': showWatchEnd(d); break;
    case 'err': if (!joined) fail(d.msg); break;
  }
}
function startMatch(d) {
  if (resOpen) { pending = d; return; }
  const g = K.getG();
  if (g && g.mode === 'camp' && g.matchId === d.id) { K.setBanner(''); K.setState(d.state); return; }
  $('camp').classList.add('hidden'); K.setBanner('');
  K.startGame({ mode: 'camp', matchId: d.id, mySide: d.side, names: d.names, state: d.state, code: '' });
}
function startWatch(d) {
  if (resOpen) return;
  $('camp').classList.add('hidden'); K.setBanner('');
  K.startGame({ mode: 'camp', watch: true, matchId: d.id, mySide: null, names: d.names, state: d.state, code: '' });
}
function showWatchEnd(d) {
  const g = K.getG(); if (!g || !g.watch || g.matchId !== d.id) return;
  const p = view && view.players.find((x) => x.id === d.w);
  K.setBanner(''); resOpen = true; $('cr-t').textContent = 'Partida encerrada';
  $('cr-s').textContent = `${p ? p.name : '?'} venceu${HOW[d.how] || ''}.`;
  setTimeout(() => $('m-camp-res').classList.remove('hidden'), d.how === 'normal' ? 1600 : 0);
}
function showResult(d) {
  const won = d.w === myPid, how = d.how || 'normal'; let [t, s] = (won ? MSG.win : MSG.lose)[how];
  if (d.last) s = won ? (how === 'normal' ? 'Você é o campeão do campeonato!' : s.replace('Você está classificado para a próxima fase!', 'Você é o campeão do campeonato!')) : (how === 'absent' ? s : 'Você é o vice-campeão!');
  K.setBanner(''); resOpen = true; $('cr-t').textContent = t; $('cr-s').textContent = s;
  setTimeout(() => $('m-camp-res').classList.remove('hidden'), how === 'normal' ? 1600 : 0);
}
function goCamp() { K.toMenu(); $('menu').classList.add('hidden'); $('camp').classList.remove('hidden'); showView('main'); render(); }

/* ---------- interface ---------- */
function showView(v) { for (const id of ['home', 'create', 'join', 'main']) $('cp-' + id).classList.toggle('hidden', id !== v); }
function checkSize() {
  const raw = $('cp-n').value.trim(), m = /^\d+$/.test(raw) ? TN.sizeError(Number(raw)) : 'Informe a quantidade de participantes.';
  $('cp-err').textContent = m; $('cp-go').disabled = !!m; return !m;
}
function render() {
  if (!view) return;
  const v = view, nm = (id) => { const p = v.players.find((x) => x.id === id); return p ? esc(p.name) : '?'; }, n = v.players.length;
  $('cp-head').innerHTML = `<h3>${esc(v.name)}</h3><div class="code" id="cp-code">${esc(v.code)}</div><button class="btn small" id="cp-copy">COPIAR CÓDIGO</button>`;
  $('cp-copy').onclick = async (e) => { try { await navigator.clipboard.writeText(v.code); } catch (x) {} e.target.textContent = 'Copiado!'; };
  $('cp-stat').innerHTML = v.status === 'reg' ? `Inscritos: <b>${n}/${v.size}</b> · Vagas disponíveis: <b>${v.size - n}</b><br><small>O sorteio e a 1ª rodada começam sozinhos quando as vagas forem preenchidas.</small>`
    : v.status === 'play' ? `Em andamento · ${esc((v.matches.filter((m) => m.round === v.round)[0] || {}).phase || '')}` : 'Campeonato encerrado';
  $('cp-end').innerHTML = v.status === 'done' ? `<div class="champ">🏆 Campeão<br><b>${nm(v.champ)}</b><br><small>🥈 Vice-campeão: ${nm(v.vice)}</small></div>` : '';
  const mine = v.matches.find((m) => !m.w && (m.a === myPid || m.b === myPid));
  $('cp-act').innerHTML = mine && v.status === 'play' ? '<button class="btn gold" id="cp-go-match">IR PARA A MINHA PARTIDA</button>' : '';
  if (mine && $('cp-go-match')) $('cp-go-match').onclick = () => csend({ t: 'resync' });
  $('cp-pl').innerHTML = v.players.map((p) => `<span class="chip${p.out ? ' out' : ''}${p.id === myPid ? ' me' : ''}">${esc(p.name)}${p.out ? ' ✖' : ''}</span>`).join('') || '—';
  let h = '';
  for (let r = 1; r <= v.round; r++) {
    const ms = v.matches.filter((m) => m.round === r); if (!ms.length) continue;
    h += `<h4>${esc(ms[0].phase)}</h4>` + ms.map((m) => {
      const f = (id) => (m.w ? (m.w === id ? `<b class="win">✔ ${nm(id)}</b>` : `<s>${nm(id)}</s>`) : nm(id));
      return `<div class="mt">${f(m.a)} <i>×</i> ${f(m.b)}<small>${m.w ? HOW[m.how] : ' · em andamento'}</small>${m.live && !mine ? `<button class="mini" data-w="${m.id}">👁 ASSISTIR</button>` : ''}</div>`;
    }).join('');
    if (r === v.round && v.waiting.length && v.status === 'play') h += `<div class="mt wait">Aguardando: ${v.waiting.map(nm).join(', ')}</div>`;
  }
  const brEl = $('cp-br');
  $('cp-br').innerHTML = h || '<small>A chave aparece quando o campeonato começa.</small>';
  brEl.querySelectorAll('[data-w]').forEach((b) => (b.onclick = () => csend({ t: 'watch', id: b.dataset.w })));
  $('cp-hist').innerHTML = v.hist.length ? v.hist.map((x) => `<div class="mt">${esc(x.phase)}: <b>${nm(x.w)}</b> venceu ${nm(x.w === x.a ? x.b : x.a)}<small>${x.how === 'normal' ? ' · vitória normal' : x.how === 'forfeit' ? ' · vitória por desistência' : ' · vitória por ausência / tempo limite'}</small></div>`).join('') : '<small>Nenhum confronto disputado ainda.</small>';
  $('cp-exit').classList.toggle('hidden', v.status === 'done'); $('cp-newc').classList.toggle('hidden', v.status !== 'done');
}

function build() {
  const sec = document.createElement('section'); sec.id = 'camp'; sec.className = 'screen hidden';
  sec.innerHTML = `<div class="camp-in"><div class="camp-top"><h2>🏆 CAMPEONATO</h2><button class="btn ghost small" id="cp-back">VOLTAR AO MENU</button></div>
<div id="cp-home" class="cp-v"><div class="buttons"><button class="btn big" id="cp-new">CRIAR CAMPEONATO</button><button class="btn" id="cp-joinb">ENTRAR EM CAMPEONATO</button><button class="btn ghost hidden" id="cp-last">VER ÚLTIMO CAMPEONATO</button></div></div>
<div id="cp-create" class="cp-v hidden"><label>Nome do campeonato (opcional)<input id="cp-name" maxlength="30"></label>
<label>Quantidade de participantes (par, mínimo 4)<input id="cp-n" type="number" inputmode="numeric" min="4" step="2" value="8"></label>
<label>Seu apelido<input id="cp-nick" maxlength="20" placeholder="Seu nome"></label><p class="status" id="cp-err"></p>
<button class="btn" id="cp-go">CRIAR CAMPEONATO</button><button class="btn ghost" data-cp="home">CANCELAR</button></div>
<div id="cp-join" class="cp-v hidden"><label>Seu apelido<input id="cp-jnick" maxlength="20" placeholder="Seu nome"></label>
<label>Código do campeonato<input id="cp-code" maxlength="9" placeholder="CAMP-4821" autocapitalize="characters" autocomplete="off"></label><p class="status" id="cp-jerr"></p>
<button class="btn" id="cp-jgo">ENTRAR</button><button class="btn ghost" data-cp="home">CANCELAR</button></div>
<div id="cp-main" class="cp-v hidden"><div id="cp-head"></div><div id="cp-end"></div><p id="cp-stat" class="hint"></p><div id="cp-act"></div>
<h3>Participantes</h3><div id="cp-pl"></div><h3>Chave eliminatória</h3><div id="cp-br"></div><h3>Histórico de confrontos</h3><div id="cp-hist"></div>
<div class="cp-foot"><button class="btn ghost danger small" id="cp-exit">SAIR DO CAMPEONATO</button><button class="btn small hidden" id="cp-newc">NOVO CAMPEONATO</button></div></div></div>`;
  document.body.appendChild(sec);
  const md = document.createElement('div'); md.className = 'modal hidden'; md.id = 'm-camp-res';
  md.innerHTML = '<div class="box"><h2 id="cr-t"></h2><p id="cr-s"></p><button class="btn" id="cr-ok">CONTINUAR</button></div>'; document.body.appendChild(md);
}
function bind() {
  const nick = () => localStorage.getItem('onca-name') ? JSON.parse(localStorage.getItem('onca-name')) : '';
  $('btn-camp').onclick = () => { $('menu').classList.add('hidden'); $('camp').classList.remove('hidden'); $('cp-last').classList.toggle('hidden', !ls.get(LAST)); showView(view ? 'main' : 'home'); render(); };
  $('cp-back').onclick = () => { $('camp').classList.add('hidden'); $('menu').classList.remove('hidden'); };
  document.querySelectorAll('[data-cp]').forEach((b) => (b.onclick = () => showView(b.dataset.cp)));
  $('cp-new').onclick = () => { $('cp-nick').value = nick(); checkSize(); showView('create'); };
  $('cp-joinb').onclick = () => { $('cp-jnick').value = nick(); $('cp-jerr').textContent = ''; showView('join'); };
  $('cp-n').oninput = checkSize;
  $('cp-go').onclick = () => {
    if (!checkSize()) return; const n = $('cp-nick').value.trim(); if (!n) { $('cp-err').textContent = 'Digite seu apelido.'; return; }
    if (typeof Peer === 'undefined') { $('cp-err').textContent = 'Biblioteca de conexão não carregou. Recarregue a página.'; return; }
    leave(false); myName = n; code = 'CAMP-' + (1000 + Math.floor(Math.random() * 9000)); role = 'hub'; closed = false; hubAttempts = 0;
    $('cp-err').textContent = 'Criando campeonato…'; hubStart(null);
  };
  $('cp-jgo').onclick = () => {
    const n = $('cp-jnick').value.trim(); let c = $('cp-code').value.trim().toUpperCase().replace(/\s+/g, ''); if (/^\d{4}$/.test(c)) c = 'CAMP-' + c;
    if (!n) { $('cp-jerr').textContent = 'Digite seu apelido.'; return; }
    if (!/^CAMP-\d{4}$/.test(c)) { $('cp-jerr').textContent = 'Código inválido. Exemplo: CAMP-4821'; return; }
    if (typeof Peer === 'undefined') { $('cp-jerr').textContent = 'Biblioteca de conexão não carregou. Recarregue a página.'; return; }
    leave(false); $('cp-jerr').textContent = 'Conectando…'; join(c, n, false);
  };
  $('cp-last').onclick = () => { view = ls.get(LAST); showView('main'); render(); };
  $('cp-exit').onclick = () => { if (confirm('Sair do campeonato? Se você estiver em uma partida, perderá por desistência.')) { leave(true); showView('home'); } };
  $('cp-newc').onclick = () => { leave(false); showView('home'); };
  $('cr-ok').onclick = () => { resOpen = false; $('m-camp-res').classList.add('hidden'); if (pending) { const p = pending; pending = null; startMatch(p); } else goCamp(); };
}

export const Camp = {
  init(h) {
    K = h; build(); bind();
    if (typeof Peer === 'undefined') return;
    const sh = ls.get(SAVE_H), sc = ls.get(SAVE_C);
    if (sh && sh.T && sh.T.status !== 'done') { code = sh.code; myName = sh.nick; role = 'hub'; closed = false; hubAttempts = 0; $('menu').classList.add('hidden'); $('camp').classList.remove('hidden'); hubStart(sh.T); }
    else if (sc) { $('menu').classList.add('hidden'); $('camp').classList.remove('hidden'); showView('main'); join(sc.code, sc.name, true); }
  },
  sendMove: (id, move) => csend({ t: 'move', id, move }),
  forfeit: (id) => csend({ t: 'forfeit', id }),
  unwatch: () => csend({ t: 'unwatch' }),
  back: () => goCamp(),
};
