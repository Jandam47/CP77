/* ---------- learning from wins ----------
   The bot plays, his moves are drawn by chance, and the habits behind wins grow while those behind losses fade (policy gradient, the critic CF judges how good the position already was).
   Runs in workers; the page adds the results up and checks every new version on fresh deals before it is kept. */
let PGD = []; // decks to play with: [{legs, main, prof, o7, x: weight}]
const CF = (d, first) => { const m = Math.max(-150, Math.min(150, d[0])) / 40, g = d[1] / 3, t = d[2] / 14; return [1, m, m * t, g, g * t, t, first ? 1 : 0]; };
const okLegs = C.filter(c => c.t === 'L' && !/^Lucyna/.test(c.n)).map(c => c.i);
const legalFor = legs => { const ram = {}; legs.forEach(l => ram[C[l].c] = (ram[C[l].c] || 0) + 2); return C.filter(c => c.t !== 'L' && c.r <= (ram[c.c] || 0)).map(c => c.i); };
const mkDeck = (legs, main) => ({ legs, main, prof: profile(main, legs) });
// a known deck with a few cards changed
function mutDeck(d, n, r) { const main = d.main.slice(), all = legalFor(d.legs), c = {}; for (const x of main) c[x] = (c[x] || 0) + 1; for (let i = 0; i < n; i++) { const a = r() * main.length | 0; let b, g = 0; do b = all[r() * all.length | 0]; while ((c[b] || 0) >= 3 && g++ < 30); c[main[a]]--; main[a] = b; c[b] = (c[b] || 0) + 1; } return mkDeck(d.legs, main); }
// a new legal deck: three different Legends, enough Units and enough cards to sell
function rndDeck(r) { let L; do L = shuf(okLegs.slice(), r).slice(0, 3); while (new Set(L.map(x => C[x].s)).size < 3); const all = legalFor(L), U = shuf(all.filter(d => C[d].t === 'U'), r), O = shuf(all.filter(d => C[d].t !== 'U'), r), m = [], add = (a, n) => { for (const d of a) { if (n <= 0) return; const k = Math.min(n, r() < .6 ? 3 : 2); for (let i = 0; i < k; i++) m.push(d); n -= k; } }; add(U, 15 + (r() * 6 | 0)); add(O.filter(d => C[d].sell), 13); add(O.filter(d => !m.includes(d)), 40 - m.length); add(all.filter(d => !m.includes(d)), 40 - m.length); return mkDeck(L, m); }
const pickD = r => { let s = 0; for (const d of PGD) s += d.x || 1; s *= r(); for (const d of PGD) if ((s -= d.x || 1) <= 0) return d; return PGD[PGD.length - 1]; };
const anyD = (r, wild) => { const k = r(); return !wild || k < .55 ? pickD(r) : k < .85 ? mutDeck(pickD(r), 1 + (r() * 10 | 0), r) : rndDeck(r); };
// ---- school of cards: a deck that may hold card c, with c among the first cards drawn
const canHold = (legs, c) => { let n = 0; for (const l of legs) if (C[l].c === C[c].c) n += 2; return n >= C[c].r; };
const allCards = C.filter(c => c.t !== 'L').map(c => c.i);
function cardDeck(c, r) { const o = PGD.filter(d => canHold(d.legs, c)); let d; if (o.length && r() < .75) d = o[r() * o.length | 0]; else { let g = 0; do d = rndDeck(r); while (!canHold(d.legs, c) && g++ < 400); } const m = d.main.slice(); let n = 0; for (const x of m) if (x === c) n++; while (n < 3) { const i = r() * m.length | 0; if (m[i] !== c) { m[i] = c; n++; } } return mkDeck(d.legs, m); }
const wI = im => ({ ...WB, im });
// o: {me: deck or null = all decks, im, prev, opp, m, cw, t, from, to, seed}
function pgRun(o) {
  const g = {}, cg = [0, 0, 0, 0, 0, 0, 0], W1 = wI(o.im), WP0 = wI(o.prev), WO = o.opp || W1; let gm = 0, dec = 0, n = 0, win = 0;
  for (let i = o.from; i < o.to; i++) {
    const sd = o.seed + i * 7919, r = mul(sd), sch = o.cards && i % o.cs === 0 ? o.cards[(i / o.cs | 0) % o.cards.length] : -1, a = sch >= 0 ? cardDeck(sch, r) : o.me ? r() < .7 ? o.me : mutDeck(o.me, 1 + (r() * 5 | 0), r) : anyD(r, 1), b = anyD(r, 1), k = r(), both = !o.me && k < .6, first = r() < .5 ? 0 : 1, tr = { p: both ? 3 : 1, t: o.t, d: [], r: mul(sd ^ 0x77) };
    const wo = b.o7 && r() < .7 ? WO7 : o.me ? k < .8 ? WO : WO7 : both ? W1 : k < .75 ? WO7 : WP0; if (sch >= 0) { a.put = [r() * 10 | 0, sch]; tr.c = sch; tr.cb = r() < .5 ? 2.5 : 0; tr.p = 1; } TRN = tr; let x; try { x = play([a, b], sd, first, [0, 0], false, [W1, wo]); } finally { TRN = null; } n++; if (x.w === 0) win++;
    for (const d of tr.d) { const p = d[6], f = CF(d, first === p); let s = 0; for (let j = 0; j < 7; j++) s += f[j] * o.cw[j]; const A = (x.w === p ? 1 : 0) - 1 / (1 + Math.exp(-s)); for (let j = 0; j < 7; j++) cg[j] += A * f[j]; dec++; const q = d[3], bi = d[4], F = d[5]; for (let y = 0; y < F.length; y++) { const c = ((y === bi ? 1 : 0) - q[y]) * A / o.t; if (Math.abs(c) < 1e-7) continue; gm += c * F[y][0]; for (const h of F[y][1]) g[h] = (g[h] || 0) + c; } }
  }
  return { g, gm, cg, dec, n, win };
}
// a against b on the same deals. Without a deck: both get both sides. With a deck: both play it against the same rivals. Returns [wins a, wins b, sum of squared differences, pairs]
function pgTest(o) {
  const A = wI(o.a), B = wI(o.b), W2 = o.opp; let x = 0, y = 0, s = 0, n = 0;
  for (let i = o.from; i < o.to; i++) {
    const sd = o.seed + i * 7919, r = mul(sd), sc_ = o.cards && !o.me && i % 2 ? o.cards[(i >> 1) % o.cards.length] : -1, d = o.me || (sc_ >= 0 ? cardDeck(sc_, r) : anyD(r, 1)), e = anyD(r, 1), f = i & 1; if (sc_ >= 0) d.put = [r() * 10 | 0, sc_]; let u, v;
    if (o.me) { const w = e.o7 ? WO7 : W2; u = play([d, e], sd, f, [0, 0], false, [A, w]).w === 0 ? 1 : 0; v = play([d, e], sd, f, [0, 0], false, [B, w]).w === 0 ? 1 : 0; }
    else { u = (play([d, e], sd, f, [0, 0], false, [A, B]).w === 0 ? 1 : 0) + (play([d, e], sd, f, [0, 0], false, [B, A]).w === 1 ? 1 : 0); v = 2 - u; u /= 2; v /= 2; }
    x += u; y += v; s += (u - v) * (u - v); n++;
  }
  return [x, y, s, n];
}
// one step of Adam on the summed gradient; st: {b, m, M1, M2, mm, mv, k, ab, am, cw}
function pgStep(st, R, lr, b0) {
  st.k++; let n = 0, dec = 0, gm = 0; const g = {}, cg = [0, 0, 0, 0, 0, 0, 0]; for (const r of R) { n += r.n; dec += r.dec; gm += r.gm; for (const k in r.g) g[k] = (g[k] || 0) + r.g[k]; for (let j = 0; j < 7; j++) cg[j] += r.cg[j]; }
  for (let j = 0; j < 7; j++) st.cw[j] += .8 * cg[j] / dec; const c1 = 1 - .85 ** st.k, c2 = 1 - .97 ** st.k; for (const k in st.M1) if (!(k in g)) g[k] = 0;
  for (const k in g) { const y = g[k] / n - 1e-5 * ((st.b[k] || 0) - (b0[k] || 0)); st.M1[k] = .85 * (st.M1[k] || 0) + .15 * y; st.M2[k] = .97 * (st.M2[k] || 0) + .03 * y * y; st.b[k] = (st.b[k] || 0) + lr * st.M1[k] / c1 / (Math.sqrt(st.M2[k] / c2) + 3e-4); st.ab[k] = .94 * (st.ab[k] || 0) + .06 * st.b[k]; }
  gm /= n; st.mm = .85 * st.mm + .15 * gm; st.mv = .97 * st.mv + .03 * gm * gm; st.m = Math.max(.2, st.m + lr * .5 * st.mm / c1 / (Math.sqrt(st.mv / c2) + 1e-4)); st.am = .94 * st.am + .06 * st.m; return n;
}
const pgStart = (im, cw) => ({ b: { ...im.b }, m: im.m, M1: {}, M2: {}, mm: 0, mv: 0, k: 0, ab: { ...im.b }, am: im.m, cw: cw ? cw.slice() : VW.slice() });
const pgPack = (st, s) => ({ s, m: +st.am.toFixed(3), b: Object.fromEntries(Object.entries(st.ab).filter(x => Math.abs(x[1]) >= .03).map(([k, v]) => [k, +v.toFixed(2)])) });
const imOf = w => typeof w.im === 'string' ? IMT[w.im] : w.im;

// value of a card: the same game, the same deals, only one of the first 12 cards is c instead of the deck's own card. o: {c, deck (or null = all that may hold it), w, from, to, seed}
function cardRun(o) {
  const D = PGD.filter(d => !d.o7 && canHold(d.legs, o.c)); let x = 0, y = 0, s = 0, n = 0; const any = r => { let d, g = 0; do d = rndDeck(r); while (!canHold(d.legs, o.c) && g++ < 400); return d; };
  for (let i = o.from; i < o.to; i++) { const sd = o.seed + i * 7919, r = mul(sd), d = o.deck || (D.length ? D[r() * D.length | 0] : any(r)), e = pickD(r), w = e.o7 ? WO7 : o.w, k = r() * 12 | 0, g = q => play([q ? { ...d, put: [k, q - 1] } : d, e], sd, i & 1, [0, 0], false, [o.w, w]).w === 0 ? 1 : 0, a = g(o.c + 1), b = g(0); x += a; y += b; s += (a - b) * (a - b); n++; }
  return [x, y, s, n];
}
// two lists against the same rivals on the same deals: o.d2 differs from o.d1 only in the swapped cards, which sit on the same places
function listRun(o) { let x = 0, y = 0, s = 0, n = 0; for (let i = o.from; i < o.to; i++) { const sd = o.seed + i * 7919, r = mul(sd), e = pickD(r), w = e.o7 ? WO7 : o.w, a = play([o.d2, e], sd, i & 1, [0, 0], false, [o.w2 || o.w, w]).w === 0 ? 1 : 0, b = play([o.d1, e], sd, i & 1, [0, 0], false, [o.w, w]).w === 0 ? 1 : 0; x += a; y += b; s += (a - b) * (a - b); n++; } return [x, y, s, n]; }
const swapIn = (d, c, cut, k) => { const m = d.main.slice(); let n = m.filter(x => x === c).length; for (let i = 0; i < m.length && k > 0 && n < 3; i++) if (m[i] === cut) { m[i] = c; k--; n++; } return { legs: d.legs, main: m, prof: profile(m, d.legs) }; };

// ---- hidden treasures: which cards are better than they are given credit for. run([{k, …, n}]) plays the measurements and returns [wins with, wins without, squares, pairs] for each
async function scanCards(run, f, say) {
  const D = PGD.filter(d => !d.o7), st = r => { const d = (r[0] - r[1]) / r[3]; return [100 * d, 100 * Math.sqrt(Math.max(1e-9, r[2] / r[3] - d * d) / r[3])]; }, used = {}; let games = 0; const go = async L => { games += L.reduce((a, x) => a + 2 * x.n, 0); return (await run(L)).map(st); };
  for (const d of PGD) for (const x of new Set(d.main)) used[x] = (used[x] || 0) + 1;
  say('1. ze 4: každou kartu zkouší v různých deckách'); const v1 = await go(allCards.map(c => ({ k: 'card', c, n: 400 * f })));
  const rows = allCards.map((c, i) => ({ c, v: v1[i][0], se: v1[i][1], u: used[c] || 0 })).sort((a, b) => b.v - a.v);
  // the best ones and the best of those nobody plays go on, deck by deck
  const nu = rows.filter(x => !x.u), sel = [...new Set(nu.slice(0, 14).concat(rows.filter(x => x.u && x.u <= 3).slice(0, 10), rows.slice(0, 8)))], P = []; for (const x of sel) D.forEach((d, i) => { if (canHold(d.legs, x.c) && d.main.filter(y => y === x.c).length < 3) P.push({ x, i }); });
  say('2. ze 4: hledá, do kterého decku se nejlepší karty hodí'); const v2 = await go(P.map(p => ({ k: 'card', c: p.x.c, deck: D[p.i], n: 160 * f }))); P.forEach((p, i) => { p.v = v2[i][0]; p.z = v2[i][0] / v2[i][1]; }); P.sort((a, b) => b.v - a.v);
  const T = [], per = {}; for (const p of P) if (T.length < 18 && (per[p.x.c] = (per[p.x.c] || 0) + 1) <= 2) T.push(p);
  // what to take out: the deck's own cards measured the same way
  say('3. ze 4: hledá, kterou kartu vyměnit'); const dk = [...new Set(T.map(p => p.i))], Q = dk.flatMap(i => [...new Set(D[i].main)].map(c => ({ i, c }))), v3 = await go(Q.map(q => ({ k: 'card', c: q.c, deck: D[q.i], n: 160 * f }))); Q.forEach((q, i) => q.v = v3[i][0]);
  for (const p of T) { const w = Q.filter(q => q.i === p.i && q.c !== p.x.c).sort((a, b) => a.v - b.v); let d = D[p.i], left = 3 - d.main.filter(y => y === p.x.c).length; p.out = []; for (const q of w) { if (left <= 0) break; const k = Math.min(left, d.main.filter(y => y === q.c).length); d = swapIn(d, p.x.c, q.c, k); p.out.push([q.c, k]); left -= k; } p.d = d; }
  const v4 = await go(T.map(p => ({ k: 'list', d1: D[p.i], d2: p.d, n: 600 * f }))); T.forEach((p, i) => p.l = v4[i][0]); T.sort((a, b) => b.l - a.l);
  say('4. ze 4: ověřuje nejlepší výměny na nových rozdáních'); const B = T.filter(p => p.l > 0).slice(0, 8), v5 = await go(B.map(p => ({ k: 'list', d1: D[p.i], d2: p.d, n: 2500 * f })));
  return { games, rows: rows.map(x => [x.c, +x.v.toFixed(1), +x.se.toFixed(1), x.u]), best: B.map((p, i) => ({ c: p.x.c, i: p.i, out: p.out, v: +v5[i][0].toFixed(1), se: +v5[i][1].toFixed(1), u: p.x.u, main: p.d.main })).sort((a, b) => b.v - a.v) };
}
