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

  function close() {
    root?.remove(); root = null;
    document.querySelector(".cd-ghost")?.remove();
    lock?.release?.().catch(() => {}); lock = null;
  }

  function open(api) {
    if (root) return;
    const S = Object.assign({ mode: "sim", players: 2, flip: false, anim: true, dice: [] }, api.store.get("cyberdice", {}));
    S.dice = (S.dice || []).filter(d => TYPES.includes(d.t) && d.v >= 1 && d.v <= d.t);
    let seq = S.dice.reduce((m, d) => Math.max(m, d.id), 0), fresh = null, busy = false;
    const save = () => api.store.set("cyberdice", S);
    const sideEl = side => root.querySelector(`.cd-half.${side}`);
    const owned = (side, t) => S.dice.some(d => d.owner === side && d.t === t);
    const locked = side => !owned(side, 20) && TYPES.slice(0, 5).some(t => !owned(side, t));

    root = document.createElement("div");
    root.setAttribute("role", "application");
    root.setAttribute("aria-label", "CyberDice");
    document.body.append(root);
    navigator.wakeLock?.request("screen").then(l => { lock = l; }).catch(() => {});

    function half(side) {
      const mine = S.dice.filter(d => d.side === side);
      const sum = mine.reduce((n, d) => n + d.v, 0), odd = mine.filter(d => d.v % 2).length;
      const lk = locked(side);
      const slots = TYPES.map(t => {
        const used = owned(side, t), l = t === 20 && lk;
        return `<div class="cd-slot${used ? " used" : ""}${l ? " lock" : ""}" data-t="${t}" role="button" tabindex="0"
          aria-label="Kostka d${t}${used ? " – už je na stole" : l ? " – zamčená, nejdřív polož ostatní" : ""}">${dieSVG(t, l ? "🔒" : "d" + t)}</div>`;
      }).join("");
      const dice = mine.map(d => `<div class="cd-die${d.v % 2 ? " odd" : " even"}${d.owner !== side ? " stolen" : ""}${d.id === fresh ? " fresh" : ""}"
          data-id="${d.id}" role="button" tabindex="0" aria-label="d${d.t}, hodnota ${d.v}${d.owner !== side ? ", ukradená" : ""}">
          <span class="cd-pe">${d.v % 2 ? "LICHÁ" : "SUDÁ"}</span>${dieSVG(d.t, d.v)}${d.owner !== side ? '<span class="cd-st" title="Ukradená soupeři">⇄</span>' : ""}</div>`).join("");
      const hint = S.mode === "sim" ? "Přetáhni kostku zleva sem a hoď" : "Přetáhni kostku zleva sem a nastav hodnotu";
      return `<section class="cd-half ${side}" data-side="${side}">
        <div class="cd-tray">${slots}</div>
        <div class="cd-mid">
          <div class="cd-field">${dice || `<p class="cd-empty">${hint}</p>`}</div>
          <div class="cd-adjrow">
            <div class="cd-adj minus" data-d="-1" title="Přetáhni sem kostku: −1"><b>−1</b></div>
            <div class="cd-adj plus" data-d="1" title="Přetáhni sem kostku: +1"><b>+1</b></div>
          </div></div>
        <div class="cd-stats">
          <div class="sc"><i>⭐</i><b>${sum}</b><span>SC</span></div>
          <div><b>${odd}</b><span>Liché</span></div>
          <div><b>${mine.length - odd}</b><span>Sudé</span></div>
          <div class="gg${mine.length >= 7 ? " full" : ""}"><b>${mine.length}<small>/7</small></b><span>Gigy</span></div>
        </div></section>`;
    }

    function render() {
      root.className = `cyd p${S.players}${S.flip && S.players === 2 ? " flip" : ""}`;
      root.innerHTML = `${S.players === 2 ? half("op") : ""}
        <div class="cd-bar"><span class="cd-mode">${S.mode === "sim" ? "SIMULÁTOR" : "TRACKER"}</span>
          <button class="cd-gear" type="button" aria-label="Nastavení CyberDice">${GEAR}</button>
          <span class="cd-name">CYBER<i>DICE</i></span></div>
        ${half("me")}`;
      fresh = null;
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
      ov.innerHTML = `<p class="cd-rt">d${t}${opts.roll ? " · hod" : opts.onRemove ? " · změň hodnotu" : " · zvol hodnotu"}</p>
        <svg class="rw" viewBox="0 0 320 320">
          <circle class="spin-ring" cx="${C}" cy="${C}" r="${R1 + 5}"/>
          ${secs}
          <g class="ctr">${dieSVG(t, opts.value ?? "?", `x="${C - 62}" y="${C - 62}" width="124" height="124"`)}</g>
        </svg>
        <div class="cd-ract">
          ${S.mode === "sim" ? `<button type="button" data-a="roll">🎲 Hodit</button>` : ""}
          ${opts.onRemove ? `<button type="button" data-a="rm">Vrátit</button>` : ""}
          <button type="button" data-a="x">Zrušit</button></div>`;
      host.append(ov);
      const $secs = [...ov.querySelectorAll(".sec")], $val = ov.querySelector(".ctr text");
      let spinning = false, skip = false;

      const done = cb => { ov.remove(); busy = false; cb?.(); };
      const show = v => { $secs.forEach(s => s.classList.toggle("hot", +s.dataset.v === v)); $val.textContent = v; };

      function spin() {
        spinning = true; skip = false;
        ov.classList.remove("manual", "landed"); ov.classList.add("spinning");
        const final = rand(t);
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
        setTimeout(() => done(() => opts.onPick(v)), 650);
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
        if (s) { show(+s.dataset.v); ov.classList.add("landed"); return setTimeout(() => done(() => opts.onPick(+s.dataset.v)), 220); }
        if (e.target === ov) done(opts.onCancel);
      });
      if (opts.roll) spin();
    }

    // ------------------------------------------------ akce
    function place(side, t) {
      if (owned(side, t) || (t === 20 && locked(side))) return;
      const add = v => { const d = { id: ++seq, t, owner: side, side, v }; S.dice.push(d); fresh = d.id; save(); render(); };
      if (S.mode === "sim") {
        if (!S.anim) return add(rand(t));
        return ring(side, t, { roll: true, onPick: add });
      }
      ring(side, t, { value: null, onPick: add });
    }
    function edit(d) {
      ring(d.side, d.t, {
        value: d.v,
        onPick: v => { d.v = v; fresh = d.id; save(); render(); },
        onRemove: () => { S.dice = S.dice.filter(x => x !== d); save(); render(); },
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
      if (busy || drag || e.button > 0) return;
      const src = e.target.closest(".cd-slot:not(.used):not(.lock), .cd-die");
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
        ghost.innerHTML = drag.src.querySelector(".cd-svg").outerHTML;
        document.body.append(ghost);
        drag.src.classList.add("dragging");
      }
      ghost.style.left = e.clientX + "px"; ghost.style.top = e.clientY + "px";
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
        d.v = v; fresh = d.id; save(); render(); navigator.vibrate?.(15); return;
      }
      if (tg.zone === "tray") { S.dice = S.dice.filter(x => x !== d); save(); return render(); }
      if (tg.side !== d.side) { d.side = tg.side; fresh = d.id; save(); render(); navigator.vibrate?.(25); }
    });
    root.addEventListener("pointercancel", reset);
    root.addEventListener("contextmenu", e => e.preventDefault());
    root.addEventListener("keydown", e => {
      if (busy || (e.key !== "Enter" && e.key !== " ")) return;
      const s = e.target.closest(".cd-slot:not(.used):not(.lock), .cd-die"); if (!s) return;
      e.preventDefault();
      const d = s.dataset.id && S.dice.find(x => x.id === +s.dataset.id);
      d ? edit(d) : place(s.closest(".cd-half").dataset.side, +s.dataset.t);
    });

    // ------------------------------------------------ ozubené kolečko → choose wheel
    root.addEventListener("click", e => {
      if (!e.target.closest(".cd-gear") || busy) return;
      const set = fn => () => { fn(); save(); render(); };
      const items = [
        { label: "Režim", short: S.mode === "sim" ? "Simulátor" : "Tracker", icon: "dice", color: "#00E5FF", children: [
          { label: "Dice simulator", short: "Simulátor", icon: "dice", run: set(() => { S.mode = "sim"; }) },
          { label: "Dice tracker", short: "Tracker", icon: "tier", run: set(() => { S.mode = "track"; }) },
        ] },
        { label: "Hráči", short: `Hráči: ${S.players}`, icon: "players", color: "#FCE80A", children: [
          { label: "1 hráč", icon: "players", run: set(() => { S.players = 1; }) },
          { label: "2 hráči", icon: "players", run: set(() => { S.players = 2; }) },
        ] },
        S.players === 2 && { label: "Otočit horní část", short: "Otočit", icon: "flip", color: "#a855f7", run: set(() => { S.flip = !S.flip; }) },
        { label: S.anim ? "Animace zapnutá" : "Animace vypnutá", short: S.anim ? "Animace ZAP" : "Animace VYP", icon: "play", color: "#30a46c", run: set(() => { S.anim = !S.anim; }) },
        { label: "Restart", icon: "restart", color: "#FF2E57", children: [
          { label: "Smazat všechny kostky", short: "Ano, restart", icon: "restart", color: "#FF2E57", run: set(() => { S.dice = []; seq = 0; }) },
        ] },
        { label: "Zavřít CyberDice", short: "Zavřít", icon: "exit", color: "#7d9aa1", run: () => { close(); api.onExit(); } },
      ].filter(Boolean);
      api.openWheel({ label: "CyberDice", children: items }, { title: "CyberDice", hint: "Nastavení" });
    });

    render();
  }

  window.CyberDice = { open, close, isOpen: () => !!root };
})();
