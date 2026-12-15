/* CP77 – ověřitelný hod (commit-reveal), společný pro Randocall a CyberDice.
   1) appka vylosuje tajné číslo (seed) a ukáže jen jeho SHA-256 otisk = zámek;
   2) soupeř klepne na „Zamíchat“ → jeho vstup = přesný čas klepnutí (ms);
   3) výsledek = SHA-256("seed:vstup") → prvních 8 hex znaků jako číslo → modulo n;
   4) seed se pak ukáže v záznamech – kdokoli ověří v libovolné SHA-256 kalkulačce.
   window.CP77Fair = { on(), set(bool), roll({ host, n, what, labels }), openLog() } */
(() => {
  const KEY = "cp77:fair", LOG = "cp77:fairLog";
  const get = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const put = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };
  const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, "0")).join("");
  const sha = async s => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const group = h => h.match(/.{1,4}/g).join(" ");
  const ok = () => !!(window.crypto?.subtle);

  // výpočet výsledku (stejný při hodu i při ověření)
  async function compute(seed, input, n) {
    const hash = await sha(`${seed}:${input}`);
    const num = parseInt(hash.slice(0, 8), 16);
    return { hash, num, index: num % n };
  }

  // modal „zámek → soupeř zamíchá“; vrátí { index, rec } nebo null (zrušeno)
  function roll({ host = document.body, n, what, labels = null }) {
    return new Promise(async resolve => {
      if (!ok()) return resolve(null);
      const seed = hex(crypto.getRandomValues(new Uint8Array(16)));
      const commit = await sha(seed);
      const box = document.createElement("div");
      box.className = "fr-ask" + (host === document.body ? "" : " in");
      box.innerHTML = `<div class="fr-in">
        <p class="fr-t">🔒 Ověřitelný hod · ${esc(what)}</p>
        <p class="fr-l">Zámek hodu (SHA-256 tajného čísla):</p>
        <code class="fr-lock" title="${commit}">${group(commit.slice(0, 24))} …</code>
        <p class="fr-n">Soupeři: podívej se na zámek a klepni na <b>Zamíchat</b>. O výsledku rozhodne až tvoje klepnutí – appka ho dopředu nezná a tajné číslo už změnit nemůže.</p>
        <div class="fr-b"><button class="btn" type="button" data-f="mix">🎲 Zamíchat (soupeř)</button>
          <button class="btn ghost" type="button" data-f="x">Zrušit</button></div></div>`;
      const born = performance.now();
      box.addEventListener("click", async e => {
        e.stopPropagation();
        const b = e.target.closest("[data-f]"); if (!b || performance.now() - born < 350) return;
        if (b.dataset.f === "x") { box.remove(); return resolve(null); }
        const input = String(Date.now());
        const { hash, num, index } = await compute(seed, input, n);
        const rec = { at: Date.now(), what, n, labels, commit, seed, input, hash, num, index,
          result: labels ? labels[index] : index + 1 };
        const log = get(LOG, []); log.unshift(rec); put(LOG, log.slice(0, 60));
        box.remove();
        resolve({ index, rec });
      }, true);
      host.append(box);
    });
  }

  // záznamy + ověření
  function openLog() {
    document.querySelector(".fr-log")?.remove();
    const log = get(LOG, []);
    const ov = document.createElement("div");
    ov.className = "fr-log";
    const time = t => new Date(t).toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
    ov.innerHTML = `<div class="fr-panel">
      <div class="fr-head"><b>🔒 Ověření hodů</b><button class="btn ghost" type="button" data-x>Zavřít</button></div>
      <p class="fr-help">Každý ověřitelný hod má <b>zámek</b> (SHA-256 tajného čísla), který viděl soupeř před klepnutím na Zamíchat.
        Ověř sám v libovolné SHA-256 kalkulačce: <b>1.</b> SHA-256(tajné číslo) = zámek. <b>2.</b> SHA-256(tajné číslo:vstup soupeře) → prvních 8 znaků
        převeď z šestnáctkové soustavy na číslo → zbytek po dělení počtem možností určí výsledek.</p>
      ${log.length ? log.map((r, i) => `<details class="fr-rec"${i === 0 ? " open" : ""}>
        <summary><span>${esc(r.what)} → <b>${esc(r.labels ? "legenda " + r.result : r.result)}</b></span><small>${time(r.at)}</small></summary>
        <dl>
          <dt>Zámek</dt><dd><code>${r.commit}</code></dd>
          <dt>Tajné číslo</dt><dd><code>${r.seed}</code></dd>
          <dt>Vstup soupeře</dt><dd><code>${r.input}</code></dd>
          <dt>SHA-256(tajné:vstup)</dt><dd><code>${r.hash}</code></dd>
          <dt>Výpočet</dt><dd>0x${r.hash.slice(0, 8)} = ${r.num}; ${r.num} mod ${r.n} = ${r.index}${r.labels
            ? ` → možnosti [${r.labels.join(", ")}], pozice ${r.index} = <b>legenda ${r.result}</b>`
            : ` → ${r.index} + 1 = <b>${r.result}</b>`}</dd>
        </dl>
        <div class="fr-b"><button class="btn ghost" type="button" data-v="${i}">✓ Ověřit</button><button class="btn ghost" type="button" data-c="${i}">Kopírovat</button><span class="fr-res" id="frv${i}"></span></div>
      </details>`).join("") : `<p class="fr-help">Zatím žádný ověřitelný hod.</p>`}
      ${log.length ? `<button class="btn ghost fr-clear" type="button" data-clear>Smazat záznamy</button>` : ""}</div>`;
    ov.addEventListener("click", async e => {
      if (e.target === ov || e.target.closest("[data-x]")) return ov.remove();
      const v = e.target.closest("[data-v]"), c = e.target.closest("[data-c]");
      if (e.target.closest("[data-clear]")) { if (confirmClear(ov)) { put(LOG, []); openLog(); } return; }
      if (v) {
        const r = log[+v.dataset.v], out = ov.querySelector(`#frv${v.dataset.v}`);
        const c1 = (await sha(r.seed)) === r.commit, x = await compute(r.seed, r.input, r.n);
        const c2 = x.hash === r.hash && x.index === r.index && (r.labels ? r.labels[x.index] : x.index + 1) === r.result;
        out.textContent = c1 && c2 ? "✓ Sedí: zámek i výsledek" : `✗ Nesedí (${c1 ? "" : "zámek "}${c2 ? "" : "výsledek"})`;
        out.className = "fr-res " + (c1 && c2 ? "good" : "bad");
      }
      if (c) {
        const r = log[+c.dataset.c];
        const txt = `CP77 ověřitelný hod – ${r.what}\nzámek: ${r.commit}\ntajné číslo: ${r.seed}\nvstup soupeře: ${r.input}\nSHA-256(tajné:vstup): ${r.hash}\n` +
          `0x${r.hash.slice(0, 8)} = ${r.num}; mod ${r.n} = ${r.index}${r.labels ? ` → [${r.labels.join(", ")}] → legenda ${r.result}` : ` → +1 = ${r.result}`}`;
        navigator.clipboard?.writeText(txt).then(() => { c.textContent = "Zkopírováno"; }, () => {});
      }
    });
    document.body.append(ov);
  }
  function confirmClear(ov) {
    const b = ov.querySelector("[data-clear]");
    if (b.dataset.sure) return true;
    b.dataset.sure = "1"; b.textContent = "Opravdu smazat? Klepni znovu";
    return false;
  }

  window.CP77Fair = { on: () => ok() && get(KEY, false) === true, set: v => put(KEY, !!v), roll, openLog, supported: ok };
})();
