/* CP77 – Draft: založení (organizátor), přihlášení, elektronický draft legend. Pravidla hlídá databáze (db/011_draft.sql). */
(() => {
  "use strict";
  let X = null;                               // propojení s app.js (sb, session, me, $view, …)
  const LG = window.CP77Legends;
  const LEGAL = `<p class="disclaimer">Draft je neoficiální fanouškovský formát komunity CP77, zdarma. This is an unofficial fan work and is not approved/endorsed by CD PROJEKT RED or WeirdCo. Názvy a obrázky karet patří WeirdCo a CD PROJEKT.</p>`;
  const ST = { reg: ["Přihlašování", "reg"], drafting: ["● Draft běží", "live"], ready: ["Hraje se", "live"], ended: ["Ended", ""], cancelled: ["Zrušeno", ""] };
  const tag = d => `<span class="tag ${ST[d.status][1]}">${ST[d.status][0]}</span>`;
  const when = d => d.starts_at ? new Date(d.starts_at).toLocaleString("cs-CZ", { weekday: "short", day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }) : "bez času";
  const nHr = n => `${n} ${n === 1 ? "hráč" : n >= 2 && n <= 4 ? "hráči" : "hráčů"}`;
  const uid = () => X.session()?.user?.id || null;
  const errTxt = e => /[áčďéěíňóřšťúůýž]/i.test(e?.message || "") ? e.message : "Nepovedlo se to, zkus to znovu.";
  // kódy hostů uložené v tomhle telefonu: { draftId: { kód: jméno } }
  const codes = id => X.store.get("draftCodes", {})[id] || {};
  const saveCode = (id, code, name) => { const all = X.store.get("draftCodes", {}); (all[id] ||= {})[code] = name; X.store.set("draftCodes", all); };

  let list = [], cur = null, timer = null, tickT = null, ch = null, invited = {};
  const S = { who: null, sel: null, busy: false };   // who = null (můj účet) nebo kód hosta

  // ---------------------------------------------------------------- seznam v Turnajích
  async function loadList() {
    if (!X.sb) return;
    const { data } = await X.sb.from("drafts").select("*").neq("status", "cancelled").order("id", { ascending: false }).limit(30);
    if (data) list = data;
  }
  function listHTML() {
    const act = list.filter(d => d.status !== "ended"), old = list.filter(d => d.status === "ended").slice(0, 5);
    const card = d => `<a class="card ${d.status === "reg" ? "registration" : d.status === "ended" ? "" : "running"}" href="#/draft/${d.id}">
      <div class="row"><div class="t">${X.esc(d.name)}</div>${tag(d)}</div>
      <div class="meta"><span>${when(d)}</span><span>${X.esc(X.venue(d.venue_id))}</span><span>${nHr(d.player_count)}</span><span class="tag dr">Draft</span></div></a>`;
    return (act.length ? `<div class="month">Drafty</div>${act.map(card).join("")}` : "") +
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
    const [d, p, s] = await Promise.all([X.sb.from("drafts").select("*").eq("id", id).maybeSingle(),
      X.sb.from("draft_players").select("*").eq("draft_id", id).order("id"), get(S.who)]);
    if (d.error || p.error || s.error) throw d.error || p.error || s.error;
    if (!d.data) return null;
    let st = s.data || {};
    // nejsem v draftu účtem, ale v telefonu je kód hosta → rovnou host
    if (!st.me && !S.who && Object.keys(cs).length) { S.who = Object.keys(cs)[0]; st = (await get(S.who)).data || {}; }
    return { d: d.data, players: p.data, st, skew: st.now ? new Date(st.now) - Date.now() : 0 };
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
      const k = JSON.stringify([n.d, n.players, n.st.me, n.st.guests, n.st.can, S.who]);
      if (cur && cur.k === k && X.$view.querySelector(".drpage")) { cur.skew = n.skew; return; }
      const typing = X.$view.contains(document.activeElement) && document.activeElement.matches("input,select");
      const same = cur?.d.id === id && cur.d.step === n.d.step && cur.d.status === n.d.status;
      const keep = typing ? [document.activeElement.id, document.activeElement.value] : null;
      cur = { ...n, k }; if (!same) S.sel = null;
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
    const run = views, loop = () => { timer = setTimeout(async () => { if (!onPage(id) || run !== views) return; if (document.visibilityState === "visible") await refresh(id); if (run === views) loop(); }, cur?.d.status === "drafting" ? 4000 : 12000); };
    loop();
    tickT = setInterval(tick, 250);
  }
  function stop() { views++; clearTimeout(timer); clearInterval(tickT); }
  let poked = 0, views = 0;
  function tick() {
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
    } else if (me && ["ready"].includes(d.status)) {
      body = `<h2>Moje legendy</h2>${mineRow(me.legends)}<div id="drShow"></div>
        <div class="drcode"><span>Tvůj kód</span><b>${e(me.code)}</b><small>Tímhle kódem otevřeš svoje legendy i na jiném telefonu. Platí do konce turnaje.</small></div>
        <div class="note">Teď otevřete boostery a postavte si decky. S těmihle třemi legendami hraješ celý turnaj.</div>`;
    } else if (inPlay) body = `<div class="note">Hráči si právě vybírají legendy (výběr ${d.step} ze 2). V tomhle draftu nehraješ.</div>`;
    else if (d.status === "ready") body = `<div class="note">Draft legend je hotový, hraje se.</div>`;
    else if (d.status === "cancelled") body = `<div class="note">Draft byl zrušený.</div>`;
    else body = `<div class="note">Draft skončil.</div>`;
    const admin = st.can && !["ended", "cancelled"].includes(d.status) ? `<h2>Organizátor</h2><div class="refresh">
        ${d.status === "reg" ? `<button class="btn" type="button" id="orStart" ${players.length < 2 ? "disabled" : ""}>▶ Spustit draft (${nHr(players.length)})</button>` : ""}
        ${d.status === "ready" ? `<button class="btn" type="button" id="orEnd">Ukončit turnaj</button>` : ""}
        <button class="btn ghost" type="button" id="orCancel">Zrušit draft</button></div><small class="err" id="orErr"></small>` : "";
    const guests = st.guests || {};
    const plist = d.status === "reg" ? "" : `<h2>Hráči <small>${players.length}</small></h2><div class="regs">${players.slice().sort((a, b) => (a.seat || 0) - (b.seat || 0)).map(p =>
      `<span class="${inPlay && p.picked ? "ok" : ""}">${p.seat ? `<i class="drseat">${p.seat}</i>` : ""}${e(p.name)}${inPlay && p.picked ? " ✓" : ""}${guests[p.id] ? ` <em class="drkod">kód ${e(guests[p.id])}</em>` : ""}</span>`).join("")}</div>`;
    X.$view.innerHTML = `<div class="drpage"><a class="back" href="#/turnaje">◂ Turnaje</a><h1>${e(d.name)}</h1>
      <p class="sub">${when(d)} · ${e(X.venue(d.venue_id))} · <span class="tag dr">Draft</span> ${tag(d)}</p>${who}${body}${plist}${admin}${LEGAL}</div>`;
    X.$view.scrollTop = keepScroll ? y : 0;
    bind(); tick();
  }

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
        <small id="orMsg">Kdo má účet na CP77, tomu přijde výzva. Host bez účtu dostane kód, který zadá v Turnaje → Mám kód k draftu.</small></form>` : ""}`;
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
    document.querySelector(".drinv")?.remove();
    if (!X.sb || !uid()) return;
    const { data } = await X.sb.from("draft_players").select("draft_id, drafts!inner(id,name,status)").eq("user_id", uid()).eq("drafts.status", "drafting").limit(1);
    const d = data?.[0]?.drafts; if (!d || onPage(d.id)) return;
    if (!invited[d.id]) { invited[d.id] = 1; navigator.vibrate?.([200, 80, 200]); window.CP77Sfx?.play("ok"); }
    const b = document.createElement("a"); b.className = "drinv"; b.href = "#/draft/" + d.id;
    b.innerHTML = `<b>DRAFT ZAČÍNÁ</b><span>${X.esc(d.name)} – klepni a vyber si legendy</span>`; document.body.append(b);
  }
  function listen() {
    if (!X.sb?.channel || ch) return;
    ch = X.sb.channel("cp77-draft").on("postgres_changes", { event: "*", schema: "public", table: "drafts" }, ev => {
      const n = ev.new || {}; if (!n.id) return;
      if (onPage(n.id)) refresh(n.id); else if (location.hash === "#/turnaje") fillList();
      if (n.status === "drafting" ? n.step === 1 : true) invite();
    }).subscribe();
  }
  addEventListener("hashchange", () => { if (!location.hash.startsWith("#/draft/")) stop(); if (document.querySelector(".drinv")) invite(); });
  document.addEventListener("visibilitychange", () => { if (document.visibilityState !== "visible" || !X) return; const m = location.hash.match(/^#\/draft\/(\d+)/); if (m) refresh(+m[1]); invite(); });

  window.CP77Draft = { init(ctx) { X = ctx; }, start() { listen(); invite(); }, invite, view, fillList, fab };
})();
