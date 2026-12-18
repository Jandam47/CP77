/* CyberDice – náhrada fyzických kostek (simulátor) a počítadlo gigů (tracker).
   Otevírá se přes window.CyberDice.open(api), api = { openWheel, store, onExit }. */
(function () {
  "use strict";
  const TYPES = [4, 6, 8, 10, 12, 20];
  const COL = { 4: "#FF2E57", 6: "#FCE80A", 8: "#00E5FF", 10: "#30a46c", 12: "#a855f7", 20: "#f59e0b" };
  const pent = Array.from({ length: 5 }, (_, i) => {
    const a = (-90 + 72 * i) * Math.PI / 180;
    return `${(50 + 48 * Math.cos(a)).toFixed(1)},${(54 + 48 * Math.sin(a)).toFixed(1)}`;
  }).join(" ");
  const SHAPE = {
    4: '<polygon points="50,6 96,90 4,90"/>',
    6: '<rect x="10" y="10" width="80" height="80" rx="5"/>',
    8: '<polygon points="50,2 97,50 50,98 3,50"/>',
    10: '<polygon points="50,2 94,40 50,98 6,40"/>',
    12: `<polygon points="${pent}"/>`,
    20: '<polygon points="50,2 92,26 92,74 50,98 8,74 8,26"/>',
  };
  const TY = { 4: 64, 6: 50, 8: 50, 10: 50, 12: 56, 20: 50 };
  const GEAR = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="3"/><path d="M12 2.8v2.4M12 18.8v2.4M2.8 12h2.4M18.8 12h2.4M5.5 5.5l1.7 1.7M16.8 16.8l1.7 1.7M5.5 18.5l1.7-1.7M16.8 7.2l1.7-1.7"/><circle cx="12" cy="12" r="6.6"/></svg>';

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const dieSVG = (t, label, attrs = "") =>
    `<svg class="cd-svg" viewBox="0 0 100 100" style="--dc:${COL[t]}" aria-hidden="true" ${attrs}>
      <g class="sh">${SHAPE[t]}</g><g class="sh in" transform="translate(50 52) scale(.62) translate(-50 -52)">${SHAPE[t]}</g>
      <text x="50" y="${TY[t]}">${esc(label)}</text></svg>`;

  // férová náhoda 1..n (bez zkreslení modulem)
  function rand(n) {
    const a = new Uint32Array(1), lim = Math.floor(2 ** 32 / n) * n;
    do crypto.getRandomValues(a); while (a[0] >= lim);
    return (a[0] % n) + 1;
  }

  let root = null, lock = null;
  const fairOn = () => !!window.CP77Fair?.on();
  // ověřitelný hod (zámek + klepnutí soupeře) → hodnota 1..n, null = zrušeno; jinak běžná náhoda
  async function pick(host, n) {
    if (!fairOn()) return rand(n);
    const r = await CP77Fair.roll({ host, n, what: `d${n}` });
    return r ? r.index + 1 : null;
  }
  // 3D kostky (three.js) se načtou až při prvním hodu; když WebGL nejde, zůstane kolo s čísly
  const SRC = document.currentScript?.src || location.href;
  let dice3d = null;
  const load3d = () => (dice3d ||= import(new URL("vendor/dice3d.min.js", SRC).href).catch(e => { dice3d = null; throw e; }));

  function close() {
    root?.remove(); root = null;
    document.documentElement.classList.remove("cd-open");
    document.querySelector(".cd-ghost")?.remove();
    lock?.release?.().catch(() => {}); lock = null;
    document.querySelector(".cd-tapefx")?.remove();
  }

  function open(api) {
    if (root) return;
    const S = Object.assign({ mode: "sim", players: 2, flip: false, anim: true, dice: [], hist: [], turns: { on: false } }, api.store.get("cyberdice", {}));
    if (!S.turns || typeof S.turns !== "object") S.turns = { on: false };
    if (S.turns.on) S.turns.round = (S.turns.n || 0) + 1; // kola se počítají po jednom tahu
    if (!Array.isArray(S.hist)) S.hist = [];
    S.dice = (S.dice || []).filter(d => TYPES.includes(d.t) && d.v >= 1 && d.v <= d.t);
    let seq = S.dice.reduce((m, d) => Math.max(m, d.id), 0), fresh = null, busy = false, hov = null;
    const save = () => api.store.set("cyberdice", S);
    const L = (cs, en) => S.lang === "en" ? en : cs; // překlad CZ / EN
    const who = side => S.players === 1 ? "" : side === "me" ? L("Já", "Me") : L("Soupeř", "Rival");
    // každá změna stolu jde přes act(): uloží snímek pro „Zpět“ a řádek do historie
    function act(side, text, fn) {
      const before = JSON.parse(JSON.stringify({ dice: S.dice, turns: S.turns }));
      fn();
      S.hist.push({ at: Date.now(), side, text, before });
      if (S.hist.length > 60) S.hist.splice(0, S.hist.length - 60);
      save(); render();
    }
    function undo() {
      const h = S.hist.pop(); if (!h) return;
      if (Array.isArray(h.before)) S.dice = h.before;
      else { S.dice = h.before.dice; S.turns = h.before.turns || { on: false }; }
      save(); render(); navigator.vibrate?.(15);
      return h;
    }
    const sideEl = side => root.querySelector(`.cd-half.${side}`);
    const owned = (side, t) => S.dice.some(d => d.owner === side && d.t === t);
    const locked = side => !owned(side, 20) && TYPES.slice(0, 5).some(t => !owned(side, t));
    // ---- tahy a overtime (Comprehensive Rules 1.11: dva po sobě jdoucí tahy, které oba hráči začínají
    // s prázdnou fixer area = všech 6 vlastních gigů už je vzatých; obvykle po 7. tahu druhého hráče)
    const fixerEmpty = side => TYPES.every(t => owned(side, t));
    const other = side => side === "me" ? "op" : "me";
    const T = () => S.turns;
    const warnOT = () => T().on && !T().ot && ((T().prevEmpty && T().startEmpty) || T().n === 13);
    // 1 hráč: soupeř hraje fyzicky mimo aplikaci → jeho tah se jen odklikne „SOUPEŘ DOHRÁL“
    const solo = () => S.players === 1;
    const sideName = side => solo() ? (side === "me" ? L("já", "me") : L("soupeř", "rival")) : (side === "me" ? L("dolní hráč", "bottom player") : L("horní hráč", "top player"));
    // s tahy: brát kostku smí jen hráč na tahu a jen jednu za tah; END OF TURN až po ní (nebo když už nemá co brát)
    const trayOff = side => T().on && (side !== T().cur || !!T().took);
    const canEnd = () => (solo() && T().cur === "op") || !!T().took || fixerEmpty(T().cur);

    root = document.createElement("div");
    root.setAttribute("role", "application");
    root.setAttribute("aria-label", "CyberDice");
    document.body.append(root);
    document.documentElement.classList.add("cd-open");
    navigator.wakeLock?.request("screen").then(l => { lock = l; }).catch(() => {});

    function half(side) {
      const mine = S.dice.filter(d => d.side === side);
      const sum = mine.reduce((n, d) => n + d.v, 0), odd = mine.filter(d => d.v % 2).length;
      const lk = locked(side), off = trayOff(side);
      const slots = TYPES.map(t => {
        const used = owned(side, t), l = t === 20 && lk;
        return `<div class="cd-slot${used ? " used" : ""}${l ? " lock" : ""}${off && !used ? " off" : ""}" data-t="${t}" role="button" tabindex="0"
          aria-label="${L("Kostka", "Die")} d${t}${used ? L(" – už je na stole", " – already on the table") : off ? L(" – teď nelze, kostku bere jen hráč na tahu a jen jednu za tah", " – not now, only the active player takes one die per turn") : l ? L(" – zamčená, nejdřív polož ostatní", " – locked, place the other dice first") : ""}"><img class="cd-3d" src="${new URL(`../assets/dice/d${t}.png`, SRC).href}" alt="" draggable="false">${l ? '<span class="cd-lk">🔒</span>' : ""}</div>`;
      }).join("");
      const dice = mine.map(d => `<div class="cd-die${d.v % 2 ? " odd" : " even"}${d.owner !== side ? " stolen" : ""}${d.id === fresh ? " fresh" : ""}"
          data-id="${d.id}" role="button" tabindex="0" aria-label="d${d.t}, ${L("hodnota", "value")} ${d.v}${d.owner !== side ? L(", ukradená", ", stolen") : ""}">
          <span class="cd-pe">${d.v % 2 ? L("LICHÁ", "ODD") : L("SUDÁ", "EVEN")}</span><img class="cd-3d" src="${new URL(`../assets/dice/d${d.t}-${d.v}.png`, SRC).href}" alt="${d.v}" draggable="false">${d.owner !== side ? '<span class="cd-st" title="${L("Ukradená soupeři", "Stolen from rival")}">⇄</span>' : ""}<span class="cd-dt" style="color:${COL[d.t]}">D${d.t}</span></div>`).join("");
      const hint = S.mode === "sim" ? L("Přetáhni kostku zleva sem a hoď", "Drag a die here from the left to roll") : L("Přetáhni kostku zleva sem a nastav hodnotu", "Drag a die here from the left and set its value");
      const tOn = T().on, act_ = tOn && T().cur === side, oppTurn = tOn && solo() && side === "me" && T().cur === "op";
      const eot = !tOn ? "" : oppTurn
        ? `<button class="cd-eot opp" type="button" aria-label="${L("Soupeř dohrál – jsem na tahu", "Rival is done – my turn")}">${L("SOUPEŘ<br>DOHRÁL", "RIVAL<br>DONE")}</button>`
        : act_
        ? (canEnd()
          ? `<button class="cd-eot" type="button" aria-label="${L("Konec tahu – předat prioritu", "End of turn – pass priority")}">END<br>OF TURN</button>`
          : `<div class="cd-eot need" role="note" aria-label="${L("Nejdřív hoď kostkou, pak můžeš ukončit tah", "Roll a die first, then you can end your turn")}">${L("NEJDŘÍV<br>HOĎ", "ROLL<br>FIRST")}</div>`)
        : `<div class="cd-eot wait" aria-hidden="true">${L("ČEKÁ", "WAIT")}</div>`;
      const ns = S.stats === false ? ` nostats${tOn ? " eotcol" : ""}` : "";
      return `<section class="cd-half ${side}${tOn ? (act_ ? " turn" : " wait") : ""}${ns}" data-side="${side}">
        <div class="cd-tray">${slots}</div>
        <div class="cd-mid">
          <div class="cd-field">${dice || `<p class="cd-empty">${hint}</p>`}</div>
          <div class="cd-adjrow">
            <div class="cd-adj minus" data-d="-1" title="${L("Přetáhni sem kostku", "Drop a die here")}: −1"><b>−1</b></div>
            <div class="cd-adj plus" data-d="1" title="${L("Přetáhni sem kostku", "Drop a die here")}: +1"><b>+1</b></div>
          </div></div>
        <div class="cd-stats">
          <div class="sc"><i>⭐</i><b>${sum}</b><span>SC</span></div>
          <div><b>${odd}</b><span>${L("Liché", "Odd")}</span></div>
          <div><b>${mine.length - odd}</b><span>${L("Sudé", "Even")}</span></div>
          <div class="gg${mine.length >= 7 ? " full" : ""}"><b>${mine.length}<small>/7</small></b><span>${L("Gigy", "Gigs")}</span></div>
          ${eot}
        </div></section>`;
    }

    function render() {
      root.className = `cyd p${S.players}${S.flip && S.players === 2 ? " flip" : ""}`;
      const t = T(), warn = warnOT();
      const tapeTxt = t.on && (t.ot || warn) ? (t.ot ? "OVERTIME" : "ONE TURN TO OVERTIME") : "";
      const tape = tapeTxt ? `<div class="cd-tape ${t.ot ? "ot" : "warn"}" role="status"><div class="cd-tape-in">${`<span>${tapeTxt}</span><i>✕</i>`.repeat(12)}</div></div>` : "";
      const left = t.on
        ? `<span class="cd-mode cd-round" aria-label="${L("Kolo", "Turn")} ${t.round}, ${L("na tahu", "active")}: ${sideName(t.cur)}">${L("KOLO", "TURN")} ${t.round} <b>${solo() ? (t.cur === "op" ? L("SOUPEŘ", "RIVAL") : L("JÁ", "ME")) : t.cur === "op" ? "▲" : "▼"}</b></span>`
        : `<span class="cd-mode">${S.mode === "sim" ? L("SIMULÁTOR", "SIMULATOR") : "TRACKER"}</span>`;
      root.innerHTML = `${S.players === 2 ? half("op") : ""}${tape}
        <div class="cd-bar">${left}
          <button class="cd-gear" type="button" aria-label="${L("Nastavení CyberDice", "CyberDice settings")}">${GEAR}</button>
          <button class="cd-name cd-undo" type="button" ${S.hist.length ? "" : "disabled"} aria-label="${L("Zpět o krok", "Undo")}${S.hist.length ? ": " + esc(S.hist[S.hist.length - 1].text) : ""}">↶ ${L("ZPĚT", "UNDO")}</button></div>
        ${half("me")}`;
      fresh = null;
      if (hov) root.append(hov); // otevřená historie musí přežít překreslení
      else if (busy && !root.querySelector(".cd-ring")) busy = false;
    }

    // ------------------------------------------------ kolo s výsečemi (hod / ruční volba)
    const C = 160, R0 = 80, R1 = 152;
    const pt = (r, deg) => { const a = (deg - 90) * Math.PI / 180; return [C + r * Math.cos(a), C + r * Math.sin(a)].map(v => v.toFixed(2)); };
    function sector(a0, a1) {
      const [x1, y1] = pt(R1, a0), [x2, y2] = pt(R1, a1), [x3, y3] = pt(R0, a1), [x4, y4] = pt(R0, a0);
      return `M${x1} ${y1}A${R1} ${R1} 0 0 1 ${x2} ${y2}L${x3} ${y3}A${R0} ${R0} 0 0 0 ${x4} ${y4}Z`;
    }

    // opts: { value, roll: true = hned točit na náhodné číslo, onPick(v), onRemove() }
    function ring(side, t, opts) {
      busy = true;
      const host = sideEl(side), step = 360 / t, gap = t > 12 ? .8 : 1.4;
      const ov = document.createElement("div");
      ov.className = "cd-ring" + (opts.roll ? "" : " manual");
      ov.style.setProperty("--dc", COL[t]);
      const secs = Array.from({ length: t }, (_, i) => {
        const [lx, ly] = pt((R0 + R1) / 2, i * step);
        return `<g class="sec${opts.value === i + 1 ? " cur" : ""}" data-v="${i + 1}" role="button" aria-label="${i + 1}">
          <path d="${sector(i * step - step / 2 + gap, i * step + step / 2 - gap)}"/>
          <text x="${lx}" y="${ly}" class="${t > 12 ? "sm" : ""}">${i + 1}</text></g>`;
      }).join("");
      ov.innerHTML = `<p class="cd-rt">d${t}${opts.roll ? L(" · hod", " · roll") : opts.onRemove ? L(" · změň hodnotu", " · change value") : L(" · zvol hodnotu", " · pick value")}</p>
        <svg class="rw" viewBox="0 0 320 320">
          <circle class="spin-ring" cx="${C}" cy="${C}" r="${R1 + 5}"/>
          ${secs}
          <g class="ctr">${dieSVG(t, opts.value ?? "?", `x="${C - 62}" y="${C - 62}" width="124" height="124"`)}</g>
        </svg>
        <div class="cd-ract">
          ${S.mode === "sim" ? `<button type="button" data-a="roll">🎲 ${L("Hodit", "Roll")}</button>` : ""}
          ${opts.onRemove ? `<button type="button" data-a="rm">${L("Vrátit", "Return")}</button>` : ""}
          <button type="button" data-a="x">${L("Zrušit", "Cancel")}</button></div>`;
      host.append(ov);
      const $secs = [...ov.querySelectorAll(".sec")], $val = ov.querySelector(".ctr text");
      let spinning = false, skip = false, no3d = false;

      const done = cb => { ov.remove(); busy = false; cb?.(); };
      const show = v => { $secs.forEach(s => s.classList.toggle("hot", +s.dataset.v === v)); $val.textContent = v; };

      async function spin3d() {
        spinning = true; skip = false;
        const final = await pick(ov, t);
        if (final == null) { spinning = false; return done(); }
        ov.classList.remove("manual", "landed"); ov.classList.add("spinning", "cube");
        let cleanup;
        try { const mod = await load3d(); window.CP77Sfx?.play("dice", { hits: [.3, .55, .75].map(o => o * 1600) }); cleanup = await mod.throwDie(ov, t, final, COL[t]); }
        catch (e) { ov.classList.remove("cube"); no3d = true; spinning = false; return spin(); }
        show(final); spinning = false;
        ov.classList.remove("spinning"); ov.classList.add("landed");
        navigator.vibrate?.([20, 40, 30]);
        setTimeout(() => { cleanup(); done(() => opts.onPick(final, true)); }, 900);
      }
      async function spin() {
        if (!no3d) return spin3d();
        spinning = true; skip = false;
        const final = await pick(ov, t);
        if (final == null) { spinning = false; return done(); }
        ov.classList.remove("manual", "landed"); ov.classList.add("spinning");
        let cur = (opts.value || rand(t)) - 1;
        const total = 2 * t + ((final - 1 - cur + t) % t) + (t < 8 ? t : 0);
        const w = Array.from({ length: total }, (_, k) => .25 + 3.2 * (k / total) ** 3);
        const scale = (t < 8 ? 1500 : 1900) / w.reduce((a, b) => a + b, 0);
        let k = 0;
        const tick = () => {
          if (skip) k = total;
          if (k >= total) return land(final);
          cur = (cur + 1) % t; show(cur + 1);
          if (k % 2 === 0) navigator.vibrate?.(4);
          setTimeout(tick, w[k++] * scale);
        };
        tick();
      }
      function land(v) {
        show(v); spinning = false;
        ov.classList.remove("spinning"); ov.classList.add("landed");
        navigator.vibrate?.([20, 40, 30]);
        setTimeout(() => done(() => opts.onPick(v, true)), 650);
      }

      const born = performance.now();
      ov.addEventListener("click", e => {
        e.stopPropagation();
        // „duchový“ klik z ťuknutí, které kolo otevřelo, nesmí rovnou vybrat hodnotu ani přeskočit hod
        if (performance.now() - born < 450) return;
        if (spinning) { skip = true; return; }
        if (ov.classList.contains("landed")) return;
        const b = e.target.closest("button");
        if (b) {
          if (b.dataset.a === "roll") return spin();
          if (b.dataset.a === "rm") return done(opts.onRemove);
          return done(opts.onCancel);
        }
        const s = e.target.closest(".sec");
        if (s) { show(+s.dataset.v); ov.classList.add("landed"); return setTimeout(() => done(() => opts.onPick(+s.dataset.v, false)), 220); }
        if (e.target === ov) done(opts.onCancel);
      });
      if (opts.roll) spin();
    }

    // ------------------------------------------------ akce
    function place(side, t) {
      if (owned(side, t) || (t === 20 && locked(side)) || trayOff(side)) return;
      const add = (v, rolled = S.mode === "sim") => act(side, `d${t}: ${rolled ? L("hod", "roll") : L("nastaveno", "set")} ${v}`, () => {
        const d = { id: ++seq, t, owner: side, side, v }; S.dice.push(d); fresh = d.id;
        if (T().on) T().took = true;
      });
      if (S.mode === "sim") {
        if (!S.anim) { busy = true; return pick(sideEl(side), t).then(v => { busy = false; if (v != null) add(v); }); }
        return ring(side, t, { roll: true, onPick: add });
      }
      ring(side, t, { value: null, onPick: add });
    }
    function edit(d) {
      ring(d.side, d.t, {
        value: d.v,
        onPick: (v, rolled) => act(d.side, `d${d.t}: ${d.v} → ${v}${rolled ? L(" (přehozeno)", " (rerolled)") : ""}`, () => { d.v = v; fresh = d.id; }),
        onRemove: T().on ? null : () => act(d.side, `d${d.t} (${d.v}) ${L("vrácena do zásobníku", "returned to tray")}`, () => { S.dice = S.dice.filter(x => x !== d); }),
      });
    }

    // ------------------------------------------------ přetahování prstem
    let drag = null, ghost = null, over = null;
    const target = (x, y) => {
      const el = document.elementFromPoint(x, y), h = el?.closest?.(".cd-half");
      if (!h) return null;
      const adj = el.closest(".cd-adj");
      if (adj) return { side: h.dataset.side, zone: "adj", d: +adj.dataset.d, el: adj };
      return { side: h.dataset.side, zone: el.closest(".cd-tray") ? "tray" : "field", el: h.querySelector(".cd-field") };
    };
    const mark = tg => {
      const el = tg && (tg.zone === "field" || (tg.zone === "adj" && drag?.src.classList.contains("cd-die"))) ? tg.el : null;
      if (over && over !== el) over.classList.remove("drop");
      over = el; over?.classList.add("drop");
    };
    const reset = () => { ghost?.remove(); ghost = null; mark(null); drag?.src.classList.remove("dragging"); drag = null; };

    root.addEventListener("pointerdown", e => {
      if (busy && !hov && !root.querySelector(".cd-ring")) busy = false; // pojistka proti zaseknutí
      if (busy || drag || e.button > 0) return;
      const src = e.target.closest(".cd-slot:not(.used):not(.lock):not(.off), .cd-die");
      if (!src) return;
      e.preventDefault();
      drag = { src, x: e.clientX, y: e.clientY, moved: false, id: e.pointerId, side: src.closest(".cd-half").dataset.side };
      try { src.setPointerCapture(e.pointerId); } catch { /* ignore */ }
    });
    root.addEventListener("pointermove", e => {
      if (!drag || e.pointerId !== drag.id) return;
      if (!drag.moved) {
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) < 8) return;
        drag.moved = true;
        ghost = document.createElement("div");
        ghost.className = "cd-ghost" + (S.flip && drag.side === "op" ? " rot" : "");
        ghost.innerHTML = (drag.src.querySelector(".cd-3d, .cd-svg")?.outerHTML) || "";
        drag.tilt = 0; drag.lx = e.clientX;
        document.body.append(ghost);
        drag.src.classList.add("dragging");
      }
      ghost.style.left = e.clientX + "px"; ghost.style.top = e.clientY + "px";
      // kostka se pod prstem naklání ve směru pohybu a po zastavení se srovná
      drag.tilt = Math.max(-28, Math.min(28, drag.tilt * .55 + (e.clientX - drag.lx) * 1.4)); drag.lx = e.clientX;
      ghost.style.setProperty("--r", `${drag.tilt.toFixed(1)}deg`);
      clearTimeout(drag.calm); drag.calm = setTimeout(() => { if (ghost) { drag && (drag.tilt = 0); ghost.style.setProperty("--r", "0deg"); } }, 90);
      mark(target(e.clientX, e.clientY));
    });
    root.addEventListener("pointerup", e => {
      if (!drag || e.pointerId !== drag.id) return;
      const { src, moved, side } = drag, tg = moved ? target(e.clientX, e.clientY) : null;
      reset();
      const d = src.dataset.id && S.dice.find(x => x.id === +src.dataset.id);
      if (!moved) return d ? edit(d) : place(side, +src.dataset.t);
      if (!tg) return;
      if (!d) { if (tg.side === side && tg.zone === "field") place(side, +src.dataset.t); return; }
      if (tg.zone === "adj") {
        const v = Math.min(d.t, Math.max(1, d.v + tg.d));
        if (v === d.v) { navigator.vibrate?.([10, 30, 10]); return; }
        act(d.side, `d${d.t}: ${d.v} → ${v} (${tg.d > 0 ? "+1" : "−1"})`, () => { d.v = v; fresh = d.id; }); navigator.vibrate?.(15); return;
      }
      // v režimu tahů se kostka do zásobníku nevrací (zablokovalo by to tah) – jen tlačítkem Zpět
      if (tg.zone === "tray" && T().on) return toast(L("V režimu tahů kostku nelze vrátit do zásobníku – použij ↶ Zpět.", "In turn mode a die can't go back to the tray – use ↶ Undo."));
      if (tg.zone === "tray") return act(d.side, `d${d.t} (${d.v}) ${L("vrácena do zásobníku", "returned to tray")}`, () => { S.dice = S.dice.filter(x => x !== d); });
      if (tg.side !== d.side) {
        act(tg.side, `d${d.t} (${d.v}) ${d.owner === tg.side ? L("vzata zpět", "taken back") : L("ukradena", "stolen")}`, () => { d.side = tg.side; fresh = d.id; });
        navigator.vibrate?.(25);
      }
    });
    root.addEventListener("pointercancel", reset);
    root.addEventListener("contextmenu", e => e.preventDefault());
    root.addEventListener("keydown", e => {
      if (busy || (e.key !== "Enter" && e.key !== " ")) return;
      const s = e.target.closest(".cd-slot:not(.used):not(.lock):not(.off), .cd-die"); if (!s) return;
      e.preventDefault();
      const d = s.dataset.id && S.dice.find(x => x.id === +s.dataset.id);
      d ? edit(d) : place(s.closest(".cd-half").dataset.side, +s.dataset.t);
    });

    // ------------------------------------------------ ozubené kolečko → choose wheel
    root.addEventListener("click", e => {
      if (busy && !hov && !root.querySelector(".cd-ring")) busy = false;
      if (busy) return;
      if (e.target.closest(".cd-undo")) { const h = undo(); if (h) toast(`${L("Vráceno", "Undone")}: ${h.text}`); return; }
      if (e.target.closest("button.cd-eot")) return endTurn();
      if (!e.target.closest(".cd-gear")) return;
      const set = fn => () => { fn(); save(); render(); };
      const items = [
        { label: L("Režim", "Mode"), short: S.mode === "sim" ? L("Simulátor", "Simulator") : "Tracker", icon: "dice", color: "#00E5FF", children: [
          { label: "Dice simulator", short: L("Simulátor", "Simulator"), icon: "dice", run: set(() => { S.mode = "sim"; }) },
          { label: "Dice tracker", short: "Tracker", icon: "tier", run: set(() => { S.mode = "track"; }) },
        ] },
        { label: L("Hráči", "Players"), short: `${L("Hráči", "Players")}: ${S.players}`, icon: "players", color: "#FCE80A", children: [
          { label: L("1 hráč", "1 player"), icon: "players", run: set(() => { S.players = 1; }) },
          { label: L("2 hráči", "2 players"), icon: "players", run: set(() => { S.players = 2; }) },
        ] },
        S.players === 2 && { label: L("Otočit horní část", "Flip top half"), short: L("Otočit", "Flip"), icon: "flip", color: "#a855f7", run: set(() => { S.flip = !S.flip; }) },
        { label: L("Nastavení", "Settings"), icon: "gear", color: "#30a46c", children: [
          { label: S.anim ? L("Animace zapnutá", "Animation on") : L("Animace vypnutá", "Animation off"), short: S.anim ? L("Animace ZAP", "Anim ON") : L("Animace VYP", "Anim OFF"),
            icon: "play", color: "#30a46c", run: set(() => { S.anim = !S.anim; }) },
          { label: S.stats === false ? L("Panel statistik schovaný", "Stats panel hidden") : L("Panel statistik zobrazený", "Stats panel shown"),
            short: S.stats === false ? L("Statistiky VYP", "Stats OFF") : L("Statistiky ZAP", "Stats ON"),
            icon: "tier", color: "#FCE80A", run: set(() => { S.stats = S.stats === false; }) },
          { label: CP77Sfx.on() ? L("Zvuky zapnuté", "Sound on") : L("Zvuky vypnuté", "Sound off"), short: CP77Sfx.on() ? L("Zvuky ZAP", "Sound ON") : L("Zvuky VYP", "Sound OFF"),
            icon: "play", color: "#00E5FF", run: () => { CP77Sfx.set(!CP77Sfx.on()); CP77Sfx.play("ok"); toast(CP77Sfx.on() ? L("Zvuky zapnuté", "Sound on") : L("Zvuky vypnuté", "Sound off")); } },
          { label: S.lang === "en" ? "Language: English" : "Jazyk: čeština", short: S.lang === "en" ? "EN → CZ" : "CZ → EN",
            icon: "globe", color: "#00E5FF", run: set(() => { S.lang = S.lang === "en" ? "cs" : "en"; }) },
        ] },
        { label: T().on ? L("End of turn zapnutý", "End of turn on") : L("End of turn vypnutý", "End of turn off"), short: T().on ? L("Tahy ZAP", "Turns ON") : L("Tahy VYP", "Turns OFF"), icon: "tier", color: "#00E5FF",
          run: () => T().on ? act("", L("Tahy vypnuté", "Turns off"), () => { S.turns = { on: false }; }) : askStarter() },
        { label: L("Historie", "History"), icon: "clock", color: "#f59e0b", run: history },
        window.CP77Fair?.supported() && { label: L("Ověřitelný hod", "Verifiable roll"), short: fairOn() ? L("Ověř. ZAP", "Fair ON") : L("Ověř. VYP", "Fair OFF"), icon: "tier", color: "#30a46c", children: [
          { label: fairOn() ? L("Vypnout ověřitelný hod", "Turn verifiable roll off") : L("Zapnout ověřitelný hod", "Turn verifiable roll on"),
            short: fairOn() ? L("Vypnout", "Turn off") : L("Zapnout", "Turn on"), icon: "play", run: () => { CP77Fair.set(!fairOn()); toast(fairOn() ? L("Ověřitelný hod zapnutý", "Verifiable roll on") : L("Ověřitelný hod vypnutý", "Verifiable roll off")); } },
          { label: L("Záznamy a ověření", "Records & verification"), short: L("Záznamy", "Records"), icon: "clock", run: () => CP77Fair.openLog() },
        ] },
        { label: "Restart", icon: "restart", color: "#FF2E57", children: [
          { label: T().on ? L("Nová hra (kdo začíná?)", "New game (who starts?)") : L("Smazat všechny kostky", "Clear all dice"), short: L("Ano, restart", "Yes, restart"), icon: "restart", color: "#FF2E57",
            run: () => T().on ? askStarter() : act("", L("Restart stolu", "Table reset"), () => { S.dice = []; }) },
        ] },
        { label: L("Zavřít CyberDice", "Close CyberDice"), short: L("Zavřít", "Close"), icon: "exit", color: "#7d9aa1", run: () => { close(); api.onExit(); } },
      ].filter(Boolean);
      api.openWheel({ label: "CyberDice", children: items }, { title: "CyberDice", hint: L("Nastavení", "Settings") });
    });

    let lastEnd = 0;
    function endTurn() {
      if (!T().on || performance.now() - lastEnd < 700) return;
      lastEnd = performance.now();
      const t = T(), was = { ot: !!t.ot, warn: warnOT() };
      if (!canEnd()) return;
      act(t.cur, `${L("Konec tahu – kolo", "End of turn – turn")} ${t.n + 1}`, () => {
        const willOT = (t.prevEmpty && t.startEmpty) || t.n + 1 >= 14;
        t.n++; t.prevEmpty = t.startEmpty;
        if (willOT) t.ot = true;
        t.cur = other(t.cur);
        t.round = t.n + 1; t.took = false;
        t.startEmpty = fixerEmpty(t.cur);
      });
      navigator.vibrate?.(30);
      if (T().ot && !was.ot) tapeFx("OVERTIME", true);
      else if (warnOT() && !was.warn) tapeFx("ONE TURN TO OVERTIME", false);
      else toast(`${L("Na tahu", "Active")}: ${sideName(T().cur)} · ${L("kolo", "turn")} ${T().round}`);
    }

    // rolled = { op, me } po hodu d20: vítěz hodu vybírá, kdo začne
    function askStarter(rolled) {
      busy = true;
      const ov = hov = document.createElement("div");
      ov.className = "cd-hist cd-ask"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-label", L("Kdo začíná?", "Who starts?"));
      ov.innerHTML = `<div class="cd-hhead"><h2>${L("Kdo začíná?", "Who starts?")}</h2><span>End of turn</span></div>
        ${rolled ? `<p class="cd-asknote cd-rolled">🎲 d20 – ${L("horní", "top")} <b>${rolled.op}</b> : ${L("dolní", "bottom")} <b>${rolled.me}</b>.
          <b>${rolled.op > rolled.me ? L("Horní hráč", "Top player") : L("Dolní hráč", "Bottom player")}</b> ${L("vybírá, kdo začne.", "chooses who starts.")}</p>` : ""}
        <p class="cd-asknote">${L("Stůl se vynuluje a začne nová hra.", "The table resets and a new game starts.")} ${solo()
          ? L("Vpravo dole bude END OF TURN, a když hraje soupeř, tlačítko SOUPEŘ DOHRÁL.", "END OF TURN appears bottom right; on your rival's turn the button says RIVAL DONE.")
          : L("Tlačítko END OF TURN bude vpravo dole u hráče na tahu.", "The END OF TURN button appears bottom right for the active player.")}</p>
        <div class="cd-askbtns">
          ${solo() ? `<button type="button" data-p="me">${L("Začínám já", "I start")}</button>
          <button type="button" data-p="op">${L("Začíná soupeř", "Rival starts")}</button>` : `<button type="button" data-p="op">▲ ${L("Horní hráč", "Top player")}</button>
          ${rolled ? "" : `<button type="button" data-p="dice" class="cd-dicebtn">🎲 ${L("Rozhodnout kostkou", "Roll for it")}</button>`}
          <button type="button" data-p="me">▼ ${L("Dolní hráč", "Bottom player")}</button>`}</div>
        <div class="cd-ract"><button type="button" data-a="x">${L("Zrušit", "Cancel")}</button></div>`;
      ov.addEventListener("click", e => {
        e.stopPropagation();
        const b = e.target.closest("button"); if (!b) return;
        ov.remove(); hov = null; busy = false;
        const p = b.dataset.p; if (!p) return;
        if (p === "dice") return rollStarter();
        startTurns(p, rolled ? ` (d20: ${rolled.op} : ${rolled.me})` : "");
      });
      root.append(ov);
    }
    // oba hráči hodí d20 (každý ve své polovině), vyšší začíná; při shodě se hází znovu
    async function rollStarter() {
      busy = true;
      const lay = side => { const d = document.createElement("div"); d.className = "cd-roll"; sideEl(side).append(d); return d; };
      const hosts = { op: lay("op"), me: lay("me") };
      let v;
      for (;;) {
        v = { op: rand(20), me: rand(20) };
        Object.values(hosts).forEach(h => { h.innerHTML = ""; });
        let cleans = [];
        try {
          const mod = await load3d();
          window.CP77Sfx?.play("dice", { hits: [.3, .55, .75].map(o => o * 1600) });
          cleans = await Promise.all(["op", "me"].map(sd => mod.throwDie(hosts[sd], 20, v[sd], COL[20])));
        } catch (e) { /* bez 3D jen čísla */ }
        const tie = v.op === v.me;
        for (const sd of ["op", "me"]) {
          const win = !tie && v[sd] > v[sd === "op" ? "me" : "op"];
          const t = document.createElement("p");
          t.className = "cd-rollt" + (win ? " win" : "");
          t.innerHTML = `<b>${v[sd]}</b> ${tie ? L("remíza – házíte znovu", "tie – roll again") : win ? L("VYBER SI, KDO ZAČNE", "CHOOSE WHO STARTS") : ""}`;
          hosts[sd].append(t);
        }
        navigator.vibrate?.(tie ? [30, 60, 30] : [20, 40, 80]);
        await new Promise(r => setTimeout(r, tie ? 1400 : 2200));
        cleans.forEach(c => c?.());
        if (!tie) break;
      }
      Object.values(hosts).forEach(h => h.remove());
      busy = false;
      askStarter(v);
    }
    function startTurns(p, note = "") {
      act("", `${L("Nová hra s tahy – začíná", "New game with turns – starts:")} ${sideName(p)}${note}`, () => {
        S.dice = [];
        S.turns = { on: true, first: p, cur: p, round: 1, n: 0, took: false, prevEmpty: false, startEmpty: false, ot: false };
      });
      toast(`${L("Začíná", "Starts")}: ${sideName(p)} · ${L("kolo", "turn")} 1`);
    }

    // výstražná páska přes celou obrazovku (overtime / 1 tah do overtime)
    function tapeFx(text, ot) {
      document.querySelector(".cd-tapefx")?.remove();
      const fx = document.createElement("div");
      fx.className = "cd-tapefx" + (ot ? " ot" : "");
      const row = `<div class="cd-tape-in">${`<span>${text}</span><i>✕</i>`.repeat(10)}</div>`;
      fx.innerHTML = `<div class="tp a">${row}</div><div class="tp b">${row}</div>`;
      document.body.append(fx);
      navigator.vibrate?.(ot ? [60, 60, 60, 60, 120] : [40, 60, 40]);
      setTimeout(() => fx.remove(), 2900);
    }

    function toast(msg) {
      root.querySelector(".cd-toast")?.remove();
      const t = document.createElement("div"); t.className = "cd-toast"; t.textContent = msg; t.setAttribute("role", "status");
      root.append(t); setTimeout(() => t.remove(), 1800);
    }

    function history() {
      busy = true;
      const ov = hov = document.createElement("div");
      ov.className = "cd-hist"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-label", L("Historie", "History"));
      const time = ms => new Date(ms).toLocaleTimeString(S.lang === "en" ? "en-GB" : "cs-CZ", { hour: "2-digit", minute: "2-digit", second: "2-digit" });
      const draw = () => {
        const rows = S.hist.slice().reverse().map((h, i) => `<li class="${h.side || "all"}${i === 0 ? " last" : ""}">
          <time>${time(h.at)}</time>${who(h.side) ? `<span class="who">${who(h.side)}</span>` : ""}<span class="txt">${esc(h.text)}</span></li>`).join("");
        ov.innerHTML = `<div class="cd-hhead"><h2>${L("Historie", "History")}</h2><span>${S.hist.length} ${S.lang === "en" ? (S.hist.length === 1 ? "step" : "steps") : S.hist.length === 1 ? "krok" : S.hist.length < 5 && S.hist.length ? "kroky" : "kroků"}</span></div>
          <ol>${rows || `<li class="none">${L("Zatím žádný hod ani změna.", "No rolls or changes yet.")}</li>`}</ol>
          <div class="cd-ract"><button type="button" data-a="undo" ${S.hist.length ? "" : "disabled"}>↶ ${L("Zpět o krok", "Undo")}</button>
          <button type="button" data-a="clear" ${S.hist.length ? "" : "disabled"}>${L("Vymazat", "Clear")}</button>
          <button type="button" data-a="x">${L("Zavřít", "Close")}</button></div>`;
      };
      ov.addEventListener("click", e => {
        e.stopPropagation();
        const a = e.target.closest("button")?.dataset.a; if (!a) return;
        if (a === "undo") { undo(); draw(); return; }
        if (a === "clear") { S.hist = []; save(); render(); draw(); return; }
        ov.remove(); hov = null; busy = false;
      });
      draw(); root.append(ov);
    }

    render();
  }

  window.CyberDice = { open, close, isOpen: () => !!root };
})();
