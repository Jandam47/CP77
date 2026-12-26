/* CP77 – Cyberpunk TCG CZ */
(() => {
  "use strict";

  const CFG = window.CP77_CONFIG || {};
  const sb = CFG.supabaseUrl && CFG.supabaseKey && window.supabase
    ? window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseKey, { auth: { flowType: "pkce", detectSessionInUrl: true, persistSession: true } }) : null;
  const HOME = location.origin + location.pathname;

  const D = { venues: [], players: [], tournaments: [], matches: [], standings: [] };
  const M = {}; // lookup maps
  let session = null;
  let me = null; // vlastní profil {user_id, nick}

  const $view = document.getElementById("view");
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem("cp77:" + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("cp77:" + k, JSON.stringify(v)); } catch { /* ignore */ } },
  };

  // ---------------------------------------------------------------- data
  let OFFLINE = false, loadedAt = 0;
  // databáze vrací nejvýš 1000 řádků na dotaz → čteme po stránkách, ať statistikám nikdy nic nechybí
  async function fetchAll(table, ...order) {
    const out = [], N = 1000;
    for (;;) {
      let q = sb.from(table).select("*");
      for (const c of order) q = q.order(c);
      const { data, error } = await q.range(out.length, out.length + N - 1);
      if (error) throw error;
      out.push(...data);
      if (data.length < N) return out;
    }
  }
  async function load(empty = false) {
    if (empty) Object.assign(D, { venues: [], players: [], tournaments: [], matches: [], standings: [], regs: [], live: [], liveMatches: [] });
    else if (sb) {
      const [v, p, t, m, s, tp] = await Promise.all([fetchAll("venues", "id"), fetchAll("players", "id"), fetchAll("tournaments", "id"),
        fetchAll("matches", "id"), fetchAll("standings", "tournament_id", "player_id"), fetchAll("tournament_players", "tournament_id", "username").catch(() => [])]);
      Object.assign(D, { venues: v, players: p, tournaments: t, matches: m, standings: s, regs: tp, live: [], liveMatches: [] });
    } else {
      Object.assign(D, { regs: [], live: [], liveMatches: [] }, await (await fetch("js/snapshot.json")).json());
    }
    // statistiky počítají jen ukončené turnaje; registrace a rozehrané jsou zvlášť (TV)
    const all = D.tournaments.concat(D.live || []);
    D.allMatches = D.matches.concat(D.liveMatches || []);
    D.live = all.filter(t => t.status && t.status !== "ended");
    D.tournaments = all.filter(t => !t.status || t.status === "ended");
    const endedIds = new Set(D.tournaments.map(t => t.id));
    D.liveMatches = D.allMatches.filter(m => !endedIds.has(m.tournament_id));
    D.matches = D.allMatches.filter(m => endedIds.has(m.tournament_id));
    D.tournaments.sort((a, b) => b.date.localeCompare(a.date));
    D.live.sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    if (!empty) loadedAt = Date.now();
    M.nickByUser = {};
    const linkedIds = D.players.filter(p => p.user_id).map(p => p.user_id);
    if (sb && linkedIds.length) {
      const { data } = await sb.from("profiles").select("user_id,nick").in("user_id", linkedIds);
      for (const r of data || []) M.nickByUser[r.user_id] = r.nick;
    }
    M.venue = Object.fromEntries(D.venues.map(v => [v.id, v]));
    M.player = Object.fromEntries(D.players.map(p => [p.id, p]));
    M.playerByName = Object.fromEntries(D.players.map(p => [p.melee_username.toLowerCase(), p]));
    M.tour = Object.fromEntries(D.tournaments.concat(D.live).map(t => [t.id, t]));
    M.matchesByT = {};
    for (const m of D.allMatches) (M.matchesByT[m.tournament_id] ||= []).push(m);
    M.regsByT = {};
    for (const r of D.regs || []) (M.regsByT[r.tournament_id] ||= []).push(r.username);
    for (const k in M.matchesByT) M.matchesByT[k].sort((a, b) => a.round_no - b.round_no || a.id - b.id);
    M.standByT = {};
    for (const s of D.standings) (M.standByT[s.tournament_id] ||= []).push(s);
    for (const k in M.standByT) M.standByT[k].sort((a, b) => a.rank - b.rank);
    for (const t of D.tournaments) { t._results = tournamentResults(t); t._winner = t._results[0]?.pid ?? null; }
  }

  const pname = id => M.player[id]?.display_name || M.player[id]?.melee_username || "?";
  const verified = id => M.player[id]?.user_id ? `<span class="ver" title="Ověřený hráč">✓</span>` : "";
  const plink = id => `<a href="#/hrac/${encodeURIComponent(M.player[id]?.melee_username)}">${esc(pname(id))}</a>`;

  // outcome of a match from the view of player pid: {r:'W'|'L'|'D', gw, gl, opp, bye}
  function outcome(m, pid) {
    if (m.kind === "bye") return { r: "W", gw: 0, gl: 0, opp: null, bye: true };
    if (m.kind === "forfeit") return { r: "L", gw: 0, gl: 0, opp: null, forfeit: true };
    const me1 = m.p1_id === pid;
    const gw = me1 ? m.p1_wins : m.p2_wins, gl = me1 ? m.p2_wins : m.p1_wins;
    return { r: gw > gl ? "W" : gw < gl ? "L" : "D", gw, gl, opp: me1 ? m.p2_id : m.p1_id };
  }
  const pts = o => o.r === "W" ? 3 : o.r === "D" ? 1 : 0;
  const involves = (m, pid) => m.p1_id === pid || m.p2_id === pid;

  // final placements for a tournament (official standings first, top cut decides the winner)
  function tournamentResults(t) {
    const ms = M.matchesByT[t.id] || [];
    const agg = {};
    for (const m of ms) for (const pid of [m.p1_id, m.p2_id]) {
      if (pid == null) continue;
      const o = outcome(m, pid), a = (agg[pid] ||= { pid, p: 0, w: 0, l: 0, d: 0, gw: 0, gl: 0 });
      if (!m.is_top_cut) a.p += pts(o);
      a[o.r.toLowerCase()]++; a.gw += o.gw; a.gl += o.gl;
    }
    let order;
    const st = M.standByT[t.id];
    if (st?.length) order = st.map(s => ({ ...agg[s.player_id], pid: s.player_id, p: s.points, official: true }));
    else order = Object.values(agg).sort((a, b) => b.p - a.p || (b.gw - b.gl) - (a.gw - a.gl) || b.gw - a.gw);
    // top cut: final winner first, finalist second, semifinal losers next
    const fin = ms.find(m => m.round_name === "Finále");
    if (fin) {
      const w = fin.p1_wins > fin.p2_wins ? fin.p1_id : fin.p2_id, l = w === fin.p1_id ? fin.p2_id : fin.p1_id;
      const semis = ms.filter(m => m.round_name === "Semifinále").map(m => (m.p1_wins > m.p2_wins ? m.p2_id : m.p1_id));
      const head = [w, l, ...semis];
      order = [...head.map(id => order.find(o => o.pid === id)).filter(Boolean), ...order.filter(o => !head.includes(o.pid))];
    }
    return order;
  }

  // ---------------------------------------------------------------- filters / leaderboard
  const quarterOf = d => `${d.slice(0, 4)}-Q${Math.floor((+d.slice(5, 7) - 1) / 3) + 1}`;
  const qLabel = q => `${q.slice(-1)}. čtvrtletí ${q.slice(0, 4)}`;

  function filterTournaments(f) {
    return D.tournaments.filter(t =>
      (f.venue === "all" || String(t.venue_id) === String(f.venue)) &&
      (f.format === "all" || t.format === f.format) &&
      (f.period === "all" || quarterOf(t.date) === f.period));
  }

  function leaderboard(ts) {
    const rows = {};
    for (const t of ts) {
      for (const m of M.matchesByT[t.id] || []) for (const pid of [m.p1_id, m.p2_id]) {
        if (pid == null) continue;
        const o = outcome(m, pid), r = (rows[pid] ||= { pid, pts: 0, w: 0, d: 0, l: 0, gw: 0, gl: 0, ev: new Set(), wins: 0 });
        r.pts += pts(o); r[o.r.toLowerCase()]++; r.gw += o.gw; r.gl += o.gl; r.ev.add(t.id);
      }
      if (t._winner != null && rows[t._winner]) rows[t._winner].wins++;
    }
    return Object.values(rows).sort((a, b) => b.pts - a.pts || b.wins - a.wins || (b.gw - b.gl) - (a.gw - a.gl) || a.ev.size - b.ev.size);
  }

  function segHTML(name, label, opts, cur) {
    return `<div class="seg" data-f="${name}"><label>${label}</label>${opts.map(([v, l]) =>
      `<button data-v="${esc(v)}" class="${String(v) === String(cur) ? "on" : ""}">${esc(l)}</button>`).join("")}</div>`;
  }
  function filtersHTML(f, { draft = false, dates = D.tournaments.map(t => t.date) } = {}) {
    const quarters = [...new Set(dates.map(quarterOf))].sort().reverse();
    if (f.period !== "all" && !quarters.includes(f.period)) quarters.push(f.period); // zvolené období zůstane vidět i bez turnajů
    return `<div class="filters">
      ${segHTML("period", "Období", [["all", "Celkem"], ...quarters.map(q => [q, qLabel(q)])], f.period)}
      ${segHTML("format", "Formát", [["all", "Vše"], ["constructed", "Constructed"], ["limited", "Limited"], ...(draft ? [["draft", "Draft"]] : [])], f.format)}
      ${segHTML("venue", "Herna", [["all", "Všechny"], ...D.venues.map(v => [v.id, v.name])], f.venue)}
    </div>`;
  }
  function bindFilters(f, key, rerender) {
    $view.querySelectorAll(".seg").forEach(seg => seg.addEventListener("click", e => {
      const b = e.target.closest("button"); if (!b) return;
      f[seg.dataset.f] = b.dataset.v; store.set(key, f); rerender();
    }));
  }
  const defaultFilters = () => ({ period: "all", format: "all", venue: "all" });

  // 1 hráč · 2–4 hráči · 5+ hráčů
  const plur = (n, one, few, many) => `${n} ${n === 1 ? one : n >= 2 && n <= 4 ? few : many}`;
  const nPlayers = n => n == null ? "? hráčů" : plur(n, "hráč", "hráči", "hráčů");
  const fmtTag = f => f === "limited" ? `<span class="tag l">Limited</span>` : `<span class="tag c">Constructed</span>`;
  const dateCZ = d => new Date(d + "T12:00:00").toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric" });
  const monthCZ = d => new Date(d + "T12:00:00").toLocaleDateString("cs-CZ", { month: "long", year: "numeric" });

  // ---------------------------------------------------------------- views
  function viewPlayers() {
    const f = { ...defaultFilters(), ...store.get("f-players", {}) };
    const canDraft = !!(sb && window.CP77Draft);
    if (!canDraft && f.format === "draft") f.format = "all";
    // draft má vlastní žebříček: jen ukončené drafty a jen hráči s účtem, do hlavního se nepočítá
    const renderDraft = async () => {
      const page = (dates, body) => { $view.innerHTML = `<h1>Žebříček draftu</h1><p class="sub">Výhra a volné kolo 3 body · remíza 1 bod · počítá se i top cut · jen hráči s účtem</p>
        ${filtersHTML(f, { draft: true, dates })}${body}`; bindFilters(f, "f-players", render); bindRowLinks(); };
      const here = () => ["", "#/hraci"].includes(location.hash) && f.format === "draft";
      if (!$view.querySelector(".tbl.dr-lb")) page([], `<div class="loading">Načítám drafty…</div>`);
      let b; try { b = await CP77Draft.board(); } catch (e) { console.warn(e); if (here()) page([], `<div class="note">Žebříček draftu se nepodařilo načíst, zkus to za chvíli.</div>`); return; }
      if (!here()) return;
      const ds = b.drafts.filter(d => (f.venue === "all" || String(d.venue_id) === String(f.venue)) && (f.period === "all" || quarterOf(d.date) === f.period));
      const rows = CP77Draft.boardRows(b, ds);
      page(b.drafts.map(d => d.date), rows.length ? `<table class="tbl dr-lb"><thead><tr><th>#</th><th>Hráč</th><th class="num">Body</th><th class="num">V-R-P</th><th class="num hide-sm">Hry</th><th class="num hide-sm">Drafty</th></tr></thead><tbody>
        ${rows.map((r, i) => { const p = D.players.find(x => x.user_id === r.uid); return `<tr${p ? ` class="link" data-href="#/hrac/${encodeURIComponent(p.melee_username)}"` : ""}><td class="rank">${i + 1}</td>
          <td class="name">${esc(r.name)}${p ? verified(p.id) : ""}${r.wins ? `<span class="trophy" title="Vyhrané drafty">🏆${r.wins > 1 ? r.wins : ""}</span>` : ""}</td><td class="num pts">${r.pts}</td><td class="num">${r.w}-${r.d}-${r.l}</td>
          <td class="num hide-sm">${r.gw}-${r.gl}</td><td class="num hide-sm">${r.ev}</td></tr>`; }).join("")}</tbody></table>
        <p class="sub" style="margin-top:12px">${plur(ds.length, "draft", "drafty", "draftů")} · ${nPlayers(rows.length)}</p>`
        : `<div class="empty">${b.drafts.length ? "V tomhle výběru se žádný draft nehrál." : "Zatím se žádný draft nedohrál. Objeví se tu, až ho organizátor ukončí."}</div>`);
    };
    const render = () => {
      if (f.format === "draft") return renderDraft();
      const ts = filterTournaments(f);
      const rows = leaderboard(ts);
      $view.innerHTML = `
        <h1>Žebříček</h1>
        <p class="sub">Výhra a bye 3 body · remíza 1 bod · počítá se i top cut${canDraft ? " · drafty mají vlastní žebříček" : ""}</p>
        ${filtersHTML(f, { draft: canDraft })}
        ${rows.length ? `<table class="tbl"><thead><tr>
          <th>#</th><th>Hráč</th><th class="num">Body</th><th class="num">V-R-P</th><th class="num hide-sm">Hry</th><th class="num hide-sm">Eventy</th>
        </tr></thead><tbody>
        ${rows.map((r, i) => `<tr class="link" data-href="#/hrac/${encodeURIComponent(M.player[r.pid].melee_username)}">
          <td class="rank">${i + 1}</td>
          <td class="name">${esc(pname(r.pid))}${verified(r.pid)}${r.wins ? `<span class="trophy" title="Výhry turnajů">🏆${r.wins > 1 ? r.wins : ""}</span>` : ""}</td>
          <td class="num pts">${r.pts}</td>
          <td class="num">${r.w}-${r.d}-${r.l}</td>
          <td class="num hide-sm">${r.gw}-${r.gl}</td>
          <td class="num hide-sm">${r.ev.size}</td></tr>`).join("")}
        </tbody></table>
        <p class="sub" style="margin-top:12px">${plur(ts.length, "turnaj", "turnaje", "turnajů")} · ${nPlayers(rows.length)}</p>`
        : `<div class="empty">V tomhle výběru se nic nehrálo.</div>`}`;
      bindFilters(f, "f-players", render);
      bindRowLinks();
    };
    render();
  }

  function viewTournaments() {
    const f = { ...defaultFilters(), ...store.get("f-tours", {}) };
    const render = () => {
      const ts = filterTournaments(f);
      let lastMonth = "";
      const liveT = D.live.filter(t => t.status === "running"), regT = D.live.filter(t => t.status === "registration");
      const liveCard = t => `<a class="card ${t.status}" href="#/turnaj/${t.id}">
          <div class="row"><div class="t">${esc(shortName(t))}</div>${stTag(t)}</div>
          <div class="meta"><span>${dateCZ(t.date)}${t.starts_at && t.status === "registration" ? ` · ${hhmm(t.starts_at)}` : ""}</span><span>${esc(M.venue[t.venue_id]?.name)}</span>
            <span>${t.status === "running" ? esc(t.round_label || "Probíhá") : plur((M.regsByT[t.id] || []).length || t.player_count || 0, "přihlášený", "přihlášení", "přihlášených")}</span>${fmtTag(t.format)}</div></a>`;
      $view.innerHTML = `<h1>Turnaje</h1><p class="sub">Výsledky stažené z melee.gg</p>
        <div id="draftList"></div>
        ${liveT.length ? `<div class="month live-h">● Živě</div>${liveT.map(liveCard).join("")}` : ""}
        ${regT.length ? `<div class="month">Registrace</div>${regT.map(liveCard).join("")}` : ""}
        ${liveT.length || regT.length ? `<div class="month">Odehrané</div>` : ""}
        ${filtersHTML(f)}
        ${ts.map(t => {
          const m = monthCZ(t.date), head = m !== lastMonth ? `<div class="month">${esc(m)}</div>` : "";
          lastMonth = m;
          return head + `<a class="card" href="#/turnaj/${t.id}">
            <div class="row"><div class="t">${esc(shortName(t))}</div>${t._winner != null ? `<div class="win">🏆 ${esc(pname(t._winner))}</div>` : ""}</div>
            <div class="meta"><span>${dateCZ(t.date)}</span><span>${esc(M.venue[t.venue_id]?.name)}</span><span>${nPlayers(t.player_count)}</span>${fmtTag(t.format)}</div>
          </a>`;
        }).join("") || `<div class="empty">Žádné turnaje.</div>`}${window.CP77Draft?.fab() || ""}`;
      bindFilters(f, "f-tours", render);
      window.CP77Draft?.fillList();
    };
    render();
  }

  function shortName(t) {
    return t.name.replace(/\s*[-–|]\s*Wombat Games( Pardubice)?\s*$/i, "").replace(/\s*@Tolarie!?\s*$/i, "")
      .replace(/^Cyberpunk TCG\s*[-–]\s*/i, "").replace(/ - Cyberpunk TCG$/i, "").replace(/ clone$/i, "").trim();
  }

  const stTag = t => t.status === "running" ? `<span class="tag live">● Live</span>` : t.status === "registration" ? `<span class="tag reg">Registrace</span>` : `<span class="tag">Ended</span>`;
  const tvBtn = t => `<a class="tvbtn" href="#/tv/${t.id}" title="Otevřít TV režim">${TV_SVG}<span>TV</span></a>`;
  const TV_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2.5" y="5" width="19" height="13" rx="1.5"/><path d="M8 21h8M9 2.5 12 5l3-2.5"/></svg>';
  const thead = (t, sub) => `<a class="back" href="#/turnaje">◂ Turnaje</a>
      <div class="thead"><div><h1>${esc(shortName(t))}</h1><p class="sub">${sub}</p></div>${tvBtn(t)}</div>`;
  const melLink = t => `<a href="https://melee.gg/Tournament/View/${t.id}" target="_blank" rel="noopener" style="color:var(--c)">melee.gg ↗</a>`;

  function viewTournament(id) {
    const t = M.tour[id];
    if (!t) return notFound();
    if (t.status === "registration") return viewTourReg(t);
    if (t.status === "running") return viewTourLive(t);
    const ms = M.matchesByT[t.id] || [];
    const res = t._results;
    const official = !!M.standByT[t.id]?.length;
    const rounds = [...new Set(ms.map(m => m.round_name))];
    $view.innerHTML = `
      ${thead(t, `${dateCZ(t.date)} · ${esc(M.venue[t.venue_id]?.name)} · ${fmtTag(t.format)} · ${melLink(t)}`)}
      <h2>Pořadí</h2>
      <table class="tbl"><thead><tr><th>#</th><th>Hráč</th><th class="num">Body</th><th class="num">V-R-P</th><th class="num hide-sm">Hry</th></tr></thead><tbody>
      ${res.map((r, i) => `<tr class="link" data-href="#/hrac/${encodeURIComponent(M.player[r.pid].melee_username)}">
        <td class="rank">${i + 1}</td><td class="name">${esc(pname(r.pid))}${i === 0 ? ' <span class="trophy">🏆</span>' : ""}</td>
        <td class="num pts">${r.p ?? 0}</td><td class="num">${r.w ?? 0}-${r.d ?? 0}-${r.l ?? 0}</td><td class="num hide-sm">${r.gw ?? 0}-${r.gl ?? 0}</td></tr>`).join("")}
      </tbody></table>
      ${official ? "" : `<div class="note">Melee pro tenhle turnaj nezveřejnilo konečné pořadí, je dopočítané ze zápasů (body, pak rozdíl her).</div>`}
      ${rounds.map(r => `<h2>${esc(r)}</h2>${ms.filter(m => m.round_name === r).map(matchHTML).join("")}`).join("")}`;
    bindRowLinks();
  }

  const regNames = t => (M.regsByT[t.id] || []).slice().sort((a, b) => a.localeCompare(b, "cs", { sensitivity: "base" }));
  const regName = u => { const p = M.playerByName[u.toLowerCase()]; return p ? pname(p.id) : u; };

  const hhmm = iso => new Date(iso).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" });
  // „za 1 d 4 h 12 min“ / „za 12:34“ (pod hodinu i se sekundami)
  const untilTxt = iso => { const ms = new Date(iso) - Date.now(); if (ms <= 0) return ms > -5 * 60000 ? "každou chvíli" : "čeká na spuštění";
    const m = Math.floor(ms / 60000), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60), mm = m % 60;
    if (ms < 3600000) { const s2 = Math.floor(ms / 1000); return `za ${Math.floor(s2 / 60)}:${String(s2 % 60).padStart(2, "0")}`; }
    return `za ${d ? d + " d " : ""}${h ? h + " h " : ""}${mm} min`; };
  function startTicker(root) {
    const els = [...root.querySelectorAll("[data-start]")]; if (!els.length) return;
    const tk = () => { if (!els[0].isConnected) return clearInterval(iv); els.forEach(e => e.textContent = untilTxt(e.dataset.start)); };
    const iv = setInterval(tk, 1000); tk();
  }

  function viewTourReg(t) {
    const names = regNames(t);
    $view.innerHTML = `${thead(t, `${dateCZ(t.date)}${t.starts_at ? ` · start ${hhmm(t.starts_at)}` : ""} · ${esc(M.venue[t.venue_id]?.name)} · ${fmtTag(t.format)} · ${stTag(t)} · ${melLink(t)}`)}
      ${t.starts_at ? `<div class="tiles"><div class="tile"><b>${hhmm(t.starts_at)}</b><span>Start</span></div>
        <div class="tile"><b data-start="${esc(t.starts_at)}">–</b><span>Do začátku</span></div></div>` : ""}
      <div class="refresh"><a class="btn ghost regbtn" href="https://melee.gg/Tournament/View/${t.id}" target="_blank" rel="noopener">✚ Registrace v melee ↗</a></div>
      ${refreshBtn(t)}
      <h2>Přihlášení hráči <small>${names.length}</small></h2>
      ${names.length ? `<div class="regs">${names.map(u => { const p = M.playerByName[u.toLowerCase()];
        return p ? `<a href="#/hrac/${encodeURIComponent(p.melee_username)}">${esc(pname(p.id))}${verified(p.id)}</a>` : `<span>${esc(u)}</span>`; }).join("")}</div>`
        : `<div class="empty">Zatím nikdo není přihlášený. Seznam se stahuje z melee sám.</div>`}
      <div class="note">Přihlašuje se na ${melLink(t)}. Na turnaj si otevři <b>TV</b> vpravo nahoře: před začátkem ukáže přihlášené hráče a po spuštění se sama přepne na párování a čas kola.</div>`;
    startTicker($view);
  }

  function viewTourLive(t) {
    const ms = M.matchesByT[t.id] || [];
    const rounds = [...new Set(ms.map(m => m.round_name))];
    const cur = rounds[rounds.length - 1];
    $view.innerHTML = `${thead(t, `${dateCZ(t.date)} · ${esc(M.venue[t.venue_id]?.name)} · ${fmtTag(t.format)} · ${stTag(t)} · ${melLink(t)}`)}
      ${t.round_ends_at ? `<div class="tiles"><div class="tile"><b>${esc(t.round_label || cur || "–")}</b><span>Aktuální kolo</span></div>
        <div class="tile"><b data-cd="${esc(t.round_ends_at)}">–</b><span>Zbývá</span></div></div>` : ""}
      ${refreshBtn(t)}
      ${rounds.slice().reverse().map(r => `<h2>${esc(r)}</h2>${ms.filter(m => m.round_name === r).map(matchHTML).join("")}`).join("") || `<div class="empty">Párování ještě nejsou.</div>`}`;
    bindRowLinks();
    const el = $view.querySelector("[data-cd]");
    if (el) { const tick = () => { if (!el.isConnected) return clearInterval(timerInt); el.textContent = fmtLeft(new Date(el.dataset.cd) - Date.now()); };
      clearInterval(timerInt); timerInt = setInterval(tick, 1000); tick(); }
  }
  // ruční aktualizace z melee (kdokoli, u jednoho turnaje max. jednou za 2 minuty – hlídá databáze)
  const isOrg = () => ["organizer", "admin"].includes(me?.role);
  const kickBtn = t => isOrg() && ["registration", "running"].includes(t.status)
    ? `<button class="btn kick" type="button" data-kick="${t.id}">⚡ Proběhla změna – načíst hned</button>` : "";
  const refreshBtn = t => sb ? `<div class="refresh">${kickBtn(t)}<button class="btn ghost" type="button" data-refresh="${t.id}">↻ Aktualizovat ${t.status === "registration" ? "hráče" : "zápasy"} z melee</button>
      <small>${t.synced_at ? `Naposledy staženo ${new Date(t.synced_at).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })}` : "Zatím nestaženo"}</small></div>` : "";
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function manualRefresh(id, btn, onDone, rpc = "tour_refresh") {
    const label = btn.textContent;
    const cool = sec => {
      btn.disabled = true;
      const end = Date.now() + sec * 1000;
      const tk = () => { const left = Math.ceil((end - Date.now()) / 1000);
        if (!btn.isConnected) return; if (left <= 0) { btn.disabled = false; btn.textContent = label; return; }
        btn.textContent = `Znovu za ${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`; setTimeout(tk, 1000); };
      tk();
    };
    btn.disabled = true; btn.textContent = "Odesílám…";
    const { data, error } = await sb.rpc(rpc, { tid: id });
    if (error || data < 0) { btn.textContent = data === -2 ? "Jen pro organizátory" : "Teď to nejde"; setTimeout(() => { btn.disabled = false; btn.textContent = label; }, 4000); return; }
    if (data > 0) return cool(data);
    btn.textContent = "Stahuji z melee…";
    const before = M.tour[id]?.synced_at || null;
    for (let i = 0; i < 30; i++) {
      await sleep(4000);
      const { data: t } = await sb.from("tournaments").select("synced_at").eq("id", id).maybeSingle();
      if (t && t.synced_at && t.synced_at !== before) { await onDone(); return; }
    }
    btn.textContent = "Melee neodpovídá, zkus později"; cool(60);
  }
  document.addEventListener("click", e => {
    const b = e.target.closest("[data-refresh],[data-kick]"); if (!b || b.disabled || !sb) return;
    const kick = "kick" in b.dataset, id = +(kick ? b.dataset.kick : b.dataset.refresh);
    manualRefresh(id, b, () => liveUpdate(id), kick ? "tour_kick" : "tour_refresh");
  });

  // ---------------------------------------------------------------- realtime
  // server zvedne tournaments.live_rev jen při skutečné změně (hráči, párování, výsledky, stav);
  // tady se pak znovu načte jen ten jeden turnaj a překreslí, co je otevřené
  let rtOk = false;
  const seen = {}, rtTimers = {};
  async function liveUpdate(id) {
    if (!sb) return;
    const [t, m, r] = await Promise.all([
      sb.from("tournaments").select("*").eq("id", id).maybeSingle(),
      sb.from("matches").select("*").eq("tournament_id", id).limit(2000),
      sb.from("tournament_players").select("username").eq("tournament_id", id).limit(1000),
    ]);
    if (t.error || !t.data) return;
    const known = M.tour[id], missing = (m.data || []).some(x => (x.p1_id && !M.player[x.p1_id]) || (x.p2_id && !M.player[x.p2_id]));
    if (!known || t.data.status === "ended" || missing) await load();
    else {
      Object.assign(known, t.data);
      M.matchesByT[id] = (m.data || []).sort((a, b) => a.round_no - b.round_no || a.id - b.id);
      M.regsByT[id] = (r.data || []).map(x => x.username);
      D.liveMatches = D.liveMatches.filter(x => x.tournament_id !== id).concat(M.matchesByT[id]);
    }
    seen[id] = { rev: t.data.live_rev, status: t.data.status };
    job.poll();
    if (tv && tv.id === id) tvRefresh();
    const h = location.hash;
    if (!tv && (h === `#/turnaj/${id}` || h === "#/turnaje")) rerender();
  }
  // překreslí otevřenou stránku a nechá ji odscrollovanou, kde byla
  function rerender() { const y = $view.scrollTop, wy = scrollY; route(); $view.scrollTop = y; scrollTo(0, wy); }
  // návrat do apky (telefon mezitím spal a realtime nic nedostal) → čerstvá data a kontrola nové verze
  let hiddenAt = 0, freshing = false;
  async function freshen() {
    if (!sb || OFFLINE || freshing || Date.now() - loadedAt < 60000) return;
    freshing = true;
    try {
      await load();
      if (tv) tvRefresh();
      else if (["", "#/hraci", "#/turnaje"].includes(location.hash) || location.hash.startsWith("#/turnaj/")) { if (!document.querySelector(".cw-overlay")) rerender(); }
    } catch (e) { console.warn(e); }
    freshing = false;
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
    if (hiddenAt && Date.now() - hiddenAt > 60000) { freshen(); checkVersion(); }
  });
  // nová verze webu: velikost app.js + app.css se proti startu změnila (datum nestačí, mění ho i denní data)
  let verSig = null;
  async function checkVersion() {
    try {
      const sig = (await Promise.all(["js/app.js", "css/app.css", "js/cyberdice.js", "js/draft.js", "js/legends.js"].map(f => fetch(f, { method: "HEAD", cache: "no-store" }).then(r => r.ok ? r.headers.get("content-length") : null)))).join();
      if (sig.split(",").some(x => !x)) return;
      if (!verSig) { verSig = sig; return; }
      if (sig === verSig || document.querySelector(".verbar")) return;
      const b = document.createElement("button");
      b.type = "button"; b.className = "offbar verbar"; b.textContent = "Je tu nová verze CP77 – klepni pro načtení";
      b.onclick = () => { b.disabled = true; b.textContent = "Stahuji…"; updateApp(); };
      document.body.append(b);
    } catch (e) { /* offline */ }
  }
  function startRealtime() {
    if (!sb?.channel) return;
    sb.channel("cp77-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "tournaments" }, ev => {
        const n = ev.new || {}, id = n.id ?? ev.old?.id; if (!id) return;
        const s = seen[id] || (M.tour[id] ? { rev: M.tour[id].live_rev, status: M.tour[id].status } : null);
        if (ev.eventType === "UPDATE" && s && s.rev === n.live_rev && s.status === n.status) return; // jen razítko synced_at
        seen[id] = { rev: n.live_rev, status: n.status };
        clearTimeout(rtTimers[id]); rtTimers[id] = setTimeout(() => liveUpdate(id), 600);
      })
      .subscribe(st => { const was = rtOk; rtOk = st === "SUBSCRIBED"; if (rtOk && !was) freshen(); }); // po výpadku spojení dožene, co uteklo
  }

  const fmtLeft = ms => { const neg = ms < 0, s = Math.floor(Math.abs(ms) / 1000);
    return `${neg ? "+" : ""}${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };

  function matchHTML(m) {
    if (m.done === false) return `<div class="match pending"><div class="p r">${plink(m.p1_id)}</div>
      <div class="s">${m.table_no ? `<small>stůl ${m.table_no}</small>` : "vs"}</div><div class="p">${plink(m.p2_id)}</div></div>`;
    if (m.kind === "bye") return `<div class="match"><div class="bye">${plink(m.p1_id)} – volné kolo (bye, výhra)</div></div>`;
    if (m.kind === "forfeit") return `<div class="match"><div class="bye">${plink(m.p1_id)} – prohra kontumací</div></div>`;
    const w1 = m.p1_wins > m.p2_wins, w2 = m.p2_wins > m.p1_wins;
    return `<div class="match"><div class="p r ${w1 ? "w" : ""}">${plink(m.p1_id)}</div>
      <div class="s">${m.p1_wins} : ${m.p2_wins}${m.draws ? `<small style="color:var(--mute)"> (${m.draws})</small>` : ""}</div>
      <div class="p ${w2 ? "w" : ""}">${plink(m.p2_id)}</div></div>`;
  }

  // ---------------------------------------------------------------- hráč: data + sekce
  function playerData(pid) {
    const myTs = D.tournaments.filter(t => (M.matchesByT[t.id] || []).some(m => involves(m, pid)));
    const all = leaderboard(D.tournaments);
    const me = all.find(r => r.pid === pid) || { pts: 0, w: 0, d: 0, l: 0, gw: 0, gl: 0, ev: new Set(), wins: 0 };
    const rankAll = all.findIndex(r => r.pid === pid) + 1;
    const fmtStats = fmt => leaderboard(D.tournaments.filter(t => t.format === fmt)).find(r => r.pid === pid);
    const h2h = {};
    for (const t of myTs) for (const m of M.matchesByT[t.id]) if (involves(m, pid)) {
      const o = outcome(m, pid); if (o.opp == null) continue;
      const h = (h2h[o.opp] ||= { opp: o.opp, w: 0, d: 0, l: 0 }); h[o.r.toLowerCase()]++;
    }
    return { pid, myTs, all, me, rankAll, c: fmtStats("constructed"), l: fmtStats("limited"),
      h2hRows: Object.values(h2h).sort((a, b) => (b.w + b.d + b.l) - (a.w + a.d + a.l) || b.w - a.w) };
  }
  const statsHTML = d => `<div class="tiles">
      <div class="tile"><b>${d.me.pts}</b><span>Body</span></div>
      <div class="tile"><b>${d.rankAll || "–"}</b><span>Pořadí</span></div>
      <div class="tile"><b>${d.me.ev.size}</b><span>Turnaje</span></div>
      <div class="tile"><b>${d.me.wins}</b><span>Výhry turnajů</span></div>
      <div class="tile"><b>${d.me.w}-${d.me.d}-${d.me.l}</b><span>V-R-P</span></div>
      <div class="tile"><b>${winPct(d.me)}</b><span>Úspěšnost</span></div>
      <div class="tile"><b>${d.c ? d.c.pts : 0}</b><span>Constructed</span></div>
      <div class="tile"><b>${d.l ? d.l.pts : 0}</b><span>Limited</span></div>
    </div>${cmpHTML(d)}`;
  // porovnání se zvoleným hráčem (vykreslí se po výběru v selectu)
  const cmpHTML = d => {
    const played = new Set(D.matches.flatMap(m => [m.p1_id, m.p2_id]));
    const opts = D.players.filter(p => p.id !== d.pid && played.has(p.id))
      .sort((a, b) => pname(a.id).localeCompare(pname(b.id), "cs", { sensitivity: "base" }));
    return `<div class="cmp"><label for="cmp${d.pid}">Porovnat s hráčem</label>
      <select id="cmp${d.pid}" data-cmp="${d.pid}"><option value="">vyber hráče…</option>${opts.map(p => `<option value="${p.id}">${esc(pname(p.id))}</option>`).join("")}</select>
      <div class="cmp-out"></div></div>`;
  };
  function cmpTable(a, b) {
    const A = playerData(a), B = playerData(b);
    const h = A.h2hRows.find(r => r.opp === b) || { w: 0, d: 0, l: 0 };
    const pct = x => { const n = x.me.w + x.me.d + x.me.l; return n ? Math.round(x.me.w / n * 100) : 0; };
    const rows = [
      ["Body", A.me.pts, B.me.pts], ["Pořadí", A.rankAll || "–", B.rankAll || "–", true], ["Turnaje", A.me.ev.size, B.me.ev.size],
      ["Výhry turnajů", A.me.wins, B.me.wins], ["Úspěšnost", pct(A) + " %", pct(B) + " %", false, pct(A), pct(B)],
      ["V-R-P", `${A.me.w}-${A.me.d}-${A.me.l}`, `${B.me.w}-${B.me.d}-${B.me.l}`, null],
      ["Constructed", A.c?.pts || 0, B.c?.pts || 0], ["Limited", A.l?.pts || 0, B.l?.pts || 0],
      ["Vzájemně", h.w, h.l],
    ];
    const cls = (x, y, low) => typeof x !== "number" || typeof y !== "number" || x === y ? "" : (low ? x < y : x > y) ? "win" : "";
    return `<table class="tbl cmp-t"><thead><tr><th>${esc(pname(a))}</th><th></th><th class="num">${esc(pname(b))}</th></tr></thead><tbody>
      ${rows.map(([k, x, y, low, nx, ny]) => { const X = nx ?? x, Y = ny ?? y;
        return `<tr><td class="${low === null ? "" : cls(X, Y, low)}">${x}</td><td class="k">${k}</td><td class="num ${low === null ? "" : cls(Y, X, low)}">${y}</td></tr>`; }).join("")}
      </tbody></table>${h.w + h.d + h.l ? `<small class="cmp-n">Vzájemné zápasy: ${h.w} výher, ${h.d} remíz, ${h.l} proher</small>` : `<small class="cmp-n">Spolu zatím nehráli.</small>`}`;
  }
  document.addEventListener("change", e => {
    const s = e.target.closest("select[data-cmp]"); if (!s) return;
    const out = s.parentElement.querySelector(".cmp-out");
    out.innerHTML = s.value ? cmpTable(+s.dataset.cmp, +s.value) : "";
  });
  const h2hHTML = d => d.h2hRows.length ? `<table class="tbl"><thead><tr><th>Soupeř</th><th class="num">V</th><th class="num">R</th><th class="num">P</th></tr></thead><tbody>
      ${d.h2hRows.map(h => `<tr class="link" data-href="#/hrac/${encodeURIComponent(M.player[h.opp].melee_username)}">
        <td class="name">${esc(pname(h.opp))}${verified(h.opp)}</td>
        <td class="num" style="color:var(--y)">${h.w}</td><td class="num">${h.d}</td><td class="num" style="color:var(--red)">${h.l}</td></tr>`).join("")}
    </tbody></table>` : `<div class="empty">Zatím žádné zápasy.</div>`;
  const historyHTML = d => d.myTs.length ? d.myTs.map(t => {
      const pos = t._results.findIndex(r => r.pid === d.pid) + 1, rr = t._results.find(r => r.pid === d.pid) || {};
      return `<a class="card" href="#/turnaj/${t.id}"><div class="row"><div class="t">${esc(shortName(t))}</div>
        <div class="win">${pos === 1 ? "🏆 " : ""}${pos}. místo</div></div>
        <div class="meta"><span>${dateCZ(t.date)}</span><span>${esc(M.venue[t.venue_id]?.name)}</span>${fmtTag(t.format)}<span>${rr.w ?? 0}-${rr.d ?? 0}-${rr.l ?? 0}</span></div></a>`;
    }).join("") : `<div class="empty">Zatím žádné turnaje.</div>`;
  const VERIFIED_SVG = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 20 5v6c0 5-3.4 9.3-8 11-4.6-1.7-8-6-8-11V5l8-3Z"/><path class="tick" d="m8.2 12.2 2.6 2.6 5-5.2"/></svg>';
  const verifiedEmblem = on => `<span class="vemb${on ? " on" : ""}" title="${on ? "Ověřený profil" : "Neověřený profil"}" role="img" aria-label="${on ? "Ověřený profil" : "Neověřený profil"}">${VERIFIED_SVG}</span>`;
  const grp = (title, body, open = false) => `<details class="grp"${open ? " open" : ""}><summary>${title}</summary><div class="grp-body">${body}</div></details>`;

  function playerHead(p, d, back) {
    const nick = p.user_id && M.nickByUser[p.user_id];
    return `${back || ""}<div class="phead"><div><h1>${esc(pname(p.id))}</h1>
        <p class="sub">${d.rankAll ? `#${d.rankAll} v celkovém žebříčku` : "Zatím bez bodů"} · melee: ${esc(p.melee_username)}${nick && nick !== p.melee_username ? ` · na CP77 jako ${esc(nick)}` : ""}</p></div>
        ${verifiedEmblem(!!p.user_id)}</div>`;
  }

  function viewPlayer(name) {
    const p = M.playerByName[String(name).toLowerCase()];
    if (!p) return notFound();
    const d = playerData(p.id);
    $view.innerHTML = playerHead(p, d, `<a class="back" href="#/hraci">◂ Žebříček</a>`) +
      grp("Statistika", statsHTML(d)) +
      (p.user_id ? grp("Achievements", badgesHTML(badgeStats(p.id, d.myTs))) : "") +
      grp("Head-to-head", h2hHTML(d)) +
      grp(`Turnaje <small>${d.myTs.length}</small>`, historyHTML(d));
    bindRowLinks();
  }
  const winPct = r => { const n = r.w + r.d + r.l; return n ? Math.round((r.w / n) * 100) + " %" : "–"; };

  // ---------------------------------------------------------------- odznaky (5 úrovní)
  const RARITY = [
    { name: "Nezískáno", c: "#3a4a50" },
    { name: "Common", c: "#9aa3a6" },
    { name: "Uncommon", c: "#30a46c" },
    { name: "Rare", c: "#3b82f6" },
    { name: "Epic", c: "#a855f7" },
    { name: "Legendary", c: "#f59e0b" },
  ];
  const ICON = {
    regular: "M7 2v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2V2h-2v2H9V2H7Zm-2 8h14v10H5V10Zm2 2v2h2v-2H7Zm4 0v2h2v-2h-2Zm4 0v2h2v-2h-2Z",
    champion: "M6 2h12v3h3v3a5 5 0 0 1-5 5h-.3A6 6 0 0 1 13 15.9V19h4v3H7v-3h4v-3.1A6 6 0 0 1 8.3 13H8a5 5 0 0 1-5-5V5h3V2Zm0 5H5v1a3 3 0 0 0 1 2.2V7Zm12 0v3.2A3 3 0 0 0 19 8V7h-1Z",
    merc: "M11 2h2v3.1A7 7 0 0 1 18.9 11H22v2h-3.1A7 7 0 0 1 13 18.9V22h-2v-3.1A7 7 0 0 1 5.1 13H2v-2h3.1A7 7 0 0 1 11 5.1V2Zm1 5a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0 3a2 2 0 1 1 0 4 2 2 0 0 1 0-4Z",
    flawless: "M12 2 22 9l-10 13L2 9l10-7Zm0 3.2L6 9.4h12L12 5.2Zm-5.2 6.2L11 17v-5.6H6.8Zm6.2 0V17l4.2-5.6H13Z",
    topcut: "M12 3 21 12h-5v3H8v-3H3l9-9Zm-4 14h8v2H8v-2Zm0 3h8v2H8v-2Z",
    revenge: "M13 2 4 14h6l-1 8 9-12h-6l1-8Z",
    giant: "M19 2h3v3l-9.5 9.5 1.5 1.5-1.5 1.5-1.5-1.5L8 18.5l1 1L7.5 21 3 16.5 4.5 15l1 1L8 13.5 6.5 12 8 10.5l1.5 1.5L19 2Z",
    streak: "M12 2c1 4 6 6 6 12a6 6 0 0 1-12 0c0-3 2-5 3-6 0 2 1 3 2 3-1-3 0-6 1-9Zm0 11c-1 1-2 2-2 3.5a2 2 0 0 0 4 0c0-1.5-1-2.5-2-3.5Z",
    iron: "M12 2 20 5v6c0 5-3.4 9.3-8 11-4.6-1.7-8-6-8-11V5l8-3Zm0 2.2L6 6.4V11c0 3.9 2.5 7.2 6 8.7 3.5-1.5 6-4.8 6-8.7V6.4l-6-2.2Z",
    netrunner: "M12 2a3 3 0 0 1 1 5.8V10h5a2 2 0 0 1 2 2v2.2a3 3 0 1 1-2 0V12h-5v2.2a3 3 0 1 1-2 0V12H6v2.2a3 3 0 1 1-2 0V12a2 2 0 0 1 2-2h5V7.8A3 3 0 0 1 12 2Z",
    limited: "M4 4h11l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4Zm2 2v14h12V10h-5V6H6Zm2 7h8v2H8v-2Zm0 3h6v2H8v-2Z",
    tourist: "M12 2a7 7 0 0 1 7 7c0 5-7 13-7 13S5 14 5 9a7 7 0 0 1 7-7Zm0 4a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  };
  const BADGES = [
    { id: "regular", name: "Regular", desc: "Odehrané turnaje", unit: "turnajů", t: [1, 5, 10, 25, 50] },
    { id: "champion", name: "Champion", desc: "Výhry turnajů", unit: "výher turnaje", t: [1, 3, 5, 10, 20] },
    { id: "merc", name: "Mercenary", desc: "Vyhrané zápasy", unit: "vyhraných zápasů", t: [5, 15, 30, 60, 120] },
    { id: "flawless", name: "Flawless", desc: "Turnaj bez prohrané hry", unit: "turnajů bez prohrané hry", t: [1, 2, 3, 5, 10] },
    { id: "topcut", name: "Top Cut", desc: "Postupy do top cutu", unit: "postupů", t: [1, 2, 3, 5, 10] },
    { id: "revenge", name: "Revenge", desc: "Výhra nad tím, kdo tě dřív porazil", unit: "odvet", t: [1, 3, 5, 10, 20] },
    { id: "giant", name: "Giant Slayer", desc: "Výhra nad tím, kdo v tu chvíli vedl žebříček", unit: "výher nad lídrem", t: [1, 2, 3, 5, 10] },
    { id: "streak", name: "Streak", desc: "Nejdelší série vyhraných zápasů", unit: "výher v řadě", t: [3, 5, 7, 10, 15] },
    { id: "iron", name: "Iron Merc", desc: "Nejvíc zápasů na jednom turnaji", unit: "zápasů na turnaji", t: [3, 4, 5, 6, 7] },
    { id: "netrunner", name: "Netrunner", desc: "Různí soupeři", unit: "různých soupeřů", t: [3, 5, 10, 20, 40] },
    { id: "limited", name: "Limited", desc: "Odehrané limited eventy", unit: "limited eventů", t: [1, 2, 3, 5, 10] },
    { id: "tourist", name: "Tourist", desc: "Různé herny", unit: "heren", t: [1, 2, 3, 4, 5] },
  ];

  // kdo vedl celkový žebříček těsně před daným turnajem (první turnaj žádného lídra nemá)
  let leaderCache = { src: null, map: {} };
  function leaderBefore(t) {
    if (leaderCache.src !== D.tournaments) {
      const chrono = [...D.tournaments].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id), map = {};
      chrono.forEach((x, i) => { map[x.id] = i ? leaderboard(chrono.slice(0, i))[0]?.pid ?? null : null; });
      leaderCache = { src: D.tournaments, map };
    }
    return leaderCache.map[t.id] ?? null;
  }

  function badgeStats(pid, myTs) {
    const chrono = [...myTs].sort((a, b) => a.date.localeCompare(b.date) || a.id - b.id);
    const v = { regular: myTs.length, champion: myTs.filter(t => t._winner === pid).length, merc: 0, flawless: 0, topcut: 0,
      revenge: 0, giant: 0, streak: 0, iron: 0, netrunner: 0, limited: myTs.filter(t => t.format === "limited").length,
      tourist: new Set(myTs.map(t => t.venue_id)).size };
    const lostTo = new Set(), opps = new Set();
    let run = 0;
    for (const t of chrono) {
      const ms = (M.matchesByT[t.id] || []).filter(m => involves(m, pid)), leader = leaderBefore(t);
      const played = ms.map(m => [m, outcome(m, pid)]).filter(([, o]) => !o.bye && !o.forfeit);
      if (played.length >= 2 && played.every(([, o]) => o.r === "W" && o.gl === 0)) v.flawless++;
      if (ms.some(m => m.is_top_cut)) v.topcut++;
      v.iron = Math.max(v.iron, played.length);
      for (const [, o] of played) {
        opps.add(o.opp);
        if (o.r === "W") {
          v.merc++; run++; v.streak = Math.max(v.streak, run);
          if (lostTo.has(o.opp)) v.revenge++;
          if (o.opp === leader) v.giant++;
        } else {
          run = 0;
          if (o.r === "L") lostTo.add(o.opp);
        }
      }
    }
    v.netrunner = opps.size;
    return BADGES.map(b => {
      const val = v[b.id], lvl = b.t.filter(x => val >= x).length;
      return { ...b, val, lvl, next: b.t[lvl] ?? null };
    });
  }

  function badgeSVG(b, size = 96) {
    const off = "#1c2a30", cur = b.lvl ? RARITY[b.lvl].c : RARITY[0].c;
    const R = 50, gap = 9, pt = deg => { const r = deg * Math.PI / 180; return `${(60 + R * Math.cos(r)).toFixed(2)} ${(60 + R * Math.sin(r)).toFixed(2)}`; };
    const segs = [0, 1, 2, 3, 4].map(i => {
      const a0 = -90 + i * 72 + gap / 2, a1 = -90 + (i + 1) * 72 - gap / 2, on = i < b.lvl;
      return `<path d="M${pt(a0)} A${R} ${R} 0 0 1 ${pt(a1)}" fill="none" stroke="${on ? RARITY[i + 1].c : off}" stroke-width="11" stroke-linecap="butt"/>`;
    }).join("");
    return `<svg viewBox="0 0 120 120" width="${size}" height="${size}" aria-hidden="true">
      ${segs}
      <circle cx="60" cy="60" r="36" fill="${b.lvl ? cur : "#0a1114"}" stroke="${b.lvl ? cur : RARITY[0].c}" stroke-width="3"/>
      <g transform="translate(42 42) scale(1.5)" fill="${b.lvl ? "#050607" : RARITY[0].c}"><path d="${ICON[b.id]}"/></g></svg>`;
  }

  function badgesHTML(list) {
    return `<div class="odznaky">${list.map(b => `<div class="odznak${b.lvl ? "" : " off"}" title="${esc(b.desc)}">
      ${badgeSVG(b)}
      <b style="color:${b.lvl ? RARITY[b.lvl].c : "var(--mute)"}">${esc(b.name)}</b>
      <span class="lv">${b.lvl ? `${RARITY[b.lvl].name} · ${b.lvl}/5` : "Nezískáno"}</span>
      <small>${esc(b.desc)}: <b>${b.val}</b></small>
      <small class="nx">${b.next != null ? `Další úroveň: ${b.val}/${b.next} ${esc(b.unit)}` : "Maximální úroveň"}</small>
    </div>`).join("")}</div>`;
  }

  function viewMeta() {
    const byFmt = f => D.tournaments.filter(t => t.format === f).length;
    const byVenue = D.venues.map(v => [v.name, D.tournaments.filter(t => t.venue_id === v.id).length]);
    $view.innerHTML = `<a class="back" href="#/meta">◂ Datapuls</a><h1>Komunita</h1><p class="sub">CP77 v číslech</p>
      <div class="tiles">
        <div class="tile"><b>${D.tournaments.length}</b><span>Turnajů</span></div>
        <div class="tile"><b>${D.matches.filter(m => m.kind === "normal").length}</b><span>Zápasů</span></div>
        <div class="tile"><b>${D.players.length}</b><span>Hráčů</span></div>
        <div class="tile"><b>${byFmt("constructed")}</b><span>Constructed</span></div>
        <div class="tile"><b>${byFmt("limited")}</b><span>Limited</span></div>
        ${byVenue.map(([n, c]) => `<div class="tile"><b>${c}</b><span>${esc(n)}</span></div>`).join("")}
      </div>
      <h2>Připravujeme</h2>
      <div class="note">Decklisty k turnajům, nejhranější barvy a legendy, úspěšnost decků a card pool z limitedů (co se otevřelo a kdo si to vzal).</div>
      <p class="disclaimer">CP77 je neoficiální fanouškovský web české komunity. Není spojený s vydavatelem Cyberpunk TCG ani se společností CD PROJEKT; názvy a značky Cyberpunk patří jejich vlastníkům. Výsledky turnajů pocházejí z melee.gg.</p>`;
  }

  // ---------------------------------------------------------------- meta: choose wheel + Meta News
  // ---------------------------------------------------------------- choose wheel (převzato z BBXU)
  const WICON = {
    news: '<path class="i1" d="M4.5 5h11a1.5 1.5 0 0 1 1.5 1.5V19H6a1.5 1.5 0 0 1-1.5-1.5V5z"/><path class="i2" d="M17 9h2.5v8.5a1.5 1.5 0 0 1-3 0"/><path class="i1" d="M7.5 8.5h6M7.5 11.5h6M7.5 14.5h4"/>',
    chart: '<path class="i1" d="M4.5 20.5h15M7 20.5V12M12 20.5V7M17 20.5v-5"/><path class="i2" d="m14.5 6.5 1.8 1.8 3.4-3.6"/>',
  };
  Object.assign(WICON, {
    globe: '<circle class="i1" cx="12" cy="12" r="8.5"/><path class="i2" d="M3.5 12h17M12 3.5c2.5 2.4 3.6 5.2 3.6 8.5s-1.1 6.1-3.6 8.5c-2.5-2.4-3.6-5.2-3.6-8.5S9.5 5.9 12 3.5z"/>',
    tier: '<path class="i1" d="M4 5h4v4H4zM4 10.5h4v4H4zM4 16h4v4H4z"/><path class="i2" d="M10.5 7h9.5M10.5 12.5h7M10.5 18h4.5"/>',
    medal: '<circle class="i1" cx="12" cy="14" r="6"/><path class="i2" d="M8.5 3.5 10.5 9M15.5 3.5 13.5 9"/><path class="i2" d="m12 11.3.9 1.8 2 .3-1.4 1.4.3 2-1.8-1-1.8 1 .3-2-1.4-1.4 2-.3z"/>',
    clock: '<circle class="i1" cx="12" cy="12" r="8.5"/><path class="i2" d="M12 7.5V12l3 2"/><path class="i1" d="M3.5 6.5 6 4M20.5 6.5 18 4"/>',
    gear: '<circle class="i2" cx="12" cy="12" r="2.8"/><path class="i1" d="M12 3.5v2.2M12 18.3v2.2M3.5 12h2.2M18.3 12h2.2M6 6l1.6 1.6M16.4 16.4 18 18M6 18l1.6-1.6M16.4 7.6 18 6"/><circle class="i1" cx="12" cy="12" r="6"/>',
  });
  Object.assign(WICON, {
    dice: '<path class="i1" d="M5 5h14v14H5z"/><circle class="i2" cx="9" cy="9" r="1.2"/><circle class="i2" cx="15" cy="15" r="1.2"/><circle class="i2" cx="15" cy="9" r="1.2"/><circle class="i2" cx="9" cy="15" r="1.2"/>',
    players: '<circle class="i1" cx="9" cy="8" r="3.2"/><path class="i1" d="M3 20c.4-3.6 2.8-5.5 6-5.5s5.6 1.9 6 5.5"/><path class="i2" d="M16 5.2a3 3 0 0 1 0 5.6M18 14.8c1.8.7 2.8 2.4 3 5.2"/>',
    flip: '<path class="i1" d="M5 9a7 7 0 0 1 12.5-3.5L19 7"/><path class="i2" d="M19 3v4h-4"/><path class="i1" d="M19 15a7 7 0 0 1-12.5 3.5L5 17"/><path class="i2" d="M5 21v-4h4"/>',
    play: '<circle class="i1" cx="12" cy="12" r="8.5"/><path class="i2" d="M10 8.5v7l5.5-3.5z"/>',
    restart: '<path class="i1" d="M5.5 12a6.5 6.5 0 1 0 2-4.7"/><path class="i2" d="M5 3.5v4.5h4.5"/>',
    exit: '<path class="i1" d="M14 4.5H6v15h8"/><path class="i2" d="M11 12h9M17 8.5l3.5 3.5-3.5 3.5"/>',
    undo: '<path class="i1" d="M8.5 7.5H15a5 5 0 0 1 0 10H8"/><path class="i2" d="M9.5 3.5 5.5 7.5l4 4"/>',
    cards: '<path class="i1" d="M3.5 7.5 9 6l2.8 11-5.5 1.5z"/><path class="i2" d="M12 4.5h6.5v13H12z"/><path class="i1" d="M15.2 9.2v4.6M13 11.5h4.4"/>',
  });
  const wIcon = (name, x, y, s) => WICON[name] ? `<svg class="nicon" x="${x}" y="${y}" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${WICON[name]}</svg>` : "";
  const WR0 = 56, WR1 = 154, WC = 160, WGAP = 1.6;
  const wrad = d => (d - 90) * Math.PI / 180;
  const wpt = (r, d) => [WC + r * Math.cos(wrad(d)), WC + r * Math.sin(wrad(d))].map(v => v.toFixed(2));
  function wsector(a0, a1) {
    if (a1 - a0 >= 359.9) return `M${WC} ${WC - WR1}A${WR1} ${WR1} 0 1 1 ${WC - .01} ${WC - WR1}Z M${WC} ${WC - WR0}A${WR0} ${WR0} 0 1 0 ${WC + .01} ${WC - WR0}Z`;
    const big = a1 - a0 > 180 ? 1 : 0;
    const [x1, y1] = wpt(WR1, a0), [x2, y2] = wpt(WR1, a1), [x3, y3] = wpt(WR0, a1), [x4, y4] = wpt(WR0, a0);
    return `M${x1} ${y1}A${WR1} ${WR1} 0 ${big} 1 ${x2} ${y2}L${x3} ${y3}A${WR0} ${WR0} 0 ${big} 0 ${x4} ${y4}Z`;
  }
  const wclip = (s, n) => s.length > n ? s.slice(0, n - 1) + "…" : s;

  function openWheel(tree, { title = "", hint = "Kam chceš jít?", onClose } = {}) {
    if (document.querySelector(".cw-overlay:not(.closing)")) return;
    const stack = [tree];
    const ov = document.createElement("div");
    ov.className = "cw-overlay";
    ov.setAttribute("role", "dialog"); ov.setAttribute("aria-modal", "true"); ov.setAttribute("aria-label", title || tree.label);
    const startHash = location.hash;
    const close = (picked) => {
      removeEventListener("keydown", key);
      if (ov.dataset.closing) return;
      ov.dataset.closing = "1"; ov.classList.add("closing");
      const eat = e => { e.stopPropagation(); e.preventDefault(); };
      for (const t of ["click", "pointerdown", "pointerup", "touchstart", "touchend", "mousedown", "mouseup"]) ov.addEventListener(t, eat, true);
      setTimeout(() => ov.remove(), 450);
      if (!picked && onClose && location.hash === startHash) onClose();
    };
    const key = e => {
      if (e.key === "Escape") { e.preventDefault(); stack.length > 1 ? back() : close(); }
      if ((e.key === "Enter" || e.key === " ") && e.target.matches?.(".cw-sec")) { e.preventDefault(); pick(+e.target.dataset.i); }
    };
    const back = () => { stack.pop(); draw(-1); };
    const pick = i => {
      const n = stack[stack.length - 1].children[i]; if (!n) return;
      if (n.children) { stack.push({ ...n, color: n.color || stack[stack.length - 1].color }); return draw(1); }
      close(true);
      if (n.run) n.run(); else if (n.go) location.hash = n.go;
    };
    const draw = (dir = 0) => {
      const node = stack[stack.length - 1], items = node.children, step = 360 / items.length;
      const crumbs = stack.slice(1).map(s => s.label).join(" › ");
      const secs = items.map((n, i) => {
        const g = items.length > 1 ? WGAP / 2 : 0, a0 = (i - .5) * step + g, a1 = (i + .5) * step - g;
        const rm = (WR0 + WR1) / 2 + 4, [lx, ly] = items.length === 1 ? [WC, WC - rm] : wpt(rm, i * step);
        const name = n.short || n.label, small = items.length > 4 || name.length > 10;
        return `<g class="cw-sec${n.children ? " has-sub" : ""}${n.bg ? " has-bg" : ""}" data-i="${i}" tabindex="0" role="button" aria-label="${esc(n.label)}${n.children ? " – další volby" : ""}" style="--c:${n.color || node.color || "#00E5FF"}">
          <title>${esc(n.label)}</title>
          <path d="${wsector(a0, a1)}" fill-rule="evenodd"/>
          ${n.bg ? `<clipPath id="cwbg${i}"><path d="${wsector(a0, a1)}" fill-rule="evenodd"/></clipPath>
            <image class="cw-bg" href="${n.bg}" x="${(+lx - 140).toFixed(1)}" y="${(+ly - 120).toFixed(1)}" width="280" height="240" preserveAspectRatio="xMidYMid slice" clip-path="url(#cwbg${i})"/>` : ""}
          ${wIcon(n.icon, (+lx - 13).toFixed(1), (+ly - 26).toFixed(1), 26)}
          <text x="${lx}" y="${(+ly + 16).toFixed(1)}" class="${small ? "sm" : ""}">${esc(wclip(name, small ? 14 : 12))}</text>
          ${n.children ? `<text x="${lx}" y="${(+ly + 30).toFixed(1)}" class="more">•••</text>` : ""}
          ${n.badge ? `<g class="cw-badge" aria-hidden="true"><circle cx="${(+lx + 16).toFixed(1)}" cy="${(+ly - 26).toFixed(1)}" r="10"/><text x="${(+lx + 16).toFixed(1)}" y="${(+ly - 22).toFixed(1)}">${n.badge > 9 ? "9+" : n.badge}</text></g>` : ""}</g>`;
      }).join("");
      ov.innerHTML = `<div class="cw-box">
        <p class="cw-title">${esc(stack.length > 1 ? crumbs : title)}</p>
        <svg class="cw-wheel ${dir > 0 ? "in" : dir < 0 ? "out" : "open"}" viewBox="0 0 320 320" style="--c:${node.color || "#00E5FF"}">
          ${secs}
          <g class="cw-center" tabindex="0" role="button" aria-label="${stack.length > 1 ? "Zpět" : "Zavřít"}">
            <circle cx="${WC}" cy="${WC}" r="${WR0 - 8}"/>
            <text x="${WC}" y="${WC + 9}">${stack.length > 1 ? "←" : "✕"}</text>
          </g></svg>
        <p class="cw-hint">${stack.length > 1 ? "Střed = zpět" : esc(hint)}</p></div>`;
      const c = ov.querySelector(".cw-center");
      c.onclick = () => stack.length > 1 ? back() : close();
      c.onkeydown = e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); e.stopPropagation(); stack.length > 1 ? back() : close(); } };
      ov.querySelectorAll(".cw-sec").forEach(g => { g.onclick = () => pick(+g.dataset.i); });
      ov.querySelector(".cw-sec")?.focus({ preventScroll: true });
    };
    ov.addEventListener("click", e => { if (e.target === ov || e.target.classList.contains("cw-box")) close(); });
    addEventListener("keydown", key);
    document.body.append(ov);
    draw();
  }

  const META_TREE = () => ({ label: "Datapuls", children: [
    { label: "Meta News", short: "Meta News", icon: "news", color: "#00E5FF", children: [
      { label: "News", icon: "news", go: "#/meta/news" },
      { label: "Tier list", icon: "tier", go: "#/meta/tier" },
      { label: "Other tournaments", short: "Tournaments", icon: "globe", go: "#/meta/turnaje" },
    ] },
    { label: "Komunita", icon: "chart", color: "#FCE80A", go: "#/meta/komunita" },
    { label: "Spoilery – nová edice", short: "Spoilery", icon: "cards", color: "#FF2E57", go: "#/meta/spoilery" },
  ] });
  const PROFILE_ITEMS = () => [
    { id: "job", label: "Můj zápas", icon: "dice", color: "#FF2E57", go: "#/zapas" },
    { id: "ach", label: "Achievements", icon: "medal", color: "#FCE80A", go: "#/profil/odznaky" },
    { id: "stat", label: "Statistika", icon: "chart", color: "#00E5FF", go: "#/profil/statistika" },
    { id: "hist", label: "Historie", icon: "clock", color: "#a855f7", go: "#/profil/historie" },
    { id: "set", label: "Nastavení", icon: "gear", color: "#FF2E57", go: "#/nastaveni" },
  ];
  async function openProfileWheel() {
    const items = PROFILE_ITEMS();
    if (me?.role === "admin") { const n = await pendingCount(); const st = items.find(i => i.id === "set"); if (n && st) st.badge = n; }
    openWheel({ label: "Profil", children: items }, { title: me?.nick || "Profil", hint: "Kam chceš jít?" });
  }
  const TOOLS_TREE = () => ({ label: "Tools", children: [
    { label: "CyberDice", icon: "dice", color: "#FCE80A", go: "#/tools/cyberdice" },
    { label: "Časomíra kola", short: "Časomíra", icon: "clock", color: "#00E5FF", go: "#/tools/casomira" },
    { label: "Randocall – náhodný reveal legendy", short: "Randocall", icon: "cards", color: "#FCE80A", go: "#/tools/legendy", bg: "assets/randocall-wide.jpg" },
    // hra proti botovi (složka hra/) se zatím testuje, vidí ji jen admin
    ...(me?.role === "admin" ? [{ label: "Hra proti botovi", short: "Hra", icon: "cards", color: "#FF2E57", run: () => { location.href = "hra/"; } }] : []),
  ] });
  const openToolsWheel = onClose => openWheel(TOOLS_TREE(), { title: "Tools", hint: "Co potřebuješ?", onClose });
  let diceFrom = "#/tools/casomira";
  function viewDice() {
    if (window.CyberDice?.isOpen()) return;
    window.CyberDice?.open({ openWheel, store, onExit: () => { location.hash = diceFrom; } });
  }
  const openMetaWheel = onClose => openWheel(META_TREE(), { title: "Datapuls", hint: "Kam chceš jít?", onClose });
  // přímá adresa #/meta: kolečko nad žebříčkem, zavření bez volby = zpět na žebříček
  function viewMetaWheel() {
    viewPlayers();
    openMetaWheel(() => location.replace("#/hraci"));
  }

  let RADAR = null, RADAR_AT = 0;
  async function loadRadar() {
    // data se mění 1× denně; v otevřené apce je po 10 minutách načteme znovu
    if (RADAR && Date.now() - RADAR_AT < 10 * 60e3) return RADAR;
    try {
      const r = await fetch("data/meta-radar.json?t=" + Math.floor(Date.now() / 60e3), { cache: "no-store" });
      if (!r.ok) throw new Error("radar " + r.status);
      RADAR = await r.json(); RADAR_AT = Date.now();
    } catch (e) { if (!RADAR) throw e; }
    return RADAR;
  }
  // datum poslední skutečné změny tierů (changelog bez „Tiery beze změny“)
  const tierChanged = R => (R.changelog || []).find(c => !/^Tiery beze změny/.test(c.text || ""))?.date;
  const COLOR = { R: "Červená", Y: "Žlutá", B: "Modrá", G: "Zelená" };
  const EMOJI = { R: "🟥", Y: "🟨", B: "🟦", G: "🟩" };
  const dots = c => `<span class="cdots">${[...(c || "")].map(x => `<i class="cd ${x}" title="${COLOR[x] || x}"></i>`).join("")}</span>`;
  function decklistText(deck, l) {
    const sec = (name, arr) => arr?.length ? [`// ${name} (${arr.reduce((n, [c]) => n + c, 0)})`, ...arr.map(([c, n]) => `${c} ${n}`)] : [];
    return [
      `# ${[...(deck.colors || "")].map(x => EMOJI[x] || "").join("")} ${l.title || deck.name}`,
      `// Legends (${(l.legends || []).length})`, ...(l.legends || []).map(n => `1 ${n}`),
      ...sec("Units", l.units), ...sec("Gears", l.gear), ...sec("Programs", l.programs), ...sec("Sideboard", l.sideboard),
    ].join("\n");
  }

  async function viewMetaNews(part = "news") {
    const H = { tier: "Tier list", turnaje: "Other tournaments" }[part] || "Meta News";
    $view.innerHTML = `<a class="back" href="#/meta">◂ Datapuls</a><h1>${H}</h1><div class="loading">Načítám meta z Night City…</div>`;
    let R;
    try { R = await loadRadar(); }
    catch { $view.innerHTML = `<a class="back" href="#/meta">◂ Datapuls</a><h1>${H}</h1><div class="note">Meta data se připravují. Objeví se po nejbližší denní aktualizaci.</div>`; return; }
    const f = { color: "all", q: "", ...store.get("f-meta", {}) };
    const tierName = { S: "S", A: "A", B: "B", N: "—" };
    const render = () => {
      const decks = (R.decks || []).filter(d =>
        (f.color === "all" || (d.colors || "").includes(f.color)) &&
        (!f.q || (d.name + " " + (d.legends || []).join(" ")).toLowerCase().includes(f.q.toLowerCase())));
      const maxShare = Math.max(1, ...(R.decks || []).map(d => +d.share || 0));
      const deckHTML = (d, di) => {
        const delta = d.isNew ? `<span class="dl new">NOVÝ</span>` : (d.prevTier && d.prevTier !== d.tier)
          ? `<span class="dl ${"SABN".indexOf(d.tier) < "SABN".indexOf(d.prevTier) ? "up" : "down"}">${tierName[d.prevTier]} → ${tierName[d.tier]}</span>` : "";
        return `<div class="mdeck t${d.tier}${d.mine ? " mine" : ""}">
          <div class="row"><div class="t">${esc(d.name)}</div>${dots(d.colors)}</div>
          <div class="meta">${(d.legends || []).map(esc).join(" · ")}</div>
          <div class="mbadges">${delta}${(d.ratings || []).map(r => `<span class="mb">${esc(r.src)} <b>${esc(r.label)}${r.value ? " " + esc(r.value) : ""}</b></span>`).join("")}${d.mine ? `<span class="mb mine">tvůj deck</span>` : ""}</div>
          ${d.share != null || d.built != null ? `<div class="pop"><span>popularita</span><div class="bar"><i style="width:${Math.round(((+d.share || 0) / maxShare) * 100)}%"></i></div><span class="num">${d.share != null ? d.share + " %" : ""}${d.built != null ? ` · ${d.built} decků` : ""}</span></div>` : ""}
          ${d.note ? `<details class="mnote"><summary>Detail</summary><p>${esc(d.note)}</p></details>` : ""}
          ${(d.decklists || []).map((l, li) => `<details class="mlist"><summary>📋 ${esc(l.title || "Decklist")}${l.author ? ` · ${esc(l.author)}` : ""}</summary>
            ${l.note ? `<p class="sub">${esc(l.note)}</p>` : ""}
            <div class="mlist-act"><button class="btn small" data-copy="${di}:${li}">Kopírovat list</button>${l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">zdroj ↗</a>` : ""}<span class="copied" id="cp${di}_${li}"></span></div>
            <pre>${esc(decklistText(d, l))}</pre></details>`).join("")}
        </div>`;
      };
      const groups = ["S", "A", "B", "N"].map(t => [t, decks.map((d, i) => [d, R.decks.indexOf(d)]).filter(([d]) => (d.tier || "N") === t)]).filter(([, a]) => a.length);
      const tc = part === "tier" && tierChanged(R);
      const sub = `<p class="sub">Aktualizováno ${esc(R.updated ? dateCZ(R.updated) : "?")}${tc && tc !== R.updated ? ` · tiery naposledy změněny ${esc(dateCZ(tc))}` : ""} · data z veřejných meta webů</p>`;
      const sources = `<h2>Zdroje</h2>
        <details class="mnote"><summary>${(R.sources || []).length} zdrojů</summary>${(R.sources || []).map(s => `<div class="news"><a href="${esc(s.url)}" target="_blank" rel="noopener" style="color:var(--c)">${esc(s.name)} ↗</a> ${esc(s.what || "")}</div>`).join("")}</details>`;
      if (part === "turnaje") {
        $view.innerHTML = `<a class="back" href="#/meta">◂ Datapuls</a><h1>Other tournaments</h1>${sub}
        ${R.tourNote ? `<details class="mnote"><summary>O turnajích</summary><p>${esc(R.tourNote)}</p></details>` : ""}
        ${(R.tournaments || []).map(t => `<div class="card"><div class="row"><div class="t">${esc(t.name)}</div><span class="tag ${t.status === "done" ? "c" : t.status === "pending" ? "v" : "l"}">${{ done: "výsledky", pending: "čeká", upcoming: "brzy" }[t.status] || esc(t.status)}</span></div>
          <div class="meta"><span>${esc(dateCZ(t.date))}</span>${t.where ? `<span>${esc(t.where)}</span>` : ""}${t.players ? `<span>${esc(t.players)} hráčů</span>` : ""}${t.url ? `<a href="${esc(t.url)}" target="_blank" rel="noopener" style="color:var(--c)">zdroj ↗</a>` : ""}</div>
          ${(t.results || []).length ? `<table class="tbl mres"><tbody>${t.results.map(r => `<tr><td class="rank">${esc(r.place)}.</td><td class="name">${esc(r.player)}</td><td>${esc(r.deck)}</td></tr>`).join("")}</tbody></table>` : ""}</div>`).join("") || `<div class="empty">Zatím žádné turnaje.</div>`}
        ${sources}`;
        return;
      }
      if (part === "news") {
        const all = R.changelog || [];
        $view.innerHTML = `<a class="back" href="#/meta">◂ Datapuls</a><h1>Meta News</h1>${sub}
          ${all.length ? all.map((c, i) => `<div class="news${i ? "" : " first"}"><span class="when">${esc(dateCZ(c.date))}</span>${esc(c.text)}</div>`).join("") : `<div class="empty">Zatím žádné novinky.</div>`}
          <p style="margin-top:16px;display:flex;gap:8px;flex-wrap:wrap"><a class="btn ghost" href="#/meta/tier">Tier list ▸</a><a class="btn ghost" href="#/meta/turnaje">Other tournaments ▸</a></p>
          ${sources}`;
        return;
      }
      $view.innerHTML = `<a class="back" href="#/meta">◂ Datapuls</a>
        <h1>Tier list</h1>${sub}
        ${R.tierNote ? `<details class="mnote"><summary>Jak tier vzniká</summary><p>${esc(R.tierNote)}</p></details>` : ""}
        <div class="filters"><div class="seg" id="mColor">${[["all", "Vše"], ["Y", "Žlutá"], ["R", "Červená"], ["B", "Modrá"], ["G", "Zelená"]].map(([v, l]) =>
          `<button data-v="${v}" class="${f.color === v ? "on" : ""}">${v !== "all" ? `<i class="cd ${v}"></i> ` : ""}${l}</button>`).join("")}</div>
          <input class="msearch" id="mQ" type="search" placeholder="Hledat legendu nebo deck" value="${esc(f.q)}"></div>
        ${groups.length ? groups.map(([t, arr]) => `<div class="tierhead"><span class="tb t${t}">${tierName[t]}</span>${t === "N" ? "bez hodnocení, podle popularity" : `Tier ${t}`}</div>
          ${arr.map(([d, i]) => deckHTML(d, i)).join("")}`).join("") : `<div class="empty">Nic neodpovídá filtru.</div>`}
        ${sources}`;
      document.getElementById("mColor").onclick = e => { const b = e.target.closest("button"); if (!b) return; f.color = b.dataset.v; store.set("f-meta", f); render(); };
      const q = document.getElementById("mQ");
      q.oninput = () => { f.q = q.value; store.set("f-meta", f); clearTimeout(q._t); q._t = setTimeout(() => { const pos = q.selectionStart; render(); const n = document.getElementById("mQ"); n.focus(); n.setSelectionRange(pos, pos); }, 250); };
      $view.querySelectorAll("[data-copy]").forEach(b => b.onclick = async () => {
        const [di, li] = b.dataset.copy.split(":").map(Number), d = R.decks[di];
        const txt = decklistText(d, d.decklists[li]), out = document.getElementById(`cp${di}_${li}`);
        try { await navigator.clipboard.writeText(txt); out.textContent = "Zkopírováno ✓"; } catch { out.textContent = "Kopírování nejde, označ text ručně."; }
      });
    };
    render();
  }

  // ---------------------------------------------------------------- meta: Spoiler Watcher (nová edice)
  // data/spoilers.json plní denní naplánovaná úloha; „NEW“ = přidáno za posledních 7 dní od poslední kontroly
  let SPOIL = null, SPOIL_AT = 0;
  async function loadSpoilers() {
    // v otevřené apce po 10 minutách načteme znovu (stejně jako tier list)
    if (SPOIL && Date.now() - SPOIL_AT < 10 * 60e3) return SPOIL;
    try {
      const r = await fetch("data/spoilers.json?t=" + Math.floor(Date.now() / 60e3), { cache: "no-store" });
      if (!r.ok) throw new Error("spoilers " + r.status);
      SPOIL = await r.json(); SPOIL_AT = Date.now();
    } catch (e) { if (!SPOIL) throw e; }
    return SPOIL;
  }
  async function viewSpoilers() {
    const back = `<a class="back" href="#/meta">◂ Datapuls</a>`;
    $view.innerHTML = `${back}<h1>Spoilery</h1><div class="loading">Skenuju Night City kvůli novým kartám…</div>`;
    let S;
    try { S = await loadSpoilers(); }
    catch { $view.innerHTML = `${back}<h1>Spoilery</h1><div class="note">Spoilery se připravují. Objeví se po nejbližší denní kontrole.</div>`; return; }
    const f = { color: "all", type: "all", onlyNew: false, q: "", ...store.get("f-spoil", {}) };
    const day = 864e5, upd = new Date((S.updated || "") + "T12:00:00").getTime();
    const isNew = c => c.addedOn && upd - new Date(c.addedOn + "T12:00:00").getTime() < 7 * day;
    const TYPE = { Unit: "Unit", Gear: "Gear", Program: "Program", Legend: "Legenda" };
    const cards = (S.cards || []).slice().sort((a, b) => (isNew(b) - isNew(a)) || ((b.status === "full") - (a.status === "full")) || String(a.number || "999").localeCompare(String(b.number || "999")) || a.name.localeCompare(b.name));
    const daysTo = d => d ? Math.ceil((new Date(d + "T00:00:00") - Date.now()) / day) : null;
    const ago = d => { const n = Math.round((new Date(new Date().toDateString()) - new Date(d + "T00:00:00")) / day); return n <= 0 ? "dnes" : n === 1 ? "včera" : `před ${n} dny`; };
    const last = (S.changelog || [])[0];
    const set = S.set || {}, dPre = daysTo(set.prerelease), dRel = daysTo(set.release);
    const nNew = cards.filter(isNew).length, nFull = cards.filter(c => c.status === "full").length;
    const render = () => {
      const list = cards.filter(c =>
        (f.color === "all" || (f.color === "-" ? !c.color : c.color === f.color)) &&
        (f.type === "all" || (f.type === "art" ? c.status !== "full" : c.type === f.type)) &&
        (!f.onlyNew || isNew(c)) &&
        (!f.q || [c.name, c.text, ...(c.tags || [])].join(" ").toLowerCase().includes(f.q.toLowerCase())));
      const cardHTML = c => {
        const i = cards.indexOf(c), full = c.status === "full";
        const stats = [c.cost != null && `<span class="mb">€$ <b>${c.cost}</b></span>`, c.power != null && `<span class="mb">PWR <b>${c.power}</b></span>`,
          c.ram != null && `<span class="mb">RAM <b>${c.ram}</b></span>`, c.rarity && `<span class="mb">${esc(c.rarity)}</span>`].filter(Boolean).join("");
        return `<div class="spc${isNew(c) ? " new" : ""}${full ? "" : " art"}">
          <button class="spc-img" type="button" data-zoom="${i}" aria-label="Zvětšit ${esc(c.name)}" ${c.image ? "" : "disabled"}>${c.image ? `<img src="${esc(c.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}<span class="spc-ph">${full ? "bez obrázku" : "jen art"}</span></button>
          <div class="spc-body">
            <div class="row"><div class="t">${esc(c.name)}</div>${c.color ? dots(c.color) : ""}</div>
            <div class="meta">${[c.number && `${esc(set.code || "")} ${esc(c.number)}`, c.type && (TYPE[c.type] || esc(c.type)), (c.tags || []).map(esc).join(" · ")].filter(Boolean).join(" · ") || "Zatím jen artwork"}</div>
            <div class="mbadges">${isNew(c) ? `<span class="dl new">NEW</span>` : ""}${full ? "" : `<span class="mb">jen art</span>`}${stats}</div>
            ${c.text ? `<p class="spc-text">${esc(c.text)}</p>` : ""}
            ${c.note ? `<p class="sub">${esc(c.note)}</p>` : ""}
            <div class="spc-foot">${c.firstSeen ? `<span>odhaleno ${esc(dateCZ(c.firstSeen))}</span>` : `<span>přidáno ${esc(dateCZ(c.addedOn))}</span>`}${c.source?.url ? `<a href="${esc(c.source.url)}" target="_blank" rel="noopener">${esc(c.source.name || "zdroj")} ↗</a>` : ""}${c.artist ? `<span>art: ${esc(c.artist)}</span>` : ""}</div>
          </div></div>`;
      };
      $view.innerHTML = `${back}<h1>Spoilery: ${esc(set.name || "nová edice")}</h1>
        <div class="spc-upd">
          <div><span>Poslední kontrola</span><b>${S.updated ? `${esc(dateCZ(S.updated))} <i>${ago(S.updated)}</i>` : "?"}</b></div>
          ${last ? `<button type="button" id="spLast"><span>Poslední novinka</span><b>${esc(dateCZ(last.date))} <i>${ago(last.date)}</i></b><small>${esc(last.text)}</small><em>Celá historie ↓</em></button>` : ""}
          <p>Kontroluje se každý den kolem 21:15.</p></div>
        <p class="sub">${plur(cards.length, "karta", "karty", "karet")} (${nFull} s textem)${nNew ? ` · <b style="color:var(--c)">${nNew} nových</b>` : ""}</p>
        <div class="spc-dates">${set.prerelease ? `<div><span>Pre-release</span><b>${esc(dateCZ(set.prerelease))}</b>${dPre > 0 ? `<i>za ${dPre} dní</i>` : ""}</div>` : ""}${set.release ? `<div><span>Vydání</span><b>${esc(dateCZ(set.release))}</b>${dRel > 0 ? `<i>za ${dRel} dní</i>` : ""}</div>` : ""}</div>
        ${set.note ? `<details class="mnote"><summary>O setu</summary><p>${esc(set.note)}</p></details>` : ""}
        ${(S.mechanics || []).length ? `<details class="mnote"><summary>Nové mechaniky</summary>${S.mechanics.map(m => `<p><b style="color:var(--y)">${esc(m.name)}</b> – ${esc(m.text)}</p>`).join("")}</details>` : ""}
        <div class="filters">
          <div class="seg" id="spColor">${[["all", "Vše"], ["Y", "Žlutá"], ["R", "Červená"], ["B", "Modrá"], ["G", "Zelená"], ["-", "?"]].map(([v, l]) =>
            `<button data-v="${v}" class="${f.color === v ? "on" : ""}">${"YRBG".includes(v) && v.length === 1 ? `<i class="cd ${v}"></i> ` : ""}${l}</button>`).join("")}</div>
          <div class="seg" id="spType">${[["all", "Vše"], ["Unit", "Unit"], ["Gear", "Gear"], ["Program", "Program"], ["Legend", "Legenda"], ["art", "Jen art"]].map(([v, l]) =>
            `<button data-v="${v}" class="${f.type === v ? "on" : ""}">${l}</button>`).join("")}<button id="spNew" class="${f.onlyNew ? "on" : ""}">Jen NEW</button></div>
          <input class="msearch" id="spQ" type="search" placeholder="Hledat jméno, text nebo tag" value="${esc(f.q)}"></div>
        <div class="spc-grid">${list.map(cardHTML).join("") || `<div class="empty">Nic neodpovídá filtru.</div>`}</div>
        ${(S.changelog || []).length ? `<h2 id="spHist">Historie odhalení</h2>${S.changelog.slice(0, 15).map((c, i) => `<div class="news${i ? "" : " first"}"><span class="when">${esc(dateCZ(c.date))}</span>${esc(c.text)}</div>`).join("")}` : ""}
        <h2>Zdroje</h2>
        <details class="mnote"><summary>${(S.sources || []).length} zdrojů</summary>${(S.sources || []).map(s => `<div class="news"><a href="${esc(s.url)}" target="_blank" rel="noopener" style="color:var(--c)">${esc(s.name)} ↗</a></div>`).join("")}</details>
        <p class="disclaimer">Neoficiální přehled. Karty v předprodeji se mohou do vydání změnit. Obrázky a texty karet patří WeirdCo a CD PROJEKT.</p>`;
      const seg = (id, key) => document.getElementById(id).onclick = e => { const b = e.target.closest("button[data-v]"); if (!b) return; f[key] = b.dataset.v; store.set("f-spoil", f); render(); };
      seg("spColor", "color"); seg("spType", "type");
      const lb = document.getElementById("spLast");
      if (lb) lb.onclick = () => document.getElementById("spHist").scrollIntoView({ behavior: "smooth", block: "start" });
      document.getElementById("spNew").onclick = () => { f.onlyNew = !f.onlyNew; store.set("f-spoil", f); render(); };
      const q = document.getElementById("spQ");
      q.oninput = () => { f.q = q.value; store.set("f-spoil", f); clearTimeout(q._t); q._t = setTimeout(() => { const pos = q.selectionStart; render(); const n = document.getElementById("spQ"); n.focus(); n.setSelectionRange(pos, pos); }, 250); };
      $view.querySelectorAll("[data-zoom]").forEach(b => b.onclick = () => {
        const c = cards[+b.dataset.zoom]; if (!c?.image) return;
        const ov = document.createElement("div");
        ov.className = "spc-zoom"; ov.setAttribute("role", "dialog"); ov.setAttribute("aria-label", c.name);
        ov.innerHTML = `<img src="${esc(c.image)}" alt="${esc(c.name)}" referrerpolicy="no-referrer"><p>${esc(c.name)}</p>`;
        const shut = () => { ov.remove(); removeEventListener("keydown", k); };
        const k = e => { if (e.key === "Escape") shut(); };
        ov.onclick = shut; addEventListener("keydown", k); addEventListener("hashchange", shut, { once: true });
        document.body.append(ov);
      });
    };
    render();
  }

  // ---------------------------------------------------------------- tools: náhodný reveal legendy
  // 3 legendy: klepnutí = ready ↔ spent, 👁 = skrytá ↔ odhalená (nastavení stavu ze stolu).
  // Reveal: označíš slot, který chceš otočit → náhodně se vylosuje jedna ze skrytých;
  // když má jiný stav (ready/spent) než označený slot, nabídne prohození stavů → vylosovaná se odhalí.
  function viewLegends() {
    document.querySelector(".lg2")?.remove();
    if (store.get("legendsMode", 1) === 2) return legends2();
    $view.innerHTML = `<div class="lg-bgimg" aria-hidden="true"></div><div class="lg-page"><div class="lg-head">
        <span class="lg-lbtns"><button class="rb rb-rall" type="button" id="lgRall" aria-label="Ready all – odtapnout vše">${ringBtn("READY", "ALL", "rall")}</button>
        <button class="rb rb-solo" type="button" id="lgSolo" aria-label="Go Solo – označit odhalenou legendu">${ringBtn("GO", "SOLO", "solo")}</button>
        <button class="rb rb-kia" type="button" id="lgKia" aria-label="Flatlined – legenda K.I.A.">${ringBtn("FLAT", "LINED", "kia")}</button></span>
        <span class="lg-rgrp"><button class="lg-hreset" type="button" id="lgHReset" aria-label="Podrž 2 sekundy pro reset"><span class="hr-fill"></span><span class="hr-t">HOLD TO RESET</span></button>
        <span class="lg-hbtns"><button class="btn ghost lg-ctl" type="button" id="lgInfo" aria-label="Informace">${INFO_SVG}</button>
        <button class="btn ghost lg-ctl" type="button" id="lgCtl" aria-label="Ovládání">${TAP_SVG}</button>
        <button class="btn ghost lg-2p" type="button" id="lg2p" aria-label="2 hráči">👥<span class="lg-2pt"> 2 hráči</span></button></span></span></div>
      <h1 class="sr-only">Randocall</h1>
      <div class="lg" id="lg"></div></div>`;
    const ui = legendsUI(document.getElementById("lg"), "legends", document.body, { rerender: viewLegends });
    document.getElementById("lg2p").onclick = () => { store.set("legendsMode", 2); legends2(); };
    document.getElementById("lgCtl").onclick = () => ui.menu();
    document.getElementById("lgInfo").onclick = () => legendsInfo(document.body);
    document.getElementById("lgRall").onclick = () => ui.readyAll();
    document.getElementById("lgSolo").onclick = () => ui.mark("solo");
    holdToReset(document.getElementById("lgHReset"), $view.querySelector(".lg-page"), () => ui.reset());
    document.getElementById("lgKia").onclick = () => ui.mark("kia");
  }
  // „Hold to reset“: držením 2 s se obrazovka postupně rozglitchuje (4 stupně po půl vteřině) a pak se stůl resetuje
  function holdToReset(btn, page, onReset) {
    const D = 2000, quiet = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let t0 = 0, raf = 0, lvl = 0, ov = null;
    const fill = btn.querySelector(".hr-fill");
    const setLvl = n => {
      if (n === lvl) return;
      lvl = n;
      for (const k of [1, 2, 3, 4]) page.classList.toggle("g" + k, !quiet && n === k);
      page.classList.toggle("glx", !quiet && n > 0);
      if (n > 0 && !ov && !quiet) { ov = document.createElement("div"); ov.className = "glx-ov"; document.body.append(ov); }
      if (ov) ov.dataset.l = n;
      if (n > 0) { navigator.vibrate?.(15 * n); window.CP77Sfx?.play("tap"); }
    };
    const stop = () => {
      cancelAnimationFrame(raf); raf = 0; t0 = 0;
      fill.style.width = "0%"; btn.classList.remove("holding");
      setLvl(0); ov?.remove(); ov = null;
    };
    const frame = now => {
      const p = Math.min(1, (now - t0) / D);
      fill.style.width = (p * 100).toFixed(1) + "%";
      setLvl(Math.min(4, Math.floor(p * 4) + 1));
      if (p < 1) { raf = requestAnimationFrame(frame); return; }
      // vrchol glitche → reset → doznění
      raf = 0; navigator.vibrate?.([60, 40, 120]); window.CP77Sfx?.play("swap");
      onReset();
      page.classList.add("gboom");
      setTimeout(() => { page.classList.remove("gboom"); stop(); }, quiet ? 0 : 380);
    };
    btn.addEventListener("pointerdown", e => {
      if (e.button > 0 || raf) return;
      btn.setPointerCapture?.(e.pointerId);
      t0 = performance.now(); btn.classList.add("holding"); raf = requestAnimationFrame(frame);
    });
    for (const ev of ["pointerup", "pointercancel", "lostpointercapture"]) btn.addEventListener(ev, () => { if (raf) stop(); });
    btn.addEventListener("contextmenu", e => e.preventDefault());
    btn.addEventListener("click", e => e.preventDefault());
    addEventListener("hashchange", stop, { once: true });
  }
  const INFO_SVG = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path d="M12 2.5l8.2 4.75v9.5L12 21.5l-8.2-4.75v-9.5z" fill="none" stroke="currentColor" stroke-width="1.7"/>
    <path d="M12 10.5v6" stroke="currentColor" stroke-width="2.3" stroke-linecap="round"/><circle cx="12" cy="7.5" r="1.5" fill="currentColor"/></svg>`;
  // nápověda: pomocníček s popisem nástroje a tlačítek
  function legendsInfo(host) {
    const solo = host === document.body, pro = store.get("legendsPro", true);
    const ov = document.createElement("div");
    ov.className = "lg-info" + (solo ? "" : " in");
    ov.innerHTML = `<div class="lg-info-in">${BOT_SVG}<div class="lg-info-tx">
      <b class="lg-info-t">Randocall</b>
      <p>Náhodný reveal legendy. Nejdřív nastav legendy podle stolu.</p>
      <ul>
        <li><b>Klepnutí na kartu</b> – ready / spent (spent leží na boku).</li>
        <li><b>Tlačítko pod kartou</b> – skrytá / odhalená.</li>
        <li><b>Podrž kartu a přetáhni</b> na jinou – legendy si prohodí místa (ready/spent zůstává u slotu).</li>
        <li><b>Go Solo</b> (žluté) – klepni na odhalenou legendu a dostane razítko SOLO. Solo legendou se nedá platit. Znovu klepnutím se solo zruší.</li>
        <li><b>Flatlined</b> (červené) – legenda zešedne s razítkem K.I.A. a nejde s ní nic dělat (tapnout, platit, přesunout). Znovu klepnutím ji oživíš.</li>
        <li><b>HOLD TO RESET</b> – podrž 2 sekundy: obrazovka se rozglitchuje a začne nová hra (legendy skryté a ready, eddies pryč).</li>
        <li><b>Ready all</b> – odtapne všechny legendy${pro ? " i eddies" : ""}.</li>
        ${pro ? `<li><b>+ EURO / DOLLAR</b> – prodáš kartu za eddie. <b>Podržením</b> vrátíš posledního. Klepnutí na eddie = tap / odtap.</li>
        <li><b>RANDOM CALL</b> – nejdřív zaplatíš: klepneš na ready legendu nebo eddie a ta se tapne. Když zbývá jediný volný zdroj, zaplatím za tebe já. <b>Podržením</b> Random Callu otočíš legendu bez placení.
          Když jsou skryté legendy ready i spent, zeptám se, jakou chceš callnout. Pak se losuje: 3 skryté = kostka, 2 skryté = mince, 1 skrytá se odhalí rovnou. Když vylosovaná leží jinak, než jsi chtěl, přesunu ji do slotu s tím stavem.</li>`
        : `<li><b>🎲 Náhodný reveal</b> – když jsou skryté legendy ready i spent, zeptám se, jakou chceš callnout. Pak losuje kostka / mince a vylosovanou případně přesunu do slotu s požadovaným stavem.</li>`}
        <li><b>Legendy z draftu</b> – v Ovládání zadej čtyřmístný kód a místo čísel uvidíš svoje legendy. Při resetu se znovu zamíchají. Klepnutím na jméno pod kartou zjistíš, co umí.</li>
        <li><b>((•)) Ovládání</b> – Zpět, Reset, Ověřitelný hod, Záznamy hodů a přepnutí Pro / Simple.</li>
        <li><b>👥 2 hráči</b> – rozdělí obrazovku pro dva, horní půlka je otočená k soupeři.</li>
      </ul>
      <button class="btn" type="button" data-x>Rozumím</button></div></div>`;
    ov.onclick = e => { e.stopPropagation(); if (e.target === ov || e.target.closest("[data-x]")) ov.remove(); };
    host.append(ov);
  }
  // malý robo-pomocník do bubliny (vlastní návrh): anténa, hlava s vizorem, mávající ručka
  const BOT_SVG = `<svg class="bot" viewBox="0 0 64 72" aria-hidden="true">
    <g class="bot-b">
      <line x1="32" y1="4" x2="32" y2="14" stroke="#7d9aa1" stroke-width="2"/><circle class="bot-ant" cx="32" cy="5" r="3.2"/>
      <rect x="12" y="14" width="40" height="30" rx="9" fill="#0b1114" stroke="#FCE80A" stroke-width="2.2"/>
      <rect x="17" y="21" width="30" height="14" rx="6" fill="#06262c" stroke="#00E5FF" stroke-width="1.4"/>
      <g class="bot-eyes"><rect x="22" y="25" width="6" height="6" rx="2" fill="#00E5FF"/><rect x="36" y="25" width="6" height="6" rx="2" fill="#00E5FF"/></g>
      <path d="M8 26v8M56 26v8" stroke="#FCE80A" stroke-width="3" stroke-linecap="round"/>
      <path d="M20 46h24l-3 14H23z" fill="#0b1114" stroke="#FCE80A" stroke-width="2"/>
      <rect x="27" y="50" width="10" height="4" rx="1" fill="#FF2E57"/>
      <path d="M20 49l-8 6" stroke="#7d9aa1" stroke-width="3" stroke-linecap="round"/>
      <g class="bot-arm"><path d="M44 49l8-8" stroke="#7d9aa1" stroke-width="3" stroke-linecap="round"/><circle cx="53" cy="40" r="3" fill="#FCE80A"/></g>
    </g></svg>`;
  const TAP_SVG = `<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><circle cx="12" cy="12" r="2.6" fill="currentColor"/>
    <path d="M8 16a5.6 5.6 0 0 1 0-8M16 8a5.6 5.6 0 0 1 0 8M5 19a9.8 9.8 0 0 1 0-14M19 5a9.8 9.8 0 0 1 0 14" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>`;
  // hlavní tlačítko Random Call ve stylu holofonu (ikona v rámečku s počtem skrytých + vybraný řádek „RANDOM CALL“)
  const HOLO_SVG = `<svg viewBox="0 0 40 48" aria-hidden="true"><rect x="9" y="4" width="17" height="32" rx="3.5" fill="none" stroke="currentColor" stroke-width="2.4"/>
    <rect x="12.5" y="8.5" width="10" height="9" rx="1" fill="currentColor" opacity=".35"/>
    ${[[14, 22], [17.5, 22], [21, 22], [14, 26], [17.5, 26], [21, 26], [14, 30], [17.5, 30], [21, 30]].map(([x, y]) => `<rect x="${x - 1.2}" y="${y - 1.2}" width="2.4" height="2.4" fill="currentColor"/>`).join("")}
    <path d="M25 39a8 8 0 0 0 8-8M25 44a13 13 0 0 0 13-13" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/><circle cx="25" cy="34" r="2.6" fill="currentColor"/></svg>`;
  // prompt = { t, k }: otázka „Čím platíš?“ se ukáže přímo v tlačítku (bublina zakrývala eddies)
  function callBar(hidden, on, off, pro, prompt = null) {
    if (prompt) return `<button class="callbar on ask" type="button" data-act="lgGo" aria-label="${prompt.t}">
      <span class="cb-icon">${BOT_SVG}</span>
      <span class="cb-main"><span class="cb-top">HOLO · PLATBA</span><span class="cb-sel">${prompt.t}</span><span class="cb-keys">${prompt.k}</span></span></button>`;
    return `<button class="callbar${on ? " on" : ""}" type="button" data-act="lgGo" aria-label="Random Call${pro ? " – klepni, podržením bez placení" : ""}" ${off ? "disabled" : ""}>
      <span class="cb-icon">${HOLO_SVG}<b class="cb-n">${hidden}</b></span>
      <span class="cb-main">
        <span class="cb-top">HOLO · LEGENDS <i>${hidden ? `${hidden} SKRYT${hidden === 1 ? "Á" : "É"}` : "VŠE ODHALENO"}</i></span>
        <span class="cb-sel">${hidden ? "RANDOM CALL" : "NIKDO NEZBÝVÁ"}</span>
        <span class="cb-keys"><span><kbd>TAP</kbd> CALL</span>${pro ? `<span><kbd>HOLD</kbd> FREE CALL</span>` : ""}</span>
      </span></button>`;
  }
  // kulaté tlačítko s textem do kruhu (nahoře / dole) a znakem uprostřed
  let rbSeq = 0;
  function ringBtn(top, bottom, center) {
    const id = `rb${++rbSeq}`;
    const mid = center === "solo"
      ? `<circle class="rb-pip" cx="50" cy="42" r="6"/><path class="rb-ico" d="M38 63c0-8 5.5-12 12-12s12 4 12 12"/><path class="rb-ico" d="M60 36l4-4M40 36l-4-4"/>`
      : center === "kia"
      ? `<path class="rb-ico" d="M39 50c0-8 5-13 11-13s11 5 11 13c0 4-2 6-4 7v5H43v-5c-2-1-4-3-4-7z"/><circle class="rb-pip" cx="45.5" cy="49" r="2.6"/><circle class="rb-pip" cx="54.5" cy="49" r="2.6"/><path class="rb-ico" d="M47 62v-3M53 62v-3"/>`
      : center === "rall"
      ? `<path class="rb-ico" d="M38.5 47a12 12 0 0 1 21-5.5M61.5 53a12 12 0 0 1-21 5.5"/><path class="rb-ico" d="M60.5 35.5v6.5h-6.5M39.5 64.5v-6.5h6.5"/>`
      : center === "d6"
      ? `<rect class="rb-d6" x="38" y="38" width="24" height="24" rx="4"/>${[[44, 44], [56, 44], [50, 50], [44, 56], [56, 56]].map(([x, y]) => `<circle class="rb-pip" cx="${x}" cy="${y}" r="2.3"/>`).join("")}`
      : `<path class="rb-plus" d="M50 38v24M38 50h24"/>`;
    return `<svg class="rb-svg" viewBox="0 0 100 100" aria-hidden="true"><defs>
        <path id="${id}t" d="M17 50a33 33 0 0 1 66 0"/><path id="${id}b" d="M9 50a41 41 0 0 0 82 0"/></defs>
      <circle class="rb-o" cx="50" cy="50" r="47"/><circle class="rb-r" cx="50" cy="50" r="29"/>
      <text class="rb-t"><textPath href="#${id}t" startOffset="50%" text-anchor="middle">${top}</textPath></text>
      <text class="rb-t"><textPath href="#${id}b" startOffset="50%" text-anchor="middle">${bottom}</textPath></text>
      ${mid}</svg>`;
  }
  // režim pro 2 hráče: celá obrazovka, dvě poloviny (horní otočená k soupeři), ovládání dole
  function legends2() {
    document.documentElement.classList.add("lg2-open");
    const ov = document.createElement("div");
    ov.className = "lg2" + (store.get("legendsFlip", true) ? " flip" : "");
    ov.innerHTML = `<div class="lg2-half lg2-top"><div class="lg compact" id="lgA"></div></div>
      <div class="lg2-half"><div class="lg compact" id="lgB"></div></div>
      <div class="lg2-bar"><button class="btn ghost" type="button" id="lg1p">👤 1 hráč</button>
        <button class="btn ghost" type="button" id="lgRot">⟲ Otočit horní</button></div>`;
    document.body.append(ov);
    const top = ov.querySelector(".lg2-top"), bot = ov.querySelectorAll(".lg2-half")[1];
    const close = () => { ov.remove(); document.documentElement.classList.remove("lg2-open"); removeEventListener("hashchange", close); };
    const again = () => { close(); legends2(); };
    legendsUI(ov.querySelector("#lgA"), "legendsP2", top, { rerender: again });
    legendsUI(ov.querySelector("#lgB"), "legends", bot, { rerender: again });
    addEventListener("hashchange", close);
    ov.querySelector("#lg1p").onclick = () => { store.set("legendsMode", 1); close(); viewLegends(); };
    ov.querySelector("#lgRot").onclick = () => { ov.classList.toggle("flip"); store.set("legendsFlip", ov.classList.contains("flip")); };
  }
  // 3D hod mincí: líc a rub = čísla dvou skrytých legend; vrátí číslo, které padlo
  // 3D mince (three.js, sdílené s CyberDice); když WebGL nejde, použije se CSS mince níž
  let dice3dMod = null;
  const loadDice3d = () => (dice3dMod ||= import(new URL("js/vendor/dice3d.min.js", location.href).href).catch(e => { dice3dMod = null; throw e; }));
  async function flipCoin(host, sides, forced) {
    const a = new Uint32Array(1); crypto.getRandomValues(a);
    const up = forced ?? a[0] % 2, final = sides[up];
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches) {
      const ov = document.createElement("div");
      ov.className = "lg-dice lg-coinov gl";
      ov.innerHTML = `<p class="lg-dice-t">Hod mincí…</p>`;
      host.append(ov);
      try {
        const mod = await loadDice3d();
        window.CP77Sfx?.play("coin", { land: 2100 * .72 });
        const cleanup = await mod.throwCoin(ov, sides, up);
        ov.classList.add("done"); ov.querySelector(".lg-dice-t").innerHTML = `Padla <b>legenda ${final}</b>`;
        navigator.vibrate?.([20, 40, 30]);
        await sleep(1100);
        cleanup(); ov.remove();
        return final;
      } catch (e) { ov.remove(); }
    }
    return flipCoinCss(host, sides, up);
  }
  function flipCoinCss(host, sides, up) {
    return new Promise(resolve => {
      const a = new Uint32Array(1); crypto.getRandomValues(a);
      const final = sides[up];
      const ov = document.createElement("div");
      ov.className = "lg-dice lg-coinov";
      const face = (n, cls) => `<div class="cn-f ${cls}"><span class="cn-ring">LEGEND</span><b>${n}</b></div>`;
      // hrana mince = několik vrstev za sebou
      const edge = Array.from({ length: 9 }, (_, i) => `<div class="cn-e" style="transform:translateZ(${(i - 4) * 1.2}px)"></div>`).join("");
      ov.innerHTML = `<div class="cn-stage"><div class="cn-sh"></div><div class="cn-mv"><div class="cn-c">${edge}${face(sides[0], "f0")}${face(sides[1], "f1")}</div></div></div>
        <p class="lg-dice-t">Hod mincí…</p>`;
      host.append(ov);
      const mv = ov.querySelector(".cn-mv"), coin = ov.querySelector(".cn-c"), sh = ov.querySelector(".cn-sh");
      const dur = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 1700;
      const flips = 6 + (a[0] >> 1) % 3;                    // počet půlotáček nahoru a dolů
      const endX = 360 * flips + (up ? 180 : 0);             // f1 je otočená o 180°
      const tilt = ((a[0] >> 3) % 21) - 10;
      mv.animate([
        { transform: "translateY(40px) scale(.9)" },
        { transform: "translateY(-190px) scale(1.15)", offset: .42, easing: "cubic-bezier(.3,0,.7,1)" },
        { transform: "translateY(0) scale(1)", offset: .8, easing: "cubic-bezier(.5,0,.9,.6)" },
        { transform: "translateY(-14px) scale(1)", offset: .88, easing: "ease-out" },
        { transform: "translateY(0) scale(1)" },
      ], { duration: dur, fill: "forwards", easing: "ease-out" });
      coin.animate([
        { transform: `rotateZ(${tilt}deg) rotateX(0deg)` },
        { transform: `rotateZ(${tilt}deg) rotateX(${endX - 50}deg)`, offset: .8 },
        { transform: `rotateZ(${tilt}deg) rotateX(${endX + 14}deg)`, offset: .88 },
        { transform: `rotateZ(${tilt}deg) rotateX(${endX}deg)` },
      ], { duration: dur, fill: "forwards", easing: "cubic-bezier(.25,.6,.4,1)" });
      sh.animate([{ transform: "scale(1)", opacity: .7 }, { transform: "scale(.35)", opacity: .25, offset: .42 }, { transform: "scale(1)", opacity: .8, offset: .8 }, { transform: "scale(1)", opacity: .8 }],
        { duration: dur, fill: "forwards" });
      setTimeout(() => navigator.vibrate?.(25), dur * .8);
      window.CP77Sfx?.play("coin", { land: dur * .8 });
      let ended = false;
      const fin = () => {
        if (ended) return; ended = true;
        ov.getAnimations({ subtree: true }).forEach(x => x.finish());
        ov.classList.add("done"); ov.querySelector(".lg-dice-t").innerHTML = `Padla <b>legenda ${final}</b>`;
        navigator.vibrate?.([20, 40, 30]);
        setTimeout(() => { ov.remove(); resolve(final); }, 1100);
      };
      const timer = setTimeout(fin, dur);
      ov.onclick = () => { clearTimeout(timer); fin(); };
    });
  }

  // 3D hod šestistěnnou kostkou se štítky na stěnách; vrátí štítek stěny, která padla nahoru
  // forced = pozice v labels daná ověřitelným hodem (jinak náhodně)
  function throwD6(host, labels, forced) {
    return new Promise(resolve => {
      const ov = document.createElement("div");
      ov.className = "lg-dice";
      const rnd = n => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
      // zamíchat štítky na stěny, výsledek = náhodná stěna
      const lab = labels.slice();
      for (let i = lab.length - 1; i > 0; i--) { const j = rnd(i + 1); [lab[i], lab[j]] = [lab[j], lab[i]]; }
      const want = forced == null ? null : labels[forced];
      const pick = want == null ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 3, 4, 5].filter(i => lab[i] === want);
      const pos = ["f1", "f6", "f3", "f4", "f5", "f2"], fi = pick[rnd(pick.length)], final = lab[fi];
      ov.innerHTML = `<div class="cd3"><div class="cd3-sh"></div><div class="cd3-mv"><div class="cd3-c">
        ${pos.map((c, i) => `<div class="cd3-f num ${c}"><b>${lab[i]}</b></div>`).join("")}</div></div></div>
        <p class="lg-dice-t">Hod kostkou…</p>`;
      host.append(ov);
      const st = ov.querySelector(".cd3"), mv = st.querySelector(".cd3-mv"), cube = st.querySelector(".cd3-c"), sh = st.querySelector(".cd3-sh");
      // natočení, při kterém je daná stěna vepředu
      const END = { f1: [0, 0], f6: [0, 180], f3: [0, -90], f4: [0, 90], f5: [-90, 0], f2: [90, 0] };
      const [ex, ey] = END[pos[fi]], sx = rnd(2) ? -1 : 1;
      const rx = ex + 360 * (2 + rnd(2)) * (rnd(2) ? -1 : 1), ry = ey + 360 * (2 + rnd(2)) * sx, rz = rnd(31) - 15;
      const dur = matchMedia("(prefers-reduced-motion: reduce)").matches ? 1 : 1500, from = sx * -170;
      mv.animate([
        { transform: `translate(${from}px,-150px) rotate(${-sx * 40}deg)` },
        { transform: `translate(${from * .45}px,0) rotate(${-sx * 20}deg)`, offset: .3, easing: "ease-out" },
        { transform: `translate(${from * .25}px,-60px) rotate(${-sx * 10}deg)`, offset: .48, easing: "ease-in" },
        { transform: `translate(${from * .08}px,0) rotate(${rz / 2}deg)`, offset: .66, easing: "ease-out" },
        { transform: `translate(${from * .03}px,-18px) rotate(${rz}deg)`, offset: .78, easing: "ease-in" },
        { transform: `translate(0,0) rotate(${rz}deg)`, offset: .88 },
        { transform: `translate(0,0) rotate(${rz}deg)` },
      ], { duration: dur, fill: "forwards" });
      cube.animate([
        { transform: `rotateX(${rx + 140}deg) rotateY(${ry - 260 * sx}deg)` },
        { transform: `rotateX(${rx + 30}deg) rotateY(${ry - 60 * sx}deg)`, offset: .66 },
        { transform: `rotateX(${rx}deg) rotateY(${ry}deg)`, offset: .9, easing: "cubic-bezier(.2,.7,.3,1)" },
        { transform: `rotateX(${rx}deg) rotateY(${ry}deg)` },
      ], { duration: dur, easing: "cubic-bezier(.3,.1,.3,1)", fill: "forwards" });
      sh.animate([{ opacity: 0, transform: `translateX(${from}px) scale(.4)` }, { opacity: .7, transform: `translateX(${from * .45}px) scale(1)`, offset: .3 },
        { opacity: .45, transform: `translateX(${from * .25}px) scale(.7)`, offset: .48 }, { opacity: .8, transform: "translateX(0) scale(1)", offset: .88 }, { opacity: .8, transform: "none" }],
        { duration: dur, fill: "forwards" });
      [.3, .66, .88].forEach(o => setTimeout(() => navigator.vibrate?.(o < .5 ? 25 : 12), dur * o));
      window.CP77Sfx?.play("dice", { hits: [.3, .66, .88].map(o => o * dur) });
      let ended = false;
      const fin = () => {
        if (ended) return; ended = true;
        st.getAnimations({ subtree: true }).forEach(a => a.finish());
        st.classList.add("done"); ov.querySelector(".lg-dice-t").innerHTML = `Padla <b>legenda ${final}</b>`;
        navigator.vibrate?.([20, 40, 30]);
        setTimeout(() => { ov.remove(); resolve(final); }, 1100);
      };
      const timer = setTimeout(fin, dur);
      ov.onclick = () => { clearTimeout(timer); fin(); }; // ťuknutí přeskočí animaci
    });
  }

  // jedna sada tří legend; key = kam se ukládá stav, host = kam se vkládá dotaz na prohození
  function legendsUI(root, key, host, { rerender } = {}) {
    // sloty jsou pevné (stav ready/spent drží slot), legenda n se při prohození přestěhuje do jiného slotu
    const fresh = () => [0, 1, 2].map(i => ({ n: i + 1, spent: false, shown: false }));
    let L = store.get(key, null); if (!Array.isArray(L) || L.length !== 3) L = fresh();
    L.forEach((l, i) => { if (!l.n) l.n = i + 1; });
    // eddies (prodané karty) – jen v Pro režimu; ready/spent jako legendy
    let E = store.get(key + "Ed", []); if (!Array.isArray(E)) E = [];
    const pro = () => store.get("legendsPro", true);
    const solo = host === document.body;
    let want = null; // požadovaný stav vylosované legendy: false = ready, true = spent, null = je to jedno
    let undos = [], mode = "idle", picked = null, target = null, rolling = null, busy = false, paid = false, lpFired = false, autoPay = null, dragDone = false;
    // legendy z draftu: K = { ids: [3 čísla karet], name, draft }. Legenda s číslem n je ids[n-1]; pořadí se při každé nové hře
    // zamíchá, takže číslo na rubu neprozradí, kdo pod ním je.
    const LG = window.CP77Legends;
    const okDeck = k => LG && k && Array.isArray(k.ids) && k.ids.length === 3 && k.ids.every(id => LG.get(id)) ? k : null;
    let K = okDeck(store.get(key + "Deck", null));
    const who = l => K && l.shown ? LG.get(K.ids[l.n - 1]) : null; // jen odhalená – skrytou nikdy neukážeme
    const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
    const save = () => { store.set(key, L); store.set(key + "Ed", E); store.set(key + "Deck", K); };
    // statistika callů: kolikrát padla která legenda a čím se losovalo
    const statKey = key + "Stats";
    const stat = () => { const x = store.get(statKey, null); return x && x.n ? x : { n: {}, how: { dice: 0, coin: 0, one: 0 }, total: 0, since: Date.now() }; };
    const record = (n, how) => { const x = stat(); x.n[n] = (x.n[n] || 0) + 1; x.how[how] = (x.how[how] || 0) + 1; x.total++; store.set(statKey, x); };
    const rnd = n => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
    const st = l => l.spent ? "SPENT" : "READY";
    const hidden = () => L.map((l, i) => i).filter(i => !L[i].shown);
    const snap = () => { undos.push(JSON.stringify({ L, E, K })); if (undos.length > 20) undos.shift(); };
    const flowSnap = () => { if (!paid) snap(); }; // po zaplacení zůstane Zpět na stavu před placením

    // animace (Web Animations): přesun karty mezi sloty, otočení na bok (spent) a otočení lícem (reveal)
    const slotEl = i => root.querySelector(`.lg-slot[data-i="${i}"]`);
    const deg = spent => spent ? 90 : 0;
    const quiet = matchMedia("(prefers-reduced-motion: reduce)").matches;
    function animate(a) {
      if (!a || quiet) return 0;
      let dur = 0;
      for (const m of a.moves || []) { // m = {from, to, wasSpent}: karta teď ve slotu „to“ přiletí ze slotu „from“
        const el = slotEl(m.to), from = slotEl(m.from);
        if (!el || !from) continue;
        const dx = from.offsetLeft - el.offsetLeft, mv = el.querySelector(".lg-mv"), card = el.querySelector(".lg-card");
        const lift = m.up ? -34 : 26;
        el.style.zIndex = m.up ? 3 : 2;
        mv.animate([{ transform: `translate(${dx}px,0)` }, { transform: `translate(${dx / 2}px,${lift}px) scale(${m.up ? 1.14 : .94})`, offset: .5 }, { transform: "none" }],
          { duration: 720, easing: "cubic-bezier(.45,0,.25,1)" }).onfinish = () => { el.style.zIndex = ""; };
        card.animate([{ transform: `rotate(${deg(m.wasSpent)}deg)` }, { transform: `rotate(${deg(L[m.to].spent)}deg)` }], { duration: 720, easing: "ease-in-out" });
        dur = 720;
      }
      for (const r of a.rot || []) { // klepnutí: ready ↔ spent
        slotEl(r)?.querySelector(".lg-card")?.animate([{ transform: `rotate(${deg(!L[r].spent)}deg)` }, { transform: `rotate(${deg(L[r].spent)}deg)` }],
          { duration: 380, easing: "cubic-bezier(.3,1.4,.5,1)" });
      }
      if (a.stamp != null) { // razítko SOLO / K.I.A. dopadne na kartu
        slotEl(a.stamp)?.querySelector(".lg-st-solo, .lg-st-kia")?.animate([{ transform: "translate(-50%,-50%) rotate(var(--r)) scale(2.6)", opacity: 0 },
          { transform: "translate(-50%,-50%) rotate(var(--r)) scale(.92)", opacity: 1, offset: .7 }, { transform: "translate(-50%,-50%) rotate(var(--r)) scale(1)", opacity: 1 }],
          { duration: 420, easing: "cubic-bezier(.3,1.4,.5,1)" });
      }
      if (a.flip != null) { // otočení lícem nahoru / zpět
        const el = slotEl(a.flip), inn = el?.querySelector(".lg-in"), on = L[a.flip].shown;
        inn?.animate([{ transform: `rotateY(${on ? 0 : 180}deg)` }, { transform: `rotateY(${on ? 90 : 90}deg) scale(1.15)`, offset: .5 }, { transform: `rotateY(${on ? 180 : 0}deg)` }],
          { duration: 700, easing: "cubic-bezier(.4,0,.3,1)" });
        if (on) el?.querySelector(".lg-mv")?.animate([{ filter: "none" }, { filter: "drop-shadow(0 0 18px rgba(0,229,255,.9))", offset: .6 }, { filter: "none" }], { duration: 1100 });
        dur = Math.max(dur, 700);
      }
      return dur;
    }

    // přizpůsobení výšce: když se obsah nevejde, zúží se řádek karet (výška karet = 1/3 šířky)
    function fit() {
      const sc = solo ? document.getElementById("view") : host;
      if (!sc || !root.isConnected) return;
      if (solo) root.classList.toggle("compact", innerHeight < 800); // nízká obrazovka → kompaktní prvky jako ve 2 hráčích
      const rows = root.querySelectorAll(":scope > .lg-row");
      rows.forEach(r => { r.style.maxWidth = ""; });
      if (solo && sc.scrollHeight - sc.clientHeight > 2) root.classList.add("compact"); // nejdřív kompaktní prvky, až pak menší karty
      for (let k = 0; k < 3; k++) { // pár kroků – zúžení karet občas změní i zalomení ostatních řádků
        const over = sc.scrollHeight - sc.clientHeight;
        if (over <= 2 || !rows[0]) break;
        const was = rows[0].offsetWidth, w = Math.max(150, was - over * 3.2 - 6);
        if (w >= was) break;
        rows.forEach(r => { r.style.maxWidth = w + "px"; r.style.marginInline = "auto"; });
      }
    }
    const ro = new ResizeObserver(() => fit());
    queueMicrotask(() => { const sc = solo ? document.getElementById("view") : host; if (sc) ro.observe(sc); });
    addEventListener("hashchange", () => ro.disconnect(), { once: true });
    let pressed = null;
    function draw(a) {
      const H = hidden();
      root.innerHTML = `<div class="lg-row">${L.map((l, i) => `
        <div class="lg-slot${mode === "target" && !l.shown ? " pick" : ""}${mode === "pay" && !l.spent && !l.solo && !l.kia ? " pay" : ""}${(mode === "solo" || mode === "kia") && l.shown && (mode === "solo" ? !l.kia : true) ? " pick" : ""}${mode === "auto" && autoPay?.[0] === "L" && autoPay[1] === i ? " pay" : ""}${rolling === i ? " roll" : ""}${picked === i ? " won" : ""}${target === i && mode !== "target" ? " aim" : ""}" data-i="${i}">
          <div class="lg-mv"><button class="lg-card${l.spent ? " spent" : ""}${l.shown ? " shown" : ""}${l.kia ? " kia" : ""}${l.solo ? " solo" : ""}" type="button" data-card="${i}" aria-label="Slot ${i + 1}, legenda ${l.n}: ${l.shown ? "odhalená" : "skrytá"}, ${st(l)}${l.solo ? ", solo" : ""}${l.kia ? ", K.I.A." : ""}">
            <span class="lg-in">
              <span class="lg-face lg-back"><b>LEGENDA</b><i>${l.n}</i></span>
              <span class="lg-face lg-front">
                <span class="lf-frame"></span><span class="lf-holo"></span>
                <span class="lf-top"><em>LEGEND</em><u>0${l.n}</u></span>
                <span class="lf-num" data-n="${l.n}">${l.n}</span>
                ${who(l) ? `<span class="lf-card">${LG.face(who(l).id)}</span><span class="lf-n2">${l.n}</span>` : ""}
                <span class="lf-stamp">REVEALED</span>
                <span class="lf-bot"><s></s>NIGHT CITY<s></s></span>
              </span>
            </span>
            ${l.shown && l.solo ? `<span class="lg-st-solo">SOLO</span>` : ""}${l.shown && l.kia ? `<span class="lg-st-kia">K.I.A.</span>` : ""}
          </button></div>
        </div>`).join("")}</div>
        <div class="lg-row lg-meta">${L.map((l, i) => `<div>
          ${who(l) ? `<button class="lg-slotno lg-nm" type="button" data-det="${who(l).id}" aria-label="Co umí ${esc(who(l).name)}">${esc(who(l).name)} <i>ⓘ</i></button>` : `<span class="lg-slotno">SLOT ${i + 1}</span>`}
          <span class="lg-st ${l.spent ? "s" : "r"}">${st(l)}</span>
          <button class="lg-eye${l.shown ? " on" : ""}" type="button" data-eye="${i}">${l.shown ? "👁 Odhalená" : "▣ Skrytá"}</button></div>`).join("")}</div>
        ${pro() ? `<div class="lg-act">
          <div class="ed-zone">${E.length ? `<span class="ed-count">€$ ${E.length} · ${E.filter(x => !x.spent).length} ready</span>` : ""}${E.length ? E.map((x, i) => `<button class="ed${x.spent ? " spent" : ""}${(mode === "pay" && !x.spent) || (mode === "auto" && autoPay?.[0] === "E" && autoPay[1] === i) ? " pick" : ""}" type="button" data-ed="${i}" aria-label="Eddie ${i + 1}: ${x.spent ? "spent" : "ready"}"><span class="ed-c"><b>€$</b></span></button>`).join("")
            : `<span class="ed-empty">EDDIES</span>`}</div>
          <button class="rb rb-ed" type="button" data-act="edAdd" aria-label="Prodat kartu za eddie (podržením vrátíš poslední)" ${busy ? "disabled" : ""}>${ringBtn("EURO", "DOLLAR", "+")}</button>
        </div>` : ""}
        <div class="lg-msg">${msg()}</div>
        <div class="lg-callrow">
          ${callBar(H.length, mode === "pay" || mode === "choose" || mode === "auto", !H.length || busy, pro(),
            mode === "pay" ? { t: "ČÍM PLATÍŠ?", k: `Klepni na ready kartu <span class="lg-x" role="button" data-act="lgCancel">Zrušit</span>` }
              : mode === "auto" && autoPay ? { t: "PLATÍM ZA TEBE", k: `Jediný volný zdroj – ${autoPay[0] === "L" ? `legenda ${L[autoPay[1]].n}` : `eddie ${autoPay[1] + 1}`}` } : null)}
          ${false && mode === "auto" && autoPay ? `<div class="lg-bub auto" role="status">${BOT_SVG}<div class="bub-tx"><b>Platím za tebe</b>
            <span>Zbývá jediný volný zdroj – ${autoPay[0] === "L" ? `legenda ${L[autoPay[1]].n}` : `eddie ${autoPay[1] + 1}`}. Tapnu ho.</span></div></div>` : ""}
          ${false ? `<div class="lg-bub" role="dialog" aria-label="Čím platíš?">${BOT_SVG}<div class="bub-tx"><b>Čím platíš?</b>
            <span>Klepni na ready legendu nebo eddie – tapne se.</span><button class="lg-x" type="button" data-act="lgCancel">Zrušit</button></div></div>` : ""}
        </div>
        ${solo ? "" : `<button class="lg-mbtn" type="button" data-act="lgMenu" aria-label="Ovládání">${TAP_SVG}</button>
          <button class="lg-mbtn lg-ibtn" type="button" data-act="lgInfo" aria-label="Informace">${INFO_SVG}</button>`}
        ${pro() ? "" : `<div class="lg-ctrl lg-bottom">
          <button class="btn ghost" type="button" data-act="lgUndo" ${undos.length && !busy ? "" : "disabled"}>↶ Zpět${undos.length > 1 ? ` (${undos.length})` : ""}</button>
          <button class="btn ghost" type="button" data-act="lgReset" ${busy ? "disabled" : ""}>Reset</button>
        </div>
        ${window.CP77Fair?.supported() ? `<div class="lg-ctrl lg-fair">
          <button class="btn ghost${CP77Fair.on() ? " on" : ""}" type="button" data-act="lgFair">🔒 Ověřitelný hod: ${CP77Fair.on() ? "ZAP" : "VYP"}</button>
          <button class="btn ghost" type="button" data-act="lgLog">Záznamy</button></div>` : ""}`}`;
      if (pressed) { root.querySelector(`.rb[data-act="${pressed}"], .callbar[data-act="${pressed}"]`)?.classList.add("pop"); pressed = null; }
      if (solo) { document.getElementById("lgSolo")?.classList.toggle("on", mode === "solo"); document.getElementById("lgKia")?.classList.toggle("on", mode === "kia"); }
      fit();
      return animate(a);
    }
    let note = "";
    function msg() {
      const H = hidden();
      const x = pro() ? ` <button class="lg-x" type="button" data-act="lgCancel">Zrušit</button>` : "";
      if (mode === "pay" || mode === "auto" || mode === "choose") return "&nbsp;"; // otázka je v bublině / okně
      if (mode === "solo") return `<b>Go Solo:</b> klepni na odhalenou legendu (znovu = zrušit).${x || ` <button class="lg-x" type="button" data-act="lgCancel">Zrušit</button>`}`;
      if (mode === "kia") return `<b>Flatlined:</b> klepni na odhalenou legendu (znovu = oživit).${x || ` <button class="lg-x" type="button" data-act="lgCancel">Zrušit</button>`}`;
      if (mode === "target") return `<b>Klepni na slot, který chceš otočit.</b>${x}`;
      if (mode === "ask") return "";
      if (rolling !== null) return "Losuju…";
      if (note) { const n = note; note = ""; return n; }
      if (picked !== null) return `Odhalena legenda <b>${who(L[picked]) ? esc(who(L[picked]).name) : L[picked].n}</b> ve slotu <b>${picked + 1}</b> (${st(L[picked])}).`;
      return K && H.length ? `Draft: <b>${esc(K.name || "moje legendy")}</b>` : H.length ? "" : "Všechny legendy jsou odhalené.";
    }

    async function roll() {
      const H = hidden(); busy = true; draw();
      // kostka d6: stěny rozdělené rovným dílem mezi skryté legendy (3 skryté = 1,1,2,2,3,3; 2 skryté např. 1,1,1,3,3,3)
      // poslední dvě skryté → hod mincí, jinak kostka
      const coin = H.length === 2;
      const opts = coin ? [L[H[0]].n, L[H[1]].n] : Array.from({ length: 6 }, (_, k) => L[H[Math.floor(k * H.length / 6)]].n);
      let forced;
      if (window.CP77Fair?.on()) { // ověřitelný hod: výsledek určí zámek + klepnutí soupeře
        const r = await CP77Fair.roll({ host, n: opts.length, what: coin ? "Randocall · mince" : "Randocall · kostka", labels: opts });
        if (!r) { busy = false; target = null; paid = false; draw(); return; }
        forced = r.index;
      }
      const n = coin ? await flipCoin(host, opts, forced) : await throwD6(host, opts, forced);
      const win = H.find(i => L[i].n === n);
      rolling = null; picked = win; busy = false;
      record(n, coin ? "coin" : "dice");
      // vylosovaná leží jinak, než jsi chtěl → přesune se do (prvního) skrytého slotu s požadovaným stavem
      const j = want == null || L[win].spent === want ? -1 : H.find(i => i !== win && L[i].spent === want) ?? -1;
      if (j >= 0) return swapInto(win, j);
      reveal(win);
    }
    // okno s animací prohození (mini karty se dokola mění) a potvrzením ✓
    function swapInto(win, j) {
      mode = "ask"; draw();
      const box = document.createElement("div");
      box.className = "lg-ask";
      const mini = (i, cls) => `<span class="lg-mini ${cls}"><span class="lg-mc${L[i].spent ? " sp" : ""}"><i>${L[i].n}</i></span></span>`;
      const lo = Math.min(win, j), hi = Math.max(win, j);
      box.innerHTML = `<div class="lg-ask-in">
        <p class="lg-ask-t" data-t="Vylosována legenda ${L[win].n}">Vylosována legenda ${L[win].n}</p>
        <div class="lg-swap">${mini(lo, "a")}<span class="lg-swap-ar">⇄</span>${mini(hi, "b")}</div>
        <div class="lg-swaplab"><span>slot ${lo + 1}</span><span>slot ${hi + 1}</span></div>
        <p>Legenda ${L[win].n} leží ve slotu ${win + 1} <b>${st(L[win])}</b>, ty chceš <b>${st(L[j])}</b>.
          Prohodím ji s legendou ${L[j].n} – půjde do slotu ${j + 1} a odhalí se tam.</p>
        <button class="lg-ok" type="button" data-a="1" aria-label="Potvrdit"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg></button></div>`;
      box.onclick = async e => {
        if (!e.target.closest("[data-a]") || box.classList.contains("out")) return;
        box.classList.add("out");
        await sleep(quiet ? 0 : 260);
        box.remove();
        doSwap(win, j);
      };
      host.append(box);
      addEventListener("hashchange", () => box.remove(), { once: true });
    }
    function doSwap(win, j) {
      note = `Legenda <b>${L[win].n}</b> leží ${st(L[win])} – přesouvám ji do slotu <b>${j + 1}</b> (${st(L[j])}).`;
      const t = L[win].n; L[win].n = L[j].n; L[j].n = t; window.CP77Sfx?.play("swap");
      mode = "idle"; busy = true; picked = null; target = j;
      const d = draw({ moves: [{ from: win, to: j, wasSpent: L[win].spent, up: true }, { from: j, to: win, wasSpent: L[j].spent }] });
      navigator.vibrate?.(20);
      setTimeout(() => { busy = false; target = null; reveal(j); }, d + 450);
    }
    function reveal(i) {
      mode = "idle"; picked = i; paid = false; want = null; L[i].shown = true; save(); draw({ flip: i });
      window.CP77Sfx?.play("flip");
      navigator.vibrate?.([40, 30, 80]);
    }

    // Random Call: losování (dřívější „Náhodný reveal“)
    function go() {
      const H = hidden(); picked = null;
      if (H.length === 1) { target = H[0]; flowSnap(); record(L[H[0]].n, "one"); reveal(H[0]); return; } // jediná skrytá → bez losování
      // všechny skryté ve stejném stavu (jen ready / jen spent) → není co prohazovat, losuje se hned
      if (H.every(i => L[i].spent === L[H[0]].spent)) { want = null; target = null; flowSnap(); roll(); return; }
      chooseState();
    }
    // otázka: call ready, nebo spent legendu? (grafika: karta rovně / na boku)
    function chooseState() {
      const H = hidden(), nR = H.filter(i => !L[i].spent).length, nS = H.length - nR;
      const cnt = n => `${n} ${n === 1 ? "skrytá" : "skryté"}`;
      mode = "choose"; draw();
      const box = document.createElement("div");
      box.className = "lg-ask lg-choose";
      box.innerHTML = `<div class="lg-ask-in">
        <div class="lg-ch-head">${BOT_SVG}<div><p class="lg-ask-t" data-t="Ready, nebo spent?">Ready, nebo spent?</p><p class="lg-ch-sub">Jakou legendu chceš callnout?</p></div></div>
        <div class="lg-ch">
          <button class="lg-ch-o r" type="button" data-s="0"><span class="lg-ch-slot"><span class="lg-ch-card"><i>?</i></span></span><b>READY</b><small>${cnt(nR)}</small></button>
          <button class="lg-ch-o s" type="button" data-s="1"><span class="lg-ch-slot"><span class="lg-ch-card sp"><i>?</i></span></span><b>SPENT</b><small>${cnt(nS)}</small></button>
        </div>
        <button class="lg-x" type="button" data-s="x">Zrušit</button></div>`;
      box.onclick = async e => {
        const b = e.target.closest("[data-s]"); if (!b || box.classList.contains("out")) return;
        box.classList.add("out");
        await sleep(quiet ? 0 : 260);
        box.remove();
        if (b.dataset.s === "x") { mode = "idle"; paid = false; draw(); return; }
        want = b.dataset.s === "1"; mode = "idle"; target = null; flowSnap(); roll();
      };
      host.append(box);
      addEventListener("hashchange", () => box.remove(), { once: true });
    }
    // zaplacení: vybraná karta se tapne (spent) a pokračuje se losováním
    function pay(kind, i) {
      snap(); paid = true; mode = "idle"; window.CP77Sfx?.play("tap");
      if (kind === "L") { L[i].spent = true; save(); draw({ rot: [i] }); }
      else { E[i].spent = true; save(); draw(); edRot(i, true); }
      navigator.vibrate?.(15);
      busy = true; setTimeout(() => { busy = false; go(); }, quiet ? 0 : 420);
    }
    const flipSign = () => root.closest(".lg2.flip .lg2-top") ? -1 : 1;
    function edRot(i, toSpent) {
      if (quiet) return;
      root.querySelector(`[data-ed="${i}"] .ed-c`)?.animate([{ transform: `rotate(${toSpent ? 0 : 90}deg)` }, { transform: `rotate(${toSpent ? 90 : 0}deg)` }],
        { duration: 360, easing: "cubic-bezier(.3,1.4,.5,1)" });
    }
    // eddie přiletí z tlačítka + na své místo (a při vrácení zpátky)
    function edFly(i, back) {
      const card = root.querySelector(`[data-ed="${i}"] .ed-c`), btn = root.querySelector('[data-act="edAdd"]');
      if (!card || !btn || quiet) return Promise.resolve();
      const a = card.getBoundingClientRect(), b = btn.getBoundingClientRect(), f = flipSign();
      const dx = (b.left + b.width / 2 - (a.left + a.width / 2)) * f, dy = (b.top + b.height / 2 - (a.top + a.height / 2)) * f;
      const k = [{ transform: `translate(${dx}px,${dy}px) scale(.35) rotate(-25deg)`, opacity: .2 },
        { transform: `translate(${dx * .45}px,${dy * .45 - 34}px) scale(1.15) rotate(-8deg)`, opacity: 1, offset: .55 },
        { transform: "none", opacity: 1 }];
      return card.animate(back ? k.reverse() : k, { duration: back ? 380 : 520, easing: "cubic-bezier(.35,0,.25,1)", fill: back ? "forwards" : "none" }).finished.catch(() => {});
    }
    async function edRemove() {
      if (!E.length) return;
      snap(); busy = true; navigator.vibrate?.([30, 30, 30]); window.CP77Sfx?.play("swish");
      await edFly(E.length - 1, true);
      E.pop(); busy = false; save(); draw();
    }
    // ovládání: kolo (jedna obrazovka) nebo menu v polovině (2 hráči)
    function menu() {
      const fair = window.CP77Fair?.supported();
      const items = [
        !solo && { label: "Ready all", short: "Ready all", icon: "restart", color: "#30a46c", run: () => readyAll() },
        !solo && { label: "Go Solo", short: "Go Solo", icon: "players", color: "#FCE80A", run: () => mark("solo") },
        !solo && { label: "Flatlined (K.I.A.)", short: "Flatlined", icon: "exit", color: "#FF2E57", run: () => mark("kia") },
        { label: undos.length ? `Zpět (${undos.length})` : "Zpět", short: undos.length ? `Zpět ${undos.length}` : "Zpět", icon: "undo", color: "#00E5FF", run: () => doUndo() },
        LG && sb && { label: K ? `Draft: ${K.name || "legendy"}` : "Legendy z draftu", short: K ? "Draft ✓" : "Z draftu", icon: "players", color: "#FCE80A", run: () => deckDialog() },
        { label: "Reset – nová hra", short: "Reset", icon: "restart", color: "#FF2E57", run: () => doReset() },
        fair && { label: CP77Fair.on() ? "Ověřitelný hod: ZAP" : "Ověřitelný hod: VYP", short: CP77Fair.on() ? "Ověř. ZAP" : "Ověř. VYP", icon: "tier", color: "#30a46c", run: () => { CP77Fair.set(!CP77Fair.on()); draw(); } },
        fair && { label: "Záznamy hodů", short: "Záznamy", icon: "clock", color: "#f59e0b", run: () => CP77Fair.openLog() },
        { label: "Statistika callů", short: "Statistika", icon: "tier", color: "#a855f7", run: () => showStats() },
        window.CP77Sfx && { label: CP77Sfx.on() ? "Zvuky: ZAP" : "Zvuky: VYP", short: CP77Sfx.on() ? "Zvuky ZAP" : "Zvuky VYP", icon: "play", color: "#00E5FF",
          run: () => { CP77Sfx.set(!CP77Sfx.on()); CP77Sfx.play("ok"); note = CP77Sfx.on() ? "Zvuky zapnuté." : "Zvuky vypnuté."; draw(); } },
        { label: pro() ? "Režim: Pro → Simple" : "Režim: Simple → Pro", short: pro() ? "Pro → Simple" : "Simple → Pro", icon: "gear", color: "#FCE80A",
          run: () => { store.set("legendsPro", !pro()); rerender ? rerender() : draw(); } },
      ].filter(Boolean);
      if (solo) return openWheel({ label: "Randocall", children: items }, { title: "Randocall", hint: "Ovládání" });
      host.querySelector(".lg-pm")?.remove();
      const pm = document.createElement("div");
      pm.className = "lg-pm";
      // 2 hráči: všechno najednou v mřížce, nahoře přepínač Simple / Pro
      const grid = items.filter(it => !/^Režim:/.test(it.label));
      pm.innerHTML = `<div class="lg-pm-in">
        <div class="lg-pm-head"><p class="lg-pm-t">Ovládání</p>
          <div class="lg-seg" role="group" aria-label="Režim"><button type="button" data-mode="0" class="${pro() ? "" : "on"}">SIMPLE</button><button type="button" data-mode="1" class="${pro() ? "on" : ""}">PRO</button></div>
          <button class="lg-pm-x" type="button" data-pm="x" aria-label="Zavřít">✕</button></div>
        <div class="lg-pm-grid">${grid.map(it => `<button class="btn ghost" type="button" data-pm="${items.indexOf(it)}" style="--ic:${it.color || "var(--c)"}">${it.label}</button>`).join("")}</div></div>`;
      pm.onclick = e => {
        e.stopPropagation();
        const m = e.target.closest("[data-mode]");
        if (m) { const want = m.dataset.mode === "1"; pm.remove(); if (want !== pro()) { store.set("legendsPro", want); rerender ? rerender() : draw(); } return; }
        const b = e.target.closest("[data-pm]");
        if (!b && e.target !== pm) return;
        pm.remove();
        if (b && b.dataset.pm !== "x") items[+b.dataset.pm].run();
      };
      host.append(pm);
    }
    // načtení legend z draftu: čtyřmístný kód (vlastní číselník – funguje i v otočené půlce) nebo přihlášený účet
    function setDeck(k) {
      snap(); K = { ids: shuffle(k.ids), name: k.name, draft: k.draft }; L = fresh(); E = []; picked = target = null; paid = false; mode = "idle"; save();
      note = `Načteno: <b>${esc(k.name)}</b>. Legendy jsou zamíchané a skryté.`; draw(); window.CP77Sfx?.play("ok"); navigator.vibrate?.([20, 40, 20]);
    }
    function deckDialog() {
      if (busy) return;
      const ov = document.createElement("div"); let code = "", wait = false;
      ov.className = "lg-info lg-deck" + (solo ? "" : " in");
      ov.innerHTML = `<div class="lg-info-in"><div class="lg-info-tx"><b class="lg-info-t">Legendy z draftu</b>
        <p class="dk-s">${K ? `Teď hraješ s legendami: <b>${esc(K.name || "?")}</b>.` : "Zadej čtyřmístný kód, který vidíš ve svém draftu."}</p>
        <div class="dk-code" aria-live="polite"></div>
        <div class="dk-pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9, "←", 0].map(n => `<button type="button" data-k="${n}">${n}</button>`).join("")}</div>
        <p class="dk-e err" role="alert"></p>
        <div class="fr-b">${session ? `<button class="btn ghost" type="button" data-mine>Moje z účtu</button>` : ""}${K ? `<button class="btn ghost" type="button" data-off>Hrát bez nich</button>` : ""}<button class="btn" type="button" data-x>Zavřít</button></div></div></div>`;
      const show = () => { ov.querySelector(".dk-code").innerHTML = [0, 1, 2, 3].map(i => `<i class="${i === code.length ? "on" : ""}">${code[i] ?? ""}</i>`).join(""); };
      const say = t => { ov.querySelector(".dk-e").textContent = t; };
      const take = d => {
        if (!d) return say("Tenhle kód neplatí. Zkontroluj ho v draftu.");
        if (!okDeck({ ids: d.legends })) return say("Draft legend ještě neskončil, zkus to po výběru.");
        ov.remove(); setDeck({ ids: d.legends, name: d.name, draft: d.draft });
      };
      const ask = async fn => { if (wait) return; wait = true; say("Načítám…"); try { const d = await fn(); if (ov.isConnected) take(d); } catch { say("Nepovedlo se načíst, zkontroluj internet."); } wait = false; code = ""; if (ov.isConnected) show(); };
      ov.onclick = e => {
        e.stopPropagation(); const b = e.target.closest("button");
        if (e.target === ov || b?.matches("[data-x]")) return ov.remove();
        if (!b || wait) return;
        if (b.matches("[data-off]")) { snap(); K = null; save(); ov.remove(); note = "Hraješ zase jen s čísly."; return draw(); }
        if (b.matches("[data-mine]")) return ask(async () => { const d = await window.CP77Draft?.mine(); if (!d) throw 0; return d; }).then(() => { if (ov.isConnected && /internet/.test(ov.querySelector(".dk-e").textContent)) say("V žádném hraném draftu tě pod tímhle účtem nevidím."); });
        const k = b.dataset.k; if (k == null) return;
        say(""); window.CP77Sfx?.play("tap");
        code = k === "←" ? code.slice(0, -1) : (code + k).slice(0, 4); show();
        if (code.length === 4) ask(async () => { const { data, error } = await sb.rpc("draft_code", { p_code: code }); if (error) throw error; return data; });
      };
      show(); host.append(ov); addEventListener("hashchange", () => ov.remove(), { once: true });
    }
    function legendDetail(id) {
      const l = LG.get(id), ov = document.createElement("div");
      ov.className = "lg-info" + (solo ? "" : " in");
      ov.innerHTML = `<div class="lg-info-in lg-det"><div class="lg-det-c">${LG.face(id, true)}</div><div class="lg-info-tx"><b class="lg-info-t">${esc(l.name)}</b><p>${esc(l.sub)}</p>
        <div class="mbadges"><span class="mb">${l.colorName}</span>${l.solo != null ? `<span class="mb">GO SOLO <b>${l.solo}</b></span><span class="mb">PWR <b>${l.pwr}</b></span>` : ""}<span class="mb">${esc(l.tags)}</span></div>
        <p>${esc(l.text).replace(/\n/g, "<br>")}</p><button class="btn" type="button" data-x>Zavřít</button></div></div>`;
      ov.onclick = e => { e.stopPropagation(); if (e.target === ov || e.target.closest("[data-x]")) ov.remove(); };
      host.append(ov); addEventListener("hashchange", () => ov.remove(), { once: true });
    }
    // organizátor draft ukončil → legendy přestávají platit
    if (K?.draft && sb) sb.from("drafts").select("status").eq("id", K.draft).maybeSingle().then(({ data }) => {
      if (!root.isConnected || !data || !["ended", "cancelled"].includes(data.status) || busy || mode !== "idle") return;
      K = null; undos = []; save(); note = "Draft skončil, jeho legendy už neplatí."; draw();
    }, () => {});
    function showStats() {
      const x = stat(), ns = Object.keys(x.n).map(Number).sort((a, b) => a - b), max = Math.max(1, ...ns.map(k => x.n[k]));
      const pct = v => x.total ? Math.round(v / x.total * 100) : 0;
      const ov = document.createElement("div");
      ov.className = "lg-info" + (solo ? "" : " in");
      ov.innerHTML = `<div class="lg-info-in lg-stats">${BOT_SVG}<div class="lg-info-tx">
        <b class="lg-info-t">Statistika callů</b>
        <p>${x.total ? `Celkem <b>${x.total}</b> callů od ${new Date(x.since).toLocaleDateString("cs-CZ")}.` : "Zatím žádný Random Call."}</p>
        ${ns.map(k => `<div class="st-row"><span class="st-l">Legenda ${k}</span><span class="st-bar"><i style="width:${x.n[k] / max * 100}%"></i></span><span class="st-v">${x.n[k]} · ${pct(x.n[k])} %</span></div>`).join("")}
        ${x.total ? `<p class="st-how">Kostka ${x.how.dice || 0}× · mince ${x.how.coin || 0}× · poslední skrytá ${x.how.one || 0}×</p>
        <p class="st-note">Při férovém losu padá každá legenda zhruba stejně často. Malé rozdíly jsou normální a čím víc callů, tím víc se čísla vyrovnávají. Ovlivňuje to i to, kolik legend bylo zrovna skrytých.</p>` : ""}
        <div class="fr-b"><button class="btn ghost" type="button" data-z>Vynulovat</button><button class="btn" type="button" data-x>Zavřít</button></div></div></div>`;
      ov.onclick = e => {
        e.stopPropagation();
        const z = e.target.closest("[data-z]");
        if (z) { if (!z.dataset.sure) { z.dataset.sure = 1; z.textContent = "Opravdu? Klepni znovu"; return; } store.set(statKey, null); ov.remove(); return showStats(); }
        if (e.target === ov || e.target.closest("[data-x]")) ov.remove();
      };
      host.append(ov);
    }
    function doUndo() {
      if (!undos.length || busy) { note = "Není co vrátit."; return draw(); }
      ({ L, E, K } = JSON.parse(undos.pop())); picked = target = null; paid = false; mode = "idle"; save();
      note = undos.length ? `Vráceno. Zbývá ${undos.length} ${undos.length === 1 ? "krok" : undos.length < 5 ? "kroky" : "kroků"} zpět.` : "Vráceno.";
      draw(); window.CP77Sfx?.play("swish");
    }
    function readyAll() {
      if (busy || mode !== "idle") return;
      const rl = L.map((l, i) => l.spent && !l.kia ? i : -1).filter(i => i >= 0), re = E.map((x, i) => x.spent ? i : -1).filter(i => i >= 0);
      if (!rl.length && !re.length) { note = "Všechno už je ready."; return draw(); }
      snap(); rl.forEach(i => { L[i].spent = false; }); re.forEach(i => { E[i].spent = false; }); picked = target = null; save();
      draw({ rot: rl }); re.forEach(i => edRot(i, false)); navigator.vibrate?.([15, 30, 15]); window.CP77Sfx?.play("swish");
    }
    function doReset() { if (busy) return; snap(); L = fresh(); E = []; if (K) K = { ...K, ids: shuffle(K.ids) }; picked = target = null; paid = false; mode = "idle"; save(); draw(); }

    root.addEventListener("pointerdown", e => {
      const rb = e.target.closest(".rb, .callbar"); if (!rb || rb.disabled) return;
      rb.classList.remove("pop"); rb.classList.add("press"); pressed = rb.dataset.act;
    });
    for (const t of ["pointerup", "pointercancel", "pointerleave"]) root.addEventListener(t, e => {
      const rb = e.target.closest?.(".rb, .callbar"); if (rb?.classList.contains("press")) { rb.classList.remove("press"); rb.classList.add("pop"); }
    });
    // podržení legendy → přetáhnout na jinou = prohození legend (číslo + skrytá/odhalená), ready/spent zůstává u slotu
    let drag = null;
    root.addEventListener("pointerdown", e => {
      const c = e.target.closest("[data-card]"); if (!c || busy || mode !== "idle" || e.button > 0 || L[+c.dataset.card].kia) return;
      const i = +c.dataset.card;
      drag = { i, x0: e.clientX, y0: e.clientY, on: false, over: null };
      drag.t = setTimeout(() => startDrag(e), 430);
    });
    function startDrag(e) {
      if (!drag) return;
      drag.on = true; dragDone = true; navigator.vibrate?.(25);
      const src = slotEl(drag.i), card = src.querySelector(".lg-card"), r = card.getBoundingClientRect();
      const g = document.createElement("div");
      g.className = "lg-ghost" + (flipSign() < 0 ? " rot" : "");
      g.style.width = (L[drag.i].spent ? r.height : r.width) + "px"; g.style.height = (L[drag.i].spent ? r.width : r.height) + "px";
      g.innerHTML = src.querySelector(".lg-mv").innerHTML;
      document.body.append(g); drag.g = g;
      src.classList.add("dragging");
      root.querySelectorAll(".lg-slot").forEach(s => { if (+s.dataset.i !== drag.i) s.classList.add("drop"); });
      moveGhost(drag.x0, drag.y0);
      addEventListener("pointermove", onDragMove); addEventListener("pointerup", onDragEnd); addEventListener("pointercancel", onDragEnd);
    }
    function moveGhost(x, y) { drag.g.style.left = x + "px"; drag.g.style.top = y + "px"; }
    function onDragMove(e) {
      if (!drag?.on) return;
      e.preventDefault(); moveGhost(e.clientX, e.clientY);
      drag.g.style.visibility = "hidden";
      const s = document.elementFromPoint(e.clientX, e.clientY)?.closest(".lg-slot");
      drag.g.style.visibility = "";
      const j = s && root.contains(s) && +s.dataset.i !== drag.i ? +s.dataset.i : null;
      if (j !== drag.over) { root.querySelectorAll(".lg-slot.over").forEach(x => x.classList.remove("over")); if (j != null) { s.classList.add("over"); navigator.vibrate?.(6); } drag.over = j; }
    }
    function onDragEnd() {
      removeEventListener("pointermove", onDragMove); removeEventListener("pointerup", onDragEnd); removeEventListener("pointercancel", onDragEnd);
      if (!drag) return;
      const { i, over: j, g } = drag; drag = null; g?.remove();
      setTimeout(() => { dragDone = false; }, 80);
      root.querySelectorAll(".lg-slot").forEach(s => s.classList.remove("dragging", "drop", "over"));
      if (j == null) return;
      snap();
      if (L[j].kia) { note = "K.I.A. legendou nejde hýbat."; return draw(); }
      for (const f of ["n", "shown", "solo"]) [L[i][f], L[j][f]] = [L[j][f], L[i][f]];
      picked = target = null; save();
      draw({ moves: [{ from: j, to: i, wasSpent: L[j].spent }] }); // druhá legenda přeletí na uvolněné místo
      window.CP77Sfx?.play("swap");
      navigator.vibrate?.([20, 30, 20]);
    }
    root.addEventListener("pointermove", e => {
      if (drag && !drag.on && Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 10) { clearTimeout(drag.t); drag = null; }
    });
    for (const t of ["pointerup", "pointercancel"]) root.addEventListener(t, () => { if (drag && !drag.on) { clearTimeout(drag.t); drag = null; } });
    root.addEventListener("contextmenu", e => { if (e.target.closest("[data-card]")) e.preventDefault(); });

    // podržení Random Call = call bez placení (ve hře jde legenda otočit i zdarma)
    let lcT = null, lcFired = false;
    root.addEventListener("pointerdown", e => {
      const b = e.target.closest('[data-act="lgGo"]');
      if (!b || b.disabled || busy || !pro() || mode !== "idle") return;
      lcFired = false; clearTimeout(lcT);
      lcT = setTimeout(() => {
        lcFired = true; navigator.vibrate?.([30, 40, 30]);
        note = "Call bez placení."; picked = null; go();
      }, 550);
    });
    for (const t of ["pointerup", "pointerleave", "pointercancel"]) root.addEventListener(t, () => clearTimeout(lcT));
    root.addEventListener("contextmenu", e => { if (e.target.closest('[data-act="lgGo"]')) e.preventDefault(); });

    // podržení + = vrátit posledního eddieho
    let lpT = null;
    root.addEventListener("pointerdown", e => {
      if (!e.target.closest('[data-act="edAdd"]') || busy) return;
      lpFired = false; clearTimeout(lpT);
      lpT = setTimeout(() => { lpFired = true; edRemove(); }, 520);
    });
    for (const t of ["pointerup", "pointerleave", "pointercancel"]) root.addEventListener(t, () => clearTimeout(lpT));
    root.addEventListener("contextmenu", e => { if (e.target.closest('[data-act="edAdd"]')) e.preventDefault(); });

    root.onclick = e => {
      if (busy || mode === "ask" || mode === "choose") return;
      const c = e.target.closest("[data-card]"), eye = e.target.closest("[data-eye]"), ed = e.target.closest("[data-ed]");
      const act = e.target.closest("[data-act]")?.dataset.act;
      const det = e.target.closest("[data-det]"); if (det && mode === "idle") return legendDetail(det.dataset.det);
      if (act === "lgCancel") { mode = "idle"; target = null; draw(); return; }
      if (mode === "solo" || mode === "kia") {
        if (!c) return;
        const i = +c.dataset.card, l = L[i];
        if (!l.shown) { note = "Vyber odhalenou legendu."; return draw(); }
        if (mode === "solo" && l.kia) { note = "K.I.A. legenda už solo nepůjde."; return draw(); }
        snap();
        const k = mode; mode = "idle";
        if (k === "solo") l.solo = !l.solo; else l.kia = !l.kia;
        const on = k === "solo" ? l.solo : l.kia;
        note = on ? (k === "solo" ? `Legenda <b>${l.n}</b> jde <b>SOLO</b> – nejde s ní platit.` : `Legenda <b>${l.n}</b> je <b>K.I.A.</b> – nejde s ní nic dělat.`)
          : (k === "solo" ? `Legenda ${l.n} už není solo.` : `Legenda ${l.n} znovu žije.`);
        save(); draw(on ? { stamp: i } : undefined);
        window.CP77Sfx?.play(on ? (k === "kia" ? "land" : "cash") : "swish"); navigator.vibrate?.(on ? [40, 30, 60] : 15);
        return;
      }
      if (act === "lgMenu") return menu();
      if (act === "lgInfo") return legendsInfo(host);
      if (mode === "pay") {
        const li = c && L[+c.dataset.card];
        if (li && (li.solo || li.kia)) { note = li.kia ? "Legenda je K.I.A. – nejde s ní platit." : "Solo legendou se platit nedá."; return draw(); }
        if (c && !li.spent) return pay("L", +c.dataset.card);
        if (ed && !E[+ed.dataset.ed].spent) return pay("E", +ed.dataset.ed);
        return;
      }
      if (mode === "target") {
        const sl = e.target.closest(".lg-slot"); if (!sl) return;
        const i = +sl.dataset.i; if (L[i].shown) return;
        target = i; mode = "idle"; flowSnap(); roll(); return;
      }
      if (ed) { window.CP77Sfx?.play("tap"); snap(); const i = +ed.dataset.ed; E[i].spent = !E[i].spent; save(); draw(); edRot(i, E[i].spent); return; }
      if (act === "edAdd") {
        if (lpFired) { lpFired = false; return; }
        snap(); E.push({ spent: false }); save(); draw(); edFly(E.length - 1); navigator.vibrate?.(12); window.CP77Sfx?.play("cash"); return;
      }
      if (dragDone) { dragDone = false; if (c) return; }
      if (c && L[+c.dataset.card].kia) { note = "Legenda je K.I.A. – nejde s ní nic dělat."; return draw(); }
      if (c) { window.CP77Sfx?.play("tap"); snap(); const i = +c.dataset.card; L[i].spent = !L[i].spent; picked = null; target = null; save(); draw({ rot: [i] }); return; }
      if (eye && L[+eye.dataset.eye].kia) { note = "Legenda je K.I.A. – nejde s ní nic dělat."; return draw(); }
      if (eye) { window.CP77Sfx?.play("flip"); snap(); const i = +eye.dataset.eye; L[i].shown = !L[i].shown; if (!L[i].shown) { delete L[i].solo; delete L[i].kia; } picked = null; target = null; save(); draw({ flip: i }); return; }
      const id = act;
      if (id === "lgGo") {
        if (lcFired) { lcFired = false; return; } // klik po podržení – call už běží
        if (!pro()) return go();
        // Pro: nejdřív zaplatit – tapnout jednu ready kartu (legendu nebo eddie)
        const res = [...L.map((l, i) => l.spent || l.solo || l.kia ? null : ["L", i]), ...E.map((x, i) => x.spent ? null : ["E", i])].filter(Boolean);
        if (!res.length) { note = "Nemáš čím zaplatit – žádná legenda ani eddie není ready."; return draw(); }
        picked = null;
        if (res.length === 1) { // poslední volný zdroj → pomocníček zaplatí sám
          mode = "auto"; autoPay = res[0]; busy = true; draw();
          setTimeout(() => { busy = false; autoPay = null; pay(...res[0]); }, quiet ? 300 : 1500);
          return;
        }
        mode = "pay"; draw();
      }
      else if (id === "lgUndo") doUndo();
      else if (id === "lgFair") { CP77Fair.set(!CP77Fair.on()); draw(); }
      else if (id === "lgLog") CP77Fair.openLog();
      else if (id === "lgReset") doReset();
    };
    draw();
    function mark(k) {
      if (busy) return;
      if (mode === k) { mode = "idle"; return draw(); }
      if (mode !== "idle") return;
      if (!L.some(l => l.shown)) { note = "Nejdřív musí být nějaká legenda odhalená."; return draw(); }
      picked = target = null; mode = k; draw();
    }
    return { menu, readyAll, mark, reset: () => { mode = "idle"; doReset(); } };
  }

  // ---------------------------------------------------------------- tools: round timer
  let timerInt = null;
  function viewTools() {
    const st = store.get("timer", { dur: 50 * 60, end: null, left: 50 * 60 });
    const save = () => store.set("timer", st);
    const left = () => st.end ? Math.max(0, Math.round((st.end - Date.now()) / 1000)) : st.left;
    $view.innerHTML = `<a class="back" href="#/tools">◂ Tools</a><h1>Časomíra kola</h1><p class="sub">Nástroje na turnaj</p>
      <div class="timer">
        <div class="clock" id="clock">--:--</div>
        <div class="ctrl">
          <button class="btn" id="tStart"></button>
          <button class="btn ghost" id="tPlus">+1 min</button>
          <button class="btn ghost" id="tReset">Reset</button>
        </div>
        <div class="seg" style="justify-content:center;margin-top:16px" id="tPresets">
          ${[25, 30, 40, 50, 60].map(n => `<button data-v="${n}" class="${st.dur === n * 60 ? "on" : ""}">${n} min</button>`).join("")}
        </div>
      </div>
      <div class="note">Časomíra běží i po zamčení telefonu nebo zavření stránky. Na konci kola zapípá.</div>
      <h2>Připravujeme</h2>
      <div class="note">Kontrola Gigů, kalkulačka streetcredu a automatický start časomíry podle kola na melee.</div>`;
    const $c = document.getElementById("clock"), $s = document.getElementById("tStart");
    let beeped = false;
    const tick = () => {
      const s = left();
      $c.textContent = `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
      $c.classList.toggle("low", s <= 300 && s > 0 && !!st.end);
      $s.textContent = st.end ? "Pauza" : (s === st.dur ? "Start kola" : "Pokračovat");
      if (st.end && s === 0 && !beeped) { beeped = true; beep(); st.left = 0; st.end = null; save(); }
    };
    $s.onclick = () => { if (st.end) { st.left = left(); st.end = null; } else { if (left() === 0) st.left = st.dur; st.end = Date.now() + st.left * 1000; beeped = false; wake(); } save(); tick(); };
    document.getElementById("tPlus").onclick = () => { if (st.end) st.end += 60000; else st.left += 60; save(); tick(); };
    document.getElementById("tReset").onclick = () => { st.end = null; st.left = st.dur; save(); tick(); };
    document.getElementById("tPresets").onclick = e => {
      const b = e.target.closest("button"); if (!b) return;
      st.dur = +b.dataset.v * 60; st.left = st.dur; st.end = null; save(); viewTools();
    };
    clearInterval(timerInt); timerInt = setInterval(tick, 250); tick();
  }
  async function wake() { try { await navigator.wakeLock?.request("screen"); } catch { /* ignore */ } }
  function beep() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      [0, .35, .7].forEach(t => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.value = 880; o.connect(g); g.connect(ctx.destination);
        g.gain.setValueAtTime(.3, ctx.currentTime + t); g.gain.exponentialRampToValueAtTime(.001, ctx.currentTime + t + .3); o.start(ctx.currentTime + t); o.stop(ctx.currentTime + t + .3); });
      navigator.vibrate?.([300, 150, 300, 150, 300]);
    } catch { /* ignore */ }
  }

  // ---------------------------------------------------------------- profile / auth
  const NICK_RE = /^[\p{L}\p{N}_.\-]{3,20}$/u;
  async function loadMe() {
    me = null;
    if (!sb || !session) return;
    const { data, error } = await sb.from("profiles").select("user_id,nick,role").eq("user_id", session.user.id).maybeSingle();
    if (!error) me = data;
  }
  async function saveNick(nick) {
    nick = nick.trim();
    if (!NICK_RE.test(nick)) return "Nick musí mít 3–20 znaků: písmena, čísla, _ . -";
    const now = new Date().toISOString();
    const { error } = me
      ? await sb.from("profiles").update({ nick, updated_at: now }).eq("user_id", session.user.id)
      : await sb.from("profiles").insert({ user_id: session.user.id, nick, updated_at: now });
    if (error) return error.code === "23505" ? "Tenhle nick už někdo má, zkus jiný." : "Uložení se nepovedlo, zkus to znovu.";
    me = { ...(me || {}), user_id: session.user.id, nick };
    return null;
  }
  function nickFormHTML(cur) {
    return `<form id="nickForm" class="nickform">
      <label for="nickInput">${cur ? "Změnit nick" : "Zvol si nick"}</label>
      <div class="nickrow"><input id="nickInput" maxlength="20" autocomplete="off" spellcheck="false" value="${esc(cur || "")}" placeholder="např. Jandam47">
      <button class="btn" type="submit">Uložit</button></div>
      <small id="nickMsg">3–20 znaků, písmena, čísla, _ . -</small></form>`;
  }
  function bindNickForm(done) {
    const f = document.getElementById("nickForm"); if (!f) return;
    f.onsubmit = async e => {
      e.preventDefault();
      const msg = document.getElementById("nickMsg"); msg.textContent = "Ukládám…"; msg.className = "";
      const err = await saveNick(document.getElementById("nickInput").value);
      if (err) { msg.textContent = err; msg.className = "err"; return; }
      updateUserChip(); done ? done() : viewProfile();
    };
  }
  function viewProfile() {
    if (!sb) {
      $view.innerHTML = `<h1>Profil</h1><div class="note">Přihlašování se zapne po připojení databáze.</div>`;
      return;
    }
    if (!session) {
      $view.innerHTML = `<h1>Profil</h1><p class="sub">Přihlas se přes Discord a zvol si nick.</p>
        <button class="btn discord" id="loginDiscord">Přihlásit přes Discord</button>
        <div class="note">Po přihlášení si zvolíš nick, pod kterým tě uvidí ostatní.</div>`;
      document.getElementById("loginDiscord").onclick = () =>
        { store.set("afterLogin", "#/profil"); sb.auth.signInWithOAuth({ provider: "discord", options: { redirectTo: HOME } }); };
      return;
    }
    const u = session.user, meta = u.user_metadata || {};
    const linked = D.players.find(p => p.user_id === u.id);
    const discordName = meta.full_name || meta.name || "";
    if (!me) {
      $view.innerHTML = `<h1>Vítej v Night City</h1>
        <p class="sub">Přihlášen přes Discord${discordName ? ` (${esc(discordName)})` : ""}. Než začneš, vyber si, jak se budeš na CP77 jmenovat.</p>
        ${nickFormHTML("")}
        <h2>Účet</h2><button class="btn ghost" id="logout">Odhlásit</button>`;
    } else {
      const p = myPlayer();
      $view.innerHTML = `<div class="phead"><div><h1>${esc(me.nick)}</h1>
          <p class="sub">Přihlášen přes Discord${discordName ? ` (${esc(discordName)})` : ""}${p ? ` · melee: ${esc(p.melee_username)}` : ""}</p></div>${verifiedEmblem(!!p)}</div>
        ${p ? "" : `<div class="note">Spáruj svůj účet s nickem z melee.gg v <a href="#/nastaveni" style="color:var(--c)">Nastavení</a>, odemkneš achievementy a statistiky.</div>`}
        <div class="plinks">${PROFILE_ITEMS().map(i => `<a class="plink" href="${i.go}" style="--c:${i.color}">${wIcon(i.icon, 0, 0, 26)}<b>${i.label}</b>${i.id === "set" ? `<i class="pbadge" id="gearBadge" hidden></i>` : ""}</a>`).join("")}</div>`;
      if (me.role === "admin") pendingCount().then(n => { const b = document.getElementById("gearBadge"); if (b && n) { b.textContent = n; b.hidden = false; } });
      return;
    }
    bindNickForm();
    document.getElementById("logout").onclick = logout;
  }
  async function pendingCount() {
    const n = await Promise.all(["player_claims", "draft_claims"].map(t => sb.from(t).select("id", { count: "exact", head: true }).eq("status", "pending")));
    return n.reduce((s, r) => s + (r.count || 0), 0);
  }
  async function reloadData() { await load(); }

  function myPlayer() { return session ? D.players.find(p => p.user_id === session.user.id) : null; }
  function viewMine(part) {
    if (!sb || !session || !me) { location.hash = "#/profil"; return; }
    const p = myPlayer();
    const back = `<a class="back" href="#/profil">◂ Profil</a>`;
    const titles = { odznaky: "Achievements", statistika: "Statistika", historie: "Historie" };
    if (!p) {
      $view.innerHTML = `${back}<h1>${titles[part]}</h1><div class="note">Tvůj účet ještě není spárovaný s nickem z melee.gg. Spáruj ho v <a href="#/nastaveni" style="color:var(--c)">Nastavení</a> a po schválení se ti tu ukáže ${part === "odznaky" ? "všechno, co jsi získal" : "tvoje statistika z turnajů"}.</div>`;
      return;
    }
    const d = playerData(p.id);
    const body = part === "odznaky" ? badgesHTML(badgeStats(p.id, d.myTs))
      : part === "statistika" ? statsHTML(d) + `<h2>Head-to-head</h2>` + h2hHTML(d)
      : historyHTML(d);
    $view.innerHTML = `${back}<div class="phead"><div><h1>${titles[part]}</h1><p class="sub">${esc(me.nick)} · melee: ${esc(p.melee_username)}</p></div>${verifiedEmblem(true)}</div>${body}`;
    bindRowLinks();
  }

  // stáhne znovu všechny soubory webu mimo mezipaměť a načte stránku znovu
  async function updateApp() {
    const btn = document.getElementById("appUpd");
    if (btn) { btn.disabled = true; btn.textContent = "Stahuji…"; }
    const files = ["./", "index.html", "sw.js", "js/fair.js", "js/sfx.js", "css/app.css", "js/app.js", "js/config.js", "js/cyberdice.js", "js/vendor/qrcode.min.js", "js/vendor/dice3d.min.js", "js/vendor/supabase.min.js", "js/legends.js", "js/draft.js", "manifest.webmanifest"];
    let lm = null;
    await Promise.all(files.map(f => fetch(f, { cache: "reload" }).then(r => { if (f === "js/app.js") lm = r.headers.get("last-modified"); }).catch(() => {})));
    try { if ("caches" in window) for (const k of await caches.keys()) await caches.delete(k); } catch (e) {}
    try { await (await navigator.serviceWorker?.getRegistration())?.update(); } catch (e) {} // service worker nesmažeme – nesou ho push notifikace
    if (lm) store.set("appVer", new Date(lm).toISOString());
    const u = new URL(location.href); u.searchParams.set("v", Date.now().toString(36));
    location.replace(u.pathname + u.search + location.hash);
  }

  // ---------------------------------------------------------------- push notifikace (Web Push)
  const push = (() => {
    const ok = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window && !!CFG.vapidPublic;
    const ios = /iP(hone|ad|od)/.test(navigator.userAgent), standalone = matchMedia("(display-mode: standalone)").matches || navigator.standalone;
    const reg = () => navigator.serviceWorker.register("sw.js");
    const key = b64 => { const s = atob((b64 + "=".repeat((4 - b64.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/")); return Uint8Array.from(s, c => c.charCodeAt(0)); };
    const prefs = () => ({ job: store.get("notifOverlay", true), time: store.get("notifTime", true) });
    async function current() { if (!ok) return null; const r = await navigator.serviceWorker.getRegistration(); return r ? r.pushManager.getSubscription() : null; }
    async function save(sub) {
      const j = sub.toJSON();
      const { error } = await sb.from("push_subs").upsert({ endpoint: j.endpoint, user_id: session.user.id, p256dh: j.keys.p256dh, auth: j.keys.auth, prefs: prefs() });
      if (error) throw error;
    }
    async function enable() {
      if (await Notification.requestPermission() !== "granted") throw new Error("denied");
      const r = await reg(); await navigator.serviceWorker.ready;
      const sub = (await r.pushManager.getSubscription()) || await r.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(CFG.vapidPublic) });
      await save(sub);
    }
    async function disable() {
      const sub = await current(); if (!sub) return;
      await sb.from("push_subs").delete().eq("endpoint", sub.endpoint);
      await sub.unsubscribe();
    }
    // po přihlášení: odběr z tohoto zařízení znovu zapíšeme (nový účet, obnovený klíč, změněné přepínače)
    async function sync() {
      if (!ok || !sb || !session || Notification.permission !== "granted") return;
      try { const sub = await current(); if (sub) await save(sub); } catch (e) {}
    }
    async function test() {
      const { data: { session: s } } = await sb.auth.getSession();
      const r = await fetch(`${CFG.supabaseUrl}/functions/v1/push-send`, { method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${s?.access_token}`, apikey: CFG.supabaseKey }, body: JSON.stringify({ test: true }) });
      return r.status;
    }
    if ("serviceWorker" in navigator) reg().catch(() => {}); // offline režim i push
    // odhlášení: na tohle zařízení už nechodí upozornění odhlášeného účtu (po přihlášení je sync() zapíše znovu)
    async function forget() { const sub = await current(); if (sub) await sb.from("push_subs").delete().eq("endpoint", sub.endpoint); }
    return { ok, ios, standalone, current, enable, disable, sync, test, forget };
  })();
  async function logout() { try { await push.forget(); } catch (e) {} await sb.auth.signOut(); }

  async function renderPushBox() {
    const box = document.getElementById("pushBox"); if (!box) return;
    if (!push.ok) {
      box.innerHTML = `<p class="sub" style="font-size:13px">${push.ios && !push.standalone
        ? "Na iPhonu fungují push notifikace jen v appce přidané na plochu: v Safari Sdílet → Přidat na plochu, pak otevři CP77 z plochy."
        : "Tenhle prohlížeč push notifikace nepodporuje."}</p>`; return;
    }
    const on = !!(await push.current()) && Notification.permission === "granted";
    const blocked = Notification.permission === "denied";
    box.innerHTML = `<p class="sub" style="font-size:13px">${on ? "✓ Zapnuto na tomto zařízení. NEW JOB, vyhlášení času a výsledek přijdou i se zavřenou appkou (řídí se přepínači výše)."
      : blocked ? "Notifikace jsou pro cp77.cz v prohlížeči zablokované – povol je v nastavení webu (zámek vedle adresy) a zkus to znovu."
      : "Upozornění přijdou jako normální notifikace i se zavřenou appkou nebo zamčeným telefonem."}</p>
      <div class="refresh">${on ? `<button class="btn ghost" type="button" id="pTest">▶ Poslat zkušební push</button>
        <button class="btn ghost" type="button" id="pOff">Vypnout</button>` : `<button class="btn" type="button" id="pOn">🔔 Zapnout push notifikace</button>`}</div>`;
    const b = id => document.getElementById(id);
    if (b("pOn")) b("pOn").onclick = async e => { e.target.disabled = true; e.target.textContent = "Zapínám…";
      try { await push.enable(); } catch (err) { alert(err.message === "denied" ? "Notifikace nejsou povolené." : "Zapnutí se nepovedlo: " + (err.message || err)); }
      renderPushBox(); };
    if (b("pOff")) b("pOff").onclick = async () => { await push.disable().catch(() => {}); renderPushBox(); };
    if (b("pTest")) b("pTest").onclick = async e => { const t = e.target; t.disabled = true; t.textContent = "Posílám…";
      const st = await push.test().catch(() => 0);
      t.textContent = st === 200 ? "Odesláno – přijde za pár vteřin" : st === 429 ? "Počkej 20 s" : "Nepovedlo se";
      setTimeout(() => { if (t.isConnected) { t.disabled = false; t.textContent = "▶ Poslat zkušební push"; } }, 20000); };
  }

  function viewSettings() {
    if (!sb || !session || !me) { location.hash = "#/profil"; return; }
    $view.innerHTML = `<a class="back" href="#/profil">◂ Profil</a>
      <h1>Nastavení profilu</h1>
      <h2>Nick</h2>${nickFormHTML(me.nick)}
      <h2>Párování s melee.gg</h2><div id="claimBox"><div class="loading">Načítám…</div></div>
      <h2>Upozornění</h2>
      <label class="tgl"><input type="checkbox" id="nOverlay" ${store.get("notifOverlay", true) ? "checked" : ""}><span>Upozornění na zápas<small>karta „NEW JOB“ vpravo dole se stolem a soupeřem, když hraješ turnaj</small></span></label>
      <label class="tgl"><input type="checkbox" id="nTime" ${store.get("notifTime", true) ? "checked" : ""}><span>Vyhlášení času<small>10, 5 a 1 minutu před koncem kola</small></span></label>
      <p class="sub" style="font-size:13px">Nastavení platí pro toto zařízení.</p>
      <h2>Push notifikace</h2><div id="pushBox"><div class="loading">Načítám…</div></div>
      <button class="btn ghost" type="button" id="nDemo">▶ Vyzkoušet upozornění</button>
      <p class="sub" style="font-size:13px;margin-top:6px">Ukáže testovací kartu NEW JOB, vyhlášení času 10 / 5 / 1 min a výsledek (asi 35 s). Nic se neukládá.</p>
      ${me.role === "admin" ? `<h2>Admin: organizátoři</h2><div id="roleBox"><div class="loading">Načítám…</div></div><h2>Admin: body z draftů</h2><div id="drClaims"><div class="loading">Načítám…</div></div><h2>Admin: žádosti o párování</h2><div id="adminBox"><div class="loading">Načítám…</div></div>` : ""}
      <h2>Účet</h2><button class="btn ghost" id="logout">Odhlásit</button>
      <h2>Aplikace</h2>
      <button class="btn ghost" type="button" id="appUpd">⟳ Aktualizovat verzi</button>
      <p class="sub" id="appVer" style="font-size:13px;margin-top:6px">Stáhne nejnovější verzi webu a znovu ho načte.</p>`;
    bindNickForm(() => { location.hash = "#/profil"; });
    document.getElementById("nOverlay").onchange = e => { store.set("notifOverlay", e.target.checked); job.render(); push.sync(); };
    document.getElementById("nTime").onchange = e => { store.set("notifTime", e.target.checked); push.sync(); };
    renderPushBox();
    document.getElementById("nDemo").onclick = () => job.demo();
    document.getElementById("appUpd").onclick = updateApp;
    fetch("js/app.js", { method: "HEAD", cache: "no-store" }).then(r => {
      const lm = r.headers.get("last-modified"), el = document.getElementById("appVer"); if (!lm || !el) return;
      const f = d => d.toLocaleString("cs-CZ", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });
      const live = new Date(lm), mine = new Date(store.get("appVer", 0) || 0);
      el.textContent = `Nejnovější verze: ${f(live)}. ` + (mine >= live ? "Máš ji načtenou." : "Klepni na Aktualizovat verzi.");
    }).catch(() => {});
    document.getElementById("logout").onclick = async () => { await logout(); location.hash = "#/profil"; };
    renderClaimBox();
    if (me.role === "admin") { renderAdminBox(); renderRoleBox(); window.CP77Draft?.adminClaims(document.getElementById("drClaims")); }
  }

  // role organizátora: smí zakládat drafty a používat „Proběhla změna“
  async function renderRoleBox(msg = "") {
    const box = document.getElementById("roleBox"); if (!box) return;
    const { data, error } = await sb.from("profiles").select("user_id,nick,role").order("nick").limit(1000);
    if (error) { box.innerHTML = `<div class="note">Profily se nepodařilo načíst.</div>`; return; }
    const orgs = data.filter(p => p.role === "organizer"), rest = data.filter(p => p.role === "player");
    box.innerHTML = `<p class="sub" style="font-size:13px">Organizátor může zakládat drafty a načíst změny z melee hned.</p>
      ${orgs.length ? `<table class="tbl"><tbody>${orgs.map(p => `<tr><td class="name">${esc(p.nick)}</td><td class="num"><button class="btn ghost small" data-unorg="${p.user_id}">Odebrat</button></td></tr>`).join("")}</tbody></table>` : `<div class="empty" style="padding:12px">Zatím žádný organizátor.</div>`}
      <form id="orgForm" class="nickform"><label for="orgIn">Přidat organizátora</label><div class="nickrow"><input id="orgIn" list="orgNicks" autocomplete="off" placeholder="nick na CP77"><button class="btn" type="submit">Přidat</button></div>
      <datalist id="orgNicks">${rest.map(p => `<option value="${esc(p.nick)}">`).join("")}</datalist><small class="${msg ? "err" : ""}">${esc(msg)}</small></form>`;
    const set = async (id, role) => { const { error } = await sb.rpc("set_role", { target: id, new_role: role }); renderRoleBox(error ? error.message : ""); };
    box.querySelectorAll("[data-unorg]").forEach(b => b.onclick = () => set(b.dataset.unorg, "player"));
    document.getElementById("orgForm").onsubmit = e => { e.preventDefault();
      const v = document.getElementById("orgIn").value.trim().toLowerCase(), p = rest.find(x => x.nick.toLowerCase() === v);
      p ? set(p.user_id, "organizer") : renderRoleBox("Takový nick na CP77 není."); };
  }

  async function renderClaimBox() {
    const box = document.getElementById("claimBox"); if (!box) return;
    const linked = D.players.find(p => p.user_id === session.user.id);
    if (linked) {
      box.innerHTML = `<div class="note">Spárováno s melee nickem <b style="color:var(--y)">${esc(linked.melee_username)}</b> ✓
        <a href="#/hrac/${encodeURIComponent(linked.melee_username)}" style="color:var(--c)">Moje statistiky ▸</a><br>
        Pokud je to omyl, napiš adminovi.</div>`;
      return;
    }
    const { data: claims } = await sb.from("player_claims").select("id,player_id,status,created_at").eq("user_id", session.user.id).order("created_at", { ascending: false }).limit(1);
    const last = claims?.[0];
    if (last?.status === "pending") {
      box.innerHTML = `<div class="note">Žádost o spárování s <b style="color:var(--y)">${esc(M.player[last.player_id]?.melee_username)}</b> čeká na schválení adminem.</div>
        <button class="btn ghost" id="cancelClaim">Zrušit žádost</button>`;
      document.getElementById("cancelClaim").onclick = async () => {
        await sb.from("player_claims").delete().eq("id", last.id); renderClaimBox();
      };
      return;
    }
    const free = D.players.filter(p => !p.user_id).sort((x, y) => x.melee_username.localeCompare(y.melee_username, "cs", { sensitivity: "base" }));
    box.innerHTML = `${last?.status === "rejected" ? `<div class="note" style="border-color:var(--red)">Poslední žádost (${esc(M.player[last.player_id]?.melee_username)}) byla zamítnuta. Zkontroluj, že vybíráš svůj nick.</div>` : ""}
      <p class="sub">Vyber svůj nick z melee.gg. Admin žádost ověří a po schválení se ti v profilu ukážou statistiky.</p>
      <form id="claimForm" class="nickform">
        <label for="claimInput">Můj nick na melee.gg</label>
        <div class="nickrow"><input id="claimInput" list="claimList" autocomplete="off" spellcheck="false" placeholder="začni psát…">
        <button class="btn" type="submit">Odeslat</button></div>
        <datalist id="claimList">${free.map(p => `<option value="${esc(p.melee_username)}">`).join("")}</datalist>
        <small id="claimMsg">Nenašel ses? Nejspíš jsi ještě nehrál turnaj, který je v CP77. Zkus to po dalším turnaji.</small>
      </form>`;
    document.getElementById("claimForm").onsubmit = async e => {
      e.preventDefault();
      const msg = document.getElementById("claimMsg");
      const val = document.getElementById("claimInput").value.trim().toLowerCase();
      const pl = free.find(p => p.melee_username.toLowerCase() === val);
      if (!pl) { msg.textContent = "Vyber nick ze seznamu (případně už je spárovaný)."; msg.className = "err"; return; }
      const meta = session.user.user_metadata || {};
      const { error } = await sb.from("player_claims").insert({ player_id: pl.id, discord_name: meta.full_name || meta.name || null });
      if (error) { msg.textContent = error.code === "23505" ? "Už máš otevřenou žádost nebo spárovaný účet." : "Odeslání se nepovedlo, zkus to znovu."; msg.className = "err"; return; }
      renderClaimBox();
    };
  }

  async function renderAdminBox() {
    const box = document.getElementById("adminBox"); if (!box) return;
    const { data: claims, error } = await sb.from("player_claims").select("id,user_id,player_id,discord_name,created_at").eq("status", "pending").order("created_at");
    if (error) { box.innerHTML = `<div class="note">Žádosti se nepodařilo načíst.</div>`; return; }
    const uids = [...new Set([...(claims || []).map(c => c.user_id), ...D.players.filter(p => p.user_id).map(p => p.user_id)])];
    const nicks = {};
    if (uids.length) { const { data } = await sb.from("profiles").select("user_id,nick").in("user_id", uids); for (const r of data || []) nicks[r.user_id] = r.nick; }
    const linked = D.players.filter(p => p.user_id).sort((x, y) => x.melee_username.localeCompare(y.melee_username, "cs", { sensitivity: "base" }));
    box.innerHTML = `${claims?.length ? claims.map(c => `<div class="card claim">
        <div class="row"><div class="t">${esc(M.player[c.player_id]?.melee_username)}</div><div class="meta">${new Date(c.created_at).toLocaleDateString("cs-CZ")}</div></div>
        <div class="meta"><span>CP77: <b>${esc(nicks[c.user_id] || "?")}</b></span><span>Discord: <b>${esc(c.discord_name || "?")}</b></span></div>
        <div class="claim-btns"><button class="btn" data-ok="${c.id}">Schválit</button><button class="btn ghost" data-no="${c.id}">Zamítnout</button></div>
        <small class="err" id="cerr${c.id}"></small></div>`).join("") : `<div class="empty" style="padding:16px">Žádné čekající žádosti.</div>`}
      <h2>Spárovaní hráči</h2>
      ${linked.length ? `<table class="tbl"><tbody>${linked.map(p => `<tr><td class="name">${esc(p.melee_username)} ✓</td><td>${esc(nicks[p.user_id] || "")}</td>
        <td class="num"><button class="btn ghost small" data-unlink="${p.id}">Zrušit</button></td></tr>`).join("")}</tbody></table>` : `<div class="empty" style="padding:16px">Zatím nikdo.</div>`}`;
    const act = async (fn, args, errEl) => {
      const { error } = await sb.rpc(fn, args);
      if (error) { if (errEl) errEl.textContent = error.message; return; }
      await reloadData(); renderAdminBox();
    };
    box.querySelectorAll("[data-ok]").forEach(b => b.onclick = () => act("approve_claim", { claim_id: +b.dataset.ok }, document.getElementById("cerr" + b.dataset.ok)));
    box.querySelectorAll("[data-no]").forEach(b => b.onclick = () => act("reject_claim", { claim_id: +b.dataset.no }, document.getElementById("cerr" + b.dataset.no)));
    box.querySelectorAll("[data-unlink]").forEach(b => b.onclick = () => {
      const p = M.player[+b.dataset.unlink];
      if (confirm(`Opravdu zrušit párování hráče ${p.melee_username}?`)) act("unlink_player", { p_player_id: p.id });
    });
  }

  function updateUserChip() {
    const chip = document.getElementById("userChip"), nm = document.getElementById("userName");
    if (session) {
      nm.textContent = me ? me.nick : "Zvol si nick";
      chip.classList.toggle("on", !!me);
      chip.classList.toggle("todo", !me);
    } else { nm.textContent = "Přihlásit"; chip.classList.remove("on", "todo"); }
  }

  // ---------------------------------------------------------------- router

  // ================================================================ CP77 TV
  // registrace → seznam přihlášených · live → párování + čas kola · ended → výsledky a nové odznaky
  let tv = null;
  function closeTV() {
    if (!tv) return;
    clearInterval(tv.poll); clearInterval(tv.tick); clearInterval(tv.watch);
    tv.lock?.release?.().catch(() => {});
    tv.el.remove(); document.documentElement.classList.remove("tv-open");
    tv = null;
  }
  async function tvRefresh() {
    if (!tv || !sb) return;
    const id = tv.id;
    const [t, m, r, p] = await Promise.all([
      sb.from("tournaments").select("*").eq("id", id).maybeSingle(),
      sb.from("matches").select("*").eq("tournament_id", id).limit(2000),
      sb.from("tournament_players").select("username").eq("tournament_id", id).limit(1000),
      sb.from("players").select("*").limit(10000),
    ]);
    if (!tv || tv.id !== id || t.error || !t.data) return;
    const was = tv.t?.status;
    tv.t = t.data; tv.matches = m.data || []; tv.regs = (r.data || []).map(x => x.username);
    for (const pl of p.data || []) M.player[pl.id] = { ...M.player[pl.id], ...pl };
    M.playerByName = Object.fromEntries(Object.values(M.player).map(pl => [pl.melee_username.toLowerCase(), pl]));
    if (t.data.status === "ended" && was && was !== "ended") { await load(); }
    tvRender();
  }
  function openTV(id) {
    closeTV();
    const el = document.createElement("div");
    el.className = "tv"; el.setAttribute("role", "region"); el.setAttribute("aria-label", "CP77 TV");
    document.body.append(el); document.documentElement.classList.add("tv-open");
    tv = { id, el, t: M.tour[id] || null, matches: M.matchesByT[id] || [], regs: M.regsByT[id] || [] };
    el.addEventListener("click", e => {
      const a = e.target.closest("[data-tv]")?.dataset.tv;
      if (a === "close") location.hash = `#/turnaj/${id}`;
      if (a === "fs") { const d = document; d.fullscreenElement ? d.exitFullscreen?.() : d.documentElement.requestFullscreen?.().catch(() => {}); }
    });
    navigator.wakeLock?.request("screen").then(l => { if (tv) tv.lock = l; }).catch(() => {});
    const ping = () => { if (tv?.t && tv.t.status !== "ended" && sb) sb.rpc("tv_watch", { tid: id }).then(() => {}, () => {}); };
    ping(); tv.watch = setInterval(ping, 60000);
    let pc = 0; tv.poll = setInterval(() => { if (!rtOk || ++pc % 3 === 0) tvRefresh(); }, 20000);
    tv.tick = setInterval(tvClock, 1000);
    tvRender(); tvRefresh();
  }
  const tvName = pid => esc(pname(pid));
  // QR kódy (knihovna qrcode-generator, MIT – načte se až na TV)
  let qrLib = null;
  function drawQR(root) {
    const els = root.querySelectorAll("[data-qr]"); if (!els.length) return;
    const draw = () => els.forEach(e => { if (e.firstChild) return;
      const q = window.qrcode(0, "M"); q.addData(e.dataset.qr); q.make();
      e.innerHTML = q.createSvgTag({ cellSize: 4, margin: 2, scalable: true }); });
    if (window.qrcode) return draw();
    qrLib ||= new Promise((ok, no) => { const sc = document.createElement("script"); sc.src = "js/vendor/qrcode.min.js"; sc.onload = ok; sc.onerror = no; document.head.append(sc); });
    qrLib.then(draw, () => els.forEach(e => e.parentElement.classList.add("noqr")));
  }
  function tvClock() {
    if (!tv) return;
    const now = new Date();
    tv.el.querySelectorAll("[data-now]").forEach(x => x.textContent = now.toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" }));
    const c = tv.el.querySelector("[data-end]"); if (!c) return;
    const left = new Date(c.dataset.end) - now;
    c.textContent = left > 0 ? fmtLeft(left) : "ČAS!";
    c.parentElement.classList.toggle("warn", left > 0 && left <= 10 * 60000);
    c.parentElement.classList.toggle("over", left <= 0);
    const o = tv.el.querySelector("[data-over]"); if (o) o.textContent = left <= 0 ? `přes čas ${fmtLeft(left)}` : `konec v ${new Date(c.dataset.end).toLocaleTimeString("cs-CZ", { hour: "2-digit", minute: "2-digit" })}`;
  }
  function tvRender() {
    if (!tv) return;
    const t = tv.t;
    if (!t) { tv.el.innerHTML = `<div class="tv-empty">Turnaj se načítá…</div>`; return; }
    const st = t.status || "ended";
    const head = `<header class="tv-head"><div class="tv-brand">CP77<i>TV</i></div>
        <div class="tv-title"><b>${esc(shortName(t))}</b><span>${dateCZ(t.date)} · ${esc(M.venue[t.venue_id]?.name || "")} · ${t.format === "limited" ? "Limited" : "Constructed"}</span></div>
        <div class="tv-st ${st}">${st === "running" ? "● LIVE" : st === "registration" ? "REGISTRACE" : "VÝSLEDKY"}</div>
        <div class="tv-now" data-now></div>
        ${st !== "ended" && sb && isOrg() ? `<button class="tv-btn tv-ref" data-kick="${t.id}" title="Proběhla změna – načíst z melee hned" aria-label="Proběhla změna">⚡</button>` : ""}
        ${st !== "ended" && sb ? `<button class="tv-btn tv-ref" data-refresh="${t.id}" title="Aktualizovat z melee (max. jednou za 2 min)" aria-label="Aktualizovat z melee">↻</button>` : ""}
        <button class="tv-btn" data-tv="fs" title="Celá obrazovka" aria-label="Celá obrazovka">⛶</button>
        <button class="tv-btn" data-tv="close" title="Zavřít TV" aria-label="Zavřít TV">✕</button></header>`;
    tv.el.className = `tv ${st}`;
    tv.el.innerHTML = head + (st === "registration" ? tvReg(t) : st === "running" ? tvLive(t) : tvEnded(t)) +
      `<footer class="tv-foot">cp77.cz · CP77 – Unofficial Cyberpunk TCG CZ · data melee.gg</footer>`;
    tvClock(); startTicker(tv.el); drawQR(tv.el);
  }
  function tvReg(t) {
    const names = tv.regs.slice().sort((a, b) => a.localeCompare(b, "cs", { sensitivity: "base" }));
    const day = new Date(t.date + "T12:00:00").toLocaleDateString("cs-CZ", { weekday: "long", day: "numeric", month: "long" });
    return `<main class="tv-reg">
      <section class="tv-reg-info"><div class="tv-big">${names.length}</div><div class="tv-lbl">${plur(names.length, "přihlášený hráč", "přihlášení hráči", "přihlášených hráčů").replace(/^\d+ /, "")}</div>
        <div class="tv-day">${esc(day)}${t.starts_at ? ` · ${hhmm(t.starts_at)}` : ""}</div>
        ${t.starts_at ? `<div class="tv-start">start <b data-start="${esc(t.starts_at)}"></b></div>` : ""}
        <div class="tv-qr"><div class="qr" data-qr="https://melee.gg/Tournament/View/${t.id}"></div>
          <div class="tv-hint">Registrace na melee.gg<br><b>naskenuj QR</b> nebo melee.gg/Tournament/View/${t.id}</div></div>
        <div class="tv-wait">Turnaj ještě nezačal · TV se po spuštění sama přepne na párování</div></section>
      <section class="tv-names ${names.length > 16 ? "many" : ""}">${names.map((u, i) => `<div style="--i:${i}">${esc(regName(u))}</div>`).join("") || `<div class="tv-none">Zatím nikdo · čekáme na první hráče</div>`}</section>
    </main>`;
  }
  function tvLive(t) {
    const ms = tv.matches;
    const rounds = [...new Set(ms.slice().sort((a, b) => a.round_no - b.round_no).map(m => m.round_name))];
    const cur = t.round_label || rounds[rounds.length - 1];
    const now = ms.filter(m => m.round_name === cur);
    const play = now.filter(m => m.kind === "normal").sort((a, b) => (a.done - b.done) || (a.table_no ?? 999) - (b.table_no ?? 999));
    const byes = now.filter(m => m.kind !== "normal");
    const allDone = now.length && now.every(m => m.done !== false);
    const pair = m => { const w1 = m.done !== false && m.p1_wins > m.p2_wins, w2 = m.done !== false && m.p2_wins > m.p1_wins;
      return `<div class="tv-pair${m.done !== false ? " done" : ""}"><span class="tb">${m.table_no ?? "–"}</span>
        <span class="pa ${w1 ? "w" : ""}">${tvName(m.p1_id)}</span>
        <span class="sc">${m.done !== false ? `${m.p1_wins} : ${m.p2_wins}` : "vs"}</span>
        <span class="pb ${w2 ? "w" : ""}">${tvName(m.p2_id)}</span></div>`; };
    const timer = t.round_ends_at ? `<div class="tv-timer"><b data-end="${esc(t.round_ends_at)}"></b><span data-over></span>
        <small>${t.timer_from_melee ? "časovač z melee" : `${t.round_minutes || ""} min od párování`}</small></div>` : "";
    return `<main class="tv-live">
      <section class="tv-round"><div class="tv-rl">${esc(cur || "Párování")}</div>${timer}
        ${allDone ? `<div class="tv-next">Kolo dohrané · čeká se na další párování</div>` : ""}
        ${ms.some(m => m.done !== false && m.kind === "normal") ? `<div class="tv-sub">Průběžné pořadí</div>${tvStandMini(ms)}` : ""}
        <div class="tv-qr small"><div class="qr" data-qr="https://cp77.cz/#/zapas"></div><div class="tv-hint">Kde hraješ?<br><b>cp77.cz → Můj zápas</b></div></div></section>
      <section class="tv-pairs ${play.length > 8 ? "two" : ""}">
        <div class="tv-ph"><span>Stůl</span><span>Hráč</span><span></span><span>Hráč</span></div>
        ${play.map(pair).join("") || `<div class="tv-none">Párování ještě nejsou</div>`}
        ${byes.map(m => `<div class="tv-bye">${tvName(m.p1_id)} · ${m.kind === "bye" ? "volné kolo (bye)" : "kontumace"}</div>`).join("")}
      </section></main>`;
  }
  function liveTable(ms) {
    const agg = {};
    for (const m of ms) if (m.done !== false) for (const pid of [m.p1_id, m.p2_id]) {
      if (pid == null) continue;
      const o = outcome(m, pid), a = (agg[pid] ||= { pid, p: 0, w: 0, l: 0, d: 0, gw: 0, gl: 0 });
      if (!m.is_top_cut) a.p += pts(o); a[o.r.toLowerCase()]++; a.gw += o.gw; a.gl += o.gl;
    }
    return Object.values(agg).sort((a, b) => b.p - a.p || (b.gw - b.gl) - (a.gw - a.gl) || b.gw - a.gw);
  }
  const tvStandMini = ms => `<ol class="tv-mini">${liveTable(ms).slice(0, 8).map(r => `<li><span>${tvName(r.pid)}</span><b>${r.p}</b><small>${r.w}-${r.d}-${r.l}</small></li>`).join("")}</ol>`;

  // nové úrovně odznaků, které hráči získali právě tímhle turnajem
  function badgeGains(t) {
    const key = x => `${x.date}|${String(x.id).padStart(12, "0")}`, k = key(t);
    const before = D.tournaments.filter(x => key(x) < k), upto = D.tournaments.filter(x => key(x) <= k);
    const out = [];
    for (const r of t._results || []) {
      const mine = ts => ts.filter(x => (M.matchesByT[x.id] || []).some(m => involves(m, r.pid)));
      const b0 = badgeStats(r.pid, mine(before)), b1 = badgeStats(r.pid, mine(upto));
      const gained = b1.filter((b, i) => b.lvl > b0[i].lvl);
      if (gained.length) out.push({ pid: r.pid, gained });
    }
    return out;
  }
  function tvEnded(t0) {
    const t = M.tour[t0.id] || t0, res = t._results || [];
    const pod = res.slice(0, 3), rest = res.slice(3);
    const gains = badgeGains(t);
    return `<main class="tv-ended">
      <section class="tv-stand">
        <div class="tv-podium">${[1, 0, 2].filter(i => pod[i]).map(i => `<div class="pd p${i + 1}"><div class="pn">${tvName(pod[i].pid)}</div>
          <div class="pb"><b>${i + 1}.</b><small>${pod[i].p ?? 0} b · ${pod[i].w ?? 0}-${pod[i].d ?? 0}-${pod[i].l ?? 0}</small></div></div>`).join("")}</div>
        <ol class="tv-rest" start="4">${rest.map(r => `<li><span>${tvName(r.pid)}</span><b>${r.p ?? 0} b</b><small>${r.w ?? 0}-${r.d ?? 0}-${r.l ?? 0}</small></li>`).join("")}</ol>
      </section>
      <section class="tv-gains"><h3>Nové achievementy</h3>
        ${gains.map(g => `<div class="tv-g"><div class="gn">${tvName(g.pid)}${M.player[g.pid]?.user_id ? "" : " <small>(spáruj účet na cp77.cz)</small>"}</div>
          <div class="gb">${g.gained.map(b => `<div class="gi" title="${esc(b.desc)}">${badgeSVG(b, 64)}<b style="color:${RARITY[b.lvl].c}">${esc(b.name)}</b><small>${RARITY[b.lvl].name}</small></div>`).join("")}</div></div>`).join("")
          || `<div class="tv-none">Tentokrát bez nových achievementů</div>`}
      </section></main>`;
  }


  // ================================================================ Můj zápas + upozornění „NEW JOB“
  // Přihlášený a spárovaný hráč: dokud hraje aktivní turnaj, vidí vpravo dole kartu se stolem a soupeřem
  // (ve stylu herního „NEW JOB“); klik vede na #/zapas. Vyhlášení času 10 / 5 / 1 min před koncem kola.
  const opp = (m, pid) => m.p1_id === pid ? m.p2_id : m.p1_id;
  const job = (() => {
    let st = null, timer = null, clock = null, el = null, callEl = null, demoUntil = 0;
    const me = () => myPlayer() || (demoUntil ? { id: -1, melee_username: "ty" } : null);
    async function poll() {
      const p = me();
      if (Date.now() < demoUntil) return; // běží test upozornění
      if (!sb || !p || document.visibilityState === "hidden") return;
      const { data: ts } = await sb.from("tournaments").select("*").in("status", ["registration", "running"]);
      let cur = null;
      const run = (ts || []).filter(t => t.status === "running");
      if (run.length) {
        const { data: ms } = await sb.from("matches").select("*").in("tournament_id", run.map(t => t.id)).or(`p1_id.eq.${p.id},p2_id.eq.${p.id}`);
        for (const t of run) {
          const mine = (ms || []).filter(m => m.tournament_id === t.id);
          if (!mine.length) continue;
          const order = m => [m.round_no >= 80 ? 1 : 0, m.round_no];
          mine.sort((a, b) => order(b)[0] - order(a)[0] || order(b)[1] - order(a)[1]);
          cur = { t, m: mine[0], all: mine };
          break;
        }
      }
      if (!cur) {
        const reg = (ts || []).filter(t => t.status === "registration");
        if (reg.length) {
          const { data: rg } = await sb.from("tournament_players").select("tournament_id").in("tournament_id", reg.map(t => t.id)).ilike("username", p.melee_username);
          const mineReg = reg.filter(t => (rg || []).some(r => r.tournament_id === t.id)).sort((a, b) => (a.starts_at || a.date).localeCompare(b.starts_at || b.date));
          if (mineReg[0]) cur = { t: mineReg[0], reg: true };
        }
      }
      // nové párování (nové kolo nebo nový stůl) → upozornění se znovu vysune
      const key = cur?.m ? `${cur.t.id}:${cur.m.round_name}:${cur.m.table_no}:${cur.m.done}` : cur?.reg ? `reg:${cur.t.id}` : "";
      const fresh = key && key !== store.get("jobKey", "");
      if (fresh) { store.set("jobKey", key); store.set("jobMin", false); if (cur?.m && !cur.m.done) navigator.vibrate?.([60, 40, 60]); }
      st = cur ? { ...cur, fresh } : null;
      // dokud hraju (nebo turnaj brzy začne), držím živé stahování z melee
      if (cur && (!cur.reg || (cur.t.starts_at && new Date(cur.t.starts_at) - Date.now() < 30 * 60000))) sb.rpc("tv_watch", { tid: cur.t.id }).then(() => {}, () => {});
      render();
      if (location.hash === "#/zapas") viewJob();
    }
    function start() {
      clearInterval(timer); clearInterval(clock);
      if (!sb || !session || !me()) { st = null; render(); return; }
      let pc = 0; poll(); timer = setInterval(() => { if (!rtOk || ++pc % 3 === 0) poll(); }, 30000);
      clock = setInterval(tick, 1000);
    }
    document.addEventListener("visibilitychange", () => { if (timer && document.visibilityState === "visible") poll(); });
    function state() { return st; }
    // karta vpravo dole
    function render() {
      const show = st && (store.get("notifOverlay", true) || Date.now() < demoUntil) && (!st.reg || (st.t.starts_at && new Date(st.t.starts_at) - Date.now() < 60 * 60000));
      if (!show) { el?.remove(); el = null; return; }
      if (!el) { el = document.createElement("a"); el.className = "job"; el.href = "#/zapas"; document.body.append(el); }
      const t = st.t, m = st.m, p = me();
      let head = "NEW JOB", title = "", line = "", cls = "";
      if (st.reg) { head = "UPCOMING JOB"; title = `START ${hhmm(t.starts_at)}`; line = `<span class="k">IN</span><b data-start="${esc(t.starts_at)}"></b>`; cls = "up"; }
      else if (m.kind === "bye") { title = "BYE"; line = `<span class="k">VS</span><b>volné kolo</b>`; }
      else if (m.done) {
        const o = outcome(m, p.id); head = "JOB COMPLETE"; cls = o.r === "W" ? "won" : o.r === "L" ? "lost" : "draw";
        title = `${o.r === "W" ? "VÝHRA" : o.r === "L" ? "PROHRA" : "REMÍZA"} ${o.gw}:${o.gl}`; line = `<span class="k">··</span><b>čekej na další kolo</b>`;
      } else { title = `TABLE ${m.table_no ?? "–"}`; line = `<span class="k">VS</span><b>${esc(pname(opp(m, p.id)))}</b>`; }
      el.className = `job ${cls}${st.fresh ? " fresh" : ""}${store.get("jobMin", false) ? " min" : ""}`;
      el.innerHTML = `<div class="job-conn">CP77 // ${esc(st.reg ? shortName(t) : (m.round_name || ""))}</div>
        <div class="job-ico" aria-hidden="true"><svg viewBox="0 0 40 60"><path d="M6 2h22l10 10v46H6z"/><path class="s" d="M12 14h14M12 22h18M12 30h10"/><circle class="s" cx="22" cy="44" r="7"/></svg></div>
        <div class="job-body"><div class="job-new"><span class="plus">+</span>${head}</div><div class="job-title">${title}</div><div class="job-vs">${line}</div></div>
        <button class="job-x" type="button" aria-label="${store.get("jobMin", false) ? "Rozbalit" : "Sbalit"}">${store.get("jobMin", false) ? "▸" : "–"}</button>`;
      el.setAttribute("aria-label", `${head}: ${el.querySelector(".job-title").textContent}, ${el.querySelector(".job-vs").textContent}`);
      st.fresh = false;
      tick();
    }
    document.addEventListener("click", e => {
      const x = e.target.closest(".job-x"); if (!x) return;
      e.preventDefault(); e.stopPropagation(); store.set("jobMin", !store.get("jobMin", false)); render();
    }, true);
    // vyhlášení času 10 / 5 / 1 min (jen dokud můj zápas běží)
    function tick() {
      document.querySelectorAll(".job [data-start]").forEach(e => e.textContent = untilTxt(e.dataset.start).replace(/^za /, ""));
      if (Date.now() < demoUntil || !st?.m || st.m.done || !st.t.round_ends_at || !store.get("notifTime", true)) return;
      const left = new Date(st.t.round_ends_at) - Date.now();
      for (const min of [10, 5, 1]) {
        if (left <= min * 60000 && left > (min * 60000 - 45000)) {
          const k = `tc:${st.t.id}:${st.m.round_name}:${min}`;
          if (sessionStorage.getItem(k)) continue;
          sessionStorage.setItem(k, "1");
          timeCall(min);
        }
      }
    }
    function timeCall(min) {
      callEl?.remove();
      callEl = document.createElement("div");
      callEl.className = "tcall"; callEl.setAttribute("role", "alert");
      callEl.innerHTML = `<div class="tc-h">TIME CALL</div><div class="tc-t">${min === 1 ? "POSLEDNÍ MINUTA" : `ZBÝVÁ ${min} MINUT`}</div><div class="tc-s">${esc(st.m.round_name || "")} · stůl ${st.m.table_no ?? "–"}</div>`;
      document.body.append(callEl);
      navigator.vibrate?.(min === 1 ? [200, 80, 200, 80, 200] : [150, 80, 150]);
      const me2 = callEl; setTimeout(() => me2.remove(), 7000);
    }
    // test upozornění na vlastním telefonu: NEW JOB → TIME CALL 10 / 5 / 1 → JOB COMPLETE (cca 35 s), nic se neukládá
    function demo() {
      const p = me() || { id: -1 };
      demoUntil = Date.now() + 45000;
      const others = D.players.filter(x => x.id !== p.id);
      const o = others[Math.floor(Math.random() * others.length)]?.id ?? null;
      const today = new Date().toLocaleDateString("sv-SE");
      const m = { tournament_id: 0, round_name: "Kolo 2 (test)", round_no: 2, table_no: 3, p1_id: p.id, p2_id: o, p1_wins: 0, p2_wins: 0, draws: 0, kind: "normal", done: false };
      st = { t: { id: 0, name: "TEST – Night City Brawl", status: "running", venue_id: D.venues[0]?.id, date: today,
        round_ends_at: new Date(Date.now() + 10.5 * 60000).toISOString() }, m, all: [m], fresh: true };
      store.set("jobMin", false);
      navigator.vibrate?.([60, 40, 60]);
      render();
      const at = (ms, fn) => setTimeout(() => { if (Date.now() < demoUntil) fn(); }, ms);
      at(5000, () => timeCall(10)); at(13000, () => timeCall(5)); at(21000, () => timeCall(1));
      at(30000, () => { st = { ...st, m: { ...m, done: true, p1_wins: 2, p2_wins: 1 }, fresh: true }; navigator.vibrate?.(40); render(); });
      setTimeout(() => { demoUntil = 0; st = null; render(); poll(); }, 45000);
    }
    return { start, render, state, poll, demo };
  })();

  function viewJob() {
    if (!sb) return notFound();
    if (!session) { $view.innerHTML = `<h1>Můj zápas</h1><div class="empty">Přihlas se a spáruj účet s melee, pak tu uvidíš svůj stůl a soupeře.<br><br><a class="btn" href="#/profil">Přihlásit</a></div>`; return; }
    const p = myPlayer();
    if (!p) { $view.innerHTML = `<h1>Můj zápas</h1><div class="empty">Nejdřív spáruj svůj účet s melee nickem v nastavení profilu.<br><br><a class="btn" href="#/nastaveni">Nastavení</a></div>`; return; }
    const s = job.state();
    if (!s) {
      $view.innerHTML = `<h1>Můj zápas</h1><p class="sub">${esc(pname(p.id))}</p><div class="empty">Teď nehraješ žádný turnaj.<br>Jakmile se přihlásíš na turnaj v melee a začne, uvidíš tu svůj stůl a soupeře.</div>
        ${D.live.filter(t => t.status === "registration").length ? `<h2>Nadcházející turnaje</h2>${D.live.filter(t => t.status === "registration").map(t => `<a class="card registration" href="#/turnaj/${t.id}"><div class="row"><div class="t">${esc(shortName(t))}</div>${stTag(t)}</div><div class="meta"><span>${dateCZ(t.date)}${t.starts_at ? ` · ${hhmm(t.starts_at)}` : ""}</span><span>${esc(M.venue[t.venue_id]?.name)}</span></div></a>`).join("")}` : ""}`;
      return;
    }
    const t = s.t;
    if (s.reg) {
      $view.innerHTML = `<h1>Můj zápas</h1><p class="sub">${esc(shortName(t))} · ${esc(M.venue[t.venue_id]?.name || "")}</p>
        <div class="myjob up"><div class="mj-h">Jsi přihlášený</div><div class="mj-big">${t.starts_at ? `START ${hhmm(t.starts_at)}` : dateCZ(t.date)}</div>
        ${t.starts_at ? `<div class="mj-sub">začátek <b data-start="${esc(t.starts_at)}"></b></div>` : ""}</div>
        <a class="btn ghost" href="#/turnaj/${t.id}">Detail turnaje ▸</a>`;
      startTicker($view); return;
    }
    const m = s.m, o = opp(m, p.id);
    const past = s.all.slice(1).map(x => { const r = outcome(x, p.id);
      return `<div class="mj-row"><span>${esc(x.round_name)}</span><span>${x.kind === "bye" ? "bye" : esc(pname(r.opp))}</span><b class="${r.r}">${x.kind === "bye" ? "V" : `${r.gw}:${r.gl}`}</b></div>`; }).join("");
    $view.innerHTML = `<h1>Můj zápas</h1><p class="sub">${esc(shortName(t))} · ${esc(m.round_name || "")}</p>
      <div class="myjob${m.done ? " done" : ""}">
        <div class="mj-h">${m.kind === "bye" ? "Volné kolo" : m.done ? "Dohráno" : "Hraješ u stolu"}</div>
        <div class="mj-big">${m.kind === "bye" ? "BYE" : `TABLE ${m.table_no ?? "–"}`}</div>
        ${m.kind !== "bye" ? `<div class="mj-vs"><span>VS</span><a href="#/hrac/${encodeURIComponent(M.player[o]?.melee_username || "")}">${esc(pname(o))}</a></div>` : ""}
        ${m.done && m.kind !== "bye" ? `<div class="mj-res">${(r => `${r.r === "W" ? "Výhra" : r.r === "L" ? "Prohra" : "Remíza"} ${r.gw}:${r.gl}`)(outcome(m, p.id))}</div>` : ""}
        ${t.round_ends_at && !m.done ? `<div class="mj-time"><b data-cd="${esc(t.round_ends_at)}">–</b><span>do konce kola</span></div>` : ""}
      </div>
      ${refreshBtn(t)}
      ${past ? `<h2>Předchozí kola</h2><div class="mj-past">${past}</div>` : ""}
      <a class="btn ghost" href="#/turnaj/${t.id}" style="margin-top:12px">Celé párování ▸</a>`;
    const el2 = $view.querySelector("[data-cd]");
    if (el2) { const tk = () => { if (!el2.isConnected) return clearInterval(timerInt); el2.textContent = fmtLeft(new Date(el2.dataset.cd) - Date.now()); };
      clearInterval(timerInt); timerInt = setInterval(tk, 1000); tk(); }
  }

  function notFound() { $view.innerHTML = `<div class="empty">Tady nic není, choombo.<br><br><a class="btn ghost" href="#/hraci">Zpět</a></div>`; }
  function bindRowLinks() { $view.querySelectorAll("tr[data-href]").forEach(tr => tr.addEventListener("click", e => { if (!e.target.closest("a")) location.hash = tr.dataset.href; })); }

  // displej nezhasne, dokud je otevřený nástroj nebo TV (Screen Wake Lock)
  const screenWake = (() => {
    let lock = null, want = false;
    async function get() {
      if (!want || lock || document.visibilityState !== "visible" || !navigator.wakeLock) return;
      try { lock = await navigator.wakeLock.request("screen"); lock.addEventListener("release", () => { lock = null; }); } catch { lock = null; }
    }
    document.addEventListener("visibilitychange", get);
    return { set(v) { want = !!v; if (want) get(); else { lock?.release().catch(() => {}); lock = null; } } };
  })();
  function route() {
    clearInterval(timerInt);
    const [, a = "hraci", b] = (location.hash || "#/hraci").split("/").map(x => { try { return decodeURIComponent(x); } catch { return x; } });
    screenWake.set((a === "tools" && ["cyberdice", "legendy", "casomira"].includes(b)) || a === "tv" || a === "draft" || a === "drafttv");
    if (!(a === "tools" && b === "cyberdice")) window.CyberDice?.close();
    if (a !== "tv") closeTV();
    if (a !== "drafttv") window.CP77Draft?.closeTV();
    const tab = { turnaj: "turnaje", draft: "turnaje", drafttv: "turnaje", hrac: "hraci", nastaveni: "profil" }[a] || a;
    document.querySelectorAll(".bottomnav a").forEach(x => x.classList.toggle("on", x.dataset.tab === tab));
    ({ turnaje: viewTournaments, draft: () => window.CP77Draft ? CP77Draft.view(b) : notFound(), drafttv: () => { window.CP77Draft ? CP77Draft.openTV(+b) : notFound(); }, turnaj: () => viewTournament(+b), hraci: viewPlayers, hrac: () => viewPlayer(b),
       meta: () => ["news", "tier", "turnaje"].includes(b) ? viewMetaNews(b) : b === "komunita" ? viewMeta() : b === "spoilery" ? viewSpoilers() : viewMetaWheel(), tv: () => { viewTournament(+b); openTV(+b); }, tools: () => b === "cyberdice" ? viewDice() : b === "casomira" ? viewTools() : b === "legendy" ? viewLegends() : (viewTools(), openToolsWheel(() => location.replace("#/tools/casomira"))), profil: () => b ? viewMine(b) : viewProfile(), nastaveni: viewSettings, zapas: viewJob }[a] || notFound)();
    $view.scrollTop = 0;
  }

  window.CP77Draft?.init({ sb, $view, esc, store, notFound, isOrg, TV_SVG, drawQR, fetchAll,
    // z draftu rovnou do Randocallu; když už tam tyhle legendy jsou, rozehraná hra zůstane
    toRandocall: d => {
      const now = store.get("legendsDeck", null);
      if (!(now?.draft === d.draft && now.name === d.name)) {
        const ids = d.legends.slice(); for (let i = 2; i > 0; i--) { const a = new Uint32Array(1); crypto.getRandomValues(a); const j = a[0] % (i + 1); [ids[i], ids[j]] = [ids[j], ids[i]]; }
        store.set("legendsDeck", { ids, name: d.name, draft: d.draft }); store.set("legends", null); store.set("legendsEd", []);
      }
      location.hash = "#/tools/legendy";
    }, session: () => session, me: () => me,
    venues: () => D.venues, venue: id => M.venue[id]?.name || "Jinde" });

  (async () => {
    try { await load(); }
    catch (e) {
      console.error(e);
      // bez internetu (nebo když Supabase neodpovídá): nástroje jedou dál, data se doplní po obnovení stránky
      OFFLINE = true; await load(true);
      const bar = document.createElement("button");
      bar.type = "button"; bar.className = "offbar";
      bar.textContent = (navigator.onLine === false ? "Jsi offline – Tools fungují, data se načtou, až bude internet." : "Data se nepodařilo načíst – Tools fungují dál.") + " (klepni pro obnovení)";
      bar.onclick = () => location.reload();
      document.body.append(bar);
      if (!location.hash || location.hash === "#/hraci") location.replace("#/tools");
    }
    if (sb) {
      // návrat z Discordu: ?code=... vymění supabase-js za session, pak adresu uklidíme
      const back = new URLSearchParams(location.search);
      if (back.has("code") || back.has("error")) {
        const { data } = await sb.auth.getSession();
        if (!data.session && back.has("code")) { try { await sb.auth.exchangeCodeForSession(back.get("code")); } catch (e) { console.warn(e); } }
        history.replaceState(null, "", HOME + (store.get("afterLogin", "#/profil")));
        store.set("afterLogin", null);
      }
      try { session = (await sb.auth.getSession()).data.session; await loadMe(); } catch (e) { console.warn(e); }
      sb.auth.onAuthStateChange((_e, s) => {
        const changed = (s?.user?.id || null) !== (session?.user?.id || null);
        session = s;
        if (!changed) return;
        loadMe().then(() => { updateUserChip(); job.start(); push.sync(); window.CP77Draft?.invite(); if (/^#\/(profil|turnaje|draft)/.test(location.hash)) route(); });
      });
      if (session && !me && !OFFLINE && !location.hash.startsWith("#/profil")) location.hash = "#/profil";
    }
    updateUserChip();
    job.start(); push.sync();
    document.addEventListener("click", e => {
      const pr = e.target.closest('a[href="#/profil"]');
      if (pr && session && me && !pr.classList.contains("back")) { e.preventDefault(); openProfileWheel(); return; }
      const tl = e.target.closest('a[href="#/tools"]');
      if (tl && location.hash !== "#/tools") { e.preventDefault(); if (!location.hash.startsWith("#/tools/cyberdice")) diceFrom = location.hash || "#/hraci"; openToolsWheel(); return; }
      const a = e.target.closest('a[href="#/meta"]');
      if (!a || location.hash === "#/meta") return;
      e.preventDefault(); openMetaWheel();
    });
    window.addEventListener("hashchange", route);
    route();
    startRealtime();
    window.CP77Draft?.start();
    checkVersion();
  })();
})();
