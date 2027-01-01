/* Cyberpunk TCG simulator: rules engine + AI. Runs in a Web Worker and in Node. DB (card table) is defined in cards.js */
'use strict';
const norm = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
// card: {n:name,s:short,t:'U|G|P|L',c:color,k:cost|null,r:ram,p:power,g:{TAG:1},sell}
const C = DB.map((x, i) => {
  const g = {}; x[6].forEach(t => g[t.toUpperCase()] = 1);
  return { i, n: x[0], t: x[1], c: x[2], k: x[3], r: x[4], p: x[5] || 0, g, sell: x[7], s: x[0].split(':')[0] };
});
const IX = {}; C.forEach(c => IX[norm(c.n)] = c.i);
const id = n => { const k = norm(n); if (IX[k] === undefined) throw Error('Neznámá karta ' + n); return IX[k]; };
const def = (n, o) => Object.assign(C[id(n)], o);
const sd = g => (g / 100) | 0, vl = g => g % 100;
const DICE = [4, 6, 8, 10, 12, 20];

/* ---------- state ---------- */
class Un { constructor(d, uid) { this.d = d; this.u = uid; this.sp = false; this.lag = false; this.g = []; this.pm = 0; this.na = 0; this.nr = 0; this.ma = 0; this.f = 0; this.up = true; this.L = C[d].t === 'L'; this.tc = 0; this.on = 0; } }
// flag bits (cleared at end of turn)
const F_BLK = 1, F_ADR = 2, F_IMM = 4, F_SYN = 8, F_PSY = 16, F_ACT = 32, F_REB = 64, F_JOH = 128, F_RDY = 256, F_WON = 512, F_RIT = 1024;
const cu = o => { const n = Object.create(Un.prototype); n.d = o.d; n.u = o.u; n.sp = o.sp; n.lag = o.lag; n.g = o.g.length ? o.g.slice() : []; n.pm = o.pm; n.na = o.na; n.nr = o.nr; n.ma = o.ma; n.f = o.f; n.up = o.up; n.L = o.L; n.tc = o.tc; n.on = o.on; return n; };
const newP = () => ({ deck: [], hand: [], trash: [], legs: [], field: [], ed: 0, es: 0, fix: DICE.slice(), gig: [], tf: 0, altD: 0, solo: 0, saf: 0, app: 0, west: [], fang: [], prof: null });
// tf bits: per-turn player flags
const T_SOLD = 1, T_CALL = 2, T_PROG = 4, T_BLUE = 8, T_YOR = 16, T_DRAG = 32, T_VIK = 64, T_QUEEN = 128;
const cp = p => ({ deck: p.deck.slice(), hand: p.hand.slice(), trash: p.trash.slice(), legs: p.legs.map(cu), field: p.field.map(cu), ed: p.ed, es: p.es, fix: p.fix.slice(), gig: p.gig.slice(), tf: p.tf, altD: p.altD, solo: p.solo, saf: p.saf, app: p.app, west: p.west, fang: p.fang, prof: p.prof });
const clone = S => ({ p: [cp(S.p[0]), cp(S.p[1])], t: S.t, n: S.n, w: S.w, why: S.why, ot: S.ot, es: S.es, uid: S.uid, rng: S.rng, log: null, sim: true, br: null, att: S.att ? { a: S.att.a, p: S.att.p, t: S.att.t, end: S.att.end } : null, st: null, done: S.done, prev: S.prev, sk: S.sk });
function mul(a) { return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const shuf = (a, r) => { for (let i = a.length - 1; i > 0; i--) { const j = r() * (i + 1) | 0, x = a[i]; a[i] = a[j]; a[j] = x; } return a; };
// hide information the player "me" cannot know
const kn = (S, p, d) => { if (S.kn) S.kn[p].push(d); }; // a card everybody saw go to the hand
function determinize(S, me) {
  if (S.bl && S.bl[me]) return readHand(S, me); // the network's level guesses the hand (net.js)
  const N = clone(S), r = SR; N.rng = SR; const a = N.p[me], b = N.p[1 - me];
  shuf(a.deck, r); const h = b.hand.length, all = shuf(b.hand.concat(b.deck), r); b.hand = all.slice(0, h); b.deck = all.slice(h);
  for (const q of [a, b]) { const ix = []; q.legs.forEach((l, i) => { if (!l.up) ix.push(i); }); if (ix.length > 1) { const ds = shuf(ix.map(i => q.legs[i].d), r); ix.forEach((i, k) => q.legs[i].d = ds[k]); } }
  return N;
}
let SR = mul(1);

/* ---------- log ---------- */
const nm = u => C[u.d].n;
function L(S, p, x, k) { if (S.log) S.log.push({ p, x, k: k || '', n: S.n, s: snap(S) }); }
const snap = S => S.p.map(p => ({ h: p.hand.length, d: p.deck.length, tr: p.trash.length, e: [p.ed, p.es], fx: p.fix.slice(), g: p.gig.slice(), l: p.legs.map(l => [l.up ? l.d : -1, l.sp, l.g.slice()]), f: p.field.map(u => [u.d, u.sp, u.g.slice(), pw(S, u, S.p.indexOf(p))]) }));

/* ---------- queries ---------- */
const has = (u, d) => u.g.indexOf(d) >= 0;
const cnt = (u, d) => { let n = 0; for (const x of u.g) if (x === d) n++; return n; };
const bp = u => { let x = C[u.d].p; for (const g of u.g) x += C[g].p; return x; };
const sc = P => { if (!P.gig.length) return -1; let s = 0; for (const g of P.gig) s += vl(g); return s; };
const minG = P => { let n = 0; for (const g of P.gig) if (vl(g) === 1) n++; return n; };
const hi8 = P => { let n = 0; for (const g of P.gig) if (vl(g) >= 8) n++; return n; };
const evenG = P => { let n = 0; for (const g of P.gig) if (!(vl(g) & 1)) n++; return n; };
const pairs = P => { let m = 0, n = 0; for (const g of P.gig) { const b = 1 << vl(g); if (m & b) n++; m ^= b; } return n; };
const diffV = P => { let m = 0, n = 0; for (const g of P.gig) { const b = 1 << vl(g); if (!(m & b)) { n++; m |= b; } } return n; };
const upL = P => { let n = 0; for (const l of P.legs) if (l.up) n++; for (const u of P.field) if (u.L) n++; return n; };
const legUp = (P, d) => { for (const l of P.legs) if (l.up && l.d === d) return l; for (const l of P.field) if (l.d === d) return l; return null; };
const onF = (P, d) => { for (const l of P.field) if (l.d === d) return l; return null; };
function pw(S, u, p, ctx) { // ctx: 1 attacking, 2 fighting
  let x = bp(u) + u.pm; const P = S.p[p], c = C[u.d];
  if (u.d === ROYCE && S.t === p) x += 2 * u.g.length;
  if (ctx) {
    if (ctx & 1) { if (c.g.ARASAKA) { for (const l of P.legs) if (l.up && l.d === SABURO) x += 1; } for (const o of P.field) if (o.d === SAUL && o !== u) x += 2; }
    if (ctx & 2 && u.f & F_SYN) x += upL(P);
  }
  return x < 0 ? 0 : x;
}
const blk = u => !!(C[u.d].blk || u.f & F_BLK || has(u, MANDIB) || has(u, RIOT));
const adr = (S, u, p) => !!(C[u.d].adr || u.f & F_ADR || (has(u, ADREN) && S.p[1 - p].gig.length - S.p[p].gig.length >= 2));
const avail = P => { let n = P.ed; for (const l of P.legs) if (!l.sp) n++; return n; };
const find = (S, uid) => { for (let p = 0; p < 2; p++) { for (const u of S.p[p].field) if (u.u === uid) return [p, u]; for (const u of S.p[p].legs) if (u.u === uid) return [p, u]; } return null; };
const fieldU = (S, p, uid) => { for (const u of S.p[p].field) if (u.u === uid) return u; return null; };
const steals = x => x > 0 ? (x / 10 | 0) + 1 : 0;

/* ---------- choices ---------- */
// options sorted by heuristic; the searcher branches over the first choices, later ones (after hidden info) use the heuristic
// a human player (S.hu) decides himself: ask() stops the move by throwing the question, play.js runs the move again with the answers so far
let HA = { ans: [], i: 0 };
function ask(S, q, o) { if (HA.i < HA.ans.length) { const z = o[HA.ans[HA.i++]]; if (z) { HA.rev = null; return z[1]; } HA.ans.length = --HA.i; } throw { need: { q, o: o.map(x => x[0]), r: o.map(x => x[2] || refO(x[1])), hid: !!S.hd, rev: HA.rev || null }, S }; }
// cards an effect uncovers are shown to a human player with the next question, also those he cannot take (ok = the ones that fit, when nothing is chosen)
const reveal = (S, p, t, c, ok) => { if (S.hu === p && c.length) HA.rev = { t, c: c.slice(), ok: ok || null }; };
// the human picks a card from his hand to discard; f = which ones may go, the others are shown grey
const toss = (S, p, t, f) => { const h = S.p[p].hand, o = uniq(f ? h.filter(f) : h); if (o.length > 1) { reveal(S, p, t, h.slice().sort((a, b) => C[a].k - C[b].k || a - b)); return pick(S, p, o, () => 0); } return o[0]; };
const seen = (S, p, q) => { if (S.hu === p && HA.rev) ask(S, q, [['Pokračovat', null]]); };
// what an option points at on the table: u = unit or Legend, g = gig (player-index), c = card, h = card in hand, f = die in the fixer area, e = Eddie
const refO = v => v instanceof Un ? 'u' + v.u : Array.isArray(v) && v[0] instanceof Un ? 'u' + v[0].u : v && v.k ? (v.u ? 'u' + v.u : v.d !== undefined ? 'h' + v.d : '') : '';
const yes = (S, q, a, b) => ask(S, q, [[a || 'Ano', true], [b || 'Ne', false]]);
function lab(S, p, x) { if (x === null) return 'Nic'; if (Array.isArray(x)) return typeof x[0] === 'object' ? C[x[1]].n + ' (na ' + nm(x[0]) + ')' : C[x[0]].n + (x[1] === S.p[p].trash ? ' (z odpadu)' : ' (z ruky)'); if (typeof x === 'object') { const m = find(S, x.u); return nm(x) + (m && m[1].L && !S.p[m[0]].field.includes(m[1]) ? ' (Legenda)' : ` (síla ${pw(S, x, m ? m[0] : p)}${x.sp ? ', spendnutá' : ''}${x.g.length ? ', ' + x.g.map(g => C[g].s).join(' + ') : ''})`) + (m && m[0] !== p ? ' · soupeř' : ''); } return C[x].n; }
function pick(S, p, o, score, nobranch, lb, rf) {
  if (!o.length) return null; if (o.length === 1 && !(S.hu === p && HA.rev)) return o[0];
  if (S.hu === p) return ask(S, 'Vyber', o.map(x => [lb ? lb(x) : lab(S, p, x), x, rf ? rf(x) : !lb && typeof x === 'number' ? 'c' + x : Array.isArray(x) && typeof x[0] === 'number' ? 'c' + x[0] : '']));
  const a = o.map(x => [score(x), x]).sort((x, y) => y[0] - x[0]), b = S.br;
  if (b && !nobranch && !b.hid && b.p === p) { let i; if (b.i < b.seq.length) i = b.seq[b.i]; else { i = 0; b.seq.push(0); b.n.push(Math.min(a.length, 6)); } b.i++; if (i < a.length) return a[i][1]; }
  return a[0][1];
}
const hid = S => { if (S.br) S.br.hid = true; S.hd = true; };
const NONE = { none: 1 };

/* ---------- value heuristics ---------- */
let WP = null, NOMX = false, CDR = 0, CMG = 0;
let W = { gig: 5.1, pow: 2.42, blk: 2.2, card: 1.93, eco: [0, 13, 13, 13, 13, 12, 10.5, 5.9, 4.3, 2.7, 1.6, 1], exp: .6, thr: 6.5, opp: .82, leg: .81, eq: 0, h: {}, f: {} };
const W0 = W;
let WD = W0; // what a bot without its own memory plays with; habits.js puts the best known one here
const worth = u => { const c = C[u.d], b = bp(u); let w = 1.6 + W.pow * Math.min(b, 13) + (blk(u) ? W.blk : 0) + (c.wv || 0) + (W.f[u.d] || 0) + (b >= 10 ? 3 : 0) + (u.L ? 2 : 0); for (const g of u.g) w += .5 + (C[g].wv || 0) + (W.f[g] || 0); return w; };
const eco = P => P.ed + P.es + P.legs.length;
function cv(S, p, d) { const P = S.p[p], c = C[d]; const e = eco(P) + 1; let v = W.card + (c.cv || 0) + (W.h[d] || 0); if (c.t === 'U') v += .4; const over = c.k - e; if (over > 0) v -= .5 * over; return v; }
const worst = (S, p) => x => -cv(S, p, x);
const best = (S, p) => x => cv(S, p, x);
function gigPref(S, p) { const P = S.p[p], f = P.prof; return f.min * minG(P) + f.pair * pairs(P) + f.hi * hi8(P) + f.even * evenG(P) + .03 * sc(P) + .1 * diffV(P) + (P.prof.pepe && onF(P, PEPE) && legUp(P, PANAM) && pairs(P) ? 3 : 0) + (MBP[p] ? near1(P) : 0); }
// MBP: a 2 or a 3 is almost a 1 while Jackie can still lower it this turn with a blue card from the hand
const near1 = P => f1(P) ? .8 * P.prof.min + 1.2 : 0, f1 = P => !(P.tf & T_BLUE) && legUp(P, JACKIEP) && P.gig.some(g => vl(g) === 2 || vl(g) === 3) && P.hand.some(d => C[d].c === 'B' && C[d].t !== 'P' && C[d].k <= avail(P));

/* ---------- primitives ---------- */
function win(S, p, why) { if (S.w < 0) { S.w = p; S.why = why; L(S, p, p === 2 ? 'Remíza' : 'Vyhrává: ' + why, 'win'); } }
function draw(S, p, n) { const P = S.p[p]; hid(S); for (let i = 0; i < n; i++) { if (!P.deck.length) { win(S, 1 - p, 'soupeři došel balíček'); return; } const d = P.deck.pop(); P.hand.push(d); if (S.log) L(S, p, 'Líže · ' + C[d].n, 'draw'); if (S.st) S.st.dr[p][d] = 1; } }
const rm = (a, d) => { const i = a.indexOf(d); if (i >= 0) a.splice(i, 1); return i >= 0; };
function discard(S, p, n, choose) { const P = S.p[p], out = []; for (let i = 0; i < n && P.hand.length; i++) { const d = S.hu === p ? toss(S, p, n > 1 ? `Odhoď kartu (${i + 1}. z ${n})` : 'Odhoď kartu z ruky') : pick(S, p, uniq(P.hand), worst(S, p), !choose); rm(P.hand, d); P.trash.push(d); out.push(d); L(S, p, 'Odhazuje · ' + C[d].n); } return out; }
const uniq = a => a.length < 2 ? a.slice() : [...new Set(a)];
function mill(S, p, n) { const P = S.p[p], o = []; hid(S); while (n-- > 0 && P.deck.length) { const d = P.deck.pop(); P.trash.push(d); o.push(d); } if (S.log && o.length) L(S, p, 'Do odpadu · ' + o.map(d => C[d].n).join(', ')); return o; }
const bottom = (P, d) => P.deck.unshift(d);
function setGig(S, by, o, i, v) { const P = S.p[o], g = P.gig[i]; if (vl(g) === v) return false; P.gig[i] = sd(g) * 100 + v; if (S.log) L(S, by, `Mění d${sd(g)} z ${vl(g)} na ${v}` + (o === by ? '' : ' (soupeřova)')); if (by !== o) { const m = onF(P, MEREDITH); if (m && P.trash.length) { const d = pick(S, o, uniq(P.trash), best(S, o), true); rm(P.trash, d); P.hand.push(d); kn(S, o, d); L(S, o, 'Meredith Stout · z odpadu do ruky · ' + C[d].n); } } return true; }
// choose the best gig change; lo/hi = allowed delta range, who: 0 any, 1 friendly only; bonus(S) = extra value when the state satisfies the card
const gigL = (S, p, o, g) => (o === p ? 'Tvůj' : 'Soupeřův') + ` d${sd(g)} (${vl(g)})`;
function adjust(S, p, lo, hi, who, bonus) {
  if (S.hu === p) { const o = []; for (const w of [p, 1 - p]) if (w === p || !who) S.p[w].gig.forEach((g, i) => { for (let k = lo; k <= hi; k++) { const v = vl(g) + k; if (k && v >= 1 && v <= sd(g)) o.push([gigL(S, p, w, g) + ' → ' + v, [w, i, v], 'g' + w + '-' + i]); } }); if (!o.length) return null; const x = ask(S, 'Uprav gig', [['Nechat být', null]].concat(o)); if (x) setGig(S, p, ...x); return x; }
  if (S.want && S.want.gg) { const x = S.want.gg, g = S.p[x[0]].gig[x[1]]; if (g && vl(g) !== x[2] && x[2] >= vl(g) + lo && x[2] <= vl(g) + hi) { setGig(S, p, ...x); return x; } }
  let bs = (bonus ? bonus() : 0) + gigPref(S, p) - .5 * gigPref(S, 1 - p), bo = null;
  for (let o = 0; o < 2; o++) { if (who && o !== p) continue; const G = S.p[o].gig; for (let i = 0; i < G.length; i++) { const g = G[i]; for (let k = lo; k <= hi; k++) { const v = vl(g) + k; if (!k || v < 1 || v > sd(g)) continue; G[i] = sd(g) * 100 + v; const s = (bonus ? bonus() : 0) + gigPref(S, p) - .5 * gigPref(S, 1 - p) - .02 * Math.abs(k); if (s > bs + .001) { bs = s; bo = [o, i, v]; } } G[i] = g; } }
  if (bo) { setGig(S, p, bo[0], bo[1], bo[2]); return bo; } return null;
}
function spendU(S, p, u) {
  if (u.sp) return; u.sp = true; const P = S.p[p];
  if (u.g.length) {
    for (const g of u.g.slice()) {
      if (g === FACEP) { adjust(S, p, -1, 1, 0, () => S.p[p].gig.length >= 3 && diffV(S.p[p]) >= 3 ? 3 : 0); if (diffV(P) >= 3) draw(S, p, 1); }
      else if (g === NETDR) draw(S, p, 1);
      else if (g === RIPPLER) { if (P.deck.length) { hid(S); const d = P.deck[P.deck.length - 1]; reveal(S, p, '', [d], [d]); if (S.hu === p ? yes(S, 'Vrchní karta je ' + C[d].n, 'Zahodit', 'Nechat') : cv(S, p, d) < W.card) mill(S, p, 1); } }
      else if (g === RADIO && !(P.tf & T_CALL)) { const o = P.legs.filter(l => !l.up && (C[l.d].g.ARASAKA || C[l.d].k !== null)); if (o.length && S.rng() < o.length / P.legs.filter(l => !l.up).length) { hid(S); callLeg(S, p, true, o[0]); } }
    }
    for (const a of P.field) if (a.d === ALTM) draw(S, p, 1);
  }
  if (u.d === RITA && !(u.f & F_RIT)) { u.f |= F_RIT; draw(S, p, 1); discard(S, p, 1); }
}
const legRank = l => l.d === PANAM && l.up && l.g.length ? 4 : l.g.some(g => g === FACEP || g === NETDR) ? 0 : !l.up ? 1 : (C[l.d].keep ? 3 : 2);
// Pepe can still attack this turn with a pair of equal gigs, so spent MERC Legends will come back: pay with them first
const pepeSoon = (S, p) => { const P = S.p[p]; if (!P.prof.pepe || S.t !== p || S.att || !pairs(P)) return null; for (const u of P.field) if (u.d === PEPE && !u.sp && canAtk(S, p, u) && targets(S, p, u).length) return u; return null; };
function pay(S, p, n, first) {
  const P = S.p[p]; if (n <= 0) return true; if (avail(P) < n) return false; const q = []; if (S.hu === p) return payH(S, p, n, first);
  if (first && !first.sp) { q.push(first); n--; }
  const hr = l => legRank(l) + (S.want && S.want.hold && (l.d === PANAM || l.d === RIVER) ? 9 : 0), ls = P.legs.filter(l => !l.sp && l !== first).sort((a, b) => hr(a) - hr(b));
  if (n > 0 && P.prof.pepe && pepeSoon(S, p)) for (const l of ls.filter(l => l.up && C[l.d].g.MERC).slice(0, 2)) if (n > 0) { q.push(l); ls.splice(ls.indexOf(l), 1); n--; }
  while (n > 0 && ls.length && legRank(ls[0]) === 0) { q.push(ls.shift()); n--; }
  while (n > 0 && P.ed > 0) { P.ed--; P.es++; n--; }
  while (n > 0 && ls.length) { q.push(ls.shift()); n--; }
  for (const l of q) spendU(S, p, l); return true;
}
// the human pays by picking ready Legends and Eddies himself. S.man: 1 always asks, 0 Eddies first, 2 Legends first; it asks also when the rule leaves a choice of Legend
function payH(S, p, n, first) {
  const P = S.p[p], q = []; if (first && !first.sp) { q.push(first); n--; }
  const ls = P.legs.filter(l => !l.sp && l !== first).sort((a, b) => legRank(a) - legRank(b)), dn = ls.every(l => !l.up), take = (e, l) => { P.ed -= e; P.es += e; q.push(...l); };
  if (n <= 0) ; else if (ls.length + P.ed === n || !ls.length) take(n - ls.length, ls); else if (!P.ed && dn) take(0, ls.slice(0, n));
  else if (S.man !== 1 && (S.man === 2 ? ls.length <= n : P.ed >= n)) S.man === 2 ? take(n - ls.length, ls) : take(n, []); else if (S.man !== 1 && dn) S.man === 2 ? take(0, ls.slice(0, n)) : take(P.ed, ls.slice(0, n - P.ed));
  else { const a = HA.ans[HA.i], id = ls.map(l => l.u); if (!a || typeof a !== 'object') { HA.ans.length = Math.min(HA.ans.length, HA.i); throw { need: { q: 'Zaplať', o: [], r: [], pay: { n, ed: P.ed, u: id, pre: S.man === 0 ? P.ed : 0, f: S.pf || '' } }, S }; } HA.i++; take(a.e, a.u.map(u => ls.find(l => l.u === u))); }
  for (const l of q) spendU(S, p, l); return true;
}
function moveOut(S, p, u, to) { const P = S.p[p]; let i = P.field.indexOf(u); if (i >= 0) P.field.splice(i, 1); else { i = P.legs.indexOf(u); if (i < 0) return false; P.legs.splice(i, 1); } if (S.att && (S.att.a === u.u || S.att.t === u.u)) S.att.end = true;
  if (to === 'trash') { if (!u.L) P.trash.push(u.d); for (const g of u.g) P.trash.push(g); }
  else if (to === 'bottom') { hid(S); const a = shuf((u.L ? [] : [u.d]).concat(u.g), S.rng); for (const d of a) bottom(P, d); if (u.L) { } }
  else if (to === 'hand') { if (!u.L) { P.hand.push(u.d); kn(S, p, u.d); } for (const g of u.g) { P.hand.push(g); kn(S, p, g); } }
  return true; }
function defeat(S, p, u) {
  const P = S.p[p]; if (P.field.indexOf(u) < 0 && P.legs.indexOf(u) < 0) return false;
  if (has(u, DEADM)) { rm(u.g, DEADM); P.trash.push(DEADM); L(S, p, 'Deadman Transmitter zničen místo · ' + nm(u)); return false; }
  if (!u.L && avail(P) > 0) { const j = legUp(P, JACKIEMF); if (j && (S.hu === p ? yes(S, 'Zničená bude ' + nm(u) + '. Obětovat místo ní Jackieho za 1 €$?') : worth(u) > 9.5)) { pay(S, p, 1); moveOut(S, p, j, 'trash'); L(S, p, 'Jackie Welles se obětuje za · ' + nm(u)); return false; } }
  const eq = u.g.length > 0, rel = has(u, RELIC), c = C[u.d]; moveOut(S, p, u, 'trash'); L(S, p, 'Zničeno · ' + nm(u), 'def'); if (S.st) S.st.lost[p]++;
  if (eq) { const r = legUp(P, RIVER); if (r && P.deck.length) { hid(S); const a = P.deck.splice(-2); if (a.length > 1) reveal(S, p, 'River: kterou kartu zahodit?', a); const d = a.length < 2 ? a[0] : S.hu === p ? ask(S, 'River: kterou kartu zahodit?', a.map(x => [C[x].n, x, 'c' + x])) : (cv(S, p, a[0]) < cv(S, p, a[1]) ? a[0] : a[1]); rm(a, d); P.trash.push(d); a.forEach(x => P.deck.push(x)); } }
  if (c.dfd) c.dfd(S, p, u);
  if (rel) { const o = P.trash.filter(d => C[d].t === 'U' && C[d].k <= 9 && d !== u.d); if (o.length) { const d = pick(S, p, uniq(o), x => C[x].k); rm(P.trash, d); enter(S, p, d, 'z odpadu'); } if (rm(P.trash, u.d)) bottom(P, u.d); }
  if (c.g.ARASAKA && !u.L) for (const q of [0, 1]) if (onF(S.p[q], DRAGON) && !(S.p[q].tf & T_DRAG)) { S.p[q].tf |= T_DRAG; if (q === p) draw(S, q, 1); else draw(S, q, 1); }
  return true;
}
function defeatGear(S, p, u, g) { rm(u.g, g); S.p[p].trash.push(g); L(S, p, 'Zničen gear · ' + C[g].n); }
function bottomU(S, p, u) { L(S, p, 'Pod balíček · ' + nm(u), 'def'); moveOut(S, p, u, 'bottom'); }
function ready(S, p, u) { if (u.nr > S.n) return; if (u.sp) { u.sp = false; L(S, p, 'Ready · ' + nm(u)); } }
function rivalSpend(S, p, list) { const u = pick(S, p, list, x => worth(x) + (x.sp ? -8 : 0) + (blk(x) ? 4 : 0)); if (u) { L(S, p, 'Spendnul · ' + nm(u)); spendU(S, 1 - p, u); } return u; }
const freeCall = (S, p) => S.t === p && !!onF(S.p[p], PANAMU); // Panam Palmer: Strength Through Family
function callLeg(S, p, free, which) {
  const P = S.p[p], o = P.legs.filter(l => !l.up); if (!o.length || P.tf & T_CALL) return false; if (free && !which && S.hu === p && !yes(S, 'Volat Legendu zdarma?')) return false;
  if (!free && !freeCall(S, p) && !pay(S, p, 1)) return false; P.tf |= T_CALL; hid(S); const l = which || o[S.rng() * o.length | 0]; l.up = true; L(S, p, 'Volá Legendu · ' + nm(l), 'call'); if (S.st) S.st.pl[p][l.d] = 1;
  if (C[l.d].call) C[l.d].call(S, p, l); return true;
}
function costOf(S, p, d) {
  const P = S.p[p], R = S.p[1 - p]; let k = C[d].k;
  if (C[d].kf) k = C[d].kf(S, P, R, k);
  if (C[d].t === 'P' && P.altD) k = Math.max(1, k - P.altD);
  if (C[d].t === 'G' && C[d].g.CYBERWARE && !(P.tf & T_VIK) && onF(P, VIKILL)) k = Math.max(1, k - 3);
  return k;
}
function blue(S, p, d) { const P = S.p[p]; if (C[d].c !== 'B' || C[d].t === 'P' || P.tf & T_BLUE) return; P.tf |= T_BLUE; if (!legUp(P, JACKIEP) || !P.gig.length) return; const r = adjust(S, p, -2, 0, 1, () => 2.5 * (minG(P) > 0 ? minG(P) : 0)); if (r && vl(P.gig[r[1]]) === 1) draw(S, p, 1); }
function enter(S, p, d, how) { const P = S.p[p], u = new Un(d, S.uid++); u.lag = true; u.on = S.n; P.field.push(u); L(S, p, `Hraje jednotku${how ? ' ' + how : ` (${costOf(S, p, d)})`} · ${C[d].n}`, 'play'); if (S.st) S.st.pl[p][d] = 1; blue(S, p, d); if (C[d].play) C[d].play(S, p, u); return u; }
function equip(S, p, d, u, how) { u.g.push(d); L(S, p, `Hraje gear${how ? ' ' + how : ''} · ${C[d].n} → ${nm(u)}`, 'play'); if (S.st) S.st.pl[p][d] = 1; blue(S, p, d); }
const eqT = P => P.field.concat(P.legs.filter(l => l.up));
function eqScore(S, p, d) { const c = C[d]; return u => { let s = 0; const leg = !S.p[p].field.includes(u); if (leg) { s = (d === FACEP || d === NETDR) ? 7 : 1; if (u.d === PANAM) s += u.g.length ? 1 : S.p[p].field.some(x => x.d === PEPE && !x.g.length) ? 7 : 2; if (u.d === ROYCE) s += 3; } else { s = 4 + c.p * .4 + (u.sp || u.lag ? 0 : 2); const b = bp(u); if (steals(b + c.p) > steals(b)) s += 5; if (d === MANDIB) s += blk(u) ? -5 : (u.sp ? -2 : 1); if (C[u.d].noatk) s -= 3; if (u.d === PEPE && legUp(S.p[p], PANAM)) s -= 6; } return s; }; }
function freeGear(S, p, d, src, not) { const o = eqT(S.p[p]).filter(u => u !== not && (!not || S.p[p].field.includes(u))); if (!o.length) return false; const t = pick(S, p, o, eqScore(S, p, d)); if (!rm(src, d)) return false; equip(S, p, d, t, 'zdarma'); return true; }
function cast(S, p, d, dest, how) {
  const P = S.p[p]; L(S, p, `Hraje program${how || ''} · ${C[d].n}`, 'play'); if (S.st) S.st.pl[p][d] = 1; P.tf |= T_PROG; P.altD = 0;
  if (C[d].run) C[d].run(S, p); if (S.w >= 0) return;
  if (dest === 'bottom') bottom(P, d); else P.trash.push(d);
  if (C[d].g.BRAINDANCE && legUp(P, JUDYL) && P.field.length) { const u = pick(S, p, P.field, x => (x.sp || x.lag ? 0 : 3) + (bp(x) % 10 === 9 ? 5 : 0) + bp(x) * .1, true); u.pm += 1; }
}
/* ---------- combat ---------- */
function canAtk(S, p, u) {
  if (u.sp || S.w >= 0 || C[u.d].noatk || u.na > S.n) return 0; const P = S.p[p];
  if (u.d === VOODOO && !(P.tf & T_PROG)) return 0;
  const fresh = u.on === S.n; if (fresh) for (const r of S.p[1 - p].field) if (r.d === MTSUP) return 0;
  let gig = 1, un = 1;
  if (u.lag) { const a = adr(S, u, p); gig = a || (u.d === NADIA && S.p[1 - p].gig.length > P.gig.length); un = a || u.f & F_JOH || u.d === ODA; }
  if (u.d === LOWLIFE) gig = 0; return (gig ? 1 : 0) | (un ? 2 : 0);
}
function targets(S, p, u) { const m = canAtk(S, p, u), o = []; if (!m) return o; const R = S.p[1 - p]; if (m & 1 && R.gig.length) o.push(0); if (m & 2) for (const r of R.field) if (r.sp || u.f & F_RDY || (u.d === GUERRERA && blk(r) && sc(S.p[p]) > sc(R))) o.push(r.u); return o; }
function declare(S, p, u, t) {
  S.att = { a: u.u, p, t, end: false }; const P = S.p[p], c = C[u.d]; u.f |= F_ACT; const tu = t ? fieldU(S, 1 - p, t) : null;
  L(S, p, t ? `${nm(u)} → ${nm(tu)} · útok` : `${nm(u)} · útok na gigy`, 'atk'); u.f &= ~F_RDY; u.ma = 0; spendU(S, p, u);
  if (c.g.ARASAKA && !(P.tf & T_YOR)) { P.tf |= T_YOR; if (legUp(P, YORL)) { draw(S, p, 1); if (sc(P) < 20) discard(S, p, 1); } }
  if (c.atk && !S.att.end) c.atk(S, p, u);
  for (const g of u.g) { if (g === DYING) adjust(S, p, -2, 0, 0); }
}
function legalSteal(S, p, u, g) { const R = S.p[1 - p], x = pw(S, u, p, 1); if (u.L) for (const n of R.west) if (n > S.n) { if (vl(g) < x) return false; break; } for (const n of R.fang) if (n > S.n) { if (vl(g) > x) return false; break; } return true; }
function stealGig(S, p, u, ok) {
  const P = S.p[p], R = S.p[1 - p]; const o = []; R.gig.forEach((g, i) => { if (legalSteal(S, p, u, g) && (!ok || ok(g))) o.push(i); }); if (!o.length || S.w >= 0) return false;
  const sco = i => { const g = R.gig[i]; R.gig.splice(i, 1); P.gig.push(g); let s = gigPref(S, p) - .6 * gigPref(S, 1 - p); if (legUp(P, ROGUE) && u.L) s += vl(g) & 1 ? 2 : 3; if (u.d === MARAUD && P.field.some(x => x.sp && x !== u && pw(S, x, p) === vl(g))) s += 8; if (sd(g) === 6 && onF(P, RECRUIT)) s += .5; P.gig.pop(); R.gig.splice(i, 0, g); return s; };
  const i = pick(S, p, o, sco, true, i => gigL(S, p, 1 - p, R.gig[i]), i => `g${1 - p}-${i}`), g = R.gig[i];
  if (onF(R, ALTM)) { let d = R.hand.find(x => C[x].k === vl(g)); if (d !== undefined && (S.hu !== 1 - p || yes(S, `Soupeř bere tvůj d${sd(g)} (${vl(g)}). Odhodit kartu za ${vl(g)} a ubránit ho?`) && ((d = toss(S, 1 - p, 'Alt Cunningham: odhoď kartu za ' + vl(g), x => C[x].k === vl(g))), true))) { rm(R.hand, d); R.trash.push(d); L(S, 1 - p, 'Alt Cunningham · odhazuje a brání krádeži · ' + C[d].n); return false; } }
  R.gig.splice(i, 1); P.gig.push(g); if (S.st) S.st.gg[p]++; L(S, p, `${nm(u)} · krade d${sd(g)} (${vl(g)})`, 'steal');
  if (S.ot && P.gig.length >= 7) { win(S, p, '7 gigů v overtime'); return true; }
  const eq = u.g.length > 0;
  if (u.L && legUp(P, ROGUE)) { if (vl(g) & 1) discard(S, 1 - p, 1); else draw(S, p, 1); }
  if (u.d === GOONS && eq) discard(S, 1 - p, 1);
  if (u.d === MARAUD) { const f = x => x.sp && x !== u && pw(S, x, p) === vl(g), r = S.hu === p ? pick(S, p, P.field.filter(f), () => 0) : P.field.find(f); if (r) ready(S, p, r); }
  if (u.d === VROAM) { const j = P.gig.length - 1, v = Math.min(sd(g), vl(g) + 5); setGig(S, p, p, j, v); }
  if (sd(g) === 6) for (const r of P.field) if (r.d === RECRUIT) adjust(S, p, 0, 6, 0);
  if (!u.L || true) { const q = onF(P, QUEEN); if (q && q !== u && !(P.tf & T_QUEEN) && vl(g) < pw(S, u, p, 1)) { P.tf |= T_QUEEN; const n = Math.min(2, P.es); P.es -= n; P.ed += n; } }
  u.f |= F_WON << 2; return true;
}
const F_STOLE = F_WON << 2;
function fight(S, p, a, b) {
  const q = 1 - p; let x = pw(S, a, p, 3), y = pw(S, b, q, 2); if (a.d === MEREDITH && b.L) x += 2; if (b.d === MEREDITH && a.L) y += 2;
  L(S, p, `${nm(a)} vs ${nm(b)} · souboj ${x} : ${y}`, 'fight'); let wa = x > y, wb = y > x;
  const ja = a.d === JOHNNY && C[b.d].g.CORPO, jb = b.d === JOHNNY && C[a.d].g.CORPO; if (ja && !jb) { wa = true; wb = false; } if (jb && !ja) { wb = true; wa = false; }
  const la = !wa, lb = !wb; const ra = a.f & F_REB, rb = b.f & F_REB; a.f &= ~F_REB; b.f &= ~F_REB; a.f |= F_ACT; b.f |= F_ACT;
  const killA = la && y > 0 && !(a.f & F_IMM) && !rb, killB = lb && x > 0 && !(b.f & F_IMM) && !ra;
  const after = (u, pp, o, op, won, lost, m) => { const P = S.p[pp]; if (S.w >= 0) return;
    if (won) { for (let i = cnt(u, SATORI); i > 0; i--) draw(S, pp, 1); if (u.d === JOHNNY && !(u.f & F_WON)) { u.f |= F_WON; ready(S, pp, u); } if (P.app > 0) { P.app--; if (m >= 3) stealGig(S, pp, u); } }
    if (lost) { if (u.d === ZEALOT) defeat(S, op, o); if (P.saf > 0) { P.saf--; L(S, pp, 'Safety Override'); defeat(S, op, o); } } };
  if (killA) defeat(S, p, a); if (killB) defeat(S, q, b);
  after(a, p, b, q, wa, la, x - y); after(b, q, a, p, wb, lb, y - x);
}
function resolve(S) {
  const A = S.att; if (!A) return; const p = A.p, a = fieldU(S, p, A.a); 
  if (!A.end && a && S.w < 0) {
    if (A.t) { const b = fieldU(S, 1 - p, A.t); if (b) fight(S, p, a, b); }
    else { let n = Math.max(0, steals(pw(S, a, p, 1)) - a.tc), got = 0; while (n-- > 0 && S.w < 0) if (stealGig(S, p, a)) got++;
      if (got && S.w < 0) { if (has(a, GORILLA) && !(a.f & F_GOR)) { a.f |= F_GOR; const mine = new Set(S.p[p].gig.map(vl)); for (let i = cnt(a, GORILLA); i > 0; i--) stealGig(S, p, a, g => !mine.has(vl(g))); }
        const c = C[a.d]; if (legUp(S.p[p], EVELYNL) && (c.g.CORPO || c.g.GANGER) && S.p[p].es) { S.p[p].es--; S.p[p].ed++; } } }
  }
  S.att = null;
}
const F_GOR = F_WON << 3;
function useBlock(S, q, b) { const A = S.att; L(S, q, `${nm(b)} · blokuje`, 'blk'); spendU(S, q, b); A.t = b.u; b.f &= ~0; const P = S.p[q];
  if (b.d === NEGOT) discard(S, 1 - q, 1); if (b.d === LLORONA) adjust(S, q, 0, 3, 0);
  if (legUp(P, GOROV) && P.hand.length && S.hu === q) { const d = ask(S, 'Goro: odhodit kartu a líznout?', [['Ne', -1]].concat(uniq(P.hand).map(d => [C[d].n, d, 'c' + d]))); if (d >= 0) { rm(P.hand, d); P.trash.push(d); draw(S, q, 1); } } else if (legUp(P, GOROV) && P.hand.length && P.deck.length > 3) { const d = pick(S, q, uniq(P.hand), worst(S, q), true); if (cv(S, q, d) < W.card) { rm(P.hand, d); P.trash.push(d); draw(S, q, 1); } } }
const unblock = (S, p, a) => a.d === FLATHEAD && sc(S.p[p]) < sc(S.p[1 - p]);
function blockers(S) { const A = S.att, q = 1 - A.p, a = fieldU(S, A.p, A.a); if (!a || unblock(S, A.p, a)) return []; const tu = A.t && fieldU(S, q, A.t); if (tu && a.d === GUERRERA && !tu.sp) return []; return S.p[q].field.filter(b => !b.sp && b.u !== A.t && blk(b)); }
// cheap reaction used inside simulations: only what is visible on the table
function autoReact(S) {
  const A = S.att; if (!A || A.end || S.w >= 0) return; const q = 1 - A.p, a = fieldU(S, A.p, A.a); if (!a) return; const bs = blockers(S), rt = bs.length ? null : riverTrick(S, q, a); if (!bs.length && !rt) return; const x = pw(S, a, A.p, 3), wa = worth(a);
  let bst = null, bv = .5; const tu = A.t ? fieldU(S, q, A.t) : null; let save; if (tu) { const y = pw(S, tu, q, 2); save = x >= y ? worth(tu) - (x === y ? wa : 0) : -wa; } else save = W.gig * 1.9 * Math.min(steals(x) + (has(a, GORILLA) ? 1 : 0), S.p[q].gig.length);
  for (const b of bs) { const y = pw(S, b, q, 2); let v = save; if (y > x || (y === x) || b.d === ZEALOT) v += wa; if (x >= y && x > 0) v -= worth(b); if (v > bv) { bv = v; bst = b; } }
  if (rt && !unblock(S, A.p, a)) { const g = C[rt.d].p; for (const b of S.p[q].field) if (!b.sp && b.u !== A.t) { const y = pw(S, b, q, 2) + g; let v = save - 1.5; if (y >= x) v += wa; if (x >= y && x > 0) v -= worth(b) + 1; if (v > bv) { bv = v; bst = b; } } if (bst) { rm(S.p[q].hand, rt.d); rt.l.sp = true; equip(S, q, rt.d, bst, 'zdarma'); if (!blockers(S).includes(bst)) return; } }
  if (bst) useBlock(S, q, bst);
}
// River on the rival's turn: a Blocker Gear from the hand turns any ready Unit into a Blocker
function riverTrick(S, q) { const P = S.p[q], l = P.legs.find(x => x.up && !x.sp && x.d === RIVER); if (!l) return null; const d = P.hand.includes(RIOT) ? RIOT : P.hand.includes(MANDIB) ? MANDIB : -1; return d < 0 || !P.field.some(u => !u.sp) ? null : { l, d }; }
/* ---------- turn ---------- */
let MIND = 0; // > 0: every level picks its die with the network, trying this many faces; the network's level also reads the rival's hand
let FX = 0; // oprava reakcí: explore vrací [hodnota, volby, stav, ?, akce], bez opravy se bere akce z 4. místa a zvolená reakce neudělá nic
let DIE = null; // [how player 0 picks his die, how player 1 does]: (S, p, dice) => die
function startTurn(S) {
  const p = S.t, P = S.p[p], R = S.p[1 - p]; S.n++; S.prev = ''; if (S.log) L(S, p, `Tah ${S.n}`, 'turn'); S.done = false;
  if (P.gig.length >= 7) return win(S, p, `${P.gig.length} gigů na začátku tahu`);
  S.es = (!P.fix.length && !R.fix.length) ? S.es + 1 : 0;
  P.west = P.west.filter(n => n > S.n); P.fang = P.fang.filter(n => n > S.n);
  if (legUp(P, HANAKOL)) { const n = pairs(P); if (n) draw(S, p, n); } if (S.w >= 0) return;
  P.ed += P.es; P.es = 0; for (const u of P.field) if (u.nr <= S.n) u.sp = false; if (S.n > 1) for (const l of P.legs) l.sp = false;
  draw(S, p, 1); if (S.w >= 0) return;
  if (P.fix.length) { const o = P.fix.filter(d => d !== 20); let d = 20; if (o.length) { const f = P.prof; d = S.hu === p && o.length > 1 ? ask(S, 'Kterou kostku hodíš?', o.map(x => ['d' + x, x, 'f' + x])) : o.length > 1 && DIE && DIE[p] ? DIE[p](S, p, o) : o.length > 1 && S.dn && S.dn[p] ? netDie(NET, S, p, o, S.dn[p]) : f.hi > f.min && f.hi > f.pair ? Math.max(...o) : Math.min(...o); } rm(P.fix, d); let v = 1 + (S.rng() * d | 0); const k = legUp(P, KERRYL); if (k && (S.hu === p ? yes(S, `Kerry: padlo ${v} na d${d}. Přehodit?`) : v !== 1 && v !== d)) { v = 1 + (S.rng() * d | 0); } P.gig.push(d * 100 + v); L(S, p, `Hází d${d} · ${v}`, 'roll'); if (k && (v === 1 || v === d)) draw(S, p, d === 20 ? 3 : 1); }
  if (!S.sim && (S.vis || (WP && (WP[0].pl || WP[1].pl)))) { S.sk = [sitsOf(S, 0), sitsOf(S, 1)]; if (S.vis) for (const k of S.sk[S.vis.p]) S.vis[k] = 1; }
}
function endFx(S) {
  const p = S.t, P = S.p[p], R = S.p[1 - p];
  for (const u of P.field.slice()) { if (!P.field.includes(u)) continue; if (C[u.d].end) C[u.d].end(S, p, u); if (has(u, SANDE)) ready(S, p, u); if (has(u, DYING) && C[u.d].s === 'V') { const n = Math.min(2, P.es); P.es -= n; P.ed += n; } if (S.w >= 0) return; }
  for (const l of P.legs) if (l.up && has(l, SANDE)) l.sp = false;
  if (legUp(P, PANAM)) { const e = eqT(P).filter(u => u.g.length); if (e.length >= 5) { L(S, p, 'Panam Palmer · 5+ vybavených, všechny ready'); e.forEach(u => { if (u.nr <= S.n) u.sp = false; }); } }
  for (const q of [0, 1]) for (const u of S.p[q].field.slice()) if (u.f & F_PSY && u.f & F_ACT) defeat(S, q, u);
}
function endTurn(S) {
  if (S.tk) { const P = S.p[S.t]; S.tk[S.t] = [Math.min(9, avail(P)), P.tf & T_SOLD ? 1 : 0, P.tf & T_CALL ? 1 : 0, P.tf & T_PROG ? 1 : 0, S.tk[S.t] ? S.tk[S.t][0] : 0, S.tk[S.t] ? S.tk[S.t][1] : 0]; } // what the rival can remember about this turn
  endFx(S); if (S.w >= 0) return;
  for (const P of S.p) { P.tf = 0; P.altD = 0; P.solo = 0; P.saf = 0; P.app = 0; for (const u of P.field) { u.pm = 0; u.f = 0; u.lag = false; u.tc = 0; } for (const u of P.legs) { u.pm = 0; u.f = 0; } }
  if (S.es >= 2 && !S.ot) { S.ot = true; L(S, S.t, 'Overtime: náhlá smrt!', 'turn'); for (const q of [S.t, 1 - S.t]) if (S.p[q].gig.length >= 7) return win(S, q, '7 gigů v overtime'); }
  S.t = 1 - S.t;
}
/* ---------- actions ---------- */
const soloCost = (S, p, l) => Math.max(1, C[l.d].k + 2 * S.p[1 - p].field.reduce((n, u) => n + cnt(u, RIOT), 0) - 2 * S.p[p].solo);
function actions(S, p, all) {
  const P = S.p[p], R = S.p[1 - p], a = [], e = avail(P), H = uniq(P.hand);
  for (const u of P.field) for (const t of targets(S, p, u)) a.push({ k: 'atk', u: u.u, t });
  for (const d of H) { const c = C[d]; if (c.t === 'P') { if (c.quickOnly) continue; if (costOf(S, p, d) <= e) a.push({ k: 'prog', d }); } else if (c.t === 'U') { if (costOf(S, p, d) <= e) a.push({ k: 'unit', d }); } else if (costOf(S, p, d) <= e) { const o = eqT(P), f = eqScore(S, p, d); o.map(u => [f(u), u]).sort((x, y) => y[0] - x[0]).slice(0, all ? 99 : 6).forEach(x => a.push({ k: 'gear', d, t: x[1].u })); } }
  if (!(P.tf & T_SOLD)) H.filter(d => C[d].sell).map(d => [cv(S, p, d), d]).sort((x, y) => x[0] - y[0]).slice(0, all ? 99 : 4).forEach(x => a.push({ k: 'sell', d: x[1] }));
  if (!(P.tf & T_CALL) && P.legs.some(l => !l.up)) { if (e >= 1 || freeCall(S, p)) a.push({ k: 'call' }); }
  for (const l of P.legs) if (l.up) { if (C[l.d].k !== null) { if (soloCost(S, p, l) <= e) a.push({ k: 'solo', u: l.u }); } const A = C[l.d].act; if (A && !l.sp) A.forEach((x, i) => { if (e - 1 >= x.c && (!x.can || x.can(S, p, l))) a.push({ k: 'act', u: l.u, i }); }); if (!l.sp && has(l, OVERW) && e - 1 >= 1 && R.field.some(u => u.sp)) a.push({ k: 'over', u: l.u }); }
  for (const u of P.field) if (!u.sp && !u.lag) { const A = C[u.d].act; if (A && !u.L) A.forEach((x, i) => { if (e >= x.c && (!x.can || x.can(S, p, u))) a.push({ k: 'act', u: u.u, i }); }); if (u.L && A) A.forEach((x, i) => { if (e >= x.c && (!x.can || x.can(S, p, u))) a.push({ k: 'act', u: u.u, i }); }); if (has(u, OVERW) && e >= 1 && R.field.some(x => x.sp)) a.push({ k: 'over', u: u.u }); }
  return a;
}
function useOver(S, p, u) { const R = S.p[1 - p], P = S.p[p]; pay(S, p, 1); L(S, p, `Overwatch · ${nm(u)}`); spendU(S, p, u); if (!P.hand.length) return; const o = R.field.filter(x => x.sp); if (!o.length) return; const t = pick(S, p, o, worth); const need = C[t.d].k || 0; const h = uniq(P.hand).filter(d => C[d].k >= need); const d = h.length && S.hu === p ? toss(S, p, `Overwatch: odhoď kartu za ${need} nebo víc`, x => C[x].k >= need) : h.length ? pick(S, p, h, worst(S, p), true) : pick(S, p, uniq(P.hand), worst(S, p), true); rm(P.hand, d); P.trash.push(d); L(S, p, 'Odhazuje · ' + C[d].n); if (C[d].k >= need) defeat(S, 1 - p, t); }
function apply(S, p, a) {
  const P = S.p[p]; if (S.hu === p) S.pf = a.k === 'call' ? 'volání Legendy' : a.d !== undefined ? C[a.d].n : a.u && find(S, a.u) ? nm(find(S, a.u)[1]) : '';
  switch (a.k) {
    case 'sell': rm(P.hand, a.d); if (S.sl) S.sl[p].push(a.d); P.ed++; P.tf |= T_SOLD; L(S, p, 'Prodává za 1 €$ · ' + C[a.d].n, 'sell'); if (S.st) S.st.sold[p][a.d] = 1; break;
    case 'call': callLeg(S, p); break;
    case 'unit': { const k = costOf(S, p, a.d); rm(P.hand, a.d); pay(S, p, k); if (S.w < 0) enter(S, p, a.d); break; }
    case 'gear': { const k = costOf(S, p, a.d), f = find(S, a.t); if (C[a.d].g.CYBERWARE && onF(P, VIKILL)) P.tf |= T_VIK; rm(P.hand, a.d); pay(S, p, k); if (S.w < 0 && f) equip(S, p, a.d, f[1], `(${k})`); break; }
    case 'prog': { const k = costOf(S, p, a.d); rm(P.hand, a.d); pay(S, p, k); if (S.w < 0) cast(S, p, a.d, 'trash', ` (${k})`); break; }
    case 'solo': { const l = find(S, a.u)[1], k = soloCost(S, p, l); pay(S, p, k, l); if (S.w >= 0) break; P.solo = 0; P.legs.splice(P.legs.indexOf(l), 1); l.sp = false; l.lag = false; l.on = S.n; P.field.push(l); L(S, p, `Go Solo (${k}) · ${nm(l)}`, 'play'); if (S.st) S.st.pl[p][l.d] = 1; blue(S, p, l.d); if (C[l.d].play) C[l.d].play(S, p, l); break; }
    case 'act': { const u = find(S, a.u)[1], A = C[u.d].act[a.i]; const was = u.sp; u.sp = true; pay(S, p, A.c); u.sp = was; L(S, p, 'Schopnost · ' + nm(u), 'act'); spendU(S, p, u); if (S.w < 0) A.run(S, p, u); break; }
    case 'over': useOver(S, p, find(S, a.u)[1]); break;
    case 'atk': { const u = fieldU(S, p, a.u); declare(S, p, u, a.t); if (S.w < 0) { if (S.sim) autoReact(S); else { react(S, 1 - p); if (WP) W = planW(S, p, WP[p]); } } if (S.w < 0) resolve(S); S.att = null; break; }
    case 'blk': useBlock(S, p, fieldU(S, p, a.u)); break;
  }
}
/* ---------- evaluation ---------- */
// Panam's loop: she is ready, carries a Gear and 2 more EUR are available
const panamLoop = (S, p) => { const P = S.p[p]; for (const l of P.legs) if (l.up && l.d === PANAM && l.g.length) { if (!l.sp) return avail(P) >= 3 ? l : null; const pe = P.prof.pepe && pepeSoon(S, p); if (pe && !pe.g.length && avail(P) + Math.min(2, P.legs.filter(x => x.up && x.sp && C[x.d].g.MERC).length) >= 3) return l; } return null; };
// value of a second attack that Panam can still give this turn, if one unit attacks first and the Gear is moved only then
function loopVal(S, p, blks) {
  const P = S.p[p], R = S.p[1 - p], l = panamLoop(S, p); if (!l || !R.gig.length) return 0; let gp = 0; for (const g of l.g) gp = Math.max(gp, C[g].p); let b = 0, dn = 0, dum = 0;
  for (const x of P.legs) if (!x.up) { dn++; if (x.d === DUMDUM) dum = 1; } if (P.tf & T_CALL || avail(P) < 4) dum = 0;
  for (const u of P.field) { if (C[u.d].noatk || u.nr > S.n || u.na > S.n || u.d === LOWLIFE || u.lag && !u.sp) continue; if (!u.sp && !canAtk(S, p, u)) continue; if (l.sp && u.d !== PEPE) continue; const f = !u.g.length ? 1 : u.g.length === 1 && dum ? .85 / dn : 0; if (f) b = Math.max(b, f * steals(bp(u) - (u.g.length ? C[u.g[0]].p : 0) + gp)); }
  return 2 * W.gig * Math.min(b, R.gig.length) * (blks > 0 ? .35 : 1);
}
function willReady(S, p, u) { if (u.nr > S.n) return false; if (has(u, SANDE) || C[u.d].d === 1) return true; const P = S.p[p]; if (u.d === MURAM && sc(P) < sc(S.p[1 - p])) return true; if (onF(P, SAUL)) return true; if (u.g.length && legUp(P, PANAM)) { let n = 0; for (const x of P.field) if (x.g.length) n++; for (const x of P.legs) if (x.up && x.g.length) n++; if (n >= 5) return true; } return false; }
function side(S, p) {
  const P = S.p[p], R = S.p[1 - p]; let v = W.gig * P.gig.length + gigPref(S, p); if (P.fix.length) v += W.gig * .85 * P.fix.length;
  let e = eco(P); for (let i = 1; i <= e; i++) v += W.eco[i] || .4;
  let h = 0; for (const d of P.hand) h += cv(S, p, d); const n = P.hand.length; v += n > 6 ? h * (6 + (n - 6) * .5) / n : h;
  for (const l of P.legs) { v += l.up ? W.leg * (C[l.d].lv || 1) + (W.f[l.d] || 0) : 1.2; for (const g of l.g) v += 1.2 + (g === FACEP || g === NETDR ? 1.6 : 0) + (l.d === PANAM || l.d === ROYCE ? .8 : 0); if (l.up && C[l.d].keep && !l.sp && S.t === p) v += .25; }
  for (const u of P.field) { v += worth(u); if (u.f & F_PSY && u.f & F_ACT) v -= worth(u); if (u.nr > S.n + 1) v -= W.pow * bp(u) * .8 + 2; else if (u.na > S.n + 1) v -= 4; }
  if (P.prof.pepe) { const l = legUp(P, PANAM), u = onF(P, PEPE); if (l && u && !u.g.length) v += (l.g.length ? 3 : 0) + (pairs(P) ? 1.5 : 0); }
  if (W.eq) { let n = 0; for (const x of P.field) if (x.g.length) n++; for (const x of P.legs) if (x.g.length) n++; v += W.eq * Math.min(5, n); }
  if (P.deck.length < 6) v -= (6 - P.deck.length) * 6; v += .12 * Math.min(3, avail(P)); v += .3 * Math.min(8, P.trash.length) * P.prof.trash;
  if (P.altD) v += .7 * P.altD; if (P.solo) v += P.legs.some(l => l.up && C[l.d].k !== null) ? 2 : 0; for (const x of P.west) if (x > S.n) v += 2; for (const x of P.fang) if (x > S.n) v += 3;
  return v;
}
let EF = null; // what the last evalS saw: [my Gigs, Gigs the rival can take next turn, his Gigs]
function evalS(S, me, opp) {
  if (S.w >= 0) return S.w === 2 ? 0 : S.w === me ? 1e5 : -1e5; const p = S.t, q = 1 - p, P = S.p[p], R = S.p[q]; let v = side(S, p) - side(S, q);
  // opportunities still open this turn
  let taken = null, blks = 0; for (const u of R.field) if (!u.sp && blk(u)) blks++;
  const exposed = u => { if (willReady(S, p, u)) return 0; const y = pw(S, u, p); let x = 0; for (const r of R.field) if (r.na <= S.n + 1 && (!r.sp || r.nr <= S.n + 1) && !C[r.d].noatk) { const b = bp(r); if (b > y) { x = 1; break; } if (b === y) x = Math.max(x, .35); } return x * W.exp * worth(u); };
  let mineSp = [];
  if (opp) { const as = P.field.filter(u => canAtk(S, p, u)); let gl = R.gig.length; taken = [];
    as.sort((a, b) => pw(S, a, p) - pw(S, b, p));
    for (const u of as) { const m = canAtk(S, p, u), x = pw(S, u, p, 1); let b = 0, bt = 0; const ex = exposed(u); if (m & 1 && gl > 0 && x > 0) { const k = Math.min(gl, steals(x) + (has(u, GORILLA) ? .8 : 0)); b = 2 * W.gig * k * (blks > 0 && !unblock(S, p, u) ? .3 : 1) - ex; bt = -k; } if (m & 2) for (const r of R.field) if ((r.sp || u.f & F_RDY) && !taken.includes(r.u)) { const y = pw(S, r, q, 2); let z = x > y ? worth(r) - ex : x === y && x > 0 ? worth(r) - worth(u) : -9; if (z > b) { b = z; bt = r.u; } } if (u.f & F_PSY) b -= worth(u); if (b > 0) { v += W.opp * b; if (bt > 0) taken.push(bt); else { gl += bt; if (blks > 0) blks--; } } } }
  if (opp) v += .75 * loopVal(S, p, blks);
  // exposure of already spent units and threat on gigs during the rival's next turn
  for (const u of P.field) if (u.sp) v -= exposed(u);
  let thr = 0; for (const r of R.field) if (r.na <= S.n + 1 && (!r.sp || r.nr <= S.n + 1) && !C[r.d].noatk && r.d !== LOWLIFE) thr += steals(bp(r)); for (const l of R.legs) if (l.up && C[l.d].k !== null && eco(R) + 1 >= C[l.d].k) thr += .7;
  let mb = 0; for (const u of P.field) if (blk(u) && (!u.sp || willReady(S, p, u))) mb++; if (me === p && P.field.some(u => !u.sp && !blk(u)) && riverTrick(S, p)) mb += .8; thr = Math.max(0, thr - mb); const g = P.gig.length, rg = R.gig.length; thr = Math.min(thr, g); v -= W.thr * thr; EF = me === p ? [g, thr, rg] : null;
  if (g >= 7) v += g - thr >= 7 ? 70 : 14; const after = rg + thr + (R.fix.length ? 1 : 0); if (S.ot || (S.es >= 1 && !P.fix.length)) { if (rg + thr >= 7) v -= 45; } else if (after >= 7) v -= 12; if (rg >= 7) v -= rg >= 8 ? 90 : 60;
  if (rg >= 7) v -= 60 * (rg - 6);
  return me === p ? v : -v;
}
/* ---------- move memory ---------- */
// a move's name: kind + card, for a Gear also the target, for an attack also what it goes for
function sig(S, p, a) { if (!a) return 'x'; switch (a.k) { case 'sell': return 's' + a.d; case 'call': return 'c'; case 'unit': return 'u' + a.d; case 'prog': return 'p' + a.d; case 'gear': { const f = find(S, a.t); return 'g' + a.d + '.' + (f ? f[1].d : 0); } case 'solo': return 'o' + find(S, a.u)[1].d; case 'act': return 'b' + find(S, a.u)[1].d + '.' + a.i; case 'over': return 'v'; case 'atk': return 'a' + fieldU(S, p, a.u).d + (a.t ? '.u' : '.g'); } return '?'; }
const phase = S => S.n <= 4 ? 'A' : S.n <= 9 ? 'B' : 'C';
// W.q = confirmed rules: {move: points}, a move alone or right after another one
function qBonus(S, s) { const q = W.q; return (q[phase(S) + s] || 0) + (q[S.prev + '>' + s] || 0); }
/* ---------- habits of a real player ----------
   W.im = name in IMT, {s, m, b}: habits fitted to logged games of one player, later improved by playing. The value of a move is squeezed (how far it is behind the best one, weight m) and habits are added:
   K kind of move, P kind in a phase, T kind after the previous kind, S one card, Q one card in a phase, G E H B O F kind in a situation (Gig lead, money, hand, Blockers, dice left, tables); r… = answers to an attack */
const IMT = {};
const imK = s => s[0] === 'a' ? (s.endsWith('.g') ? 'ag' : 'au') : s[0];
function imC(S, p) { const P = S.p[p], R = S.p[1 - p], g = P.gig.length - R.gig.length, e = avail(P), h = P.hand.length; let b = 0, sp = 0; for (const u of R.field) if (u.sp) sp = 1; else if (blk(u)) b = 1; return ['G' + Math.max(-3, Math.min(3, g)) + ':', 'E' + (e > 5 ? 6 : e) + ':', 'H' + (h > 6 ? 4 : h >> 1) + ':', 'B' + b + '/' + sp + ':', 'O' + (S.ot ? 2 : P.fix.length ? R.gig.length >= 6 ? 3 : 0 : 1) + ':', 'F' + Math.min(3, P.field.length) + '/' + Math.min(3, R.field.length) + ':', 'W' + (P.gig.length > 8 ? 9 : P.gig.length < 6 ? 5 : P.gig.length) + (S.ot ? 'o' : S.es ? 'e' : '') + ':', 'X' + (R.gig.length > 7 ? 8 : R.gig.length < 5 ? 4 : R.gig.length) + (S.ot ? 'o' : S.es ? 'e' : '') + ':']; }
// outcome of a move: M = my Gigs over 7 after the rival takes what he can, R = his Gigs around 7
const imO = f => { if (!f) return []; const o = [], m = Math.round(f[0] - f[1]) - 7; if (f[0] >= 6) o.push('M' + Math.max(-3, Math.min(1, m))); if (f[2] >= 6) o.push('R' + Math.min(9, f[2])); return o; };
function imF(S, s, cx, rx) { const c = 'xnscv?'.includes(s[0]) ? '' : s[0] === 'g' ? s.split('.')[0] : s, k = (rx ? 'r' : '') + imK(s), o = ['K' + k]; for (const x of cx) o.push(x + k); if (rx) { o.push('P' + k); if (c) o.push('Sr' + c); return o; } const h = phase(S); o.push('P' + h + k, 'T' + (S.prev ? imK(S.prev) : '') + '>' + k); if (c) { o.push('S' + c, 'Q' + h + c); if (cx.z) o.push('Z' + c); } else if (s[0] === 's' && s.length > 1) { o.push('S' + s, 'Q' + h + s); if (cx.z) o.push('Z' + s); } return o; }
let POL = null, PREC = null; // the network that proposes moves; PREC writes its questions down for learning
let TRN = null; // training: {p: bits of the players, t, r, d}: their moves are drawn by chance and written down
// options [[value, name], …] -> index of the move he would make
function imPick(S, p, v, rx) {
  const I = typeof W.im === 'string' ? IMT[W.im] : W.im, cx = imC(S, p); cx.z = S.p[p].gig.length >= 7 || S.p[1 - p].gig.length >= 6 || S.ot || S.es; let m = -1e18, bz = -1e18, bi = 0; for (const x of v) if (x[0] > m) m = x[0]; const F = [], z = v.map((x, i) => { const f = imF(S, x[1], cx, rx).concat(imO(x[2])), y = -Math.log(1 + Math.min(m - x[0], 300) / I.s); let s = I.m * y; for (const k of f) s += I.b[k] || 0; if (TRN) { F.push([y, f]); if (TRN.cb && TRN.p >> p & 1 && !S.sim && x[1][0] !== 's' && parseInt(x[1].slice(1)) === TRN.c) s += TRN.cb; } if (s > bz) { bz = s; bi = i; } return s; });
  if (TRN && TRN.p >> p & 1 && !S.sim && v.length > 1) { let Z = 0; const q = z.map(s => { const y = Math.exp((s - bz) / TRN.t); Z += y; return y; }); let r = TRN.r() * Z; bi = 0; while (bi < q.length - 1 && (r -= q[bi]) > 0) bi++; TRN.d.push([m, S.p[p].gig.length - S.p[1 - p].gig.length, S.n, q.map(y => y / Z), bi, F, p]); }
  if (W.po && !rx && (POL || PREC)) { polAdd(S, p, v, z); bz = -1e18; for (let i = 0; i < z.length; i++) if (z[i] > bz) { bz = z[i]; bi = i; } } // the second network corrects the habits (net.js)
  imPick.z = z; return bi;
}
/* ---------- game plans ---------- */
// a plan changes what the bot values for a whole turn: m = factors for the weights, eq is added, f = points for single cards on the table
const PLANS = {
  tlak: { n: 'Tlak na gigy', m: { gig: 1.5, opp: 1.5, exp: .4 } }, stul: { n: 'Vyčistit stůl', m: { pow: 1.6, opp: 1.3, gig: .85 } }, obrana: { n: 'Obrana', m: { blk: 3, thr: 1.8, exp: 2 } }, rozjezd: { n: 'Rozjezd peněz a Legend', m: { eco: 1.6, leg: 1.8 } },
  karty: { n: 'Nabrat karty', m: { card: 2 } }, kombo: { n: 'Příprava komba', m: { eq: 3, leg: 2, exp: 1.5 } }, vylozit: { n: 'Všechno na stůl', m: { card: .35, pow: 1.3, eco: .6 } }, risk: { n: 'Vabank', m: { thr: .3, exp: .1, gig: 1.4, opp: 1.6 } } };
// situation: phase of the game, who leads on Gigs, whose table is stronger
const tableP = P => P.field.reduce((n, u) => n + bp(u), 0);
function sitOf(S, p) { const P = S.p[p], R = S.p[1 - p], g = P.gig.length - R.gig.length, t = tableP(P) - tableP(R); return phase(S) + (g >= 2 ? '+' : g <= -2 ? '-' : '=') + (t >= 4 ? 's' : t <= -4 ? 'w' : 'e'); }
function sitsOf(S, p) { const k = sitOf(S, p), o = S.p[1 - p].legs.filter(l => l.up).map(l => '@' + l.d); return o.concat(k, k.slice(0, 2), k[0]); }
function planId(S, p, w) { const T = w.pl.T, a = S.sk ? S.sk[p] : sitsOf(S, p); for (const k of a) if (T[k]) return T[k]; return ''; }
const PC = new WeakMap();
function planW(S, p, w) {
  if (!w.pl) return w; const i = planId(S, p, w); if (!i || i === '0') return w; let c = PC.get(w); if (!c) PC.set(w, c = {}); if (c[i]) return c[i]; const pl = (w.pl.P && w.pl.P[i]) || PLANS[i]; if (!pl) return w;
  const o = { ...w }; for (const k in pl.m) if (k === 'eco') o.eco = w.eco.map(v => v * pl.m.eco); else if (k === 'eq') o.eq = w.eq + pl.m.eq; else o[k] = w[k] * pl.m[k]; if (pl.f) { o.f = { ...w.f }; for (const d in pl.f) o.f[d] = (o.f[d] || 0) + pl.f[d]; } return c[i] = o;
}
/* ---------- combos ----------
   whole sequences the step by step search can't see, because the steps in the middle look useless: attack, Gear on Panam (from the hand or for free with River), move it, attack again;
   and Safety Override with a small Unit thrown at a big spent one. They are played out to the end of the turn and compared with the normal turn. */
const legal = (S, p, a) => actions(S, p, true).some(z => z.k === a.k && z.u === a.u && z.t === a.t && z.d === a.d && z.i === a.i);
function combos(S, p) {
  const P = S.p[p], R = S.p[1 - p], out = []; if (S.t !== p || S.att || S.w >= 0) return out; const e = avail(P);
  if (P.saf > 0 || P.hand.includes(SAFOV) && costOf(S, p, SAFOV) <= e) { const t = R.field.filter(x => x.sp && worth(x) > 14).sort((a, b) => worth(b) - worth(a))[0]; if (t) { const u = P.field.filter(x => canAtk(S, p, x) & 2 && pw(S, x, p, 3) < pw(S, t, 1 - p, 2) && worth(x) < worth(t) - 5).sort((a, b) => worth(a) - worth(b))[0]; if (u) { const hit = { a: { k: 'atk', u: u.u, t: t.u } }; out.push(P.saf > 0 ? [hit] : [{ a: { k: 'prog', d: SAFOV } }, hit]); } } }
  const l = P.legs.find(x => x.up && x.d === PANAM); if (!l || !R.gig.length) return out; const pr = pairs(P) > 0;
  const us = P.field.filter(u => !u.g.length && u.nr <= S.n && !C[u.d].noatk && (canAtk(S, p, u) & 1 || u.sp && u.f & F_ACT)).map(u => [u, steals(bp(u)) * 10 + bp(u) + (u.d === PEPE && pr ? 25 : 0) + (C[u.d].atk ? 4 : 0)]).sort((a, b) => b[1] - a[1]).slice(0, 3).map(x => x[0]); if (!us.length) return out;
  const rv = P.legs.find(x => x.up && x.d === RIVER && !x.sp), gs = l.g.length ? uniq(l.g).map(g => [g, null]) : uniq(P.hand).filter(d => C[d].t === 'G').map(d => [d, rv && C[d].k <= 2 ? { a: { k: 'act', u: rv.u, i: 0 }, w: { hold: 1, gd: d, gt: l.u } } : { a: { k: 'gear', d, t: l.u }, w: { hold: 1 } }]);
  gs.sort((a, b) => C[b[0]].p + (b[0] === FACEP ? 2 : 0) - C[b[0]].k * .5 - C[a[0]].p - (a[0] === FACEP ? 2 : 0) + C[a[0]].k * .5);
  for (const u of us) { const pe = u.d === PEPE && pr; if (l.sp && !(pe && !u.sp)) continue; if (e - (l.sp ? 0 : 1) + (pe ? 2 : 0) < 2) continue; const hit = { a: { k: 'atk', u: u.u, t: 0 }, w: pe ? null : { hold: 1 } };
    for (const [g, st] of gs.slice(0, 3)) { const mv = { a: { k: 'act', u: l.u, i: 0 }, w: { mu: u.u, mg: g } }, x = u.sp ? [] : [hit]; out.push(x.concat(st || [], mv, hit)); if (st && x.length) out.push([pe ? { a: st.a, w: { ...st.w, hold: 0 } } : st, hit, mv, hit]); } }
  return out.slice(0, 12);
}
// plays a candidate: one move, or a whole combo; false when a step turned out to be impossible
function doD(N, p, d) { if (!d.m) { act(N, p, d); return true; } for (const x of d.m) { if (N.w >= 0) return true; if (!legal(N, p, x.a)) return false; act(N, p, [0, x.a, [], x.w]); } return true; }
const startM = (S, p, d) => { if (!d || !d.m) return d; S.mac = { n: S.n, p, s: d.m.slice(1) }; return [0, d.m[0].a, [], d.m[0].w]; };
/* ---------- search ---------- */
const CAP = 14; let CX = 0; // chance that a tried turn makes the choices inside a move differently than the plain estimate would
function explore(B, p, a, fin, ev) { // tries choice sequences of an action, returns [value, seq]
  let st = [[]], bv = -1e9, bs = [], bf = null, n = 0; const al = [];
  while (st.length && n < CAP) { const seq = st.pop(); n++; const S = clone(B), pl = seq.length; S.br = { p, seq: seq.slice(), i: 0, n: seq.map(() => 0), hid: false }; apply(S, p, a); const br = S.br; S.br = null; if (fin) fin(S); EF = null; const v = ev(S); if (CX) al.push([v, br.seq]); if (v > bv) { bv = v; bs = br.seq; bf = EF; }
    for (let j = br.seq.length - 1; j >= pl; j--) for (let i = br.n[j] - 1; i > 0; i--) st.push(br.seq.slice(0, j).concat(i)); if (st.length > 1) st.reverse(); }
  return [bv, bs, bf, al];
}
function passVal(B, p) { const S = clone(B); endFx(S); return evalS(S, p, false); }
function rank(S, p) { const B = determinize(S, p), as = actions(B, p), out = []; for (const a of as) { const r = explore(B, p, a, null, s => evalS(s, p, true)); out.push([W.q ? r[0] + qBonus(S, sig(S, p, a)) : r[0], a, r[1], r[0], r[2], r[3]]); } return out.sort((x, y) => y[0] - x[0]); }
function decide(S, p, lvl) {
  if (WP && !S.sim) W = planW(S, p, WP[p]);
  if (S.nt && S.nt[p]) return netPlay(S, p, S.nt[p]); // the network's level (net.js)
  if (S.mx && S.mac) { const M = S.mac; S.mac = null; if (M.n === S.n && M.p === p && M.s.length && legal(S, p, M.s[0].a)) { S.mac = { n: M.n, p, s: M.s.slice(1) }; return [0, M.s[0].a, [], M.s[0].w]; } }
  if (lvl && PLN.on && W.im && !S.sim && !TRN && endgame(S)) return planMove(S, p, lvl);
  const r = rank(S, p); if (!r.length) return null;
  let z0 = 0; if (W.im && (W.im.b || IMT[W.im]) && (!S.sim || IMS)) { if (r[0][0] >= 9e4) return r[0]; EF = null; const v = [[passVal(determinize(S, p), p) + (W.q ? qBonus(S, 'x') : 0), 'x']]; v[0].push(EF); let must = 0; for (const u of S.p[p].field) if (u.ma === S.n) must = 1; if (must) v.pop(); for (const x of r) v.push([x[0], sig(S, p, x[1]), x[4], x[1]]); const i = imPick(S, p, v), z = imPick.z, o = must ? 0 : 1; if (!lvl) return i < o ? null : r[i - o]; z0 = must ? -1e9 : z[0]; r.forEach((x, j) => x[0] = z[j + o]); r.sort((x, y) => y[0] - x[0]); }
  const ms = S.mx && !W.im && r[0][0] < 9e4 ? combos(S, p).map(m => ({ m })) : []; const B = determinize(S, p), pv = passVal(B, p) + (W.q ? qBonus(S, 'x') : 0); let must = null; for (const u of S.p[p].field) if (u.ma === S.n) must = r.find(x => x[1].k === 'atk' && x[1].u === u.u) || must;
  if (lvl === 2) return startM(S, p, master(S, p, r, W.im ? z0 : pv, must, ms));
  if (lvl && (r.length > 1 || W.im)) return startM(S, p, deep(S, p, r, must, ms, z0));
  if (ms.length && !must) { const T = d => { const N = clone(B), w = W; if (d && !doD(N, p, d)) return -1e9; if (N.w < 0) runTurn(N, 25); if (N.w < 0) endFx(N); W = w; return evalS(N, p, false); }; let bv = T(null) + 2, bd = null; for (const d of ms) { const v = T(d); if (v > bv) { bv = v; bd = d; } } if (bd) return startM(S, p, bd); }
  if (r[0][0] > pv + .05) return r[0]; return must || null;
}
/* ---------- planning a whole turn ----------
   One move at a time can't see that stealing the 8th Gig is right only together with stopping the attackers afterwards. So many whole turns are tried, each is played through the rival's answer up to the start of my next turn, where 7 Gigs win, and the best one is kept. */
let PLN = { on: true, k: 24, a: 3, b: 6, c: 14, m: .04 };
const VW = [0, 1, 1, 0, 0, 0, 0]; // chance to win from the table: weights learned with the habits (habits.js)
const vWin = (S, p) => { if (S.w >= 0) return S.w === p ? 1 : 0; const m = Math.max(-150, Math.min(150, evalS(S, p, true))) / 40, g = (S.p[p].gig.length - S.p[1 - p].gig.length) / 3, t = S.n / 14; return 1 / (1 + Math.exp(-(VW[0] + VW[1] * m + VW[2] * m * t + VW[3] * g + VW[4] * g * t + VW[5] * t))); };
// one move by habits; t > 0 draws it by chance, eps = chance of any legal move. null = end of the turn
function habit(S, p, t, eps) {
  W = planW(S, p, WP[p]); const r = rank(S, p); if (!r.length) return null; if (r[0][0] >= 9e4) return r[0]; EF = null; const v = [[passVal(determinize(S, p), p), 'x']]; v[0].push(EF); if (S.p[p].field.some(u => u.ma === S.n)) v.pop(); const o = v.length; for (const x of r) v.push([x[0], sig(S, p, x[1]), x[4], x[1]]);
  let i; if (eps && SR() < eps) i = SR() * v.length | 0; else { i = imPick(S, p, v); if (t) { const z = imPick.z, m = z[i], q = z.map(y => Math.exp((y - m) / t)); let s = SR() * q.reduce((a, b) => a + b); i = 0; while (i < q.length - 1 && (s -= q[i]) > 0) i++; } } if (PREC && PREC.q) { PREC.q.l = i; PREC.rows.push(PREC.q); PREC.q = null; } if (i >= o && CX && t && r[i - o][5].length > 1 && SR() < CX) { const x = r[i - o], l = x[5]; let s = 0; const q = l.map(y => { const z = Math.exp(Math.max(-30, (y[0] - x[3]) / 6)) + .03; s += z; return z; }); s *= SR(); let j = 0; while (j < l.length - 1 && (s -= q[j]) > 0) j++; return [x[0], x[1], l[j][1], x[3]]; } return i < o ? null : r[i - o];
}
// the Gig race is on: no dice left, or somebody holds 7
const endgame = S => S.ot || !S.p[0].fix.length && !S.p[1].fix.length || S.p[0].gig.length >= 7 || S.p[1].gig.length >= 7;
const real = B => { const N = clone(B); N.sim = false; N.mx = false; return N; };
function tryPlan(B, p, st) { // plays the plan and the rival's turn, returns my chance at the start of my next turn
  const N = real(B); for (const d of st) { if (N.w >= 0) break; if (legal(N, p, d[1])) { W = WP[p]; act(N, p, [0, d[1], d[2]]); } } if (N.w < 0) endTurn(N); if (N.w < 0) startTurn(N); let g = 0; while (N.w < 0 && g++ < 40) { const d = habit(N, 1 - p, 0, 0); if (!d) break; act(N, 1 - p, [0, d[1], d[2]]); } if (N.w < 0) endTurn(N); if (N.w < 0) startTurn(N);
  // no dice left: overtime comes at the end of my next turn and 7 Gigs win on the spot, so play it out
  const last = N.n + 7; while (N.w < 0 && (N.ot || N.es) && N.n < last) { let i = 0; while (N.w < 0 && i++ < 40) { const d = habit(N, N.t, 0, 0); if (!d) break; act(N, N.t, [0, d[1], d[2]]); } if (N.w < 0) endTurn(N); if (N.w < 0) startTurn(N); }
  W = WP[p]; return N.w < 0 && N.t !== p ? 1 - vWin(N, 1 - p) : vWin(N, p);
}
function planTurn(S, p, mul_) {
  const W1 = W, keep = SR, base = S.rng() * 1e9 | 0, X = PLN, c = [], seen = new Set(), add = (st, g) => { const k = st.map(d => JSON.stringify(d[1]) + d[2]).join(); if (!seen.has(k)) { seen.add(k); c.push({ st, v: 0, n: 0, g }); } };
  if (S.pln && S.pln.n === S.n && S.pln.p === p) add(S.pln.st); add([]);
  for (let k = 0; k < X.k * mul_; k++) { SR = mul(base + k * 977); const N = real(determinize(S, p)), st = []; let g = 0; while (N.w < 0 && g++ < 14) { const d = habit(N, p, k ? 1.5 : 0, k && k % 3 === 0 ? .3 : 0); if (!d) break; st.push(d); act(N, p, [0, d[1], d[2]]); } add(st, !k); }
  let q = 0; const go = (l, n) => { for (let i = 0; i < n; i++, q++) { SR = mul(base + 5e5 + q * 31); const B = determinize(S, p); B.rng = mul(base + q); for (const x of l) { SR = mul(base + 7e5 + q); const M = clone(B); M.rng = mul(base + q * 13 + 1); x.v += tryPlan(M, p, x.st); x.n++; } } l.sort((x, y) => y.v / y.n - x.v / x.n); return l; };
  const G = c.find(x => x.g) || c[0], top = (l, n) => { const o = l.slice(0, n); if (!o.includes(G)) o.push(G); return o; }; // the plain plan stays in to the end and is left only for something clearly better
  let l = top(go(c, X.a), 8); if (l.length > 1) l = top(go(l, X.b * mul_), 3); if (l.length > 1) go(l, X.c * mul_); W = W1; SR = keep; return l[0].v / l[0].n - G.v / G.n > X.m ? l[0] : G;
}
function planMove(S, p, lvl) {
  const P = S.p[p], o = S.pln; let st = o && o.n === S.n && o.p === p && o.dl === P.deck.length ? o.st : null; // a new card means a new plan
  while (st && st.length && !legal(S, p, st[0][1])) st = st.slice(1); if (!st) { const b = planTurn(S, p, lvl > 1 ? 2 : 1); st = b.st; while (st.length && !legal(S, p, st[0][1])) st = st.slice(1); }
  if (!st.length) { S.pln = null; return P.field.some(u => u.ma === S.n && targets(S, p, u).length) ? habit(S, p, 0, 0) : null; } S.pln = { n: S.n, p, st: st.slice(1), dl: P.deck.length }; return st[0];
}
function runTurn(S, max) { const p = S.t; let i = 0; while (S.w < 0 && i++ < (max || 40)) { const d = decide(S, p, 0); if (!d) break; act(S, p, d); } }
function act(S, p, d) { if (d[3]) { S.want = d[3]; try { act(S, p, [d[0], d[1], d[2]]); } finally { S.want = null; } return; } const sg = W.q || W.im || S.trk ? sig(S, p, d[1]) : ''; S.br = { p, seq: d[2] || [], i: 0, n: [], hid: false, real: 1 }; apply(S, p, d[1]); S.br = null; if (p === S.t) S.prev = sg; }
// deeper mode: play the candidates out to the end of the rival's next turn
let DK = 4, DR = 2;
let IMS = false, IML = 2, DNX = false;
function deep(S, p, r, must, ms, z0) {
  const zz = W.im ? new Map(r.map(x => [x, x[0]])) : null, zm = zz ? Math.max(z0, r[0][0]) : 0;
  const c = r.slice(0, DK); if (r.length > 1 && !zz && r[0][0] - r[1][0] > 30) c.length = 1; if (c.length === 1 && r[0][0] > 0 && r[0][0] >= 9e4) return c[0]; if (ms) c.push(...ms); c.push(null); let bi = 0, bv = -1e9;
  const seeds = []; for (let k = 0; k < DR + (ms && ms.length ? CDR : 0); k++) seeds.push(determinize(S, p));
  c.forEach((d, i) => { if (!d && must) return; let v = 0; for (const B of seeds) { const N = clone(B); if (d) { if (!doD(N, p, d)) { v -= 1e6; continue; } if (N.w < 0) runTurn(N, 25); } if (N.w < 0) endTurn(N); if (N.w < 0) startTurn(N); if (N.w < 0) runTurn(N, 25); if (zz && DNX) { if (N.w < 0) endTurn(N); if (N.w < 0) startTurn(N); } else if (N.w < 0) endFx(N); v += Math.max(-400, Math.min(400, evalS(N, p, false))); } v /= seeds.length; if (zz) v += IML * ((d ? zz.has(d) ? zz.get(d) : zm - 1 : z0) - zm); if (d && d === r[0]) v += .5; if (d && d.m) v -= CMG; if (v > bv) { bv = v; bi = i; } });
  return c[bi];
}
// master level: finish the whole game several times after each promising move and take the move that wins most
let MK = 6, MR = 10;
function finish(N, seed) { SR = mul(seed ^ 77); let g = 0; while (N.w < 0 && g++ < 70) { const p = N.t; let i = 0; while (N.w < 0 && i++ < 40) { const d = decide(N, p, 0); if (!d) break; act(N, p, d); } if (N.w < 0) endTurn(N); if (N.w < 0) startTurn(N); } return N.w; }
function master(S, p, r, pv, must, ms) {
  if (r[0][0] >= 9e4) return r[0]; const c = r.filter((x, i) => i < MK && x[0] > r[0][0] - 60).map(d => ({ d, w: 0, e: d[0] })); if (ms) for (const d of ms.slice(0, 6)) c.push({ d, w: 0, e: r[0][0] }); if (!must) c.push({ d: null, w: 0, e: pv }); if (c.length === 1) return c[0].d; const keep = SR, W1 = W, base = S.rng() * 1e9 | 0;
  for (let k = 0; k < MR; k++) { SR = mul(base + k * 31); const B = determinize(S, p); for (const x of c) { const N = clone(B); N.sim = false; N.rng = mul(base + k); W = W1; if (x.d) { if (!doD(N, p, x.d)) { x.w -= 1; continue; } } else { endTurn(N); if (N.w < 0) startTurn(N); } if (finish(N, base + k) === p) x.w++; } }
  W = W1; SR = keep; c.sort((a, b) => (b.w * 60 / MR + b.e * .35) - (a.w * 60 / MR + a.e * .35)); return c[0].d;
}
function react(S, q) {
  S.hd = true; if (WP) W = planW(S, q, WP[q]);
  for (let it = 0; it < (S.hu === q ? 20 : 6); it++) {
    const A = S.att; if (!A || A.end || S.w >= 0) return; const P = S.p[q], e = avail(P), o = [];
    for (const b of blockers(S)) o.push({ k: 'blk', u: b.u });
    if (!(P.tf & T_CALL) && e >= 1 && P.legs.some(l => !l.up)) o.push({ k: 'call' });
    for (const d of uniq(P.hand)) if (C[d].q && costOf(S, q, d) <= e) o.push({ k: 'prog', d });
    for (const l of P.legs) if (l.up && !l.sp) { const X = C[l.d].act; if (X) X.forEach((x, i) => { if (x.q && e - 1 >= x.c && (!x.can || x.can(S, q, l))) o.push({ k: 'act', u: l.u, i }); }); if (has(l, OVERW) && e >= 2) o.push({ k: 'over', u: l.u }); }
    for (const u of P.field) if (!u.sp && !u.lag) { const X = C[u.d].act; if (X) X.forEach((x, i) => { if (x.q && e >= x.c && (!x.can || x.can(S, q, u))) o.push({ k: 'act', u: u.u, i }); }); if (has(u, OVERW) && e >= 1) o.push({ k: 'over', u: u.u }); }
    if (!o.length) return; if (S.hu === q) { const a = fieldU(S, A.p, A.a), t = A.t && fieldU(S, q, A.t); if (!a) return; const x = ask(S, `Soupeř útočí: ${nm(a)} (síla ${pw(S, a, A.p, 3)}) ${t ? 'na ' + nm(t) + ` (síla ${pw(S, t, q, 2)})` : `na gigy, vezme ${steals(pw(S, a, A.p, 1))}`}`, [['Nechat projít', null]].concat(o.map(a => [actL(S, q, a), a]))); if (!x) return; act(S, q, [0, x, []]); continue; }
    if (S.nt && S.nt[q] && S.nt[q].r) { const x = netReact(S, q, o, S.nt[q]); W = planW(S, q, WP[q]); if (!x) return; act(S, q, x); continue; }
    const B = determinize(S, q); const fin = s => { if (s.w < 0) resolve(s); }, fin2 = s => { if (s.w < 0) { autoReact(s); resolve(s); } }, ev = s => evalS(s, q, true); const N = clone(B); fin(N); EF = null; let bv = ev(N) + .4, bd = null; const nf = EF;
    if (W.im && (W.im.b || IMT[W.im]) && !S.sim) { const c = o.map(a => [...explore(B, q, a, a.k === 'blk' ? fin : fin2, ev), a]), i = imPick(S, q, [[bv, 'n', nf]].concat(c.map(x => { const y = x[FX ? 4 : 3]; return [x[0], y.k === 'blk' ? 'k' + fieldU(S, q, y.u).d : sig(S, q, y), x[2]]; })), 1); if (!i) return; const x = c[i - 1]; act(S, q, [x[0], x[FX ? 4 : 3], x[1]]); continue; }
    for (const a of o) { const r = explore(B, q, a, a.k === 'blk' ? fin : fin2, ev); if (r[0] > bv) { bv = r[0]; bd = [r[0], a, r[1]]; } }
    if (!bd) return; act(S, q, bd);
  }
}
/* ---------- deck handling ---------- */
function profile(list, legs) { const f = { min: 0, pair: 0, hi: 0, even: 0, trash: 0 }; const add = (k, v, d) => { f[k] += v; }; for (const d of list.concat(legs)) { const w = C[d].pf; if (w) for (const k in w) f[k] += w[k] * (C[d].t === 'L' ? 6 : 1); } for (const k in f) f[k] = Math.min(1.6, f[k] * .09); f.pepe = list.includes(PEPE) && legs.includes(PANAM) ? 1 : 0; f.ls = list; return f; }
function parseDeck(txt) {
  const o = { name: '', legs: [], main: [], side: 0, sb: [], err: [], warn: [] }; let sec = ''; const keys = Object.keys(IX);
  for (let ln of txt.split(/\r?\n/)) { ln = ln.trim(); if (!ln) continue; if (/^#/.test(ln)) { o.name = ln.replace(/^#+\s*/, ''); continue; } const h = ln.match(/^(?:\/\/|--)?\s*(legends?|units?|gears?|programs?|sideboard|legendy|jednotky|programy)\b/i); if (h && !/^\d/.test(ln)) { sec = h[1].toLowerCase(); continue; } if (/^\/\//.test(ln)) continue;
    const m = ln.match(/^[•\-*]?\s*(\d+)\s*[x×]?\s+(.+)$/i); let n = 1, name = ln; if (m) { n = +m[1]; name = m[2]; } else if (sec !== 'legends' && sec !== 'legend' && sec !== 'legendy') { if (!o.name && !o.main.length && !o.legs.length) { o.name = ln; continue; } }
    const sd_ = sec === 'sideboard'; if (sd_) o.side += n; const k = norm(name.replace(/\s*\(\d+\)\s*$/, '')); let i = IX[k]; if (i === undefined) { const c = keys.filter(x => x.startsWith(k) || k.startsWith(x)); if (c.length === 1) i = IX[c[0]]; else if (c.length > 1) { (sd_ ? o.warn : o.err).push(`„${name}“ sedí na víc karet: ${c.map(x => C[IX[x]].n).join(' / ')}`); continue; } }
    if (i === undefined) { (sd_ ? o.warn : o.err).push(`Neznám kartu „${name}“${sd_ ? ' v sideboardu' : ''}`); continue; } if (sd_) { if (C[i].t !== 'L') for (let j = 0; j < n; j++) o.sb.push(i); } else if (C[i].t === 'L') o.legs.push(i); else for (let j = 0; j < n; j++) o.main.push(i); }
  if (o.legs.length !== 3) o.err.push(`Potřebuju 3 Legendy, je jich ${o.legs.length}`); if (o.main.length < 10 && !o.err.length) o.err.push('Balíček je prázdný');
  if (o.main.length < 40 || o.main.length > 50) o.warn.push(`Balíček má ${o.main.length} karet (povoleno 40–50)`);
  const ram = {}; o.legs.forEach(l => ram[C[l].c] = (ram[C[l].c] || 0) + 2); const ct = {}; o.main.forEach(d => ct[d] = (ct[d] || 0) + 1);
  for (const d in ct) { if (ct[d] > 3) o.warn.push(`${C[d].n}: ${ct[d]} kopie (max 3)`); if (C[d].r > (ram[C[d].c] || 0)) o.warn.push(`${C[d].n}: RAM ${C[d].r}, limit barvy je ${ram[C[d].c] || 0}`); }
  if (o.legs.some(l => /^Lucyna/.test(C[l].n))) o.warn.push('Lucyna: legalitu si ověř u organizátora, textless promo na turnaje nesmí');
  if (new Set(o.legs.map(l => C[l].s)).size < o.legs.length) o.warn.push('Dvě Legendy se stejným jménem'); o.prof = profile(o.main, o.legs); return o;
}
const okHand = h => { let s = 0, e = 0, u = 0; for (const d of h) { if (C[d].sell) s++; if (C[d].k <= 3) e++; if (C[d].t === 'U' && C[d].k <= 5) u++; } return s >= 1 && e >= 2 && u >= 1; };
// one game; first: which deck starts. Returns the result (and log when wanted)
function play(decks, seed, first, lvl, wantLog, wp, vis) {
  WP = wp || null; if (!WP) W = WD;
  const r = mul(seed); SR = mul(seed ^ 0x5bd1e995); const S = { p: [newP(), newP()], t: first, n: 0, w: -1, why: '', ot: false, es: 0, uid: 1, rng: r, log: wantLog ? [] : null, sim: false, br: null, att: null, done: false, mx: !NOMX, st: { dr: [{}, {}], pl: [{}, {}], sold: [{}, {}], gg: [0, 0], lost: [0, 0], mu: [0, 0] } };
  for (let p = 0; p < 2; p++) { const P = S.p[p], D = decks[p]; P.prof = D.prof; P.deck = shuf(D.main.slice(), r); P.legs = shuf(D.legs.slice(), r).map(d => { const l = new Un(d, S.uid++); l.up = false; return l; }); if (p === first) { P.legs[0].sp = true; P.legs[1].sp = true; } P.hand = P.deck.splice(-6); if (!okHand(P.hand)) { S.st.mu[p] = 1; P.deck = shuf(P.deck.concat(P.hand), r); P.hand = P.deck.splice(-6); } if (D.put) { const k = D.put[0]; if (k < 6) P.hand[k] = D.put[1]; else P.deck[P.deck.length - 1 - (k - 6)] = D.put[1]; } P.hand.forEach(d => S.st.dr[p][d] = 1); S.vis = vis || null; if (S.log) L(S, p, (S.st.mu[p] ? 'Mulligan, nová ruka · ' : 'Nechává si ruku · ') + P.hand.map(d => C[d].n).join(', '), 'draw'); }
  if ((lvl[0] === 3 || lvl[1] === 3) && NET) S.nt = lvl.map(l => l === 3 ? NO : null);
  if (MIND && NET) { S.dn = [MIND, MIND]; lvl.forEach((l, p) => l === 3 && mind(S, p)); }
  while (S.w < 0) { if (S.n >= 60) { win(S, 2, 'limit tahů'); break; } startTurn(S); if (S.w >= 0) break; const p = S.t; if (WP && S.log && WP[p].pl) { const x = planId(S, p, WP[p]), y = x && ((WP[p].pl.P || {})[x] || PLANS[x]); if (y) L(S, p, 'Plán: ' + y.n, 'plan'); } let i = 0; while (S.w < 0 && i++ < 60) { const d = decide(S, p, lvl[p]); if (!d) break; act(S, p, d); } if (S.w < 0) endTurn(S); }
  return { w: S.w, why: S.why, n: S.n, first, seed, ot: S.ot, g: [S.p[0].gig.length, S.p[1].gig.length], st: S.st, log: S.log };
}
