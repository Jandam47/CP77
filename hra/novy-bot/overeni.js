// Kontrola, že bot hraje přesně jako na Adamově PC.   node overeni.js        → otisk partií (musí sedět s README)
//                                                      node overeni.js cas    → délka tahu v různých nastaveních
process.chdir(__dirname);
require('./nload.js')(`
const T = JSON.parse(fs.readFileSync('turnaje.json', 'utf8')).decky, D = T.map(t => lite(parseDeck(t.listy[0].text))).concat(lite(parseDeck(fs.readFileSync('ghostmill.txt', 'utf8')))), U = wI(IMT.uni);
const x = fs.readFileSync(process.env.SIT || 'm64.w'), N = netMk(64, 32, new Float32Array(x.buffer.slice(x.byteOffset, x.byteOffset + x.length))); NET = N;
const NOVY = { ...NO, net: N, nm: { h: 1, g: 8, net: N }, fx: 1, qz: 3, mb: 3, t: 3, cb: 6 };
const hra = (i, Y, t) => { const a = D[i % D.length], b = D[(i * 7 + 3) % D.length], S = deal0([a, b], 4242 + i * 7919, i & 1); WP = [U, U]; W = U; MBP = [3, 3]; S.nt = [Y, Y]; S.dn = [6, 6]; S.log = []; let l = -1; const mv = (S, p) => { const z = performance.now(), n = S.n !== l; l = S.n; const d = netPlay(S, p, Y); if (n && t) t.push(performance.now() - z); return d; }; const w = watch(S, [mv, mv], () => {}); return [w, S]; };
if (A[2] === 'cas') for (const [n, Y] of [['k16 a4 b8 r6 (měření)', NOVY], ['k32 a6 b16 r12 (jako dnes web)', { ...NOVY, k: 32, a: 6, b: 16, r: 12 }], ['k48 a8 b24 r12', { ...NOVY, k: 48, a: 8, b: 24, r: 12 }]]) { const t = []; for (let i = 0; i < 12; i++) hra(i, Y, t); t.sort((a, b) => a - b); console.log(n + ': medián ' + t[t.length >> 1].toFixed(0) + ' ms, 95 % do ' + t[t.length * .95 | 0].toFixed(0) + ' ms, nejdelší ' + t[t.length - 1].toFixed(0) + ' ms'); }
else { let h = 0; for (let i = 0; i < 40; i++) { const [w, S] = hra(i, NOVY); for (const l of S.log) for (const c of String(l.x)) h = (h * 31 + c.codePointAt(0)) >>> 0; h = (h * 31 + w * 7 + S.n) >>> 0; } console.log('otisk 40 partií:', h); }
`);
