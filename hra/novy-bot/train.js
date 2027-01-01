/* Learning: the bot's weights for one trio of Legends are improved by playing changed versions against the current one on the same shuffles. mem = {w, tally, hist, games, tried, kept} */
const botKey = D => D.legs.map(l => norm(C[l].n).replace(/ /g, '-')).sort().join('_');
const newMem = () => ({ w: { ...WD, h: {}, f: {} }, tally: {}, hist: [], games: 0, tried: 0, kept: 0 });
const LAB = { gig: 'gigy', pow: 'síla jednotek', blk: 'blockery', card: 'karty v ruce', eco: 'peníze', exp: 'strach o spendnuté jednotky', thr: 'strach z krádeží', opp: 'útočení', leg: 'otočené Legendy', eq: 'vybavené jednotky a Legendy' };
// one change; ideas that worked before are tried more often, failed ones less
function mutate(mem, D) {
  const ks = []; for (const k in LAB) ks.push(k); for (const d of new Set(D.main)) { ks.push('h' + d); ks.push('f' + d); } for (const d of D.legs) ks.push('f' + d);
  const o = []; for (const k of ks) { if (k[0] === 'f' && k !== 'f' && C[+k.slice(1)] && C[+k.slice(1)].t === 'P') continue; for (const s of ['+', '-']) { const t = mem.tally[k + s] || [0, 0]; o.push([k, s, (LAB[k] ? 2.5 : 1) * Math.exp(Math.max(-2.5, Math.min(1.5, t[1] * 25 / (t[0] + 1)))) / (1 + .25 * t[0])]); } }
  let x = Math.random() * o.reduce((a, b) => a + b[2], 0), i = 0; while (i < o.length - 1 && (x -= o[i][2]) > 0) i++; const [k, s] = o[i], up = s === '+', m = .25 + Math.random() * .5;
  const w = { ...mem.w, h: { ...mem.w.h }, f: { ...mem.w.f }, eco: mem.w.eco.slice() }; let t;
  if (k === 'eco') { w.eco = w.eco.map(v => +(v * (up ? 1 + m : 1 / (1 + m))).toFixed(3)); t = LAB[k]; } else if (k === 'eq') { w.eq = +(w.eq + (up ? 1 : -1) * m * 5).toFixed(3); t = LAB[k]; } else if (LAB[k]) { w[k] = +(w[k] * (up ? 1 + m : 1 / (1 + m))).toFixed(3); t = LAB[k]; }
  else { const d = +k.slice(1), h = k[0] === 'h'; w[h ? 'h' : 'f'][d] = +((w[h ? 'h' : 'f'][d] || 0) + (up ? 1 : -1) * m * (h ? 3 : 7)).toFixed(3); t = C[d].n + (h ? ' v ruce' : C[d].t === 'L' ? ' otočená' : ' na stole'); }
  return { w, k: k + s, t: (up ? 'Víc' : 'Míň') + ' cenit: ' + t };
}
// a and b play deck D against the pool on identical seeds; returns [wins a, wins b, differing games, games]
function duel(D, pool, a, b, from, to, seed) { let x = 0, y = 0, q = 0; for (let i = from; i < to; i++) { const [O, ow] = pool[i % pool.length], sd = seed + i * 7919, f = (i / pool.length | 0) & 1; const r = play([D, O], sd, f, [0, 0], false, [a, ow || WD]).w === 0, s = play([D, O], sd, f, [0, 0], false, [b, ow || WD]).w === 0; if (r) x++; if (s) y++; if (r !== s) q++; } return [x, y, q, to - from]; }
function settle(mem, c, r, ok) { mem.tried++; mem.games += 2 * r[3]; const t = mem.tally[c.k] || (mem.tally[c.k] = [0, 0]), g = (r[0] - r[1]) / r[3]; t[0]++; t[1] = +(t[1] + g).toFixed(4); if (ok) { mem.w = c.w; mem.kept++; } mem.hist.push([c.t, +(100 * g).toFixed(1), ok ? 1 : 0]); if (mem.hist.length > 60) { const i = mem.hist.findIndex(h => !h[2]); mem.hist.splice(i < 0 ? 0 : i, 1); } }

/* Exploring: play a game, now and then stop, try EVERY legal move from that position, finish the game after each one and remember how it went against what the bot expected.
   Every fourth move of the game itself is random, so unusual positions are visited too. Returns {q: {key: [n, sum]}, n: playouts, k: [sxy, sxx]} */
function explore1(D, O, w, ow, seed, eps) {
  const r = mul(seed), out = {}; let n = 0; const ex = mul(seed ^ 991); WP = [w, ow || WD]; W = w; SR = mul(seed ^ 5); let wp = w;
  const S = { p: [newP(), newP()], t: seed & 1, n: 0, w: -1, why: '', ot: false, es: 0, uid: 1, rng: r, log: null, sim: false, br: null, att: null, done: false, st: null, prev: '', trk: 1 }; const f = S.t;
  for (let p = 0; p < 2; p++) { const P = S.p[p], X = p ? O : D; P.prof = X.prof; P.deck = shuf(X.main.slice(), r); P.legs = shuf(X.legs.slice(), r).map(d => { const l = new Un(d, S.uid++); l.up = false; return l; }); if (p === f) { P.legs[0].sp = true; P.legs[1].sp = true; } P.hand = P.deck.splice(-6); if (!okHand(P.hand)) { P.deck = shuf(P.deck.concat(P.hand), r); P.hand = P.deck.splice(-6); } }
  while (S.w < 0 && S.n < 60) { startTurn(S); if (S.w >= 0) break; const p = S.t; let i = 0; while (S.w < 0 && i++ < 60) {
      if (p === 1) { const d = decide(S, 1, 0); if (!d) break; act(S, 1, d); continue; }
      W = wp = planW(S, 0, w); const rk = rank(S, 0); if (!rk.length) break; const B = determinize(S, 0), pv = passVal(B, 0);
      if (ex() < .3 && rk.length > 1) {
        const sd = ex() * 1e9 | 0, os = rk.slice(0, 16).map(x => [sig(S, 0, x[1]), x, Math.max(-150, Math.min(150, x[3]))]); os.push(['x', null, Math.max(-150, Math.min(150, pv))]);
        const res = os.map(o => { const N = clone(B); N.sim = false; N.trk = 1; N.rng = mul(sd); W = wp; SR = mul(sd + 1); if (o[1]) act(N, 0, o[1]); else { if (N.w < 0) endTurn(N); if (N.w < 0) startTurn(N); } n++; return finish(N, sd) === 0 ? 1 : 0; });
        const pc = os[os.length - 1], bi = os[0][1][0] > pv + (W.q ? qBonus(S, 'x') : 0) + .05 ? 0 : os.length - 1, bs = os[bi][0];
        // compared with the move the bot would have played itself; its own move is compared with the best few others
        let o4 = 0, m4 = 0; os.forEach((o, j) => { if (j !== bi && j < 5) { o4 += res[j]; m4++; } });
        os.forEach((o, j) => { if (o[0] === bs && j !== bi) return; const v = 100 * (j === bi ? (m4 ? res[j] - o4 / m4 : 0) : res[j] - res[bi]); for (const k of [phase(S) + o[0], S.prev + '>' + o[0]]) { const c = out[k] || (out[k] = [0, 0, 0, 0]); if (j === bi) { c[2]++; c[3] += v; } else { c[0]++; c[1] += v; } } });
        W = wp; SR = mul(sd + 2);
      }
      let d; const z = ex(); if (z < eps) d = rk[ex() * rk.length | 0]; else { const pb = pv + (W.q ? qBonus(S, 'x') : 0); d = rk[0][0] > pb + .05 ? rk[0] : null; } if (!d) break; act(S, 0, d); }
    if (S.w < 0) endTurn(S); }
  return { q: out, n };
}
function addQ(q, o) { for (const k in o) { const c = q[k] || (q[k] = [0, 0, 0, 0]), x = o[k]; for (let i = 0; i < 4; i++) c[i] = Math.round(c[i] + x[i]); } }
// the most promising idea from the explored moves: undervalued -> plus, overvalued -> minus
function idea(q, mem) {
  const o = []; for (const k in q) { const c = q[k], a = c[0] > 12 ? c[1] / Math.sqrt(c[0]) / 55 : 0, b = c[2] > 12 ? c[3] / Math.sqrt(c[2]) / 55 : 0, t = s => (mem.tally['q' + k + s] || [0])[0]; if (a > .8) o.push([k, 1, a / (1 + t('+'))]); if (b < -.8) o.push([k, -1, -b / (1 + t('-'))]); }
  if (!o.length) return null; o.sort((a, b) => b[2] - a[2]); const [k, s] = o[Math.min(o.length - 1, Math.random() * 12 | 0)], w = { ...mem.w, q: { ...(mem.w.q || {}) } }; w.q[k] = +((w.q[k] || 0) + s * (3 + Math.random() * 12)).toFixed(1); return { w, k: 'q' + k + (s > 0 ? '+' : '-'), t: (s > 0 ? 'Častěji: ' : 'Míň často: ') + say(k) };
}
const one = s => { const m = s.match(/^([a-z])(\d*)\.?(.*)$/), n = m && m[2] !== '' ? C[+m[2]].n : ''; if (!m) return 'začátek tahu'; return { s: 'prodat ' + n, c: 'volat Legendu', u: 'zahrát ' + n, p: 'zahrát ' + n, g: n + ' na ' + (m[1] === 'g' && C[+m[3]] ? C[+m[3]].n : ''), o: 'Go Solo ' + n, b: 'schopnost ' + n, v: 'schopnost Overwatch', a: n + (m[3] === 'g' ? ' útočí na gigy' : ' útočí na jednotku'), x: 'ukončit tah' }[m[1]]; };
const say = k => { const i = k.indexOf('>'); return i < 0 ? one(k.slice(1)) + { A: ' (tahy 1–4)', B: ' (tahy 5–9)', C: ' (od tahu 10)' }[k[0]] : i === 0 ? one(k.slice(1)) + ' jako první v tahu' : one(k.slice(i + 1)) + ' hned po: ' + one(k.slice(0, i)); };
const pruneQ = (q, n) => Object.fromEntries(Object.entries(q).filter(x => x[1][0] + x[1][2] > 3).sort((a, b) => b[1][0] + b[1][2] - a[1][0] - a[1][2]).slice(0, n));

/* ---------- learning game plans ----------
   mem.pe = evidence {situation|plan: [games, wins over the average]}, mem.inv = plans the bot made up itself, mem.w.pl = the plan book it really plays: {T: {situation: plan}, P: {own plans}} */
const PHN = { A: 'tahy 1–4', B: 'tahy 5–9', C: 'od tahu 10' }, LEN = { '+': 'vedeš na gigy', '-': 'prohráváš na gigy', '=': 'gigy vyrovnané' }, TBN = { s: 'silnější stůl', w: 'slabší stůl', e: 'stůl vyrovnaný' };
const saySit = k => k[0] === '@' ? 'soupeř má otočenou Legendu ' + C[+k.slice(1)].n : [PHN[k[0]], LEN[k[1]], TBN[k[2]]].filter(Boolean).join(', ');
const planOf = (mem, i) => PLANS[i] || (mem.inv || {})[i] || ((mem.w.pl || {}).P || {})[i] || null;
const planName = (mem, i) => i === '0' ? 'Normální hra' : (planOf(mem, i) || { n: 'Neznámý plán' }).n;
function describe(p) { const o = []; for (const k in p.m) o.push([Math.abs(k === 'eq' ? p.m.eq / 3 : Math.log(p.m[k])), ((k === 'eq' ? p.m.eq > 0 : p.m[k] > 1) ? 'víc ' : 'míň ') + LAB[k]]); for (const d in p.f || {}) o.push([.9, (p.f[d] > 0 ? 'víc ' : 'míň ') + C[d].n]); return o.sort((a, b) => b[0] - a[0]).slice(0, 3).map(x => x[1]).join(', '); }
// a brand new plan: either from scratch or a changed copy of one that already did well
function invent(mem, D) {
  const R = Math.random, ids = Object.keys(PLANS).concat(Object.keys(mem.inv || {})), sc = i => { let n = 0, v = 0; for (const k in mem.pe || {}) if (k.endsWith('|' + i)) { n += mem.pe[k][0]; v += mem.pe[k][1]; } return n > 30 ? v / Math.sqrt(n) : 0; };
  const base = R() < .6 ? planOf(mem, ids.sort((a, b) => sc(b) - sc(a))[R() * 4 | 0]) : null, p = { m: base ? { ...base.m } : {}, f: base && base.f ? { ...base.f } : {} }, ks = Object.keys(LAB);
  for (let i = 0, n = base ? 1 + (R() * 2 | 0) : 2 + (R() * 2 | 0); i < n; i++) { const k = ks[R() * ks.length | 0]; if (k === 'eq') p.m.eq = +((p.m.eq || 0) + (R() < .7 ? 1 : -1) * (1 + R() * 3)).toFixed(2); else p.m[k] = +Math.max(.1, Math.min(5, (p.m[k] || 1) * Math.exp((R() < .5 ? -1 : 1) * (.3 + R())))).toFixed(2); }
  if (R() < .5) { const u = uniq(D.main.filter(d => C[d].t !== 'P').concat(D.legs)), d = u[R() * u.length | 0]; p.f[d] = +((R() < .7 ? 1 : -1) * (3 + R() * 8)).toFixed(1); }
  p.n = 'Vlastní plán: ' + describe(p); mem.pc = (mem.pc || 0) + 1; mem.inv = mem.inv || {}; const id = 'v' + mem.pc; mem.inv[id] = p;
  const L = Object.keys(mem.inv).filter(i => i !== id && !(mem.w.pl && Object.values(mem.w.pl.T).includes(i))); if (L.length > 9) { const x = L.sort((a, b) => sc(a) - sc(b))[0]; delete mem.inv[x]; for (const k in mem.pe) if (k.endsWith('|' + x)) delete mem.pe[k]; } return id;
}
// exploring: in some situations play a random plan and write down how the games ended
function exploreP(D, pool, w, inv, from, n, seed) {
  const r = mul(seed), ids = Object.keys(PLANS).concat(Object.keys(inv), '0'), out = {}, T0 = (w.pl && w.pl.T) || {}, P = { ...((w.pl && w.pl.P) || {}), ...inv };
  for (let i = from; i < from + n; i++) { const [O, ow] = pool[i % pool.length], T = {}; for (const a of 'ABC') for (const b of '+-=') for (const c of 'swe') if (r() < .5) T[a + b + c] = ids[r() * ids.length | 0]; const ats = O.legs.map(l => '@' + l); for (const k of ats) if (r() < .12) T[k] = ids[r() * ids.length | 0];
    const vis = { p: 0 }, x = play([D, O], seed + i * 7919, (i / pool.length | 0) & 1, [0, 0], false, [{ ...w, pl: { T: { ...T0, ...T }, P } }, ow || WD], vis).w === 0 ? 1 : 0, o = i % pool.length; (out['#' + o] || (out['#' + o] = [0, 0]))[0]++; out['#' + o][1] += x;
    for (const k in vis) if (k !== 'p' && (k.length === 3 || k[0] === '@')) { const z = k + '|' + (T[k] || '*') + '|' + o, c = out[z] || (out[z] = [0, 0]); c[0]++; c[1] += x; } }
  return out;
}
function addP(mem, res) { mem.pe = mem.pe || {}; mem.pb = mem.pb || {}; const B = mem.pb; for (const k in res) if (k[0] === '#') { const c = B[k] || (B[k] = [2, 1]); c[0] += res[k][0]; c[1] += res[k][1]; mem.pg = (mem.pg || 0) + res[k][0]; } for (const k in res) if (k[0] !== '#') { const i = k.lastIndexOf('|'), b = B['#' + k.slice(i + 1)], c = mem.pe[k.slice(0, i)] || (mem.pe[k.slice(0, i)] = [0, 0]); c[0] += res[k][0]; c[1] = +(c[1] + res[k][1] - res[k][0] * b[1] / b[0]).toFixed(3); } }
// next idea for the plan book: Thompson sampling over situations (single, or a whole group of them)
function planCand(mem, D) {
  const pe = mem.pe || {}, G = {}; const add = (s, p, c) => { const x = (G[s] || (G[s] = {}))[p] || (G[s][p] = [0, 0]); x[0] += c[0]; x[1] += c[1]; };
  for (const k in pe) { const [s, p] = k.split('|'); if (p !== '*' && p !== '0' && !planOf(mem, p)) continue; add(s, p, pe[k]); if (s.length === 3 && s[0] !== '@') { add(s.slice(0, 2), p, pe[k]); add(s[0], p, pe[k]); } }
  const T = (mem.w.pl && mem.w.pl.T) || {}, gs = () => { let a = 0; for (let i = 0; i < 6; i++) a += Math.random(); return (a - 3) * 1.41; }; let best = null, bv = -1e9;
  for (const s in G) { const cur = G[s]['*'] || [0, 0]; for (const p in G[s]) { if (p === '*' || (T[s] || '0') === p) continue; const c = G[s][p]; if (c[0] < 12) continue; const t = (mem.tally['P' + s + '|' + p] || [0])[0], d = c[1] / (c[0] + 20) - cur[1] / (cur[0] + 20) + gs() * .5 / Math.sqrt(c[0]), v = d * Math.sqrt(c[0] + cur[0]) / (1 + t); if (v > bv) { bv = v; best = [s, p]; } } }
  if (!best) return null; const [s, p] = best, N = { ...T }; for (const k in N) if (k !== s && k[0] !== '@' && k.startsWith(s)) delete N[k]; if (p === '0' && !Object.keys(N).some(k => s.startsWith(k) && k !== s)) delete N[s]; else N[s] = p;
  const P = {}; for (const k in N) if (!PLANS[N[k]] && N[k] !== '0') P[N[k]] = planOf(mem, N[k]); const w = { ...mem.w }; if (Object.keys(N).length) w.pl = { T: N, P }; else delete w.pl;
  return { w, k: 'P' + s + '|' + p, on: s, t: planName(mem, p) + ' · když ' + saySit(s) };
}
// paired games like duel, but the games of the current book b are remembered per seed and games that never reach the changed situation are not replayed
let DC = { k: '', m: new Map() };
function duelC(D, pool, a, b, from, to, seed, on, key) { if (DC.k !== key || DC.m.size > 6e4) DC = { k: key, m: new Map() }; let x = 0, y = 0, q = 0; for (let i = from; i < to; i++) { const [O, ow] = pool[i % pool.length], sd = seed + i * 7919, f = (i / pool.length | 0) & 1; let c = DC.m.get(sd); if (!c) { const v = { p: 0 }; c = { r: play([D, O], sd, f, [0, 0], false, [b, ow || WD], v).w === 0, v }; DC.m.set(sd, c); } const r = on && !c.v[on] ? c.r : play([D, O], sd, f, [0, 0], false, [a, ow || WD]).w === 0; if (r) x++; if (c.r) y++; if (r !== c.r) q++; } return [x, y, q, to - from]; }
// what the human does differently from the bot in the same phase of the game: HUM = {move: [he did and the bot wouldn't, the bot would and he didn't]}
let HUM = null;
function humanIdea(mem) {
  const o = []; for (const k in HUM || {}) { const [a, b] = HUM[k], d = (a - b) / Math.sqrt(a + b + 1), s = d > 0 ? 1 : -1; if (Math.abs(d) > .6) o.push([k, s, Math.abs(d) / (1 + .7 * (mem.tally['q' + k + (s > 0 ? '+' : '-')] || [0])[0])]); }
  if (!o.length) return null; let x = Math.random() * o.reduce((a, b) => a + b[2], 0), i = 0; while (i < o.length - 1 && (x -= o[i][2]) > 0) i++; const [k, s] = o[i], w = { ...mem.w, q: { ...(mem.w.q || {}) } }; w.q[k] = +((w.q[k] || 0) + s * (2 + Math.random() * 10)).toFixed(1);
  return { w, k: 'q' + k + (s > 0 ? '+' : '-'), t: 'Podle tebe ' + (s > 0 ? 'častěji: ' : 'míň často: ') + say(k), hu: 1 };
}
// one learning step: pick an idea, test it on few games, then on more, then once again on deals it has never seen. par(a, b, from, to, seed, on, key) runs the games
let LS = { sd: 0, n: 0 };
async function learnStep(mem, D, NL, par, tell) {
  if (LS.n-- <= 0) LS = { sd: Math.random() * 1e9 | 0, n: 9 }; const A = NL * 16, sd = LS.sd, key = sd + ':' + mem.kept + ':' + mem.tried0;
  if (Math.random() < .12) invent(mem, D);
  const c = (HUM && Math.random() < .35 && humanIdea(mem)) || (Math.random() < .6 && planCand(mem, D)) || (mem.q && Math.random() < .5 && idea(mem.q, mem)) || mutate(mem, D); tell('Zkouší: ' + c.t);
  let r = await par(c.w, mem.w, 0, A, sd, c.on, key), ok = false;
  if (r[0] - r[1] > .8 * Math.sqrt(r[2])) { tell('Vypadá dobře, zkouší dál: ' + c.t); let z = await par(c.w, mem.w, A, 4 * A, sd, c.on, key); r = r.map((v, i) => v + z[i]);
    if (r[0] - r[1] > 1.6 * Math.sqrt(r[2])) { tell('Poslední ověření na nových rozdáních: ' + c.t); z = await par(c.w, mem.w, 0, 4 * A, sd + 5e8, c.on, 'z' + key); ok = z[0] - z[1] > .8 * Math.sqrt(z[2]) && z[0] > z[1]; r = z; } }
  settle(mem, c, r, ok); if (ok) LS.n = 0; return ok;
}
