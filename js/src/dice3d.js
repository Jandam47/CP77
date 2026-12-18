// dice3d – 3D hod kostkou (d4, d6, d8, d10, d12, d20) pro CyberDice.
// Zdroj; do webu jde sestavený js/vendor/dice3d.min.js (three.js uvnitř, jen použité části):
//   npx esbuild js/src/dice3d.js --bundle --minify --format=esm --outfile=js/vendor/dice3d.min.js
// Použití: const { throwDie } = await import(".../dice3d.min.js");
//          await throwDie(hostElement, sides, finalValue, "#FCE80A")  → po dopadu (ťuknutí přeskočí)
import {
  WebGLRenderer, Scene, PerspectiveCamera, BufferGeometry, Float32BufferAttribute, Mesh, MeshStandardMaterial,
  MeshBasicMaterial, AmbientLight, DirectionalLight, CanvasTexture, PlaneGeometry, EdgesGeometry, LineSegments,
  LineBasicMaterial, Vector3, Quaternion, Group, SRGBColorSpace, DoubleSide, CylinderGeometry, RepeatWrapping,
} from "three";

// ------------------------------------------------------------ tvary (stěny jako mnohoúhelníky)
const PHI = (1 + Math.sqrt(5)) / 2;
const V = (x, y, z) => new Vector3(x, y, z);

function icosa() {
  const v = [];
  for (const a of [-1, 1]) for (const b of [-PHI, PHI]) v.push(V(0, a, b), V(a, b, 0), V(b, 0, a));
  const f = [];
  for (let i = 0; i < 12; i++) for (let j = i + 1; j < 12; j++) for (let k = j + 1; k < 12; k++)
    if ([[i, j], [j, k], [i, k]].every(([p, q]) => Math.abs(v[p].distanceTo(v[q]) - 2) < 1e-6)) f.push([v[i], v[j], v[k]]);
  return { verts: v, faces: f };
}
function dodeca() {
  const ic = icosa(), cen = ic.faces.map(f => f[0].clone().add(f[1]).add(f[2]).divideScalar(3));
  // každý vrchol dvacetistěnu = jedna pětiúhelníková stěna dvanáctistěnu (středy sousedních trojúhelníků)
  return ic.verts.map(v => {
    const ring = ic.faces.map((f, i) => f.includes(v) ? cen[i] : null).filter(Boolean);
    const n = v.clone().normalize(), a = ring[0].clone().sub(v).projectOnPlane(n).normalize(), b = n.clone().cross(a);
    return ring.sort((p, q) => Math.atan2(p.clone().sub(v).dot(b), p.clone().sub(v).dot(a)) - Math.atan2(q.clone().sub(v).dot(b), q.clone().sub(v).dot(a)));
  });
}
function d10() {
  const r = 1, z0 = .1, H = z0 * (1 + Math.cos(Math.PI / 5)) / (1 - Math.cos(Math.PI / 5)); // rovinné „draky“
  const T = V(0, 0, H), B = V(0, 0, -H);
  const U = i => V(r * Math.cos(i * 2 * Math.PI / 5), r * Math.sin(i * 2 * Math.PI / 5), z0);
  const L = i => V(r * Math.cos((i + .5) * 2 * Math.PI / 5), r * Math.sin((i + .5) * 2 * Math.PI / 5), -z0);
  const f = [];
  for (let i = 0; i < 5; i++) { f.push([T, U(i), L(i), U(i + 1)]); f.push([B, L(i), U(i + 1), L(i + 1)]); }
  return f;
}
const SHAPES = {
  4: () => { const p = [V(1, 1, 1), V(1, -1, -1), V(-1, 1, -1), V(-1, -1, 1)]; return [[0, 1, 2], [0, 3, 1], [0, 2, 3], [1, 3, 2]].map(f => f.map(i => p[i])); },
  6: () => { const s = [-1, 1], f = [];
    for (let ax = 0; ax < 3; ax++) for (const sg of s) {
      const q = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => { const c = [0, 0, 0]; c[ax] = sg; c[(ax + 1) % 3] = a; c[(ax + 2) % 3] = b; return V(...c); });
      f.push(q);
    } return f; },
  8: () => { const p = [V(1, 0, 0), V(-1, 0, 0), V(0, 1, 0), V(0, -1, 0), V(0, 0, 1), V(0, 0, -1)], f = [];
    for (const x of [0, 1]) for (const y of [2, 3]) for (const z of [4, 5]) f.push([p[x], p[y], p[z]]); return f; },
  10: d10,
  12: dodeca,
  20: () => icosa().faces,
};

// stěny: střed, normála ven, „nahoru“ pro číslo; číslování tak, aby protilehlé stěny dávaly součet n+1
function build(n) {
  const raw = SHAPES[n]();
  const faces = raw.map(poly => {
    const c = poly.reduce((a, p) => a.add(p), V(0, 0, 0)).divideScalar(poly.length);
    let nr = poly[1].clone().sub(poly[0]).cross(poly[2].clone().sub(poly[0])).normalize();
    if (nr.dot(c) < 0) { poly = poly.slice().reverse(); nr.negate(); }
    // číslo míří k prvnímu vrcholu (u d10 k vrcholu kostky, u d4 ke špičce)
    const tip = n === 6 ? poly[0].clone().add(poly[1]).multiplyScalar(.5) : poly[0]; // u kostky d6 k hraně, ať stojí rovně
    const up = tip.clone().sub(c).projectOnPlane(nr).normalize();
    return { poly, c, n: nr, up, r: Math.min(...poly.map(p => p.distanceTo(c))) };
  });
  const scale = 1 / Math.max(...faces.flatMap(f => f.poly.map(p => p.length())));
  // číslování
  const left = faces.map((f, i) => i), num = new Array(faces.length);
  let lo = 1, hi = faces.length;
  while (left.length) {
    const i = left.shift(), j = left.findIndex(k => faces[k].n.dot(faces[i].n) < -.99);
    if (j >= 0 && n !== 4) { num[i] = lo++; num[left[j]] = hi--; left.splice(j, 1); } else num[i] = lo++;
  }
  faces.forEach((f, i) => { f.num = num[i]; });
  return { faces, scale };
}

function label(num, color, small) {
  const cv = document.createElement("canvas"); cv.width = cv.height = 128;
  const g = cv.getContext("2d");
  g.fillStyle = color; g.textAlign = "center"; g.textBaseline = "middle";
  g.font = `800 ${small ? 64 : 80}px Rajdhani, "Arial Narrow", Arial, sans-serif`;
  g.shadowColor = color; g.shadowBlur = 10;
  g.fillText(String(num), 64, 68);
  if (num === 6 || num === 9) g.fillRect(40, 104, 48, 7); // rozlišení 6 / 9
  const t = new CanvasTexture(cv); t.colorSpace = SRGBColorSpace; t.anisotropy = 4;
  return t;
}

function makeDie(n, color) {
  const { faces, scale } = build(n);
  const pos = [];
  for (const f of faces) for (let k = 1; k < f.poly.length - 1; k++) for (const p of [f.poly[0], f.poly[k], f.poly[k + 1]]) pos.push(p.x * scale, p.y * scale, p.z * scale);
  const geo = new BufferGeometry(); geo.setAttribute("position", new Float32BufferAttribute(pos, 3)); geo.computeVertexNormals();
  const grp = new Group();
  grp.add(new Mesh(geo, new MeshStandardMaterial({ color: 0x0d0f08, roughness: .45, metalness: .35, emissive: color, emissiveIntensity: .06, flatShading: true })));
  grp.add(new LineSegments(new EdgesGeometry(geo, 10), new LineBasicMaterial({ color })));
  for (const f of faces) {
    const s = f.r * scale * (n === 4 ? 1.25 : n >= 12 ? 1.5 : 1.35);
    const pl = new Mesh(new PlaneGeometry(s, s), new MeshBasicMaterial({ map: label(f.num, color, n === 20 || n === 12), transparent: true, depthWrite: false, side: DoubleSide }));
    // rovina: +Z → normála stěny, +Y → „nahoru“ stěny
    const q1 = new Quaternion().setFromUnitVectors(V(0, 0, 1), f.n);
    const yNow = V(0, 1, 0).applyQuaternion(q1), ang = Math.atan2(yNow.clone().cross(f.up).dot(f.n), yNow.dot(f.up));
    pl.quaternion.copy(new Quaternion().setFromAxisAngle(f.n, ang).multiply(q1));
    pl.position.copy(f.c.clone().multiplyScalar(scale).addScaledVector(f.n, .004));
    grp.add(pl);
  }
  return { grp, faces, scale };
}

// natočení, ve kterém stěna s číslem v míří ke kameře a číslo stojí rovně
function restFor(faces, v, tiltAmt = .5) {
  const f = faces.find(x => x.num === v);
  const q1 = new Quaternion().setFromUnitVectors(f.n, V(0, 0, 1));
  const u = f.up.clone().applyQuaternion(q1);
  const tilt = (Math.random() - .5) * tiltAmt;
  return new Quaternion().setFromAxisAngle(V(0, 0, 1), Math.atan2(u.x, u.y) + tilt).multiply(q1);
}

export function throwDie(host, n, value, color = "#FCE80A") {
  return new Promise(resolve => {
    const w = host.clientWidth, h = host.clientHeight;
    const renderer = new WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(w, h);
    renderer.domElement.className = "cd3d";
    host.append(renderer.domElement);
    const scene = new Scene(), cam = new PerspectiveCamera(35, w / h, .1, 50);
    cam.position.set(0, 0, 9);
    scene.add(new AmbientLight(0xffffff, .55));
    const L1 = new DirectionalLight(0xffffff, 1.6); L1.position.set(2, 4, 6); scene.add(L1);
    const L2 = new DirectionalLight(color, .9); L2.position.set(-4, -2, 3); scene.add(L2);
    const die = makeDie(n, color);
    const size = Math.min(1.5, 1.5 * (w / h) * 1.5);
    die.grp.scale.setScalar(size);
    scene.add(die.grp);

    const qEnd = restFor(die.faces, value);
    const axis = V(Math.random() - .5, Math.random() - .5, (Math.random() - .5) * .4).normalize();
    const turns = (3 + Math.random() * 2) * Math.PI * 2, side = Math.random() < .5 ? -1 : 1;
    const halfW = cam.position.z * Math.tan(35 * Math.PI / 360) * (w / h);
    const D = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 1600;
    // dráha: přilet z boku a tři odrazy s klesající výškou (t 0..1)
    const bounce = t => {
      const seg = [[0, .3, 2.6], [.3, .55, 1.1], [.55, .75, .45], [.75, .88, .12]];
      for (const [a, b, ht] of seg) if (t <= b) { const k = (t - a) / (b - a); return a === 0 ? 2.6 * (1 - k * k) : 4 * ht * k * (1 - k); }
      return 0;
    };
    const ease = t => 1 - Math.pow(1 - t, 3);
    let t0 = performance.now(), done = false, raf = 0;
    const hits = new Set();
    function frame(now) {
      const t = Math.min(1, (now - t0) / D);
      const x = side * -(halfW + 1) * (1 - ease(Math.min(1, t / .88)));
      die.grp.position.set(x, bounce(t) - .1, 0);
      const spin = turns * Math.pow(1 - Math.min(1, t / .92), 2.2);
      die.grp.quaternion.copy(qEnd).multiply(new Quaternion().setFromAxisAngle(axis, spin));
      for (const m of [.3, .55, .75]) if (t >= m && !hits.has(m)) { hits.add(m); navigator.vibrate?.(m === .3 ? 25 : 12); }
      renderer.render(scene, cam);
      if (t < 1 && !done) raf = requestAnimationFrame(frame); else finish();
    }
    function finish() {
      if (done) return; done = true; cancelAnimationFrame(raf);
      die.grp.position.set(0, -.1, 0); die.grp.quaternion.copy(qEnd);
      renderer.render(scene, cam);
      renderer.domElement.classList.add("done");
      host.removeEventListener("click", skip, true);
      resolve(() => { renderer.domElement.remove(); renderer.dispose(); scene.traverse(o => { o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); }); });
    }
    const skip = e => { e.stopPropagation(); finish(); };
    host.addEventListener("click", skip, true);
    raf = requestAnimationFrame(frame);
  });
}

// statický obrázek kostky v klidu – sestavuje se jednou: zásobník assets/dice/d{n}.png, hozená assets/dice/d{n}-{hodnota}.png
export function still(n, color, px = 192, value = n, rest = false) {
  const renderer = new WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1); renderer.setSize(px, px);
  const scene = new Scene(), cam = new PerspectiveCamera(30, 1, .1, 50);
  cam.position.set(0, 0, 9);
  scene.add(new AmbientLight(0xffffff, .55));
  const L1 = new DirectionalLight(0xffffff, 1.6); L1.position.set(2, 4, 6); scene.add(L1);
  const L2 = new DirectionalLight(color, .9); L2.position.set(-4, -2, 3); scene.add(L2);
  const die = makeDie(n, color);
  die.grp.scale.setScalar(2.05);
  // dané číslo vepředu, kostka lehce natočená, ať je vidět, že je 3D
  const q = restFor(die.faces, value, 0);
  // zásobník: víc natočená (čtyřstěn ještě víc, jinak vypadá plochý); hozená: skoro čelem jako na konci hodu
  const [ax, ay] = rest ? [-.16, .2] : n === 4 ? [-.75, .8] : [-.38, .42];
  die.grp.quaternion.copy(new Quaternion().setFromAxisAngle(V(1, 0, 0), ax).multiply(new Quaternion().setFromAxisAngle(V(0, 1, 0), ay)).multiply(q));
  scene.add(die.grp);
  renderer.render(scene, cam);
  const url = renderer.domElement.toDataURL("image/png");
  renderer.dispose();
  return url;
}


// ------------------------------------------------------------ 3D mince (Randocall: poslední dvě skryté legendy)
// sides = [číslo na líci, číslo na rubu], up = 0/1 = která strana skončí nahoře (ke kameře)
function coinFace(num) {
  const cv = document.createElement("canvas"); cv.width = cv.height = 256;
  const g = cv.getContext("2d");
  const gr = g.createRadialGradient(96, 86, 10, 128, 128, 128);
  gr.addColorStop(0, "#fff7b0"); gr.addColorStop(.35, "#fce80a"); gr.addColorStop(.75, "#c9b308"); gr.addColorStop(1, "#7a6a04");
  g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  g.strokeStyle = "#6b5a03"; g.lineWidth = 10; g.beginPath(); g.arc(128, 128, 120, 0, Math.PI * 2); g.stroke();
  g.strokeStyle = "rgba(5,6,7,.55)"; g.lineWidth = 3; g.setLineDash([7, 6]); g.beginPath(); g.arc(128, 128, 100, 0, Math.PI * 2); g.stroke(); g.setLineDash([]);
  g.fillStyle = "rgba(5,6,7,.75)"; g.textAlign = "center"; g.textBaseline = "middle";
  g.font = '800 22px Rajdhani, "Arial Narrow", Arial, sans-serif'; g.fillText("L E G E N D", 128, 58);
  g.font = '900 120px Orbitron, Rajdhani, Arial, sans-serif';
  g.fillStyle = "rgba(255,255,255,.45)"; g.fillText(String(num), 128, 146);
  g.fillStyle = "#050607"; g.fillText(String(num), 128, 142);
  const t = new CanvasTexture(cv); t.colorSpace = SRGBColorSpace; t.anisotropy = 4;
  return t;
}
function coinEdge() {
  const cv = document.createElement("canvas"); cv.width = 256; cv.height = 16;
  const g = cv.getContext("2d");
  for (let x = 0; x < 256; x += 4) { g.fillStyle = (x / 4) % 2 ? "#8a7a05" : "#f2dc22"; g.fillRect(x, 0, 4, 16); }
  const t = new CanvasTexture(cv); t.colorSpace = SRGBColorSpace; t.wrapS = RepeatWrapping; t.repeat.set(6, 1);
  return t;
}

export function throwCoin(host, sides, up) {
  return new Promise(resolve => {
    const w = host.clientWidth, h = host.clientHeight;
    const renderer = new WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); renderer.setSize(w, h);
    renderer.domElement.className = "cd3d";
    host.append(renderer.domElement);
    const scene = new Scene(), cam = new PerspectiveCamera(35, w / h, .1, 50);
    cam.position.set(0, 0, 9);
    // světlejší: víc světla zepředu, méně „kovu“ (kov bez odrazů okolí tmavne) a lehké vlastní světlo z textury
    scene.add(new AmbientLight(0xffffff, 1.1));
    const L1 = new DirectionalLight(0xffffff, 2.4); L1.position.set(2, 4, 7); scene.add(L1);
    const L2 = new DirectionalLight(0xfff3a0, 1.1); L2.position.set(-4, -2, 4); scene.add(L2);
    const metal = { metalness: .3, roughness: .38 };
    const geo = new CylinderGeometry(1, 1, .12, 72);
    const mat = map => new MeshStandardMaterial({ map, emissiveMap: map, emissive: 0xffffff, emissiveIntensity: .35, ...metal });
    const coin = new Mesh(geo, [mat(coinEdge()), mat(coinFace(sides[0])), mat(coinFace(sides[1]))]);
    coin.rotation.y = Math.PI / 2; // natočení textur na čepičkách, ať čísla stojí rovně
    const grp = new Group(); grp.add(coin); scene.add(grp);
    const size = Math.min(1, (w / h) * 1.4); grp.scale.setScalar(size);
    // líc (+Y) ke kameře = otočení o +90° kolem X, rub = −90°
    const endX = (up ? -1 : 1) * Math.PI / 2;
    const turns = (7 + Math.floor(Math.random() * 3)) * Math.PI * 2;
    const tiltZ = (Math.random() - .5) * .5;
    const D = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 2100;
    const ease = t => 1 - Math.pow(1 - t, 2.2);
    let t0 = performance.now(), done = false, raf = 0, hit = false;
    const X = new Vector3(1, 0, 0), Y = new Vector3(0, 1, 0), Z = new Vector3(0, 0, 1);
    function pose(t) {
      // let: vyhození nahoru (a ke kameře), pád, malý odskok; rotace kolem osy X se zpomaluje až do dopadu
      const fly = Math.min(1, t / .72);
      const base = .35;
      const y = t < .72 ? 4 * 1.35 * fly * (1 - fly) + base : t < .84 ? 4 * .3 * ((t - .72) / .12) * (1 - (t - .72) / .12) + base : base;
      const z = t < .72 ? 1.1 * Math.sin(Math.PI * fly) : 0;
      grp.position.set(0, y, z);
      const spin = turns * (1 - ease(Math.min(1, t / .8)));
      // po dopadu se mince ještě chvíli „vrtí“ (tlumené kývání), jako když dosedá na stůl
      const s = Math.max(0, (t - .8) / .2), wob = t > .8 ? .35 * Math.exp(-4 * s) * Math.sin(s * 22) : 0, wob2 = t > .8 ? .25 * Math.exp(-4 * s) * Math.cos(s * 22) : 0;
      grp.quaternion.copy(new Quaternion().setFromAxisAngle(Z, tiltZ + (t < .8 ? Math.sin(t * 9) * .25 : 0)))
        .multiply(new Quaternion().setFromAxisAngle(Y, wob2))
        .multiply(new Quaternion().setFromAxisAngle(X, endX + spin + wob));
    }
    function frame(now) {
      const t = Math.min(1, (now - t0) / D);
      pose(t);
      if (!hit && t >= .72) { hit = true; navigator.vibrate?.(25); }
      renderer.render(scene, cam);
      if (t < 1 && !done) raf = requestAnimationFrame(frame); else finish();
    }
    function finish() {
      if (done) return; done = true; cancelAnimationFrame(raf);
      pose(1); renderer.render(scene, cam);
      host.removeEventListener("click", skip, true);
      resolve(() => { renderer.domElement.remove(); renderer.dispose(); geo.dispose(); coin.material.forEach(m => { m.map?.dispose(); m.dispose(); }); });
    }
    const skip = e => { e.stopPropagation(); finish(); };
    host.addEventListener("click", skip, true);
    raf = requestAnimationFrame(frame);
  });
}
