// Organizador do campeonato (autoridade): valida jogadas com rules.js, registra resultados e controla a tolerância de 30 s.
// Sem DOM e sem rede: recebe mensagens via msg()/hello() e envia via out(pid, msg). O relógio é o do organizador (referência única).
import * as R from './rules.js';
import * as TN from './tournament.js';
export const GRACE = 30000, BEAT = 10000;

export class Hub {
  constructor(o) { Object.assign(this, o); this.now = o.now || (() => Date.now()); this.last = {}; this.disc = {}; this.watch = {}; this.self = null; }
  up(p) { return p === this.self || (this.last[p] !== undefined && this.now() - this.last[p] < BEAT); }
  drop(p) { delete this.last[p]; }
  name(id) { const p = this.T.players.find((x) => x.id === id); return p ? p.name : '?'; }
  view() {
    const T = this.T;
    return { code: this.code, name: T.name, size: T.size, status: T.status, round: T.round, waiting: T.waiting, champ: T.champ, vice: T.vice, hist: T.hist, players: T.players,
      matches: T.matches.map(({ id, round, phase, a, b, w, how, sent }) => ({ id, round, phase, a, b, w, how, live: !!(sent && !w) })) };
  }
  push() { const v = this.view(); for (const p of this.T.players) this.out(p.id, { t: 'T', T: v }); this.save && this.save(this.T); }
  matchFor(m, p) {
    const sa = m.sa, sb = sa === 'j' ? 'd' : 'j';
    return { t: 'match', id: m.id, side: p === m.a ? sa : sb, names: { [sa]: this.name(m.a), [sb]: this.name(m.b) }, state: m.st };
  }
  active(p) { return this.T.matches.find((m) => !m.w && m.sent && (m.a === p || m.b === p)); }
  launch() { for (const m of this.T.matches) if (!m.w && !m.sent) { m.sent = true; for (const p of [m.a, m.b]) { this.unwatchAll(p); this.out(p, this.matchFor(m, p)); } } }
  unwatchAll(p) { for (const k in this.watch) this.watch[k] = this.watch[k].filter((x) => x !== p); }
  watchers(id) { return this.watch[id] || []; }
  wnames(m) { const sa = m.sa, sb = sa === 'j' ? 'd' : 'j'; return { [sa]: this.name(m.a), [sb]: this.name(m.b) }; }

  // token = identidade secreta do navegador; pid = id público do participante (não permite se passar por outro)
  hello(token, name, c) {
    const T = this.T, was = T.status; let pid = T.tk[token], r;
    if (!pid) pid = 'p' + Math.random().toString(36).slice(2, 8);
    if (token === this.selfToken) this.self = pid;
    r = TN.addPlayer(T, pid, name); if (!r.ok) return r;
    T.tk[token] = pid; this.last[pid] = this.now(); this.onBind && this.onBind(pid, c); // registra a conexão antes de enviar qualquer coisa
    if (was === 'reg' && T.players.length === T.size) TN.start(T); // vagas completas: sorteia e inicia sozinho
    this.out(pid, { t: 'welcome', pid }); this.push();
    if (T.status === 'play') { this.launch(); if (was === 'play') this.resync(pid); this.tick(); }
    return { ok: true, pid };
  }
  resync(p) { const m = this.active(p); if (m) this.out(p, this.matchFor(m, p)); }

  msg(p, d) {
    const T = this.T; if (!d || !T.players.some((x) => x.id === p)) return;
    this.last[p] = this.now();
    if (d.t === 'unwatch') { this.unwatchAll(p); return; }
    if (d.t === 'watch') { // espectador: só quem NÃO está jogando agora e só partidas em andamento
      const m = T.matches.find((x) => x.id === d.id && !x.w && x.sent);
      if (T.status !== 'play' || !m || m.a === p || m.b === p || this.active(p)) return;
      this.unwatchAll(p); (this.watch[m.id] = this.watch[m.id] || []).push(p);
      this.out(p, { t: 'wmatch', id: m.id, names: this.wnames(m), state: m.st }); return;
    }
    if (d.t === 'move') return this.move(p, d);
    if (d.t === 'resync') return this.resync(p);
    if (d.t === 'forfeit' || d.t === 'bye') {
      if (T.status === 'reg') { if (d.t === 'bye') { TN.removePlayer(T, p); delete this.last[p]; this.push(); } return; }
      const m = this.active(p); if (m && (d.t === 'bye' || d.id === m.id)) this.settle(m.id, m.a === p ? m.b : m.a, 'forfeit');
    }
  }
  suspended(m) { return !!(this.disc[m.id + ':' + m.a] || this.disc[m.id + ':' + m.b]); }
  move(p, d) {
    const m = this.T.matches.find((x) => x.id === d.id && !x.w && x.sent && (x.a === p || x.b === p)); if (!m) return;
    const side = p === m.a ? m.sa : (m.sa === 'j' ? 'd' : 'j'), resend = () => this.out(p, { t: 'mstate', id: m.id, state: m.st });
    if (this.suspended(m) || m.st.turn !== side) return resend();
    const r = R.applyMove(m.st, d.move); if (!r.ok) return resend();
    m.st = r.state; for (const q of [m.a, m.b]) this.out(q, { t: 'mstate', id: m.id, state: m.st });
    for (const w of this.watchers(m.id)) this.out(w, { t: 'wstate', id: m.id, state: m.st });
    if (m.st.winner) this.settle(m.id, m.st.winner === m.sa ? m.a : m.b, 'normal'); else this.save && this.save(this.T);
  }
  settle(id, w, how) {
    const T = this.T, m = T.matches.find((x) => x.id === id); if (!m || m.w) return false;
    const l = w === m.a ? m.b : m.a;
    if (!TN.finish(T, id, w, how)) return false;
    delete this.disc[id + ':' + m.a]; delete this.disc[id + ':' + m.b];
    for (const q of [m.a, m.b]) this.out(q, { t: 'result', id, w, l, how, last: T.status === 'done' });
    for (const x of this.watchers(id)) this.out(x, { t: 'wend', id, w, how });
    delete this.watch[id];
    this.push(); this.launch(); return true;
  }
  // chamar a cada ~1 s
  tick() {
    const T = this.T; let ch = false;
    if (T.status === 'reg') { for (const p of T.players.slice()) if (!this.up(p.id)) { TN.removePlayer(T, p.id); ch = true; } }
    else if (T.status === 'play') for (const m of T.matches.slice()) {
      if (m.w || !m.sent) continue;
      for (const p of [m.a, m.b]) {
        const k = m.id + ':' + p, o = p === m.a ? m.b : m.a;
        if (this.up(p)) {
          if (this.disc[k]) { delete this.disc[k]; this.out(o, { t: 'cdoff', id: m.id }); this.out(p, { t: 'cdoff', id: m.id }); for (const x of this.watchers(m.id)) this.out(x, { t: 'cdoff', id: m.id }); this.out(p, this.matchFor(m, p)); }
        } else {
          const d = this.disc[k] || (this.disc[k] = { until: this.now() + GRACE }), left = d.until - this.now();
          if (left <= 0) { this.settle(m.id, o, 'absent'); break; }
          this.out(o, { t: 'cd', id: m.id, who: this.name(p), left });
          for (const x of this.watchers(m.id)) this.out(x, { t: 'cd', id: m.id, who: this.name(p), left });
        }
      }
    }
    if (ch) this.push();
  }
}
