/* ---------- the network ----------
   It looks at the table and says how likely a player is to win. Everything it sees is public or in that player's own hand.
   Inputs are numbers of the lit cells (idx); two hidden layers; the decklists are summed once per game. */
const NC = C.length, NB = {}, NI = (() => { let o = 0; const a = (k, n) => { NB[k] = o; o += n; }; // blocks: one for me, one for the rival
  for (const s of ['m', 'r']) { a(s + 'D', NC); a(s + 'Rd', NC); a(s + 'Lg', NC); a(s + 'Sp', NC); a(s + 'Ge', NC); a(s + 'Tr', NC); a(s + 'Lu', NC); a(s + 'Ls', NC); a(s + 'Ld', NC); a(s + 'Pr', 20); a(s + 'Ps', 20); a(s + 'Gv', 21); a(s + 'Gd', 6); a(s + 'Gn', 13); a(s + 'Ed', 18); a(s + 'Av', 18); a(s + 'Hn', 13); a(s + 'Lx', 4); a(s + 'Fx', 6); a(s + 'Dk', 10); a(s + 'Bl', 6); a(s + 'Un', 9); a(s + 'St', 10); a(s + 'Sc', 12); a(s + 'Fl', 4); a(s + 'Pa', 5); a(s + 'Mi', 4); a(s + 'Pw', 12); }
  a('Hd', NC); a('Hk', 10); a('T', 30); a('Ph', 2); a('Ot', 4); a('Df', 17); a('Ev', 24); a('Th', 9); return o; })();
const NK = 6, FI = new Uint16Array(600), FD = new Float32Array(NK); // dense inputs
const DIX = { 4: 0, 6: 1, 8: 2, 10: 3, 12: 4, 20: 5 };
let FE = 0, FF = null; // the plain estimate of the table and its details, left over from feats
function feats(S, me, end) { // end: my turn is over (endFx done), otherwise I am on the move
  let n = 0; const p = S.t, up = (x, m) => x < 0 ? 0 : x > m ? m : x; let stl = [0, 0], blks = [0, 0];
  for (let q = 0; q < 2; q++) {
    const P = S.p[q ? 1 - me : me], pi = q ? 1 - me : me, b = q ? 'r' : 'm', B = k => NB[b + k]; const Rd = B('Rd'), Lg = B('Lg'), Sp = B('Sp'), Ge = B('Ge'), Tr = B('Tr'), Pr = B('Pr'), Ps = B('Ps'); let nr = 0, tp = 0;
    for (const u of P.field) { const w = end ? bp(u) : pw(S, u, pi), x = up(w, 19); FI[n++] = (u.sp ? Sp : u.lag && !end ? Lg : Rd) + u.d; FI[n++] = (u.sp ? Ps : Pr) + x; for (const g of u.g) FI[n++] = Ge + g; if (!u.sp && blk(u)) blks[q]++; const next = pi === p ? !u.sp || u.nr <= S.n + 2 : !u.sp || u.nr <= S.n + 1; if (next && !C[u.d].noatk && u.d !== LOWLIFE) stl[q] += steals(w); if (u.nr > S.n) nr++; tp += w; }
    for (const d of P.trash) FI[n++] = Tr + d;
    let dn = 0, rdL = 0; for (const l of P.legs) { FI[n++] = (l.up ? l.sp ? B('Ls') : B('Lu') : B('Ld')) + l.d; if (!l.up) dn++; if (!l.sp) rdL++; for (const g of l.g) FI[n++] = Ge + g; }
    for (const g of P.gig) { FI[n++] = B('Gv') + vl(g); FI[n++] = B('Gd') + DIX[sd(g)]; }
    FI[n++] = B('Gn') + up(P.gig.length, 12); FI[n++] = B('Ed') + up(P.ed + P.es + P.legs.length, 17); FI[n++] = B('Av') + up(P.ed + rdL, 17); FI[n++] = B('Hn') + up(P.hand.length, 12); FI[n++] = B('Lx') + dn; for (const d of P.fix) FI[n++] = B('Fx') + DIX[d]; FI[n++] = B('Dk') + up(P.deck.length / 4 | 0, 9); FI[n++] = B('Bl') + up(blks[q], 5); FI[n++] = B('Un') + up(P.field.length, 8); FI[n++] = B('St') + up(stl[q], 9); FI[n++] = B('Sc') + up((sc(P) + 5) / 5 | 0, 11);
    if (nr) FI[n++] = B('Fl') + up(nr, 3); FI[n++] = B('Pa') + up(pairs(P), 4); FI[n++] = B('Mi') + up(minG(P), 3); FI[n++] = B('Pw') + up(tp / 5 | 0, 11);
  }
  const M = S.p[me], R = S.p[1 - me], ec = M.ed + M.es + M.legs.length; for (const d of M.hand) { FI[n++] = NB.Hd + d; FI[n++] = NB.Hk + up(C[d].k - ec + 5, 9); }
  FI[n++] = NB.T + up(S.n, 29); FI[n++] = NB.Ph + (end ? 1 : 0); if (S.ot) FI[n++] = NB.Ot; if (S.es) FI[n++] = NB.Ot + 1; if (!end && !(M.tf & T_SOLD)) FI[n++] = NB.Ot + 2; if (!end && !(M.tf & T_CALL)) FI[n++] = NB.Ot + 3;
  const df = M.gig.length - R.gig.length; FI[n++] = NB.Df + up(df + 8, 16); EF = null; FE = evalS(S, me, !end); FF = EF; const e = Math.max(-150, Math.min(150, FE)), th = EF ? EF[1] : 0; FI[n++] = NB.Ev + up(Math.round(e / 10) + 12, 23); FI[n++] = NB.Th + up(Math.round(th), 8);
  FD[0] = e / 40; FD[1] = df / 3; FD[2] = (stl[0] - blks[1]) / 3; FD[3] = (stl[1] - blks[0]) / 3; FD[4] = (M.hand.length - R.hand.length) / 4; FD[5] = S.n / 14; return n;
}
let NET = null; // {h1, h2, w1 (NI*h1), d1 (NK*h1), b1, w2, b2, w3, b3, c}
const lsOf = P => P.prof.ls || (P.prof.ls = P.deck.concat(P.hand, P.trash, ...P.field.map(u => u.L ? u.g : [u.d, ...u.g]), ...P.legs.map(l => l.g))); // a game saved before the network came
const netAcc = (N, S, me) => { const a = S.p[me].prof, b = S.p[1 - me].prof; lsOf(S.p[0]); lsOf(S.p[1]); let c = N.c.get(a); if (!c) N.c.set(a, c = new Map()); let v = c.get(b); if (!v) { v = Float32Array.from(N.b1); const h = N.h1; [[a, NB.mD], [b, NB.rD]].forEach(([f, o]) => { for (const d of new Set(f.ls)) { const k = (o + d) * h; for (let i = 0; i < h; i++) v[i] += N.w1[k + i]; } }); c.set(b, v); } return v; };
function netL(N, S, me, end) { // log odds of my win
  const n = feats(S, me, end), h = N.h1, a = N.a, w = N.w1; a.set(netAcc(N, S, me)); for (let j = 0; j < n; j++) { const k = FI[j] * h; for (let i = 0; i < h; i++) a[i] += w[k + i]; } for (let j = 0; j < NK; j++) { const x = FD[j], k = j * h; for (let i = 0; i < h; i++) a[i] += x * N.d1[k + i]; }
  let o = N.b3; for (let j = 0; j < N.h2; j++) { let s = N.b2[j]; const k = j * h; for (let i = 0; i < h; i++) if (a[i] > 0) s += a[i] * N.w2[k + i]; if (s > 0) o += s * N.w3[j]; } return o;
}
const netMk = (h1, h2, f) => { let o = 0; const t = n => f.subarray(o, o += n); return { h1, h2, w1: t(NI * h1), d1: t(NK * h1), b1: t(h1), w2: t(h1 * h2), b2: t(h2), w3: t(h2), b3: t(1)[0], a: new Float32Array(h1), c: new WeakMap() }; };
// overtime can end the game together with my turn
const otWin = (S, p) => { if (S.es >= 2 && !S.ot) for (const q of [p, 1 - p]) if (S.p[q].gig.length >= 7) return q; return -1; };
// a fresh game without a log
function deal0(decks, seed, first) {
  const r = mul(seed); SR = mul(seed ^ 0x5bd1e995); const S = { p: [newP(), newP()], t: first, n: 0, w: -1, why: '', ot: false, es: 0, uid: 1, rng: r, log: null, sim: false, br: null, att: null, done: false, mx: false, st: null };
  for (let p = 0; p < 2; p++) { const P = S.p[p], D = decks[p]; P.prof = D.prof; P.deck = shuf(D.main.slice(), r); P.legs = shuf(D.legs.slice(), r).map(d => { const l = new Un(d, S.uid++); l.up = false; return l; }); if (p === first) { P.legs[0].sp = true; P.legs[1].sp = true; } P.hand = P.deck.splice(-6); if (!okHand(P.hand)) { P.deck = shuf(P.deck.concat(P.hand), r); P.hand = P.deck.splice(-6); } }
  return S;
}
// plays a game and shows positions to rec(S, player, end); mv = [move chooser of player 0, of player 1]: (S, p) -> move or null
function watch(S, mv, rec) {
  while (S.w < 0) { if (S.n >= 60) { win(S, 2, ''); break; } startTurn(S); if (S.w >= 0) break; const p = S.t; rec(S, p, 0, 0); let i = 0; while (S.w < 0 && i++ < 60) { const d = mv[p](S, p); if (!d) break; act(S, p, d); if (S.w < 0) rec(S, p, 0, i); }
    if (S.w < 0) { const N = clone(S); endFx(N); if (N.w < 0 && otWin(N, p) < 0) rec(N, p, 1, i); endTurn(S); } }
  return S.w;
}
const netV = (N, S, p, end) => S.w >= 0 ? (S.w === p ? 12 : S.w === 2 ? 0 : -12) : netL(N, S, p, end);
// the state after ending the turn now
const netEnd = (N, B, p) => { const E = clone(B); endFx(E); if (E.w >= 0) return netV(N, E, p, 1); const o = otWin(E, p); return o < 0 ? netL(N, E, p, 1) : o === p ? 12 : -12; };
// one move: h = how much the habits count, g = how much the network counts. [value, action, choices]
function netMove(S, p, o, t, eps) {
  W = planW(S, p, WP[p]); const B = determinize(S, p), as = actions(B, p); if (!as.length) return null; const N = o.net, v = [], r = []; let must = false; for (const u of S.p[p].field) if (u.ma === S.n) must = true;
  FE = -1e5; FF = null; const nl = [netEnd(N, B, p)]; v.push([FE, 'x', FF]);
  for (const a of as) {
    let st = [[]], bn = -1e9, bs = [], be = 0, bf = null, n = 0; // every way to make the choices of this move
    while (st.length && n < CAP) { const seq = st.pop(); n++; const M = clone(B), pl = seq.length; M.br = { p, seq: seq.slice(), i: 0, n: seq.map(() => 0), hid: false }; apply(M, p, a); const br = M.br; M.br = null; FF = null; let x; if (M.w >= 0) { x = M.w === p ? 12 : M.w === 2 ? 0 : -12; FE = x * 1e4; } else x = netL(N, M, p, 0); if (x > bn) { bn = x; bs = br.seq; be = FE; bf = FF; } if (x >= 12) break;
      for (let j = br.seq.length - 1; j >= pl; j--) for (let i = br.n[j] - 1; i > 0; i--) st.push(br.seq.slice(0, j).concat(i)); if (st.length > 1) st.reverse(); }
    if (bn >= 12) return [1e5, a, bs]; v.push([be, sig(S, p, a), bf]); nl.push(bn); r.push([bn, a, bs]);
  }
  let bi = 0; if (eps && SR() < eps) bi = SR() * nl.length | 0; else { imPick(S, p, v); const z = nl.map((x, i) => o.g * x + o.h * imPick.z[i]); if (must) z[0] = -1e9; for (let i = 1; i < z.length; i++) if (z[i] > z[bi]) bi = i; if (t) { const m = z[bi], q = z.map(y => Math.exp((y - m) / t)); let x = SR() * q.reduce((a, b) => a + b); bi = 0; while (bi < q.length - 1 && (x -= q[bi]) > 0) bi++; } }
  return bi ? r[bi - 1] : null;
}
// a whole turn: many turns are tried, the network judges the table after each; the best few are played on through the rival's answer
const sg = x => 1 / (1 + Math.exp(-x));
// with the second network the planner tries its turns, and guesses the rival's, by habits corrected by it
const PW_ = new WeakMap(), poW = w => { if (w.po || w.im === 'o7') return w; let x = PW_.get(w); if (!x) PW_.set(w, x = { ...w, po: 1 }); return x; };
const withPol = f => (...a) => { if (!POL || !WP) return f(...a); const w = WP, W1 = W; WP = w.map(poW); W = poW(W1); try { return f(...a); } finally { WP = w; W = W1; } };
const fxd = (f, k) => (...a) => { const z = FX; FX = a[k].fx ? 1 : z; try { return f(...a); } finally { FX = z; } }; const netTurn = fxd(withPol(netTurn0), 2);
/* Combos: cards that prepare the table for a removal card (Floor It before Les Élémens, Wakako before Pyramid Song, ...). A small search over such plays only, all choices tried;
   the best ones become turns the planner has to think about. o.cb = how many. S.want tells an effect what the plan wants: wk = unit for Wakako's -2, gg = gig change */
const cidx = n => C.findIndex(c => c.n === n), CB_P = new Set(['Floor It', 'Pyramid Song', 'Towerfall', 'Les Élémens', 'Detonate', 'Trust No One', 'Nocturne OP55 N1', 'Chrome Reverie', 'Cyberpsychosis', 'Peace Offering', 'Memory Relapse'].map(cidx)), CB_U = new Set(["Royce: Don't Call Me Simon", 'Maman Brigitte: Spirit of Death'].map(cidx)), WAKA = cidx('Wakako Okada: Peace and Harmony'), ALTK = cidx('Alt Cunningham: Soulkiller Architect');
function allWays(B, p, a, w) { const out = []; let st = [[]], n = 0; while (st.length && n < 14) { const seq = st.pop(), M = clone(B), pl = seq.length; n++; M.br = { p, seq: seq.slice(), i: 0, n: seq.map(() => 0), hid: false }; M.want = w || null; apply(M, p, a); const br = M.br; M.br = null; M.want = null; out.push([M, br.seq]); for (let j = br.seq.length - 1; j >= pl; j--) for (let i = br.n[j] - 1; i > 0; i--) st.push(br.seq.slice(0, j).concat(i)); if (st.length > 1) st.reverse(); } return out; }
function comboTurns(S, p, o, N) {
  const q = 1 - p, B0 = determinize(S, p); if (!B0.p[q].field.length) return []; const best = []; let L = [{ M: B0, st: [] }];
  for (let dep = 1; dep <= 3 && L.length; dep++) { const nx = []; for (const x of L) { const M = x.M, P = M.p[p], A_ = []; for (const a of actions(M, p)) { if (a.k === 'prog' && CB_P.has(a.d) || a.k === 'unit' && CB_U.has(a.d)) A_.push([a]); else if (a.k === 'act') { const u = find(M, a.u)[1].d; if (u === ALTK) A_.push([a]); else if (u === WAKA) P.gig.forEach((g, i) => { if (vl(g) > 1 && vl(g) <= 3) A_.push([a, { gg: [p, i, 1] }]); }); } else if (a.k === 'call' && P.legs.some(l => !l.up && l.d === WAKA)) for (const r of M.p[q].field) A_.push([a, { wk: r.u }]); }
      for (const [a, w] of A_) for (const [R, seq] of allWays(M, p, a, w)) { if (R.w >= 0 && R.w !== p) continue; nx.push({ M: R, st: x.st.concat([w ? [0, a, seq, w] : [0, a, seq]]), v: R.w === p ? 12 : netL(N, R, p, 0) }); } }
    nx.sort((a, b) => b.v - a.v); best.push(...nx.slice(0, dep > 1 ? 6 : 2)); L = nx.filter(x => x.M.w < 0).slice(0, dep === 1 ? 24 : 8); }
  best.sort((a, b) => b.v - a.v); return best.slice(0, o.cb).map(x => { const M = real(x.M), st = x.st; let g = 0; W = WP[p]; while (M.w < 0 && g++ < 14) { const d = habit(M, p, 0, 0); if (!d) break; st.push([0, d[1], d[2]]); act(M, p, [0, d[1], d[2]]); } return st; });
}
const wnt = d => d[3] && typeof d[3] === 'object' ? [0, d[1], d[2], d[3]] : [0, d[1], d[2]];
const FIXC = new Set(['Dexter DeShawn: Off the Grid', 'Wakako Okada: Peace and Harmony', 'Padre: Man of the Cross', 'Muamar Reyes: El Capitán'].map(n => C.findIndex(c => c.n === n))); // Legends worth calling in the rival's turn
function netTurn0(S, p, o) {
  const W1 = W, keep = SR, base = S.rng() * 1e9 | 0, c = [], seen = new Set(), N = o.net, add = (st, g) => { const k = st.map(d => JSON.stringify(d[1]) + d[2] + (d[3] && typeof d[3] === 'object' ? JSON.stringify(d[3]) : '')).join(); if (!seen.has(k)) { seen.add(k); c.push({ st, v: 0, n: 0, g }); } };
  add([]); for (let k = 0; k < o.k; k++) { SR = mul(base + k * 977); const M = real(determinize(S, p)), st = []; let g = 0; while (M.w < 0 && g++ < 16) { CX = k ? o.cx || 0 : 0; const d = o.nm && k % 2 ? netMove(M, p, o.nm, k > 1 ? o.nt || 1 : 0) : habit(M, p, k ? o.t || 1.5 : 0, k && k % 3 === 0 ? .3 : 0); CX = 0; if (!d) break; st.push(d); act(M, p, [0, d[1], d[2]]); } add(st, !k); }
  // qz: each tried turn also in a version that keeps an answer for the rival's turn: a Quick card with the Eddies for it, or a ready Legend with a Quick ability (River with a cheap Gear in the hand, Dum Dum)
  if (o.qz) { const has_ = M => M.p[p].hand.some(d => C[d].q) || lgQ(M, false) || clQ(M, false), keep_ = M => { const P = M.p[p], e = avail(P); return P.hand.some(d => C[d].q && costOf(M, p, d) <= e) || lgQ(M, true) || clQ(M, true); }, clQ = (M, rd) => o.qz > 2 && (!rd || avail(M.p[p]) >= 1) && M.p[p].legs.some(l => !l.up && FIXC.has(l.d)), lgQ = (M, rd) => { const P = M.p[p], e = avail(P); return P.legs.some(l => l.up && !(rd && l.sp) && C[l.d].act && C[l.d].act.some(x => x.q && e - 1 >= x.c && (!x.can || x.can(M, p, l)))); };
    if (has_(S)) for (const x of c.slice()) { let M = real(determinize(S, p)); const st = []; for (const d of x.st) { if (M.w >= 0 || !legal(M, p, d[1])) continue; const R = clone(M); R.sim = M.sim; R.mx = false; W = WP[p]; act(R, p, [0, d[1], d[2]]); if (R.w >= 0 || keep_(R) || !keep_(M)) { st.push(d); M = R; } } const n = c.length; if (M.w >= 0 || keep_(M)) add(st); if (c.length > n) c[n].z = 1; } W = W1; }
  if (o.cb) { for (const st of comboTurns(S, p, o, N)) { const m = c.length; add(st); if (c.length > m) c[m].cz = 1; } W = W1; }
  const must = S.p[p].field.some(u => u.ma === S.n); if (must && c.length > 1) c.shift();
  const run = (M, st) => { for (const d of st) { if (M.w >= 0) break; if (legal(M, p, d[1])) { W = WP[p]; act(M, p, wnt(d)); } } W = WP[p]; };
  const s1 = (M, x) => { run(M, x.st); return sg(M.w >= 0 ? netV(N, M, p, 1) : netEnd(N, M, p)); };
  const s2 = (M, x) => { run(M, x.st); if (M.w < 0) endTurn(M); if (M.w < 0) startTurn(M);
    if (o.j > 1 && M.w < 0) { let v = 1; const q = 1 - p, k0 = SR; for (let j = 0; j < o.j; j++) { const R = clone(M); R.sim = false; R.mx = false; R.rng = mul(base + x.n * 41 + 3); SR = mul(base + x.n * 97 + j * 13); let g = 0; while (R.w < 0 && g++ < 40) { const d = habit(R, q, j ? 1.2 : 0, 0); if (!d) break; act(R, q, [0, d[1], d[2]]); } W = WP[q]; const y = 1 - sg(R.w >= 0 ? netV(N, R, q, 1) : netEnd(N, R, q)); if (y < v) v = y; } SR = k0; return v; } // the rival picks the best of several answers
    let g = 0; const q = 1 - p; while (M.w < 0 && g++ < 40) { const d = o.rp ? netMove(M, q, o.nm) : habit(M, q, 0, 0); if (!d) break; if (o.see) { const c = x.c || (x.c = {}), y = sig(M, q, d[1]), z = x.n; if (!c[y] || c[y][1] !== z) c[y] = [(c[y] ? c[y][0] : 0) + 1, z]; } act(M, q, [0, d[1], d[2]]); } if (o.d2 === 2) { if (M.w < 0) endTurn(M); if (M.w < 0) startTurn(M); W = WP[p]; return sg(netV(N, M, p, 0)); } W = WP[q]; return 1 - sg(M.w >= 0 ? netV(N, M, q, 1) : netEnd(N, M, q)); };
  let q = 0; const go = (l, n, f) => { for (let i = 0; i < n; i++, q++) { SR = mul(base + 5e5 + q * 31); const B = determinize(S, p); for (const x of l) { SR = mul(base + 7e5 + q); const M = clone(B); M.sim = false; M.mx = false; M.rng = mul(base + q * 13 + 1); x.v += f(M, x); x.n++; } } l.sort((x, y) => y.v / y.n - x.v / x.n); return l; };
  const G = c.find(x => x.g) || c[0]; let l = c.length > 1 ? go(c, o.a, s1) : c; if (o.b && l.length > 1) { l = l.slice(0, o.m || 5); if (!l.includes(G)) l.push(G); if (o.cb) { let n = 3; for (const x of c) if (x.cz && n > 0 && !l.includes(x)) { l.push(x); n--; } } if (o.qz > 1) { let n = 2; for (const x of c) if (x.z && n > 0 && !l.includes(x)) { l.push(x); n--; } } for (const x of l) { x.s = x.v / x.n; x.v = 0; x.n = 0; } l = go(l, o.b, s2); if (o.mx) { for (const x of l) x.v += o.mx * x.s * x.n; l.sort((x, y) => y.v / y.n - x.v / x.n); } }
  if (o.po && l.length > 1) { // the best few turns are finished many times by the quick player
    l = l.slice(0, o.pm || 4); if (!l.includes(G)) l.push(G); for (const x of l) { x.u = x.v / x.n; x.f = 0; }
    for (let i = 0; i < o.po; i++) { SR = mul(base + 9e5 + i * 31); const B = determinize(S, p); for (const x of l) { SR = mul(base + 11e5 + i); const M = clone(B); M.sim = false; M.mx = false; M.rng = mul(base + i * 17 + 3); run(M, x.st); if (M.w < 0) endTurn(M); if (M.w < 0) startTurn(M); const w = M.w < 0 ? finish(M, base + i) : M.w; x.f += w === p ? 1 : w === 2 ? .5 : 0; } }
    for (const x of l) { x.v = (x.f + (o.pw || 0) * x.u / (1 + (o.mx || 0))) / (o.po + (o.pw || 0)); x.n = 1; } l.sort((x, y) => y.v - x.v); }
  W = W1; SR = keep; const wn = l[0] === G || l[0].v / l[0].n - G.v / G.n <= (o.e || 0) ? G : l[0]; if (o.hk) o.hk(S, c, wn, run); if (o.see && wn.c) S.pr = { n: S.n, c: Object.entries(wn.c).map(([k, v]) => [k, v[0] / wn.n]).sort((a, b) => b[1] - a[1]) }; return wn;
}
function netPlay(S, p, o) {
  const P = S.p[p], z = S.pln; let st = z && z.n === S.n && z.p === p && z.dl === P.deck.length ? z.st : null; while (st && st.length && !legal(S, p, st[0][1])) st = st.slice(1);
  if (!st) { st = netTurn(S, p, o).st; while (st.length && !legal(S, p, st[0][1])) st = st.slice(1); }
  if (!st.length) { S.pln = null; return P.field.some(u => u.ma === S.n && targets(S, p, u).length) ? habit(S, p, 0, 0) : null; } S.pln = { n: S.n, p, st: st.slice(1), dl: P.deck.length }; return st[0];
}
/* Learning from its own thinking: at the start of a turn it plays the turn K times by chance in the same hidden world, lets the rival answer and asks the network how it stands.
   Habits of the better turns grow, those of the worse ones fade. o: {im, net, k, t, from, to, seed, dens} */
function thinkRun(o) {
  const g = {}, U = wI(o.im), N = o.net; let gm = 0, n = 0, dec = 0, sdv = 0, gn = 0;
  for (let i = o.from; i < o.to; i++) {
    const sd = o.seed + i * 7919, r = mul(sd ^ 0x9e1), a = anyD(r, 1), b = anyD(r, 1), wp = [a, b].map(d => d.o7 && r() < .4 ? WO7 : U); WP = wp; W = wp[0]; const S = deal0([a, b], sd, i & 1), rr = mul(sd ^ 55);
    while (S.w < 0 && S.n < 60) {
      startTurn(S); if (S.w >= 0) break; const p = S.t, q = 1 - p;
      if (wp[p] === U && rr() < o.dens) {
        const keep = SR, B = determinize(S, p), s0 = rr() * 1e9 | 0, L = [], V = [];
        for (let k = 0; k < o.k; k++) {
          const M = clone(B); M.sim = false; M.mx = false; M.rng = mul(s0); SR = mul(s0 + 1); const tr = { p: 1 << p, t: o.t, d: [], r: mul(s0 + 7 + k * 101) }; TRN = tr; W = wp[p]; try { let j = 0; while (M.w < 0 && j++ < 40) { const d = decide(M, p, 0); if (!d) break; act(M, p, d); } } finally { TRN = null; }
          if (M.w < 0) endTurn(M); if (M.w < 0) startTurn(M); let j = 0; while (M.w < 0 && j++ < 40) { const d = habit(M, q, 0, 0); if (!d) break; act(M, q, [0, d[1], d[2]]); } W = wp[q]; V.push(1 - sg(M.w >= 0 ? netV(N, M, q, 1) : netEnd(N, M, q))); L.push(tr.d);
        }
        SR = keep; const s = V.reduce((x, y) => x + y), m = s / o.k; n++; let vv = 0;
        for (let k = 0; k < o.k; k++) { const A = (V[k] - m) * o.k / (o.k - 1); vv += A * A; if (!A) continue; for (const d of L[k]) { dec++; const z = d[3], bi = d[4], F = d[5]; for (let y = 0; y < F.length; y++) { const c = ((y === bi ? 1 : 0) - z[y]) * A / o.t; if (c < 1e-8 && c > -1e-8) continue; gm += c * F[y][0]; for (const h of F[y][1]) g[h] = (g[h] || 0) + c; } } } sdv += Math.sqrt(vv / o.k);
      }
      W = wp[p]; let j = 0; while (S.w < 0 && j++ < 60) { const d = habit(S, p, rr() < .3 ? .7 : 0, 0); if (!d) break; act(S, p, [0, d[1], d[2]]); } if (S.w < 0) endTurn(S);
    } gn++;
  }
  return { g, gm, cg: [0, 0, 0, 0, 0, 0, 0], dec: dec || 1, n, win: 0, sdv, gn };
}
// the answer to an attack: each option is played on to the end of the rival's turn and the network judges the table
const netReact = fxd(withPol(netReact0), 3);
function netReact0(S, q, o, X) {
  const p = 1 - q, W1 = W, keep = SR, base = S.rng() * 1e9 | 0, N = X.net, c = [{ a: null, v: 0 }]; { const B = determinize(S, q), fin = s => { if (s.w < 0) resolve(s); }, fin2 = s => { if (s.w < 0) { autoReact(s); resolve(s); } }; for (const a of o) c.push({ a, sq: explore(B, q, a, a.k === 'blk' ? fin : fin2, s => evalS(s, q, true))[1], v: 0 }); }
  for (let i = 0; i < X.r; i++) { SR = mul(base + i * 31); const B = determinize(S, q); for (const x of c) { SR = mul(base + 7e5 + i); const M = clone(B); M.sim = false; M.mx = false; M.rng = mul(base + i * 13 + 1); W = WP[q]; if (x.a) act(M, q, [0, x.a, x.sq]); if (M.w < 0 && M.att) { if (x.a && x.a.k !== 'blk') autoReact(M); resolve(M); } let g = 0; while (M.w < 0 && g++ < 40) { const d = habit(M, p, 0, 0); if (!d) break; act(M, p, [0, d[1], d[2]]); } W = WP[p]; x.v += 1 - sg(M.w >= 0 ? netV(N, M, p, 1) : netEnd(N, M, p)); } }
  W = W1; SR = keep; let b = c[0]; for (const x of c) if (x.v > b.v + (b.a ? 0 : .004 * X.r)) b = x; return b.a ? [0, b.a, b.sq] : null;
}
const NO = { net: null, k: 16, a: 4, b: 8, mx: 1, d2: 1, r: 6 };
const NOG = { ...NO, k: 32, a: 6, b: 16, r: 12, see: 1 }; // more thinking against a human
const setNet = N => { NET = N; NO.net = NOG.net = N; };
const netText = t => { const u = netUnpack(t); if (u) setNet(netMk(u.h1, u.h2, u.f)); return u; };
/* ---------- the network learns ----------
   geneRun: games in which every turn is picked from K tried ones after the best of J answers of the rival. What it saw is returned as rows: lit cells, dense inputs, target. */
function geneRun(o) {
  const N = o.net, U = o.w, K = o.K || 6, J = o.J || 3, I = [], O = [0], D = [], Y = []; let games = 0;
  const put = (S, p, y) => { const n = feats(S, p, 1); for (let j = 0; j < n; j++) I.push(FI[j]); for (const d of deckIdx(S.p[p])) I.push(NB.mD + d); for (const d of deckIdx(S.p[1 - p])) I.push(NB.rD + d); O.push(I.length); for (let j = 0; j < NK; j++) D.push(FD[j]); Y.push(y); };
  const turn = (M, q, t, e) => { const st = []; let j = 0; while (M.w < 0 && j++ < 40) { const d = habit(M, q, t, e); if (!d) break; act(M, q, [0, d[1], d[2]]); st.push(d); } return st; }, kyo = st => st.map(d => JSON.stringify(d[1]) + d[2]).join();
  const E_ = (M, p) => { const E = clone(M); endFx(E); return E.w < 0 && otWin(E, p) < 0 ? E : null; };
  for (let i = o.from; i < o.to; i++) {
    const sd = o.seed + i * 7919, r = mul(sd ^ 0x3c1), a = anyD(r, 1), b = anyD(r, 1), wp = [a, b].map(d => d.o7 && r() < .3 ? WO7 : U); WP = wp; W = wp[0]; const S = deal0([a, b], sd, i & 1), rr = mul(sd ^ 77), R = [], exl = rr() < .5 ? 0 : .05; const rd = (Z, p, o) => { const f = Z.p[p].prof; return Z !== S ? f.hi > f.min && f.hi > f.pair ? Math.max(...o) : Math.min(...o) : rr() < .3 ? o[rr() * o.length | 0] : netDie(N, Z, p, o, 6); }; DIE = [rd, rd];
    while (S.w < 0 && S.n < 60) { startTurn(S); if (S.w >= 0) break; const p = S.t, q = 1 - p, keep = SR, B = determinize(S, p), s0 = rr() * 1e9 | 0, seen = new Set(); let bv = -1, bs = null;
      for (let k = 0; k < K; k++) { const M = clone(B); M.sim = false; M.mx = false; M.rng = mul(s0); SR = mul(s0 + 1 + k * 31); W = wp[p]; const st = turn(M, p, k ? 1.4 : 0, k && k % 3 === 0 ? .25 : 0), ky = kyo(st); if (seen.has(ky)) continue; seen.add(ky); let v; const fw = () => M.w === p ? 1 : M.w === 2 ? .5 : 0;
        if (M.w >= 0) v = fw(); else { const E = E_(M, p); endTurn(M); M.rng = mul(s0 + 5); if (M.w < 0) startTurn(M); if (M.w >= 0) v = fw(); else { v = 1; const s2 = new Set(); for (let j = 0; j < J; j++) { const M2 = clone(M); M2.sim = false; M2.mx = false; M2.rng = mul(s0 + 9); SR = mul(s0 + 999 + j * 17); const s_ = kyo(turn(M2, q, j ? 1.2 : 0, 0)); if (s2.has(s_)) continue; s2.add(s_); W = wp[q]; const x = 1 - sg(M2.w >= 0 ? netV(N, M2, q, 1) : netEnd(N, M2, q)); if (x < v) v = x; } } if (E) { W = wp[p]; put(E, p, v); } }
        if (v > bv + (k ? .004 : 0)) { bv = v; bs = st; } }
      SR = keep; W = wp[p]; let ok = true; if (exl && rr() < exl) bs = []; for (const d of bs) { if (S.w >= 0) break; if (!legal(S, p, d[1])) { ok = false; break; } act(S, p, [0, d[1], d[2]]); } if (S.w < 0 && (!ok || S.p[p].field.some(u => u.ma === S.n) || !bs.length && exl)) turn(S, p, 0, 0);
      if (S.w < 0) { const E = E_(S, p); if (E) { W = wp[p]; put(E, p, 9); R.push(Y.length - 1, p); } endTurn(S); } }
    for (let j = 0; j < R.length; j += 2) Y[R[j]] = S.w === R[j + 1] ? 1 : S.w > 1 || S.w < 0 ? .5 : 0; games++;
  }
  DIE = null; return { I: Uint16Array.from(I), O: Uint32Array.from(O), D: Float32Array.from(D), Y: Float32Array.from(Y), games };
}
// weights in one row, the same order as netMk
const netSize = (h1, h2) => NI * h1 + NK * h1 + h1 + h1 * h2 + h2 + h2 + 1;
// Adam on small batches; only the rows of lit cells are touched
function sgdMk(f, h1, h2) { return { f, h1, h2, M: new Float32Array(f.length), V: new Float32Array(f.length), g: new Float32Array(f.length), t: new Uint8Array(NI), a: new Float32Array(h1), z: new Float32Array(h2), ga: new Float32Array(h1), k: 0 }; }
function sgdRun(T, rows, lr, wd, bs) { // rows: [{I, O, D, Y, s}] in random order. Returns the mean loss
  const { f, h1, h2, M, V, g, t, a, z, ga } = T, oD = NI * h1, oB = oD + NK * h1, o2 = oB + h1, oB2 = o2 + h1 * h2, o3 = oB2 + h2, oB3 = o3 + h2; let L = 0, tl = [];
  const ad = (o, n, w, inv) => { for (let i = o; i < o + n; i++) { const x = g[i] * inv; M[i] = .9 * M[i] + .1 * x; V[i] = .999 * V[i] + .001 * x * x; f[i] -= lr * (M[i] / (Math.sqrt(V[i]) + 1e-5) + w * f[i]); g[i] = 0; } };
  for (let q = 0, c = 0; q < rows.length; q++) {
    const [R, s] = rows[q], e0 = R.O[s], e1 = R.O[s + 1]; for (let i = 0; i < h1; i++) a[i] = f[oB + i]; for (let k = e0; k < e1; k++) { const w = R.I[k] * h1; for (let i = 0; i < h1; i++) a[i] += f[w + i]; } for (let j = 0; j < NK; j++) { const x = R.D[s * NK + j], w = oD + j * h1; for (let i = 0; i < h1; i++) a[i] += x * f[w + i]; } for (let i = 0; i < h1; i++) if (a[i] < 0) a[i] = 0;
    let o = f[oB3]; for (let j = 0; j < h2; j++) { let v = f[oB2 + j]; const w = o2 + j * h1; for (let i = 0; i < h1; i++) v += a[i] * f[w + i]; z[j] = v > 0 ? v : 0; o += z[j] * f[o3 + j]; }
    const p = 1 / (1 + Math.exp(-o)), y = R.Y[s], e = p - y; L -= y * Math.log(p + 1e-7) + (1 - y) * Math.log(1 - p + 1e-7);
    g[oB3] += e; ga.fill(0); for (let j = 0; j < h2; j++) if (z[j] > 0) { g[o3 + j] += e * z[j]; const d = e * f[o3 + j], w = o2 + j * h1; g[oB2 + j] += d; for (let i = 0; i < h1; i++) { g[w + i] += d * a[i]; ga[i] += d * f[w + i]; } }
    for (let i = 0; i < h1; i++) { if (a[i] <= 0) ga[i] = 0; g[oB + i] += ga[i]; } for (let j = 0; j < NK; j++) { const x = R.D[s * NK + j], w = oD + j * h1; for (let i = 0; i < h1; i++) g[w + i] += x * ga[i]; } for (let k = e0; k < e1; k++) { const r = R.I[k], w = r * h1; if (!t[r]) { t[r] = 1; tl.push(r); } for (let i = 0; i < h1; i++) g[w + i] += ga[i]; }
    if (++c === bs || q === rows.length - 1) { for (const r of tl) { ad(r * h1, h1, wd, 1 / c); t[r] = 0; } tl = []; ad(oD, f.length - oD, wd * .1, 1 / c); c = 0; T.k++; }
  } return L / rows.length;
}
// weights as text: every row has its own scale, 8 bits a weight
const netPack = (f, h1, h2) => { const n = Math.ceil(f.length / h1), b = new Uint8Array(f.length + n * 4), sc_ = new Float32Array(n); for (let r = 0; r < n; r++) { let m = 0; for (let i = r * h1; i < Math.min(f.length, r * h1 + h1); i++) m = Math.max(m, Math.abs(f[i])); sc_[r] = m / 127 || 1e-9; for (let i = r * h1; i < Math.min(f.length, r * h1 + h1); i++) b[i] = Math.round(f[i] / sc_[r]) + 128; } b.set(new Uint8Array(sc_.buffer), f.length); let s = ''; for (let i = 0; i < b.length; i += 8190) s += btoa(String.fromCharCode(...b.subarray(i, i + 8190))); return `${h1},${h2},${s}`; };
const netUnpack = t => { const [a, b, s] = t.split(','), h1 = +a, h2 = +b, n = netSize(h1, h2), q = atob(s); if (q.length !== n + Math.ceil(n / h1) * 4) return null; const u = Uint8Array.from(q, c => c.charCodeAt(0)), sc_ = new Float32Array(u.slice(n).buffer), f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = (u[i] - 128) * sc_[i / h1 | 0]; return { h1, h2, f }; };
// the trainer: keeps the last rows, learns from them again and again and hands out averaged weights
let NTR = null;
function netLearn(m) {
  if (m.start) { const u = netUnpack(m.start); NTR = { T: sgdMk(u.f, u.h1, u.h2), A: u.f.slice(), B: [], n: 0 }; return {}; }
  const X = NTR, { h1, h2, f } = X.T; for (const R of m.rows) { X.B.push(R); X.n += R.Y.length; } while (X.n > 1.2e6) X.n -= X.B.shift().Y.length;
  const fresh = m.rows.reduce((a, R) => a + R.Y.length, 0), all = Math.min(6e4, fresh * 4), rows = []; for (let i = 0; i < all; i++) { let k = Math.random() * X.n | 0, j = 0; while (k >= X.B[j].Y.length) k -= X.B[j++].Y.length; rows.push([X.B[j], k]); }
  const st = Math.max(1, Math.ceil(rows.length / 2560)); let L = 0; for (let i = 0; i < st; i++) { L += sgdRun(X.T, rows.slice(i * 2560, i * 2560 + 2560), m.lr, .02, 256); for (let k = 0; k < f.length; k++) X.A[k] += .03 * (f[k] - X.A[k]); }
  return { now: netPack(f, h1, h2), avg: netPack(X.A, h1, h2), loss: L / st, rows: X.n };
}
// new network against the old one: both plan their turns the same quick way, same deals, both sides. Returns like pgTest
function netTest(o) {
  let x = 0, y = 0, s = 0, n = 0; const A = { ...o.set, net: o.na }, B = { ...o.set, net: o.nb }, U = o.w;
  for (let i = o.from; i < o.to; i++) { const sd = o.seed + i * 7919, r = mul(sd), a = anyD(r, 1), b = anyD(r, 1); WP = [U, U]; let v = 0; for (const z of [0, 1]) { const S = deal0([a, b], sd, i & 1), mv = X => (S, p) => netPlay(S, p, X); W = U; const w = watch(S, z ? [mv(B), mv(A)] : [mv(A), mv(B)], () => {}); v += w === z ? 1 : w === 2 ? .5 : 0; } v /= 2; x += v; y += 1 - v; s += (2 * v - 1) ** 2; n++; }
  return [x, y, s, n];
}
/* which die to roll: the faces of every die are put on the table and the network says which die is the best on average. m = how many faces of a die are tried */
function netDie(N, S, p, o, m) {
  const W1 = W; if (WP) W = WP[p]; let b = o[0], bv = -1; const P = S.p[p], B = clone(S), Q = B.p[p];
  for (const d of o) { Q.fix = P.fix.slice(); rm(Q.fix, d); Q.gig = P.gig.concat(0); const j = Q.gig.length - 1, c = Math.min(d, m || 99); let v = 0; for (let k = 0; k < c; k++) { Q.gig[j] = d * 100 + 1 + ((k + .5) * d / c | 0); v += sg(netL(N, B, p, 0)); } v /= c; if (v > bv) { bv = v; b = d; } }
  W = W1; return b;
}
/* ---------- reading the rival's hand ----------
   From the table and from what the rival did with his last two turns (Eddies left lying, sold or not, called, played a Program) a small network says for every card he may still have whether it is more likely in his hand or in his deck. */
const BI = NI + 10 + 2 + 2 + 2 + 10 + 2, FB = new Uint16Array(700);
function bfeats(S, me) { const n = feats(S, me, 0); for (let i = 0; i < n; i++) FB[i] = FI[i]; let m = n, o = NI; const t = S.tk && S.tk[1 - me]; if (t) [10, 2, 2, 2, 10, 2].forEach((z, i) => { FB[m++] = o + t[i]; o += z; }); return m; }
// everything that may be in his hand: hand, deck and the cards he sold face down. Cards seen going to the hand are known
function pool(S, me) { const R = S.p[1 - me], a = R.hand.concat(R.deck, S.sl ? S.sl[1 - me] : []), k = [], h = R.hand.slice(); if (S.kn) for (const d of S.kn[1 - me]) if (rm(h, d)) { k.push(d); rm(a, d); } return { a, k, h }; }
let BEL = null; // {h, w1, b1, w2, b2}
const belMk = (h, f) => { let o = 0; const t = n => f.subarray(o, o += n); return { h, w1: t(BI * h), b1: t(h), w2: t(NC * h), b2: t(NC) }; };
function belief(S, me) { const n = bfeats(S, me), { h, w1, b1, w2, b2 } = BEL, a = Float32Array.from(b1), s = new Float32Array(NC); for (let j = 0; j < n; j++) { const k = FB[j] * h; for (let i = 0; i < h; i++) a[i] += w1[k + i]; } for (let c = 0; c < NC; c++) { let x = b2[c]; for (let i = 0; i < h; i++) if (a[i] > 0) x += a[i] * w2[c * h + i]; s[c] = x; } return s; }
// one possible world: his hand is drawn by the belief, what he sold is a guess too
function readHand(S, me) {
  const N = clone(S), r = SR; N.rng = SR; const a = N.p[me], b = N.p[1 - me]; shuf(a.deck, r); const { a: all, k, h } = pool(S, me), key = [S.n, S.t, b.hand.length, b.field.length, b.trash.length, b.ed].join();
  let s = null; if (BEL && h.length && S.bl[me] !== 2) { if (!S.bc || S.bc.k !== key || S.bc.me !== me) { const w = W; if (WP) W = WP[me]; S.bc = { k: key, me, s: belief(S, me), a: all, h: h.length, kn: k }; W = w; } s = S.bc.s; }
  const z = all.map(d => [(s ? s[d] : 0) - Math.log(-Math.log(r() + 1e-12) + 1e-12), d]).sort((x, y) => y[0] - x[0]).map(x => x[1]); b.hand = k.concat(z.slice(0, h.length)); const rest = shuf(z.slice(h.length), r); let q = rest.length - b.deck.length; for (let i = rest.length - 1; i >= 0 && q > 0; i--) if (C[rest[i]].sell) { rest.splice(i, 1); q--; } b.deck = rest.slice(0, b.deck.length);
  for (const q of [a, b]) { const ix = []; q.legs.forEach((l, i) => { if (!l.up) ix.push(i); }); if (ix.length > 1) { const ds = shuf(ix.map(i => q.legs[i].d), r); ix.forEach((i, j) => q.legs[i].d = ds[j]); } }
  return N;
}
// what the network's player keeps in mind during a real game: last turns of both, cards seen, cards sold
const mind = (S, p) => { S.tk = S.tk || [null, null]; S.kn = S.kn || [[], []]; S.sl = S.sl || [[], []]; (S.dn = S.dn || [0, 0])[p] = 99; (S.bl = S.bl || [0, 0])[p] = 1; };
// the reading network as text, the same way as netPack
const belPack = (f, h) => { const n = Math.ceil(f.length / h), b = new Uint8Array(f.length + n * 4), q = new Float32Array(n); for (let r = 0; r < n; r++) { let m = 0; for (let i = r * h; i < Math.min(f.length, r * h + h); i++) m = Math.max(m, Math.abs(f[i])); q[r] = m / 127 || 1e-9; for (let i = r * h; i < Math.min(f.length, r * h + h); i++) b[i] = Math.round(f[i] / q[r]) + 128; } b.set(new Uint8Array(q.buffer), f.length); let s = ''; for (let i = 0; i < b.length; i += 8190) s += btoa(String.fromCharCode(...b.subarray(i, i + 8190))); return `${h},${s}`; };
const belText = t => { const [a, s] = t.split(','), h = +a, n = BI * h + h + NC * h + NC, q = atob(s); if (q.length !== n + Math.ceil(n / h) * 4) return; const u = Uint8Array.from(q, c => c.charCodeAt(0)), z = new Float32Array(u.slice(n).buffer), f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = (u[i] - 128) * z[i / h | 0]; BEL = belMk(h, f); };
/* ---------- the second network: which moves are worth trying ----------
   It adds to the habits: one look at the table gives h numbers, every option is a short list of features, and their product says how much more or less the move should be tried. */
const PB = { C: 11, G: 11 + 10 * NC, U: 11 + 11 * NC, X: 11 + 12 * NC }, PN = 11 + 12 * NC + 12, PF = new Uint16Array(8);
const PKD = { sell: 0, call: 1, unit: 2, prog: 3, gear: 4, solo: 5, act: 6, over: 7, atk: 8 };
function optF(S, p, a) { // features of a move into PF, returns how many
  if (!a) { PF[0] = 10; return 1; } let k = PKD[a.k], n = 0, d = -1, u = null; if (a.k === 'atk') { u = fieldU(S, p, a.u); d = u.d; if (a.t) k = 9; } else if (a.d !== undefined) d = a.d; else if (a.u) { const f = find(S, a.u); if (f) d = f[1].d; }
  PF[n++] = k; if (d >= 0) PF[n++] = PB.C + k * NC + d;
  if (a.k === 'gear') { const f = find(S, a.t); if (f) PF[n++] = PB.G + f[1].d; } else if (a.k === 'act') PF[n++] = PB.X + 9 + Math.min(2, a.i);
  else if (a.k === 'atk') { if (a.t) { const t = fieldU(S, 1 - p, a.t), x = pw(S, u, p, 3), y = pw(S, t, 1 - p, 2); PF[n++] = PB.U + t.d; PF[n++] = PB.X + (x > y ? 0 : x === y ? 1 : 2); } else { let b = 0; if (!unblock(S, p, u)) for (const r of S.p[1 - p].field) if (!r.sp && blk(r)) b = 1; PF[n++] = PB.X + 3 + (Math.max(1, Math.min(3, steals(pw(S, u, p, 1)))) - 1) * 2 + b; } }
  return n;
}
const polSize = h => NI * h + NK * h + h + PN * h + PN + 1; // table, dense, bias, options, their bias, how much the habits count
const polMk = (h, f) => { let o = 0; const t = n => f.subarray(o, o += n); return { h, w1: t(NI * h), d1: t(NK * h), b1: t(h), E: t(PN * h), eb: t(PN), al: t(1), a: new Float32Array(h), c: new WeakMap() }; };
const deckIdx = P => { lsOf(P); return P.prof.lu || (P.prof.lu = [...new Set(P.prof.ls)]); };
const accOf = (N, S, me, w1, b1) => { lsOf(S.p[0]); lsOf(S.p[1]); const a = S.p[me].prof, b = S.p[1 - me].prof; let c = N.c.get(a); if (!c) N.c.set(a, c = new Map()); let v = c.get(b); if (!v) { v = Float32Array.from(b1); const h = N.h; for (const [P, o] of [[S.p[me], NB.mD], [S.p[1 - me], NB.rD]]) for (const d of deckIdx(P)) for (let i = 0, k = (o + d) * h; i < h; i++) v[i] += w1[k + i]; c.set(b, v); } return v; };
function polAdd(S, p, v, z) {
  const e0 = EF, n = feats(S, p, 0); EF = e0;
  if (PREC) { const I = Array.from(FI.subarray(0, n)); for (const d of deckIdx(S.p[p])) I.push(NB.mD + d); for (const d of deckIdx(S.p[1 - p])) I.push(NB.rD + d); PREC.q = { I, D: Array.from(FD), o: v.map(x => Array.from(PF.subarray(0, optF(S, p, x[3])))), z: z.slice(), l: 0 }; }
  if (!POL) return; const { h, w1, d1, E, eb, al, a } = POL; a.set(accOf(POL, S, p, w1, POL.b1)); for (let j = 0; j < n; j++) { const k = FI[j] * h; for (let i = 0; i < h; i++) a[i] += w1[k + i]; } for (let j = 0; j < NK; j++) { const x = FD[j], k = j * h; for (let i = 0; i < h; i++) a[i] += x * d1[k + i]; } for (let i = 0; i < h; i++) if (a[i] < 0) a[i] = 0;
  for (let y = 0; y < v.length; y++) { const m = optF(S, p, v[y][3]); let s = 0; for (let j = 0; j < m; j++) { const f = PF[j], k = f * h; s += eb[f]; for (let i = 0; i < h; i++) s += a[i] * E[k + i]; } z[y] = z[y] * al[0] + s; }
}
/* ---------- learning of both networks from thinking games ----------
   Every turn many whole turns are tried, the best few are played on through the rival's answer, and the best one is played. The first network learns how the tables ended, the second one which moves the best turns were made of. */
const rowsV = () => ({ I: [], O: [0], D: [], Y: [] }), rowsP = () => ({ I: [], O: [0], D: [], F: [], FO: [0], OO: [0], Z: [], L: [], T: [] });
function putV(R, S, p, end, y) { const n = feats(S, p, end); for (let j = 0; j < n; j++) R.I.push(FI[j]); for (const d of deckIdx(S.p[p])) R.I.push(NB.mD + d); for (const d of deckIdx(S.p[1 - p])) R.I.push(NB.rD + d); R.O.push(R.I.length); for (let j = 0; j < NK; j++) R.D.push(FD[j]); R.Y.push(y); }
function putP(R, q, t) { for (const x of q.I) R.I.push(x); R.O.push(R.I.length); for (const x of q.D) R.D.push(x); for (let i = 0; i < q.z.length; i++) { for (const f of q.o[i]) R.F.push(f); R.FO.push(R.F.length); R.Z.push(Math.max(-60, Math.min(60, q.z[i]))); } R.OO.push(R.Z.length); R.L.push(q.l); R.T.push(t); }
const packV = R => ({ I: Uint16Array.from(R.I), O: Uint32Array.from(R.O), D: Float32Array.from(R.D), Y: Float32Array.from(R.Y) });
const packP = R => ({ I: Uint16Array.from(R.I), O: Uint32Array.from(R.O), D: Float32Array.from(R.D), F: Uint16Array.from(R.F), FO: Uint32Array.from(R.FO), OO: Uint32Array.from(R.OO), Z: Float32Array.from(R.Z), L: Uint8Array.from(R.L), T: Float32Array.from(R.T) });
function playLearn(o) {
  const N = o.net, U = o.w, V = rowsV(), Q = rowsP(), K = o.K || 14, nA = o.a || 3, nM = o.m || 4, nB = o.b || 6, tau = o.tau || .015; let games = 0, gain = 0, turns = 0;
  const E_ = (M, p) => { const E = clone(M); endFx(E); return E.w < 0 && otWin(E, p) < 0 ? E : null; }, fin = (M, p) => M.w === p ? 1 : M.w === 2 ? .5 : 0, kyo = st => st.map(d => JSON.stringify(d[1]) + d[2]).join();
  const run = (M, p, st) => { for (const d of st) { if (M.w >= 0) break; if (legal(M, p, d[1])) { W = WP[p]; act(M, p, [0, d[1], d[2]]); } } W = WP[p]; };
  for (let i = o.from; i < o.to; i++) {
    const sd = (o.seed + i * 7919) % 4294967296, r = mul(sd ^ 0x3c1), a = anyD(r, 1), b = anyD(r, 1), wp = [a, b].map(d => d.o7 && r() < .25 ? WO7 : U); WP = wp; W = wp[0]; const S = deal0([a, b], sd, i & 1), rr = mul(sd ^ 77), R = [];
    const rd = (Z, p, d) => { const f = Z.p[p].prof; return Z !== S ? f.hi > f.min && f.hi > f.pair ? Math.max(...d) : Math.min(...d) : rr() < .25 ? d[rr() * d.length | 0] : netDie(N, Z, p, d, 6); }; DIE = [rd, rd];
    while (S.w < 0 && S.n < 60) {
      startTurn(S); if (S.w >= 0) break; const p = S.t, q = 1 - p, keep = SR, base = rr() * 1e9 | 0, c = [], seen = new Set(), must = S.p[p].field.some(u => u.ma === S.n); let bs = [], bv = null;
      if (wp[p] !== U) { SR = keep; W = wp[p]; let j = 0; while (S.w < 0 && j++ < 40) { const d = habit(S, p, 0, 0); if (!d) break; act(S, p, [0, d[1], d[2]]); } }
      else {
        for (let k = 0; k < K; k++) { SR = mul(base + k * 977); const M = determinize(S, p); M.sim = false; M.mx = false; PREC = { rows: [], q: null }; const st = []; let j = 0; while (M.w < 0 && j++ < 16) { const d = habit(M, p, k ? 1.2 : 0, k && k % 3 === 0 ? .2 : 0); PREC.q = null; if (!d) break; st.push(d); act(M, p, [0, d[1], d[2]]); } const x = { st, q: PREC.rows, s: 0, n: 0, v: 0, e: [] }; PREC = null; const y = kyo(st); if (seen.has(y) || must && !st.length) continue; seen.add(y); c.push(x); }
        if (c.length) {
          const G = c[0]; let l = c, z = 0; const wd = (n, f) => { for (let j = 0; j < n; j++, z++) { SR = mul(base + 5e5 + z * 31); const B = determinize(S, p); for (const x of l) { SR = mul(base + 7e5 + z); const M = clone(B); M.sim = false; M.mx = false; M.rng = mul(base + z * 13 + 1); f(M, x, j); } } };
          if (l.length > 1) { wd(nA, (M, x) => { run(M, p, x.st); x.s += sg(M.w >= 0 ? netV(N, M, p, 1) : netEnd(N, M, p)); }); for (const x of l) x.s /= nA; l = l.slice().sort((x, y) => y.s - x.s).slice(0, nM); if (!l.includes(G)) l.push(G); }
          wd(nB, (M, x, j) => { run(M, p, x.st); let v; const E = M.w < 0 && j < 2 ? E_(M, p) : null; if (M.w < 0) endTurn(M); if (M.w < 0) startTurn(M); let g = 0; while (M.w < 0 && g++ < 40) { const d = habit(M, q, 0, 0); if (!d) break; act(M, q, [0, d[1], d[2]]); } W = WP[q]; v = M.w >= 0 ? fin(M, p) : 1 - sg(netEnd(N, M, q)); x.v += v; x.n++; if (E) { W = WP[p]; putV(V, E, p, 1, v); } });
          for (const x of l) x.t = c.length > 1 ? (x.v / x.n + x.s) / 2 : x.v / x.n; l.sort((x, y) => y.t - x.t); const B = l[0]; bv = B.v / B.n; gain += B.t - G.t; turns++; let sw = 0; for (const x of l) sw += x.w = Math.exp((x.t - B.t) / tau); if (c.length > 1) for (const x of l) if (x.w / sw > .1) for (const y of x.q) if (y.z.length > 1) putP(Q, y, x.w / sw); bs = B.st;
        }
        SR = keep; W = wp[p]; if (S.w < 0) { const e = V.Y.length; putV(V, S, p, 0, 9); R.push(e, p); if (bv !== null && c.length > 1) putV(V, S, p, 0, bv); }
        let ok = true; for (const d of bs) { if (S.w >= 0) break; if (!legal(S, p, d[1])) { ok = false; break; } act(S, p, [0, d[1], d[2]]); if (S.w < 0 && bv !== null && rr() < .4) { W = wp[p]; putV(V, S, p, 0, bv); } } if (S.w < 0 && (!ok || S.p[p].field.some(u => u.ma === S.n))) { let j = 0; W = wp[p]; while (S.w < 0 && j++ < 40) { const d = habit(S, p, 0, 0); if (!d) break; act(S, p, [0, d[1], d[2]]); } }
      }
      if (S.w < 0) { const E = E_(S, p); if (E) { W = wp[p]; R.push(V.Y.length, p); putV(V, E, p, 1, 9); } endTurn(S); }
    }
    for (let j = 0; j < R.length; j += 2) V.Y[R[j]] = S.w === R[j + 1] ? 1 : S.w > 1 || S.w < 0 ? .5 : 0; games++;
  }
  DIE = null; return { V: packV(V), P: packP(Q), games, gain, turns };
}
// Adam for the second network. rows: [[R, decision], …]; the answer is the move of the better turns, T is how much it counts. test = only measure. Returns [loss, share of hits, loss of the habits alone]
function polSgd(X, rows, lr, wd, bs, test) {
  const { f, h, M, V, g, t, te } = X, oD = NI * h, oB = oD + NK * h, oE = oB + h, oe = oE + PN * h, oA = oe + PN, a = new Float32Array(h), ga = new Float32Array(h), s = new Float64Array(64); let L = 0, hit = 0, L0 = 0, W_ = 0, tl = [], tf = [];
  const ad = (o, n, w, inv) => { for (let i = o; i < o + n; i++) { const x = g[i] * inv; M[i] = .9 * M[i] + .1 * x; V[i] = .999 * V[i] + .001 * x * x; f[i] -= lr * (M[i] / (Math.sqrt(V[i]) + 1e-5) + w * f[i]); g[i] = 0; } };
  for (let q = 0, c = 0; q < rows.length; q++) {
    const [R, d] = rows[q], e0 = R.O[d], e1 = R.O[d + 1], o0 = R.OO[d], n = Math.min(64, R.OO[d + 1] - o0), w = R.T[d], l = R.L[d]; if (l >= n) continue; for (let i = 0; i < h; i++) a[i] = f[oB + i]; for (let k = e0; k < e1; k++) { const y = R.I[k] * h; for (let i = 0; i < h; i++) a[i] += f[y + i]; } for (let j = 0; j < NK; j++) { const x = R.D[d * NK + j], y = oD + j * h; for (let i = 0; i < h; i++) a[i] += x * f[y + i]; } for (let i = 0; i < h; i++) if (a[i] < 0) a[i] = 0;
    let m = -1e9, m0 = -1e9, bi = 0; for (let y = 0; y < n; y++) { let x = R.Z[o0 + y] * f[oA]; for (let k = R.FO[o0 + y]; k < R.FO[o0 + y + 1]; k++) { const F = R.F[k], z = oE + F * h; x += f[oe + F]; for (let i = 0; i < h; i++) x += a[i] * f[z + i]; } s[y] = x; if (x > m) { m = x; bi = y; } if (R.Z[o0 + y] > m0) m0 = R.Z[o0 + y]; }
    let Z = 0, Z0 = 0; for (let y = 0; y < n; y++) { s[y] = Math.exp(s[y] - m); Z += s[y]; Z0 += Math.exp(R.Z[o0 + y] - m0); } L -= w * Math.log(s[l] / Z + 1e-9); L0 -= w * Math.log(Math.exp(R.Z[o0 + l] - m0) / Z0 + 1e-9); W_ += w; if (bi === l) hit += w; if (test) continue;
    ga.fill(0); for (let y = 0; y < n; y++) { const e = w * (s[y] / Z - (y === l ? 1 : 0)); if (e < 1e-6 && e > -1e-6) continue; g[oA] += e * R.Z[o0 + y] * .02; for (let k = R.FO[o0 + y]; k < R.FO[o0 + y + 1]; k++) { const F = R.F[k], z = oE + F * h; if (!te[F]) { te[F] = 1; tf.push(F); } g[oe + F] += e; for (let i = 0; i < h; i++) { g[z + i] += e * a[i]; ga[i] += e * f[z + i]; } } }
    for (let i = 0; i < h; i++) { if (a[i] <= 0) ga[i] = 0; g[oB + i] += ga[i]; } for (let j = 0; j < NK; j++) { const x = R.D[d * NK + j], y = oD + j * h; for (let i = 0; i < h; i++) g[y + i] += x * ga[i]; } for (let k = e0; k < e1; k++) { const r = R.I[k], y = r * h; if (!t[r]) { t[r] = 1; tl.push(r); } for (let i = 0; i < h; i++) g[y + i] += ga[i]; }
    if (++c === bs || q === rows.length - 1) { const v = 1 / c; for (const r of tl) { ad(r * h, h, wd, v); t[r] = 0; } for (const F of tf) { ad(oE + F * h, h, wd, v); ad(oe + F, 1, wd * .1, v); te[F] = 0; } tl = []; tf = []; ad(oD, NK * h + h, wd * .1, v); ad(oA, 1, 0, v); c = 0; }
  } return [L / W_, hit / W_, L0 / W_];
}
const polNew = (h, r) => { const f = new Float32Array(polSize(h)); for (let i = 0; i < NI * h; i++) f[i] = (r() - .5) * .04; for (let i = NI * h; i < NI * h + NK * h; i++) f[i] = (r() - .5) * .3; for (let i = 0; i < h; i++) f[NI * h + NK * h + i] = .1; const e = NI * h + NK * h + h; for (let i = 0; i < PN * h; i++) f[e + i] = (r() - .5) * .04; f[f.length - 1] = 1; return f; };
const polTr = (f, h) => ({ f, h, M: new Float32Array(f.length), V: new Float32Array(f.length), g: new Float32Array(f.length), t: new Uint8Array(NI), te: new Uint8Array(PN) });

// quick games of the fast player with some chance in them: many tables, each with the real end of the game
function playFast(o) {
  const V = rowsV(), N = o.net; let i = o.from; for (; i < o.to; i++) {
    const sd = (o.seed + i * 7919) % 4294967296, r = mul(sd ^ 0x3c1), a = anyD(r, 1), b = anyD(r, 1), wp = [a, b].map(d => d.o7 && r() < .5 ? WO7 : o.w), t = r() < .5 ? 0 : .7, rr = mul(sd ^ 77), R = []; WP = wp; W = wp[0]; const S = deal0([a, b], sd, i & 1);
    const rd = (Z, p, d) => rr() < .5 ? d[rr() * d.length | 0] : N && rr() < .3 ? netDie(N, Z, p, d, 4) : rr() < .5 ? Math.max(...d) : Math.min(...d); DIE = [rd, rd]; const mv = (S, p) => habit(S, p, t && rr() < .5 ? t : 0, 0);
    watch(S, [mv, mv], (M, p, e, k) => { W = wp[p]; if (e ? rr() > .75 : k ? rr() > .16 : rr() > .4) return; R.push(p); putV(V, M, p, e, 0); });
    for (let j = 0, k = V.Y.length - R.length; j < R.length; j++, k++) V.Y[k] = S.w === 2 || S.w < 0 ? .5 : S.w === R[j] ? 1 : 0; }
  DIE = null; return packV(V);
}
// both networks as text; the second one: P,h,base64
const polPack = (f, h) => 'P,' + belPack(f, h); const polUnpack = t => { const [k, a, s] = t.split(','), h = +a; if (k !== 'P' || !(h > 0)) return null; const n = polSize(h), q = atob(s); if (q.length !== n + Math.ceil(n / h) * 4) return null; const u = Uint8Array.from(q, c => c.charCodeAt(0)), z = new Float32Array(u.slice(n).buffer), f = new Float32Array(n); for (let i = 0; i < n; i++) f[i] = (u[i] - 128) * z[i / h | 0]; return { h, f }; };
const polText = t => { const u = t && polUnpack(t); POL = u ? polMk(u.h, u.f) : null; return u; };
