// Motor do campeonato (puro, sem DOM): inscrição, sorteio, rodadas, eliminação. Não altera as regras do jogo.
import { newState } from './rules.js';

const rnd = (n) => { // inteiro uniforme em [0,n) sem viés (crypto quando disponível)
  try { const a = new Uint32Array(1), lim = Math.floor(4294967296 / n) * n; let x; do { crypto.getRandomValues(a); x = a[0]; } while (x >= lim); return x % n; }
  catch (e) { return Math.floor(Math.random() * n); }
};
export const shuffle = (arr) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
export const sizeError = (n) => !Number.isInteger(n) ? 'Informe a quantidade de participantes.'
  : n < 4 ? 'Quantidade mínima: 4 participantes.'
  : n % 2 ? 'A quantidade de participantes precisa ser par para formar os confrontos.' : '';
export const phaseName = (n, r) => (n <= 2 ? 'Final' : n <= 4 ? 'Semifinal' : n <= 8 ? 'Quartas de final' : n <= 16 ? 'Oitavas de final' : 'Rodada ' + r);

export const create = (name, size) => ({ name: String(name || '').trim().slice(0, 30) || 'Campeonato', size, status: 'reg', players: [], matches: [],
  round: 0, waiting: [], waited: [], hist: [], champ: null, vice: null, seq: 0, tk: {} });

export function addPlayer(T, id, name) {
  const p = T.players.find((x) => x.id === id);
  if (p) return { ok: true, p, isNew: false };
  name = String(name || '').trim().slice(0, 20);
  if (!name) return { ok: false, err: 'Digite seu nome.' };
  if (T.status !== 'reg') return { ok: false, err: 'As inscrições já foram encerradas.' };
  if (T.players.length >= T.size) return { ok: false, err: 'Campeonato lotado.' };
  if (T.players.some((x) => x.name.toLowerCase() === name.toLowerCase())) return { ok: false, err: 'Já existe um participante com esse nome.' };
  const np = { id, name, out: false }; T.players.push(np);
  return { ok: true, p: np, isNew: true };
}
export const removePlayer = (T, id) => { if (T.status === 'reg') T.players = T.players.filter((p) => p.id !== id); };

function startRound(T, pool) {
  T.round++; const n = pool.length; pool = shuffle(pool); let wait = null;
  if (n % 2) { // quantidade ímpar: um aguarda (prioriza quem ainda não aguardou); ninguém é eliminado por sorteio
    const pref = pool.filter((id) => !T.waited.includes(id)), c = pref.length ? pref : pool;
    wait = c[rnd(c.length)]; pool = pool.filter((id) => id !== wait); T.waited.push(wait);
  }
  T.waiting = wait ? [wait] : [];
  const phase = phaseName(n, T.round);
  for (let i = 0; i < pool.length; i += 2)
    T.matches.push({ id: 'm' + (++T.seq), round: T.round, phase, a: pool[i], b: pool[i + 1], sa: rnd(2) ? 'j' : 'd', w: null, how: null, st: newState() });
}
// Começa quando TODAS as vagas estão preenchidas. 1ª rodada: todos jogam (sem BYE).
export function start(T) {
  if (T.status !== 'reg' || T.players.length !== T.size) return false;
  T.status = 'play'; startRound(T, T.players.map((p) => p.id)); return true;
}
// Registra o resultado (idempotente: só o primeiro resultado de cada confronto vale).
export function finish(T, id, w, how) {
  const m = T.matches.find((x) => x.id === id);
  if (T.status !== 'play' || !m || m.w || (w !== m.a && w !== m.b)) return false;
  const l = w === m.a ? m.b : m.a;
  m.w = w; m.how = how; T.players.find((p) => p.id === l).out = true;
  T.hist.push({ round: m.round, phase: m.phase, a: m.a, b: m.b, w, how });
  const cur = T.matches.filter((x) => x.round === T.round);
  if (cur.every((x) => x.w)) {
    const pool = [...T.waiting, ...cur.map((x) => x.w)];
    if (pool.length === 1) { T.status = 'done'; T.champ = pool[0]; T.vice = l; T.waiting = []; }
    else startRound(T, pool);
  }
  return true;
}
