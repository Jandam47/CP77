/* CP77 – Draft: založení (organizátor), přihlášení, elektronický draft legend. Pravidla hlídá databáze (db/011_draft.sql). */
(() => {
  "use strict";
  let X = null;                               // propojení s app.js (sb, session, me, $view, …)
  const LG = window.CP77Legends;
  const LEGAL = `<p class="disclaimer">Draft je neoficiální fanouškovský formát komunity CP77, zdarma. This is an unofficial fan work and is not approved/endorsed by CD PROJEKT RED or WeirdCo. Názvy a obrázky karet patří WeirdCo a CD PROJEKT.</p>`;
  const ST = { reg: ["Přihlašování", "reg"], drafting: ["● Draft běží", "live"], ready: ["Stavba decků", "live"], swiss: ["● Swiss", "live"], cut: ["● Top cut", "live"], ended: ["Ended", ""], cancelled: ["Zrušeno", ""] };
  const playing = d => d.status === "swiss" || d.status === "cut";
  const tag = d => `<span class="tag ${ST[d.status][1]}">${playing(d) ? "● " + X.esc(roundName(d)) : ST[d.status][0]}</span>`;
  // kolo pavouka podle počtu hráčů: 2 = finále, 4 = semifinále…
  const cutName = n => ({ 2: "Finále", 4: "Semifinále", 8: "Čtvrtfinále", 16: "Osmifinále" }[n] || "Top " + n);
  const roundName = (d, cut = d.status === "cut", n = d.round) => cut ? cutName(d.cut_size / 2 ** (n - 1)) : `Kolo ${n}/${d.rounds}`;
  const when = d => d.starts_at ? new Date(d.starts_at).toLocaleString("cs-CZ", { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "bez času";
  const nHr = n => `${n} ${n === 1 ? "hráč" : n >= 2 && n <= 4 ? "hráči" : "hráčů"}`;
  const uid = () => X.session()?.user?.id || null;
  const errTxt = e => /[áčďéěíňóřšťúůýž]/i.test(e?.message || "") ? e.message : "Nepovedlo se to, zkus to znovu.";
  // kódy hostů uložené v tomhle telefonu: { draftId: { kód: jméno } }
  const codes = id => X.store.get("draftCodes", {})[id] || {};
  const saveCode = (id, code, name) => { const all = X.store.get("draftCodes", {}); (all[id] ||= {})[code] = name; X.store.set("draftCodes", all); };

  let list = [], cur = null, timer = null, tickT = null, ch = null, invited = {};
  const S = { who: null, sel: null, busy: false, edit: null };   // who = null (můj účet) nebo kód hosta

  // ---------------------------------------------------------------- seznam v Turnajích
  async function loadList() {
    if (!X.sb) return;
    const { data } = await X.sb.from("drafts").select("*").neq("status", "cancelled").order("id", { ascending: false }).limit(30);
    if (data) list = data;
  }
  function listHTML() {
    const act = list.filter(d => d.status !== "ended"), old = list.filter(d => d.status === "ended");
    const card = d => `<a class="card ${d.status === "reg" ? "registration" : d.status === "ended" ? "" : "running"}" href="#/draft/${d.id}">
      <div class="row"><div class="t">${X.esc(d.name)}</div>${tag(d)}</div>
      <div class="meta"><span>${when(d)}</span><span>${X.esc(X.venue(d.venue_id))}</span><span>${nHr(d.player_count)}</span><span class="tag dr">Draft</span></div></a>`;
    return `<div class="refresh"><a class="btn ghost small" href="#/draft/kod">Mám kód k draftu</a></div>` + (act.length ? `<div class="month">Drafty</div>${act.map(card).join("")}` : "") +
      (old.length ? `<details class="mnote"><summary>Odehrané drafty</summary>${old.map(card).join("")}</details>` : "");
  }
  async function fillList() {
    const put = () => { const el = document.getElementById("draftList"); if (el) el.innerHTML = listHTML(); };
    put(); await loadList(); put();
  }
  const fab = () => X.isOrg() ? `<a class="fab" href="#/draft/novy" aria-label="Založit draft">+</a>` : "";

  // ---------------------------------------------------------------- založení
  function viewNew() {
    const back = `<a class="back" href="#/turnaje">◂ Turnaje</a><h1>Nový draft</h1>`;
    if (!X.isOrg()) { X.$view.innerHTML = `${back}<div class="note">Draft zakládá organizátor. Roli přiděluje admin.</div>`; return; }
    const d = new Date(Date.now() + 36e5); d.setMinutes(0, 0, 0);
    const loc = new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
    X.$view.innerHTML = `${back}
      <p class="sub">Legendy se draftují na telefonech, boostery na stole. Potřebuješ aspoň 2 hráče.</p>
      <form id="drForm" class="drform">
        <label>Název<input id="drName" maxlength="60" required value="Night City Draft"></label>
        <label>Herna<select id="drVenue">${X.venues().map(v => `<option value="${v.id}">${X.esc(v.name)}</option>`).join("")}<option value="">Jinde</option></select></label>
        <label>Začátek<input id="drAt" type="datetime-local" value="${loc}"></label>
        <button class="btn" type="submit">Založit draft</button><small class="err" id="drErr"></small></form>${LEGAL}`;
    document.getElementById("drForm").onsubmit = async e => {
      e.preventDefault(); const b = e.target.querySelector("button"); b.disabled = true;
      const v = id => document.getElementById(id).value;
      const { data, error } = await X.sb.rpc("draft_create", { p_name: v("drName"), p_venue: +v("drVenue") || null, p_starts: v("drAt") ? new Date(v("drAt")).toISOString() : null });
      if (error) { b.disabled = false; document.getElementById("drErr").textContent = errTxt(error); return; }
      location.hash = "#/draft/" + data;
    };
  }

  // ---------------------------------------------------------------- vstup přes kód (host bez účtu)
  function viewCode() {
    X.$view.innerHTML = `<a class="back" href="#/turnaje">◂ Turnaje</a><h1>Vstup s kódem</h1>
      <p class="sub">Nemáš účet? Organizátor ti dá čtyřmístný kód a legendy si vybereš tady na telefonu.</p>
      <form id="cdForm" class="drform"><label>Kód<input id="cdIn" class="codein" inputmode="numeric" pattern="[0-9]{4}" maxlength="4" autocomplete="off" placeholder="0000" required></label>
      <button class="btn" type="submit">Vstoupit</button><small class="err" id="cdErr"></small></form>`;
    document.getElementById("cdForm").onsubmit = async e => {
      e.preventDefault(); const code = document.getElementById("cdIn").value.trim(), er = document.getElementById("cdErr"); er.textContent = "";
      const { data, error } = await X.sb.rpc("draft_code", { p_code: code });
      if (error || !data) { er.textContent = "Tenhle kód neplatí. Zkontroluj ho u organizátora. Po víc špatných pokusech počkej 5 minut."; return; }
      saveCode(data.draft, code, data.name); S.who = code; location.hash = "#/draft/" + data.draft;
    };
  }

  // ---------------------------------------------------------------- stránka draftu
  const onPage = id => location.hash === "#/draft/" + id;
  async function fetchDraft(id) {
    const cs = codes(id); if (S.who && !cs[S.who]) S.who = null;
    const get = code => X.sb.rpc("draft_state", { d: id, p_code: code });
    const [d, p, s, m, tb] = await Promise.all([X.sb.from("drafts").select("*").eq("id", id).maybeSingle(),
      X.sb.from("draft_players").select("*").eq("draft_id", id).order("id"), get(S.who),
      X.sb.from("draft_matches").select("*").eq("draft_id", id).order("id"), X.sb.rpc("draft_table", { d: id })]);
    if (d.error || p.error || s.error) throw d.error || p.error || s.error;
    if (!d.data) return null;
    let st = s.data || {};
    // nejsem v draftu účtem, ale v telefonu je kód hosta → rovnou host
    if (!st.me && !S.who && Object.keys(cs).length) { S.who = Object.keys(cs)[0]; st = (await get(S.who)).data || {}; }
    return { d: d.data, players: p.data, st, ms: m.data || [], table: tb.data || [], skew: st.now ? new Date(st.now) - Date.now() : 0 };
  }
  // překreslení uprostřed klepnutí by ho spolklo → počkáme, až prst zvedne
  let down = 0;
  addEventListener("pointerdown", () => { down = Date.now(); }, true);
  for (const ev of ["pointerup", "pointercancel"]) addEventListener(ev, () => { setTimeout(() => { down = 0; }, 60); }, true);
  const idle = async () => { while (down && Date.now() - down < 1500) await new Promise(r => setTimeout(r, 40)); };
  let seq = 0;
  async function refresh(id) {
    const my = ++seq;                          // starší odpověď nesmí přepsat novější
    try {
      const n = await fetchDraft(id); await idle();
      if (!onPage(id) || my !== seq) return;
      if (!n) { X.$view.innerHTML = `<div class="empty">Tenhle draft neexistuje.<br><br><a class="btn ghost" href="#/turnaje">Turnaje</a></div>`; return; }
      const k = JSON.stringify([n.d, n.players, n.ms, n.table, n.st.me, n.st.guests, n.st.can, S.who]);
      if (cur && cur.k === k && X.$view.querySelector(".drpage")) { cur.skew = n.skew; return; }
      const typing = X.$view.contains(document.activeElement) && document.activeElement.matches("input,select");
      const same = cur?.d.id === id && cur.d.step === n.d.step && cur.d.status === n.d.status && cur.d.round === n.d.round;
      const keep = typing ? [document.activeElement.id, document.activeElement.value] : null;
      cur = { ...n, k }; if (!same) { S.sel = null; S.edit = null; }
      render(same); if (keep?.[0]) { const el = document.getElementById(keep[0]); if (el) { el.value = keep[1]; el.focus(); } }
    } catch (e) { console.warn(e); if (onPage(id) && !X.$view.querySelector(".drpage")) X.$view.innerHTML = `<a class="back" href="#/turnaje">◂ Turnaje</a><div class="note">Draft se nepodařilo načíst. Zkontroluj internet, zkouším to znovu.</div>`; }
  }
  function view(b) {
    stop();
    if (!X.sb) { X.$view.innerHTML = `<div class="note">Draft potřebuje internet.</div>`; return; }
    if (b === "novy") return viewNew();
    if (b === "kod") return viewCode();
    const id = +b; if (!id) return X.notFound();
    cur = null; S.sel = null;
    X.$view.innerHTML = `<div class="loading">Připojuju se k draftu…</div>`;
    refresh(id);
    const run = views, loop = () => { timer = setTimeout(async () => { if (!onPage(id) || run !== views) return; if (document.visibilityState === "visible") await refresh(id); if (run === views) loop(); }, cur?.d.status === "drafting" ? 4000 : 10000); };
    loop();
    tickT = setInterval(tick, 250);
  }
  function stop() { views++; clearTimeout(timer); clearInterval(tickT); }
  let poked = 0, views = 0;
  const left50 = (iso, skew) => { const ms = new Date(iso) - Date.now() - skew, s = Math.floor(Math.abs(ms) / 1000); return [ms, `${ms < 0 ? "+" : ""}${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`]; };
  function tick() {
    const rc = document.getElementById("drRound");
    if (rc && cur?.d.round_ends_at) { const [ms, t] = left50(cur.d.round_ends_at, cur.skew); rc.textContent = t; rc.parentElement.classList.toggle("hot", ms < 5 * 60000); }
    const el = document.getElementById("drClock"); if (!el || !cur?.d.deadline) return;
    const left = Math.max(0, new Date(cur.d.deadline) - Date.now() - cur.skew), s = Math.ceil(left / 1000);
    el.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
    el.parentElement.classList.toggle("hot", s <= 10);
    const bar = document.getElementById("drBar"); if (bar) bar.style.width = Math.min(100, left / (cur.d.pick_seconds * 10)) + "%";
    if (left <= 0 && Date.now() - poked > 2500) { poked = Date.now(); const id = cur.d.id; setTimeout(async () => { await X.sb.rpc("draft_poke", { d: id }); refresh(id); }, 400 + Math.random() * 600); }
  }

  const legCard = (id, extra = "") => { const l = LG.get(id); return `<div class="lgd"><div class="lgd-h"><i class="cd ${l.color}"></i><b>${X.esc(l.name)}</b><span>${X.esc(l.sub)}</span></div>
      <div class="mbadges"><span class="mb">${l.colorName}</span>${l.solo != null ? `<span class="mb">GO SOLO <b>${l.solo}</b></span><span class="mb">PWR <b>${l.pwr}</b></span>` : ""}<span class="mb">${X.esc(l.tags)}</span></div>
      <p>${X.esc(l.text).replace(/\n/g, "<br>")}</p>${extra}</div>`; };
  const mineRow = ids => `<div class="lgmine">${[0, 1, 2].map(i => ids[i] ? `<button type="button" data-show="${ids[i]}" aria-label="${X.esc(LG.get(ids[i]).name)}">${LG.face(ids[i])}</button>` : `<span class="lgslot">${i + 1}</span>`).join("")}</div>`;

  function render(keepScroll) {
    const { d, players, st } = cur, me = st.me, y = X.$view.scrollTop, cs = codes(d.id), e = X.esc;
    const mine = players.find(p => p.user_id && p.user_id === uid()), inPlay = d.status === "drafting";
    // jeden telefon, víc hráčů: přepínač
    const ids = [...(mine ? [[null, mine.name]] : []), ...Object.entries(cs)];
    const who = ids.length > 1 && d.status !== "ended" ? `<div class="seg drwho">${ids.map(([c, n]) => `<button type="button" data-who="${c || ""}" class="${(S.who || null) === c ? "on" : ""}">${e(n)}</button>`).join("")}</div>` : "";
    let body = "";
    if (d.status === "reg") body = regHTML(d, players, st, mine);
    else if (inPlay && me) {
      const left = players.filter(p => !p.picked).length;
      body = `<div class="drclock"><span>Výběr ${d.step} ze 2</span><b id="drClock">–</b><div class="drbar"><i id="drBar"></i></div></div>
        ${me.picked ? `<div class="drwait"><b>Vybráno ✓</b><span>${left === 1 ? "Ještě vybírá" : left < 5 ? "Ještě vybírají" : "Ještě vybírá"} ${nHr(left)}.</span></div>`
          : `<p class="sub">${d.step === 1 ? "Vyber si jednu legendu. Zbylé dvě pošleš dalšímu hráči." : "Vyber si jednu ze dvou. Poslední karta od souseda ti pak zbyde jako třetí."}</p>
        <div class="lgpick n${me.pack.length}">${me.pack.map(id => `<button type="button" data-sel="${id}" class="${S.sel === id ? "on" : ""}" aria-pressed="${S.sel === id}" aria-label="${e(LG.get(id).name)}">${LG.face(id)}</button>`).join("")}</div>
        <div id="drDetail">${S.sel && me.pack.includes(S.sel) ? legCard(S.sel, `<button class="btn" type="button" id="drPick">Beru ${e(LG.get(S.sel).name)}</button><small class="err" id="drErr"></small>`) : `<div class="empty" style="padding:14px">Klepni na legendu a uvidíš, co umí.</div>`}</div>`}
        <h2>Moje legendy</h2>${mineRow(me.legends)}<div id="drShow"></div>`;
    } else if (playing(d)) {
      body = playHTML(cur);
    } else if (me && d.status === "ready") {
      body = `<h2>Moje legendy</h2>${mineRow(me.legends)}<div id="drShow"></div>
        ${randoBtn}
        <div class="drcode"><span>Tvůj kód</span><b>${e(me.code)}</b><small>Hrajete dva na jednom telefonu? Zadej kód v Randocallu: Ovládání → Legendy z draftu. Platí do konce turnaje.</small></div>
        <div class="note">Teď otevřete boostery a postavte si decky. S těmihle třemi legendami hraješ celý turnaj.</div>`;
    } else if (inPlay) body = `<div class="note">Hráči si právě vybírají legendy (výběr ${d.step} ze 2). V tomhle draftu nehraješ.</div>`;
    else if (d.status === "ready") body = `<div class="note">Draft legend je hotový, hraje se.</div>`;
    else if (d.status === "cancelled") body = `<div class="note">Draft byl zrušený.</div>`;
    else body = `${cur.ms.length ? champHTML(cur) : `<div class="note">Draft skončil.</div>`}${tableHTML(cur)}<div id="drClaim"></div>${roundsHTML(cur, true)}`;
    const admin = st.can && !["ended", "cancelled"].includes(d.status) ? `${playing(d) ? "" : "<h2>Organizátor</h2>"}<div class="refresh">
        ${d.status === "reg" ? `<button class="btn" type="button" id="orStart" ${players.length < 2 ? "disabled" : ""}>▶ Spustit draft (${nHr(players.length)})</button>` : ""}
        ${d.status === "ready" ? orgHTML(cur) : ""}
        <button class="btn ghost${d.status === "reg" ? "" : " small"}" type="button" id="orCancel">Zrušit draft</button></div>${playing(d) ? "" : `<small class="err" id="orErr"></small>`}` : "";
    const guests = st.guests || {};
    const plist = !["drafting", "ready"].includes(d.status) ? "" : `<h2>Hráči <small>${players.length}</small></h2><div class="regs">${players.slice().sort((a, b) => (a.seat || 0) - (b.seat || 0)).map(p =>
      `<span class="${inPlay && p.picked ? "ok" : ""}">${p.seat ? `<i class="drseat">${p.seat}</i>` : ""}${e(p.name)}${inPlay && p.picked ? " ✓" : ""}${guests[p.id] ? ` <em class="drkod">kód ${e(guests[p.id])}</em>` : ""}</span>`).join("")}</div>`;
    const vals = Object.fromEntries([...X.$view.querySelectorAll("#orRounds,#orCutN,#orName")].map(x => [x.id, x.value]));
    X.$view.innerHTML = `<div class="drpage"><a class="back" href="#/turnaje">◂ Turnaje</a>
      <div class="thead"><div><h1>${e(d.name)}</h1><p class="sub">${when(d)} · ${e(X.venue(d.venue_id))} · <span class="tag dr">Draft</span> ${tag(d)}</p></div>
      <a class="tvbtn" href="#/drafttv/${d.id}" title="Otevřít TV režim">${X.TV_SVG}<span>TV</span></a></div>${who}${body}${plist}${admin}${LEGAL}</div>`;
    if (keepScroll) for (const [k, v] of Object.entries(vals)) { const el = document.getElementById(k); if (el) el.value = v; } // rozepsaný výběr přežije překreslení
    X.$view.scrollTop = keepScroll ? y : 0;
    bind(); tick();
  }

  const randoBtn = `<div class="refresh"><button class="btn" type="button" id="drRando">▶ Převést legendy do Randocallu</button></div>`;
  function regHTML(d, players, st, mine) {
    const e = X.esc, guests = st.guests || {}, code = !mine && st.me?.code;
    const act = mine ? `<div class="note">Jsi přihlášený ✓ Až organizátor draft spustí, přijde ti výzva na telefon. Zapni si push v <a href="#/nastaveni" style="color:var(--c)">Nastavení</a>.</div><div class="refresh"><button class="btn ghost" type="button" data-rm="${mine.id}">Odhlásit se</button></div>`
      : code ? `<div class="note">Jsi v draftu jako <b>${e(st.me.name)}</b> ✓ Nech stránku otevřenou, po spuštění se tu ukážou legendy.</div>`
      : X.me() ? `<div class="refresh"><button class="btn" type="button" id="drJoin">✚ Přihlásit se na draft</button></div>`
      : `<div class="note">Přihlas se na CP77, nebo si vezmi od organizátora čtyřmístný kód.</div><div class="refresh"><a class="btn" href="#/profil">Přihlásit</a><a class="btn ghost" href="#/draft/kod">Mám kód</a></div>`;
    return `${act}<small class="err" id="drErr"></small>
      <h2>Přihlášení hráči <small>${players.length}</small></h2>
      ${players.length ? `<div class="drlist">${players.map((p, i) => `<div><span class="drseat">${i + 1}</span><b>${e(p.name)}</b>${p.user_id ? "" : `<em class="drkod">${guests[p.id] ? `kód ${e(guests[p.id])}` : "host"}</em>`}
        ${st.can ? `<button type="button" class="drx" data-rm="${p.id}" aria-label="Odebrat ${e(p.name)}">✕</button>` : ""}</div>`).join("")}</div>` : `<div class="empty" style="padding:16px">Zatím nikdo.</div>`}
      ${st.can ? `<form id="orAdd" class="nickform"><label for="orName">Přidat hráče</label><div class="nickrow"><input id="orName" list="orNicks" autocomplete="off" maxlength="24" placeholder="nick z CP77 nebo jméno hosta">
        <button class="btn" type="submit">Přidat</button></div><datalist id="orNicks"></datalist>
        <small id="orMsg">Kdo má účet na CP77, tomu přijde výzva. Host bez účtu dostane kód a zadá ho v Turnajích nahoře: Mám kód k draftu.</small></form>` : ""}`;
  }

  // ---------------------------------------------------------------- Swiss a top cut
  const nameOf = c => id => X.esc(c.players.find(p => p.id === id)?.name || "?");
  const curMs = c => c.ms.filter(m => m.cut === (c.d.status === "cut") && m.round === c.d.round);
  const pct = v => Math.round(v * 100) + " %";
  const RES = [[2, 0], [2, 1], [1, 1], [1, 2], [0, 2], [1, 0], [0, 0], [0, 1]];
  function matchHTML(c, m, edit) {
    const nm = nameOf(c), w = m.done ? Math.sign(m.w1 - m.w2) : 0;
    if (!m.p2) return `<div class="drm bye"><i>–</i><span class="w">${nm(m.p1)}</span><b>BYE</b><span>volné kolo</span></div>`;
    const inner = `<i>${m.table_no}</i><span class="${w > 0 ? "w" : ""}">${nm(m.p1)}</span><b>${m.done ? `${m.w1}:${m.w2}` : "vs"}</b><span class="${w < 0 ? "w" : ""}">${nm(m.p2)}</span>`;
    if (!edit) return `<div class="drm${m.done ? " done" : ""}">${inner}</div>`;
    const open = S.edit === m.id;
    return `<button type="button" class="drm${m.done ? " done" : ""}${open ? " open" : ""}" data-edit="${m.id}" aria-expanded="${open}">${inner}</button>${open ? `<div class="dres"><small>${nm(m.p1)} : ${nm(m.p2)}</small>
      ${RES.filter(x => !m.cut || x[0] !== x[1]).map(([a, b]) => `<button type="button" data-res="${a}:${b}" class="${m.done && m.w1 === a && m.w2 === b ? "on" : ""}">${a}:${b}</button>`).join("")}${m.done && m.round === c.d.round ? `<button type="button" data-res="x" class="del">Smazat</button>` : ""}</div>` : ""}`;
  }
  function roundsHTML(c, all) {
    const { d } = c, keys = [...new Set(c.ms.map(m => `${+m.cut}|${m.round}`))].filter(k => all || k !== `${+(d.status === "cut")}|${d.round}`).reverse();
    return keys.map(k => { const [ct, rn] = k.split("|").map(Number); return `<details class="mnote" data-k="${k}"${S.open?.has(k) ? " open" : ""}><summary>${X.esc(roundName(d, !!ct, rn))}</summary>${c.ms.filter(m => +m.cut === ct && m.round === rn).map(m => matchHTML(c, m, c.st.can && d.status === "swiss")).join("")}</details>`; }).join("");
  }
  function tableHTML(c) {
    if (!c.ms.length) return "";
    const nm = nameOf(c), t = c.table.slice().sort((a, b) => a.rank - b.rank), P = id => c.players.find(p => p.id === id) || {}, drop = c.st.can && c.d.status === "swiss";
    return `<h2>${c.d.status === "ended" ? "Konečné pořadí" : "Pořadí"}</h2><table class="tbl drtab"><thead><tr><th>#</th><th>Hráč</th><th class="num">Body</th><th class="num">V-R-P</th><th class="num" title="Úspěšnost soupeřů">OMW</th><th class="num hide-sm">Hry</th>${drop ? "<th></th>" : ""}</tr></thead><tbody>
      ${t.map(r => `<tr class="${P(r.player_id).dropped ? "off" : ""}"><td class="rank">${r.rank}</td><td class="name">${nm(r.player_id)}${P(r.player_id).dropped ? " <small>odstoupil</small>" : ""}</td><td class="num pts">${r.pts}</td><td class="num">${r.w}-${r.dr}-${r.l}</td><td class="num">${pct(r.omw)}</td><td class="num hide-sm">${r.gw}:${r.gl}</td>
        ${drop ? `<td class="num"><button type="button" class="drx" data-drop="${r.player_id}" data-to="${!P(r.player_id).dropped}" title="${P(r.player_id).dropped ? "Vrátit do turnaje" : "Hráč odstoupil"}" aria-label="${P(r.player_id).dropped ? "Vrátit" : "Odstoupil"}: ${nm(r.player_id)}">${P(r.player_id).dropped ? "↺" : "✕"}</button></td>` : ""}</tr>`).join("")}</tbody></table>
      <p class="sub" style="font-size:13px">Při shodě bodů rozhoduje úspěšnost soupeřů (OMW), pak úspěšnost ve hrách.</p>`;
  }
  const champHTML = c => { const f = c.table.find(r => r.rank === 1); return f ? `<div class="drcode"><span>Vítěz draftu</span><b class="nm">🏆 ${nameOf(c)(f.player_id)}</b></div>` : ""; };
  function playHTML(c) {
    const { d, st } = c, me = st.me, ms = curMs(c), mine = me && ms.find(m => m.p1 === me.id || m.p2 === me.id), nm = nameOf(c), open = ms.filter(m => !m.done).length;
    const fin = d.status === "cut" && ms.length === 1 && ms[0].done;
    return `${fin ? champHTML(c) : ""}${d.round_ends_at && open ? `<div class="drclock"><span>${X.esc(roundName(d))}</span><b id="drRound">–</b></div>` : ""}
      ${mine && !fin ? `<div class="drmine">${mine.p2 ? `<span>Stůl</span><b>${mine.table_no}</b><div>vs <strong>${nm(mine.p1 === me.id ? mine.p2 : mine.p1)}</strong>${mine.done ? `<small>odehráno ${mine.p1 === me.id ? `${mine.w1}:${mine.w2}` : `${mine.w2}:${mine.w1}`}</small>` : `<small>${X.esc(roundName(d))}</small>`}</div>` : `<div><strong>Volné kolo</strong><small>počítá se jako výhra 2:0</small></div>`}</div>` : ""}
      <h2>${X.esc(roundName(d))} <small>${open ? `zbývá ${open}` : "dohráno"}</small></h2>
      ${st.can && open ? `<p class="sub">Klepni na stůl a zadej výsledek.</p>` : ""}
      ${ms.map(m => matchHTML(c, m, st.can)).join("")}<small class="err" id="drErr"></small>
      ${st.can ? `<h2>Organizátor</h2><div class="refresh">${orgHTML(c)}</div><small class="err" id="orErr"></small>` : ""}
      ${tableHTML(c)}${roundsHTML(c)}
      ${me ? `<h2>Moje legendy</h2>${mineRow(me.legends)}<div id="drShow"></div>${randoBtn}<p class="sub">Kód do Randocallu: <b style="color:var(--y)">${X.esc(me.code)}</b></p>` : ""}`;
  }
  function orgHTML(c) {
    const { d } = c, act = c.players.filter(p => !p.dropped).length, ms = curMs(c), open = ms.some(m => !m.done), dis = open ? "disabled" : "";
    if (d.status === "ready") { const def = act <= 2 ? 1 : act <= 8 ? 3 : act <= 16 ? 4 : act <= 32 ? 5 : 6;
      return `<label class="drsel">Počet kol Swissu<select id="orRounds">${[...Array(10)].map((_, i) => `<option${i + 1 === def ? " selected" : ""}>${i + 1}</option>`).join("")}</select></label>
        <button class="btn" type="button" id="orSwiss">▶ Spustit Swiss</button><small class="drhint">Nalosuje 1. kolo a hned spustí 50 minut. Zápasy se hrají na dvě vítězné (BO3).</small><button class="btn ghost" type="button" id="orEnd">Ukončit bez zápasů</button>`; }
    const more = `<button class="btn ghost small" type="button" id="orClock">↻ Čas znovu od 50:00</button>${ms.some(m => m.done && m.p2) ? "" : `<button class="btn ghost small" type="button" id="orUndo">Zrušit losování kola</button>`}`;
    if (d.status === "swiss") { const last = d.round >= d.rounds, sizes = [2, 4, 8, 16].filter(n => n <= act), dc = sizes.includes(8) && act >= 16 ? 8 : sizes.includes(4) && act >= 5 ? 4 : 2;
      return `${last ? `${sizes.length ? `<label class="drsel">Top cut<select id="orCutN">${sizes.map(n => `<option value="${n}"${n === dc ? " selected" : ""}>Top ${n}</option>`).join("")}</select></label><button class="btn" type="button" id="orCut" ${dis}>▶ Spustit top cut</button>` : ""}
          <button class="btn ghost" type="button" id="orAddR" ${dis}>+ Přidat kolo</button><button class="btn ghost" type="button" id="orEnd" ${dis}>Ukončit bez top cutu</button>`
        : `<button class="btn" type="button" id="orNext" ${dis}>▶ Další kolo (${d.round + 1} z ${d.rounds})</button>`}${open ? `<small class="drhint">Další krok se odemkne, až budou zadané všechny výsledky.</small>` : ""}${open ? more : ""}`; }
    return `${ms.length === 1 ? `<button class="btn" type="button" id="orEnd" ${dis}>Ukončit turnaj</button>` : `<button class="btn" type="button" id="orNext" ${dis}>▶ ${X.esc(cutName(d.cut_size / 2 ** d.round))}</button>`}${open ? `<small class="drhint">Pokračovat můžeš, až budou zadané všechny výsledky.</small>${more}` : ""}`;
  }

  let profs = null;
  function bind() {
    const { d, st } = cur, $ = id => document.getElementById(id), q = s => X.$view.querySelectorAll(s);
    const run = async (btn, fn, args, errId = "drErr") => {
      if (S.busy) return; S.busy = true; if (btn) btn.disabled = true;
      const { error } = await X.sb.rpc(fn, args); S.busy = false;
      if (error) { const el = $(errId); if (el) el.textContent = errTxt(error); if (btn?.isConnected) btn.disabled = false; }
      await refresh(d.id); if (error) { const el = $(errId); if (el) el.textContent = errTxt(error); }
      return !error;
    };
    if ($("drJoin")) $("drJoin").onclick = e => run(e.target, "draft_join", { d: d.id });
    q("[data-rm]").forEach(b => b.onclick = () => run(b, "draft_remove_player", { d: d.id, p_player: +b.dataset.rm }));
    q("[data-who]").forEach(b => b.onclick = () => { S.who = b.dataset.who || null; S.sel = null; refresh(d.id); });
    q("[data-sel]").forEach(b => b.onclick = () => { S.sel = b.dataset.sel; window.CP77Sfx?.play("tap"); render(true); $("drPick")?.scrollIntoView({ block: "nearest", behavior: "smooth" }); });
    if ($("drPick")) $("drPick").onclick = e => { window.CP77Sfx?.play("ok"); run(e.target, "draft_pick", { d: d.id, p_step: d.step, p_legend: S.sel, p_code: S.who }); };
    q("[data-show]").forEach(b => b.onclick = () => { const el = $("drShow"); el.innerHTML = el.dataset.id === b.dataset.show ? "" : legCard(b.dataset.show); el.dataset.id = el.innerHTML ? b.dataset.show : ""; });
    if ($("orStart")) $("orStart").onclick = e => confirm(`Spustit draft s ${cur.players.length} hráči? Přihlašování se tím uzavře.`) && run(e.target, "draft_start", { d: d.id }, "orErr");
    if ($("orEnd")) $("orEnd").onclick = e => confirm("Ukončit turnaj? Hráčům přestanou platit legendy i kódy.") && run(e.target, "draft_finish", { d: d.id }, "orErr");
    q("[data-edit]").forEach(b => b.onclick = () => { S.edit = S.edit === +b.dataset.edit ? null : +b.dataset.edit; render(true); });
    q("[data-res]").forEach(b => b.onclick = () => { const id = S.edit, [a, z] = b.dataset.res === "x" ? [null, null] : b.dataset.res.split(":").map(Number); S.edit = null; window.CP77Sfx?.play("tap"); run(b, "draft_result", { d: d.id, p_match: id, p_w1: a, p_w2: z }); });
    q("details[data-k]").forEach(x => x.ontoggle = () => { (S.open ||= new Set())[x.open ? "add" : "delete"](x.dataset.k); });
    q("[data-drop]").forEach(b => b.onclick = () => { const to = b.dataset.to === "true"; if (!to || confirm("Hráč odstoupil? Od dalšího kola se nebude losovat. Rozehraný zápas mu zapiš jako prohru 0:2.")) run(b, "draft_drop", { d: d.id, p_player: +b.dataset.drop, p_dropped: to }); });
    if ($("drRando")) $("drRando").onclick = () => X.toRandocall({ legends: cur.st.me.legends, name: cur.st.me.name, draft: d.id });
    const org = (id, fn, args, ask) => { if ($(id)) $(id).onclick = e => { if (!ask || confirm(ask)) run(e.target, fn, { d: d.id, ...args?.() }, "orErr"); }; };
    org("orSwiss", "draft_swiss_start", () => ({ p_rounds: +$("orRounds").value }));
    org("orNext", "draft_next_round"); org("orAddR", "draft_next_round", () => ({ p_add: true }));
    org("orCut", "draft_cut", () => ({ p_size: +$("orCutN").value }), "Spustit top cut? Výsledky Swissu už pak nepůjdou měnit.");
    org("orClock", "draft_restart_clock", null, "Pustit čas kola znovu od 50:00?");
    org("orUndo", "draft_undo_round", null, "Zrušit losování tohoto kola?");
    if (d.status === "ended") claimBox();
    if ($("orCancel")) $("orCancel").onclick = async e => { if (confirm("Opravdu zrušit celý draft? Nejde to vrátit.") && await run(e.target, "draft_finish", { d: d.id, p_cancel: true }, "orErr")) location.hash = "#/turnaje"; };
    if ($("orAdd")) {
      const fill = () => { const dl = $("orNicks"), inn = new Set(cur.players.map(p => p.user_id)); if (dl) dl.innerHTML = profs.filter(p => !inn.has(p.user_id)).map(p => `<option value="${X.esc(p.nick)}">`).join(""); };
      if (profs) fill(); else X.sb.from("profiles").select("user_id,nick").order("nick").limit(1000).then(({ data }) => { profs = data || []; fill(); });
      $("orAdd").onsubmit = async e => {
        e.preventDefault(); const v = $("orName").value.trim(); if (!v) return;
        const p = (profs || []).find(x => x.nick.toLowerCase() === v.toLowerCase());
        $("orName").value = ""; $("orName").blur();
        if (!await run(e.target.querySelector("button"), "draft_add_player", { d: d.id, p_name: v, p_user: p?.user_id || null }, "orMsg")) $("orMsg")?.classList.add("err");
      };
    }
  }

  // ---------------------------------------------------------------- výzva v otevřené appce
  async function invite() {
    if (!X.sb || !uid()) { document.querySelector(".drinv")?.remove(); return; }
    const { data } = await X.sb.from("draft_players").select("id, draft_id, drafts!inner(id,name,status,round,rounds,cut_size)").eq("user_id", uid()).in("drafts.status", ["drafting", "swiss", "cut"]).limit(5);
    let show = null;
    for (const r of data || []) {
      const d = r.drafts; if (onPage(d.id) || location.hash === "#/drafttv/" + d.id) continue;
      if (d.status === "drafting") { show = { key: "d" + d.id, id: d.id, t: "DRAFT ZAČÍNÁ", s: `${d.name} – klepni a vyber si legendy` }; break; }
      const { data: ms } = await X.sb.from("draft_matches").select("*").eq("draft_id", d.id).eq("cut", d.status === "cut").eq("round", d.round).or(`p1.eq.${r.id},p2.eq.${r.id}`).limit(1);
      const m = ms?.[0]; if (!m || m.done || invited["m" + m.id] === 2) continue;
      const { data: o } = await X.sb.from("draft_players").select("name").eq("id", m.p1 === r.id ? m.p2 : m.p1).maybeSingle();
      show = { key: "m" + m.id, id: d.id, t: `NEW JOB · STŮL ${m.table_no}`, s: `${roundName(d)} · vs ${o?.name || "?"}` };
    }
    document.querySelector(".drinv")?.remove();
    if (!show) return;
    if (!invited[show.key]) { invited[show.key] = 1; navigator.vibrate?.([200, 80, 200]); window.CP77Sfx?.play("ok"); }
    const b = document.createElement("a"); b.className = "drinv"; b.href = "#/draft/" + show.id;
    b.innerHTML = `<b>${X.esc(show.t)}</b><span>${X.esc(show.s)}</span>`;
    b.onclick = () => { if (show.key[0] === "m") invited[show.key] = 2; b.remove(); };
    document.body.append(b);
  }

  // ---------------------------------------------------------------- TV rozpis draftu
  let tv = null;
  function closeTV() { if (!tv) return; clearInterval(tv.t); clearInterval(tv.p); tv.el.remove(); document.documentElement.classList.remove("tv-open"); tv = null; }
  function openTV(id) {
    closeTV(); if (!X.sb || !id) return X.notFound();
    const el = document.createElement("div"); el.className = "tv"; el.setAttribute("role", "region"); el.setAttribute("aria-label", "CP77 TV");
    el.innerHTML = `<div class="tv-empty">Draft se načítá…</div>`;
    document.body.append(el); document.documentElement.classList.add("tv-open");
    tv = { id, el, k: "" };
    el.addEventListener("click", e => { const a = e.target.closest("[data-tv]")?.dataset.tv;
      if (a === "close") location.hash = "#/draft/" + id;
      if (a === "fs") document.fullscreenElement ? document.exitFullscreen?.() : document.documentElement.requestFullscreen?.().catch(() => {}); });
    tv.p = setInterval(tvLoad, 8000); tv.t = setInterval(tvTick, 500); tvLoad();
  }
  async function tvLoad() {
    const id = tv?.id; if (!id) return;
    try { const c = await fetchDraft(id); if (!tv || tv.id !== id) return;
      if (!c) { tv.el.innerHTML = `<div class="tv-empty">Tenhle draft neexistuje.</div>`; return; }
      tv.c = c; const k = JSON.stringify([c.d, c.players, c.ms]); if (k !== tv.k) { tv.k = k; tvDraw(); } } catch (e) { console.warn(e); }
  }
  function tvTick() {
    if (!tv?.c) return; const { d, skew } = tv.c, q = x => tv.el.querySelector(x);
    if (q("[data-now]")) q("[data-now]").textContent = new Date().toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" });
    const e = q("[data-dend]"); if (!e) return;
    const [ms, t] = left50(e.dataset.dend, skew), box = e.parentElement;
    e.textContent = ms > 0 ? t : d.status === "drafting" ? "0:00" : "ČAS!";
    box.classList.toggle("warn", ms > 0 && ms <= (d.status === "drafting" ? 10000 : 600000)); box.classList.toggle("over", ms <= 0);
    const o = q("[data-over]"); if (o) o.textContent = ms <= 0 ? `přes čas ${t}` : `konec v ${new Date(e.dataset.dend).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })}`;
  }
  function tvDraw() {
    const c = tv.c, { d, players } = c, e = X.esc, nm = nameOf(c), live = d.status !== "reg" && d.status !== "ended" && d.status !== "cancelled", url = "https://cp77.cz/#/draft/" + d.id;
    const st = d.status === "reg" ? ["registration", "REGISTRACE"] : live ? ["running", "● LIVE"] : ["ended", "VÝSLEDKY"];
    const qr = (t, b) => `<div class="tv-qr small"><div class="qr" data-qr="${url}"></div><div class="tv-hint">${t}<br><b>${b}</b></div></div>`;
    let main;
    if (d.status === "reg" || d.status === "drafting" || d.status === "ready") {
      const big = d.status === "drafting" ? `<div class="tv-rl">Draft legend · výběr ${d.step}/2</div><div class="tv-timer"><b data-dend="${e(d.deadline)}"></b><small>vybráno ${players.filter(p => p.picked).length} z ${players.length}</small></div>`
        : d.status === "ready" ? `<div class="tv-rl">Stavba decků</div><div class="tv-next">Legendy jsou vybrané · otevřete boostery</div>`
        : `<div class="tv-big">${players.length}</div><div class="tv-lbl">přihlášených</div><div class="tv-day">${when(d)}</div>`;
      main = `<main class="tv-reg"><section class="tv-reg-info">${big}${qr(d.status === "reg" ? "Přihlas se na draft" : "Tvoje legendy", "naskenuj QR nebo cp77.cz")}</section>
        <section class="tv-names ${players.length > 16 ? "many" : ""}">${players.slice().sort((a, b) => (a.seat || 0) - (b.seat || 0)).map((p, i) => `<div style="--i:${i}"${d.status === "drafting" && p.picked ? ' class="ok"' : ""}>${p.seat ? `<small>${p.seat}</small> ` : ""}${e(p.name)}${d.status === "drafting" && p.picked ? " ✓" : ""}</div>`).join("") || `<div class="tv-none">Zatím nikdo · čekáme na první hráče</div>`}</section></main>`;
    } else if (live) {
      const ms = curMs(c), play = ms.filter(m => m.p2).sort((a, b) => a.done - b.done || a.table_no - b.table_no), t = c.table.slice().sort((a, b) => a.rank - b.rank);
      main = `<main class="tv-live"><section class="tv-round"><div class="tv-rl">${e(roundName(d))}</div>
        ${ms.some(m => !m.done) ? `<div class="tv-timer"><b data-dend="${e(d.round_ends_at)}"></b><span data-over></span><small>${d.round_minutes} min · BO3</small></div>` : `<div class="tv-next">Kolo dohrané · čeká se na další párování</div>`}
        ${d.status === "swiss" && c.ms.some(m => m.done && m.p2) ? `<div class="tv-sub">Průběžné pořadí</div><ol class="tv-mini">${t.slice(0, 8).map(r => `<li><span>${nm(r.player_id)}</span><b>${r.pts}</b><small>${r.w}-${r.dr}-${r.l}</small></li>`).join("")}</ol>` : ""}
        ${qr("Kde hraješ?", "naskenuj QR nebo cp77.cz")}</section>
        <section class="tv-pairs ${play.length > 8 ? "two" : ""}"><div class="tv-ph"><span>Stůl</span><span>Hráč</span><span></span><span>Hráč</span></div>
        ${play.map(m => `<div class="tv-pair${m.done ? " done" : ""}"><span class="tb">${m.table_no}</span><span class="pa ${m.done && m.w1 > m.w2 ? "w" : ""}">${nm(m.p1)}</span><span class="sc">${m.done ? `${m.w1} : ${m.w2}` : "vs"}</span><span class="pb ${m.done && m.w2 > m.w1 ? "w" : ""}">${nm(m.p2)}</span></div>`).join("")}
        ${ms.filter(m => !m.p2).map(m => `<div class="tv-bye">${nm(m.p1)} · volné kolo (bye)</div>`).join("")}</section></main>`;
    } else {
      const t = c.table.slice().sort((a, b) => a.rank - b.rank), pod = t.slice(0, 3);
      main = d.status === "cancelled" || !c.ms.length ? `<div class="tv-empty">${d.status === "cancelled" ? "Draft byl zrušený." : "Draft skončil."}</div>` : `<main class="tv-ended solo"><section class="tv-stand"><div class="tv-podium">${[1, 0, 2].filter(i => pod[i]).map(i => `<div class="pd p${i + 1}"><div class="pn">${nm(pod[i].player_id)}</div><div class="pb"><b>${i + 1}.</b><small>${pod[i].pts} b · ${pod[i].w}-${pod[i].dr}-${pod[i].l}</small></div></div>`).join("")}</div>
        <ol class="tv-rest" start="4">${t.slice(3).map(r => `<li><span>${nm(r.player_id)}</span><b>${r.pts} b</b><small>${r.w}-${r.dr}-${r.l}</small></li>`).join("")}</ol></section></main>`;
    }
    tv.el.className = `tv ${st[0]}`;
    tv.el.innerHTML = `<header class="tv-head"><div class="tv-brand">CP77<i>TV</i></div><div class="tv-title"><b>${e(d.name)}</b><span>${when(d)} · ${e(X.venue(d.venue_id))} · Draft</span></div>
      <div class="tv-st ${st[0]}">${st[1]}</div><div class="tv-now" data-now></div>
      <button class="tv-btn" data-tv="fs" title="Celá obrazovka" aria-label="Celá obrazovka">⛶</button><button class="tv-btn" data-tv="close" title="Zavřít TV" aria-label="Zavřít TV">✕</button></header>${main}
      <footer class="tv-foot">cp77.cz · CP77 – Unofficial Cyberpunk TCG CZ · neoficiální fan formát, neschválený CD PROJEKT RED ani WeirdCo</footer>`;
    tvTick(); X.drawQR(tv.el);
  }

  function listen() {
    if (!X.sb?.channel || ch) return;
    ch = X.sb.channel("cp77-draft").on("postgres_changes", { event: "*", schema: "public", table: "drafts" }, ev => {
      const n = ev.new || {}; if (!n.id) return;
      if (n.status === "ended") bdAt = 0;
      if (tv?.id === n.id) tvLoad();
      if (onPage(n.id)) refresh(n.id); else if (location.hash === "#/turnaje") fillList();
      if (n.status !== "reg" && !(n.status === "drafting" && n.step > 1)) invite();
    }).subscribe();
  }
  addEventListener("hashchange", () => { if (!location.hash.startsWith("#/draft/")) stop(); if (document.querySelector(".drinv")) invite(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState !== "visible" || !X) return; const m = location.hash.match(/^#\/draft\/(\d+)/); if (m) refresh(+m[1]); invite(); });

  // ---------------------------------------------------------------- zpětné přiřazení hosta k účtu
  async function claimBox(msg = "") {
    const box = document.getElementById("drClaim"); if (!box || !cur || !cur.ms.length) return;
    const { d, players } = cur, free = players.filter(p => !p.user_id), e = X.esc;
    if (!uid()) { box.innerHTML = free.length ? `<h2>Hrál jsi tady?</h2><div class="note">Přihlas se na CP77 a můžeš si body z tohohle draftu nechat připsat k účtu. <a href="#/profil" style="color:var(--c)">Přihlásit ▸</a></div>` : ""; return; }
    if (players.some(p => p.user_id === uid()) || !X.me()) { box.innerHTML = ""; return; }
    const { data } = await X.sb.from("draft_claims").select("id,player_id,status").eq("draft_id", d.id).eq("user_id", uid()).order("id", { ascending: false }).limit(1);
    if (!box.isConnected || cur?.d.id !== d.id) return;
    const last = data?.[0], nm = id => e(players.find(p => p.id === id)?.name || "?");
    if (last?.status === "pending") {
      box.innerHTML = `<h2>Hrál jsi tady?</h2><div class="note">Žádost o přiřazení jména <b style="color:var(--y)">${nm(last.player_id)}</b> čeká na schválení adminem.</div><button class="btn ghost small" type="button" id="clX">Zrušit žádost</button>`;
      document.getElementById("clX").onclick = async () => { await X.sb.rpc("draft_claim_cancel", { p_claim: last.id }); claimBox(); }; return;
    }
    if (!free.length) { box.innerHTML = ""; return; }
    box.innerHTML = `<h2>Hrál jsi tady?</h2>${last?.status === "rejected" ? `<div class="note" style="border-color:var(--red)">Poslední žádost (${nm(last.player_id)}) byla zamítnuta. Zkontroluj, že vybíráš svoje jméno.</div>` : ""}
      <p class="sub">Vyber jméno, pod kterým jsi hrál. Po schválení se ti body připíšou do žebříčku draftu.</p>
      <form class="nickform" id="clF"><label for="clS">Hrál jsem jako</label><div class="nickrow"><select id="clS" class="clsel" required><option value="">vyber jméno</option>${free.map(p => `<option value="${p.id}">${e(p.name)}</option>`).join("")}</select><button class="btn" type="submit">Odeslat</button></div><small class="err">${e(msg)}</small></form>`;
    document.getElementById("clF").onsubmit = async ev => { ev.preventDefault(); const v = +document.getElementById("clS").value; if (!v) return; ev.target.querySelector("button").disabled = true;
      const { error } = await X.sb.rpc("draft_claim", { p_player: v }); claimBox(error ? errTxt(error) : ""); };
  }
  // Nastavení → Admin: žádosti o hráče z draftu
  async function adminClaims(box, err = "") {
    const { data, error } = await X.sb.from("draft_claims").select("id,user_id,status,created_at,draft_players(name),drafts(id,name,starts_at,created_at)").in("status", ["pending", "approved"]).order("id", { ascending: false }).limit(200);
    if (!box?.isConnected) return;
    if (error) { box.innerHTML = `<div class="note">Žádosti z draftů se nepodařilo načíst.</div>`; return; }
    const ids = [...new Set(data.map(c => c.user_id))], nick = {}, e = X.esc;
    if (ids.length) for (const p of (await X.sb.from("profiles").select("user_id,nick").in("user_id", ids)).data || []) nick[p.user_id] = p.nick;
    const pend = data.filter(c => c.status === "pending").reverse(), ok = data.filter(c => c.status === "approved");
    const dr = c => `<a href="#/draft/${c.drafts.id}" style="color:var(--c)">${e(c.drafts.name)}</a> ${new Date(c.drafts.starts_at || c.drafts.created_at).toLocaleDateString("cs-CZ")}`;
    box.innerHTML = `${pend.length ? pend.map(c => `<div class="card claim"><div class="row"><div class="t">${e(c.draft_players.name)}</div><div class="meta">${new Date(c.created_at).toLocaleDateString("cs-CZ")}</div></div>
        <div class="meta"><span>CP77: <b>${e(nick[c.user_id] || "?")}</b></span><span>${dr(c)}</span></div>
        <div class="claim-btns"><button class="btn" type="button" data-c="${c.id}" data-ok="1">Schválit</button><button class="btn ghost" type="button" data-c="${c.id}" data-ok="0">Zamítnout</button></div></div>`).join("") : `<div class="empty" style="padding:16px">Žádné čekající žádosti.</div>`}
      <small class="err">${e(err)}</small>
      ${ok.length ? `<details class="mnote"><summary>Schválené (${ok.length})</summary>${ok.map(c => `<div class="news">${e(c.draft_players.name)} → <b>${e(nick[c.user_id] || "?")}</b> · ${dr(c)} <button class="btn ghost small" type="button" data-c="${c.id}" data-ok="0" data-sure="1">Zrušit</button></div>`).join("")}</details>` : ""}`;
    box.querySelectorAll("[data-c]").forEach(b => b.onclick = async () => {
      if (b.dataset.sure && !confirm("Zrušit přiřazení? Hráč o body z tohohle draftu přijde.")) return;
      b.disabled = true; const { error } = await X.sb.rpc("draft_claim_decide", { p_claim: +b.dataset.c, p_ok: b.dataset.ok === "1" }); bdAt = 0; adminClaims(box, error ? errTxt(error) : "");
    });
  }

  // ---------------------------------------------------------------- žebříček draftu (ukončené drafty, hráči s účtem)
  let bd = null, bdAt = 0;
  async function board() {
    if (bd && Date.now() - bdAt < 60000) return bd;
    const [ds, ps, ms, pr] = await Promise.all([X.fetchAll("drafts", "id"), X.fetchAll("draft_players", "id"), X.fetchAll("draft_matches", "id"), X.fetchAll("profiles", "user_id")]);
    const drafts = ds.filter(d => d.status === "ended" && ms.some(m => m.draft_id === d.id && m.done));
    for (const d of drafts) {
      d.date = new Date(d.starts_at || d.created_at).toLocaleDateString("sv-SE"); // místní datum RRRR-MM-DD
      d.ms = ms.filter(m => m.draft_id === d.id && m.done); d.ps = ps.filter(p => p.draft_id === d.id);
    }
    // vítěz: z finále, bez top cutu z pořadí (pomocná kritéria počítá databáze); u ukončeného draftu se už nemění
    const win = X.store.get("draftWin", {});
    await Promise.all(drafts.filter(d => !win[d.id]).map(async d => { const { data } = await X.sb.rpc("draft_table", { d: d.id }); const w = data?.find(r => r.rank === 1); if (w) win[d.id] = w.player_id; }));
    X.store.set("draftWin", win);
    drafts.forEach(d => { d.win = win[d.id]; });
    bd = { drafts, nick: Object.fromEntries(pr.map(p => [p.user_id, p.nick])) }; bdAt = Date.now();
    return bd;
  }
  function boardRows(b, ds) {
    const rows = {};
    for (const d of ds) {
      const U = Object.fromEntries(d.ps.filter(p => p.user_id).map(p => [p.id, p])), seen = new Set();
      const add = (id, a, z, bye) => { const p = U[id]; if (!p) return;
        const r = (rows[p.user_id] ||= { uid: p.user_id, name: b.nick[p.user_id] || p.name, pts: 0, w: 0, d: 0, l: 0, gw: 0, gl: 0, ev: 0, wins: 0 });
        if (!seen.has(id)) { seen.add(id); r.ev++; if (d.win === id) r.wins++; }
        if (a > z) { r.pts += 3; r.w++; } else if (a === z) { r.pts++; r.d++; } else r.l++;
        if (!bye) { r.gw += a; r.gl += z; } };
      for (const m of d.ms) { add(m.p1, m.w1, m.w2, !m.p2); if (m.p2) add(m.p2, m.w2, m.w1); }
    }
    return Object.values(rows).sort((x, y) => y.pts - x.pts || y.wins - x.wins || (y.gw - y.gl) - (x.gw - x.gl) || x.ev - y.ev || x.name.localeCompare(y.name, "cs"));
  }

  // moje legendy z právě hraného draftu (pro Randocall)
  async function mine() {
    if (!X?.sb || !uid()) return null;
    const { data, error } = await X.sb.from("draft_players").select("id, draft_id, drafts!inner(id,name,status)").eq("user_id", uid()).in("drafts.status", ["ready", "swiss", "cut"]).order("id", { ascending: false }).limit(1);
    if (error || !data?.length) return null;
    const { data: st } = await X.sb.rpc("draft_state", { d: data[0].draft_id, p_code: null });
    return st?.me ? { legends: st.me.legends, name: st.me.name, draft: data[0].draft_id } : null;
  }
  window.CP77Draft = { mine, board, boardRows, adminClaims, init(ctx) { X = ctx; }, start() { listen(); invite(); }, invite, view, openTV, closeTV, fillList, fab };
})();
