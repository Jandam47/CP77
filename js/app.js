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
  async function load() {
    if (sb) {
      const q = t => sb.from(t).select("*").limit(10000);
      const [v, p, t, m, s] = await Promise.all(["venues", "players", "tournaments", "matches", "standings"].map(q));
      for (const r of [v, p, t, m, s]) if (r.error) throw r.error;
      Object.assign(D, { venues: v.data, players: p.data, tournaments: t.data, matches: m.data, standings: s.data });
    } else {
      Object.assign(D, await (await fetch("js/snapshot.json")).json());
    }
    D.tournaments.sort((a, b) => b.date.localeCompare(a.date));
    M.nickByUser = {};
    const linkedIds = D.players.filter(p => p.user_id).map(p => p.user_id);
    if (sb && linkedIds.length) {
      const { data } = await sb.from("profiles").select("user_id,nick").in("user_id", linkedIds);
      for (const r of data || []) M.nickByUser[r.user_id] = r.nick;
    }
    M.venue = Object.fromEntries(D.venues.map(v => [v.id, v]));
    M.player = Object.fromEntries(D.players.map(p => [p.id, p]));
    M.playerByName = Object.fromEntries(D.players.map(p => [p.melee_username.toLowerCase(), p]));
    M.tour = Object.fromEntries(D.tournaments.map(t => [t.id, t]));
    M.matchesByT = {};
    for (const m of D.matches) (M.matchesByT[m.tournament_id] ||= []).push(m);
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
  function filtersHTML(f) {
    const quarters = [...new Set(D.tournaments.map(t => quarterOf(t.date)))].sort().reverse();
    return `<div class="filters">
      ${segHTML("period", "Období", [["all", "Celkem"], ...quarters.map(q => [q, qLabel(q)])], f.period)}
      ${segHTML("format", "Formát", [["all", "Vše"], ["constructed", "Constructed"], ["limited", "Limited"]], f.format)}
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

  const fmtTag = f => f === "limited" ? `<span class="tag l">Limited</span>` : `<span class="tag c">Constructed</span>`;
  const dateCZ = d => new Date(d + "T12:00:00").toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric", year: "numeric" });
  const monthCZ = d => new Date(d + "T12:00:00").toLocaleDateString("cs-CZ", { month: "long", year: "numeric" });

  // ---------------------------------------------------------------- views
  function viewPlayers() {
    const f = { ...defaultFilters(), ...store.get("f-players", {}) };
    const render = () => {
      const ts = filterTournaments(f);
      const rows = leaderboard(ts);
      $view.innerHTML = `
        <h1>Žebříček</h1>
        <p class="sub">Výhra a bye 3 body · remíza 1 bod · počítá se i top cut</p>
        ${filtersHTML(f)}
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
        <p class="sub" style="margin-top:12px">${ts.length} turnajů · ${rows.length} hráčů</p>`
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
      $view.innerHTML = `<h1>Turnaje</h1><p class="sub">Výsledky stažené z melee.gg</p>${filtersHTML(f)}
        ${ts.map(t => {
          const m = monthCZ(t.date), head = m !== lastMonth ? `<div class="month">${esc(m)}</div>` : "";
          lastMonth = m;
          return head + `<a class="card" href="#/turnaj/${t.id}">
            <div class="row"><div class="t">${esc(shortName(t))}</div>${t._winner != null ? `<div class="win">🏆 ${esc(pname(t._winner))}</div>` : ""}</div>
            <div class="meta"><span>${dateCZ(t.date)}</span><span>${esc(M.venue[t.venue_id]?.name)}</span><span>${t.player_count ?? "?"} hráčů</span>${fmtTag(t.format)}</div>
          </a>`;
        }).join("") || `<div class="empty">Žádné turnaje.</div>`}`;
      bindFilters(f, "f-tours", render);
    };
    render();
  }

  function shortName(t) {
    return t.name.replace(/\s*[-–|]\s*Wombat Games( Pardubice)?\s*$/i, "").replace(/\s*@Tolarie!?\s*$/i, "")
      .replace(/^Cyberpunk TCG\s*[-–]\s*/i, "").replace(/ - Cyberpunk TCG$/i, "").replace(/ clone$/i, "").trim();
  }

  function viewTournament(id) {
    const t = M.tour[id];
    if (!t) return notFound();
    const ms = M.matchesByT[t.id] || [];
    const res = t._results;
    const official = !!M.standByT[t.id]?.length;
    const rounds = [...new Set(ms.map(m => m.round_name))];
    $view.innerHTML = `
      <a class="back" href="#/turnaje">◂ Turnaje</a>
      <h1>${esc(shortName(t))}</h1>
      <p class="sub">${dateCZ(t.date)} · ${esc(M.venue[t.venue_id]?.name)} · ${fmtTag(t.format)} ·
        <a href="https://melee.gg/Tournament/View/${t.id}" target="_blank" rel="noopener" style="color:var(--c)">melee.gg ↗</a></p>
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

  function matchHTML(m) {
    if (m.kind === "bye") return `<div class="match"><div class="bye">${plink(m.p1_id)} – volné kolo (bye, výhra)</div></div>`;
    if (m.kind === "forfeit") return `<div class="match"><div class="bye">${plink(m.p1_id)} – prohra kontumací</div></div>`;
    const w1 = m.p1_wins > m.p2_wins, w2 = m.p2_wins > m.p1_wins;
    return `<div class="match"><div class="p r ${w1 ? "w" : ""}">${plink(m.p1_id)}</div>
      <div class="s">${m.p1_wins} : ${m.p2_wins}${m.draws ? `<small style="color:var(--mute)"> (${m.draws})</small>` : ""}</div>
      <div class="p ${w2 ? "w" : ""}">${plink(m.p2_id)}</div></div>`;
  }

  function viewPlayer(name) {
    const p = M.playerByName[String(name).toLowerCase()];
    if (!p) return notFound();
    const pid = p.id;
    const myTs = D.tournaments.filter(t => (M.matchesByT[t.id] || []).some(m => involves(m, pid)));
    const all = leaderboard(D.tournaments);
    const me = all.find(r => r.pid === pid) || { pts: 0, w: 0, d: 0, l: 0, gw: 0, gl: 0, ev: new Set(), wins: 0 };
    const rankAll = all.findIndex(r => r.pid === pid) + 1;
    const fmtStats = fmt => leaderboard(D.tournaments.filter(t => t.format === fmt)).find(r => r.pid === pid);
    const c = fmtStats("constructed"), l = fmtStats("limited");
    // head to head
    const h2h = {};
    for (const t of myTs) for (const m of M.matchesByT[t.id]) if (involves(m, pid)) {
      const o = outcome(m, pid); if (o.opp == null) continue;
      const h = (h2h[o.opp] ||= { opp: o.opp, w: 0, d: 0, l: 0 }); h[o.r.toLowerCase()]++;
    }
    const h2hRows = Object.values(h2h).sort((a, b) => (b.w + b.d + b.l) - (a.w + a.d + a.l) || b.w - a.w);
    const ach = achievements(pid, myTs, all);

    $view.innerHTML = `
      <a class="back" href="#/hraci">◂ Žebříček</a>
      <h1>${esc(pname(pid))}</h1>
      <p class="sub">${rankAll ? `#${rankAll} v celkovém žebříčku` : "Zatím bez bodů"} · melee: ${esc(p.melee_username)}
        ${p.user_id ? `<br><span class="ver-line">✓ Ověřený hráč${M.nickByUser[p.user_id] && M.nickByUser[p.user_id] !== p.melee_username ? ` · na CP77 jako ${esc(M.nickByUser[p.user_id])}` : ""}</span>` : ""}</p>
      <div class="tiles">
        <div class="tile"><b>${me.pts}</b><span>Body</span></div>
        <div class="tile"><b>${me.ev.size}</b><span>Turnaje</span></div>
        <div class="tile"><b>${me.wins}</b><span>Výhry turnajů</span></div>
        <div class="tile"><b>${me.w}-${me.d}-${me.l}</b><span>V-R-P</span></div>
        <div class="tile"><b>${winPct(me)}</b><span>Úspěšnost</span></div>
      </div>
      <div class="tiles">
        <div class="tile"><b>${c ? c.pts : 0}</b><span>Constructed body</span></div>
        <div class="tile"><b>${l ? l.pts : 0}</b><span>Limited body</span></div>
      </div>
      <h2>Achievementy</h2>
      <div class="ach">${ach.map(a => `<div class="${a.ok ? "" : "off"}"><b>${a.ok ? "◆" : "◇"} ${esc(a.name)}</b><small>${esc(a.desc)}</small></div>`).join("")}</div>
      <h2>Head-to-head</h2>
      ${h2hRows.length ? `<table class="tbl"><thead><tr><th>Soupeř</th><th class="num">V</th><th class="num">R</th><th class="num">P</th></tr></thead><tbody>
        ${h2hRows.map(h => `<tr class="link" data-href="#/hrac/${encodeURIComponent(M.player[h.opp].melee_username)}">
          <td class="name">${esc(pname(h.opp))}</td>
          <td class="num" style="color:var(--y)">${h.w}</td><td class="num">${h.d}</td><td class="num" style="color:var(--red)">${h.l}</td></tr>`).join("")}
      </tbody></table>` : `<div class="empty">Zatím žádné zápasy.</div>`}
      <h2>Turnaje</h2>
      ${myTs.map(t => {
        const pos = t._results.findIndex(r => r.pid === pid) + 1;
        const rr = t._results.find(r => r.pid === pid) || {};
        return `<a class="card" href="#/turnaj/${t.id}"><div class="row"><div class="t">${esc(shortName(t))}</div>
          <div class="win">${pos === 1 ? "🏆 " : ""}${pos}. místo</div></div>
          <div class="meta"><span>${dateCZ(t.date)}</span><span>${esc(M.venue[t.venue_id]?.name)}</span>${fmtTag(t.format)}<span>${rr.w ?? 0}-${rr.d ?? 0}-${rr.l ?? 0}</span></div></a>`;
      }).join("")}`;
    bindRowLinks();
  }
  const winPct = r => { const n = r.w + r.d + r.l; return n ? Math.round((r.w / n) * 100) + " %" : "–"; };

  function achievements(pid, myTs, all) {
    const chrono = [...myTs].sort((a, b) => a.date.localeCompare(b.date));
    const venues = new Set(myTs.map(t => t.venue_id)), formats = new Set(myTs.map(t => t.format));
    const wins = myTs.filter(t => t._winner === pid).length;
    let flawless = false, ironman = false, topcut = false, revenge = false, giant = false;
    const lostTo = new Set();
    const leader = all[0]?.pid;
    for (const t of chrono) {
      const ms = (M.matchesByT[t.id] || []).filter(m => involves(m, pid));
      const os = ms.map(m => outcome(m, pid));
      const played = os.filter(o => !o.bye && !o.forfeit);
      if (played.length >= 2 && played.every(o => o.r === "W" && o.gl === 0)) flawless = true;
      if (played.length >= 5) ironman = true;
      if (ms.some(m => m.is_top_cut)) topcut = true;
      for (const o of os) {
        if (o.opp == null) continue;
        if (o.r === "W" && lostTo.has(o.opp)) revenge = true;
        if (o.r === "W" && o.opp === leader && pid !== leader) giant = true;
        if (o.r === "L") lostTo.add(o.opp);
      }
    }
    return [
      { name: "Choom", desc: "Odehraj první turnaj", ok: myTs.length >= 1 },
      { name: "Regular", desc: "Odehraj 5 turnajů", ok: myTs.length >= 5 },
      { name: "Veterán", desc: "Odehraj 10 turnajů", ok: myTs.length >= 10 },
      { name: "Champion", desc: "Vyhraj turnaj", ok: wins >= 1 },
      { name: "Legenda", desc: "Vyhraj 5 turnajů", ok: wins >= 5 },
      { name: "Flawless", desc: "Turnaj bez jediné prohrané hry", ok: flawless },
      { name: "Top Cut", desc: "Postup do top cutu", ok: topcut },
      { name: "Revenge", desc: "Poraz hráče, se kterým jsi dřív prohrál", ok: revenge },
      { name: "Giant Slayer", desc: "Poraz lídra celkového žebříčku", ok: giant },
      { name: "Iron Merc", desc: "Odehraj 5+ zápasů na jednom turnaji", ok: ironman },
      { name: "Both Worlds", desc: "Hraj constructed i limited", ok: formats.size >= 2 },
      { name: "Tourist", desc: "Hraj ve dvou různých hernách", ok: venues.size >= 2 },
    ];
  }

  function viewMeta() {
    const byFmt = f => D.tournaments.filter(t => t.format === f).length;
    const byVenue = D.venues.map(v => [v.name, D.tournaments.filter(t => t.venue_id === v.id).length]);
    $view.innerHTML = `<a class="back" href="#/meta">◂ Meta</a><h1>Komunita</h1><p class="sub">CP77 v číslech</p>
      <div class="tiles">
        <div class="tile"><b>${D.tournaments.length}</b><span>Turnajů</span></div>
        <div class="tile"><b>${D.matches.filter(m => m.kind === "normal").length}</b><span>Zápasů</span></div>
        <div class="tile"><b>${D.players.length}</b><span>Hráčů</span></div>
        <div class="tile"><b>${byFmt("constructed")}</b><span>Constructed</span></div>
        <div class="tile"><b>${byFmt("limited")}</b><span>Limited</span></div>
        ${byVenue.map(([n, c]) => `<div class="tile"><b>${c}</b><span>${esc(n)}</span></div>`).join("")}
      </div>
      <h2>Připravujeme</h2>
      <div class="note">Decklisty k turnajům, nejhranější barvy a legendy, úspěšnost decků a card pool z limitedů (co se otevřelo a kdo si to vzal).</div>`;
  }

  // ---------------------------------------------------------------- meta: choose wheel + Meta News
  function viewMetaWheel() {
    const opts = [
      { href: "#/meta/news", t: "Meta News", d: "Tier list, decky a turnaje ze světa", ico: "M3 4h18v12H7l-4 4V4Zm4 4v2h10V8H7Zm0 4v2h7v-2H7Z" },
      { href: "#/meta/komunita", t: "Komunita", d: "CP77 v číslech", ico: "M3 21V11h4v10H3Zm7 0V3h4v18h-4Zm7 0v-7h4v7h-4Z" },
    ];
    $view.innerHTML = `<div class="wheel-wrap">
      <div class="wheel" style="--n:${opts.length}">
        <div class="wheel-core"><span>META</span><small>vyber</small></div>
        ${opts.map((o, i) => `<a class="wheel-opt" href="${o.href}" style="--i:${i}">
          <svg viewBox="0 0 24 24"><path d="${o.ico}"/></svg><b>${o.t}</b><small>${o.d}</small></a>`).join("")}
      </div></div>`;
  }

  let RADAR = null;
  async function loadRadar() {
    if (RADAR) return RADAR;
    const r = await fetch("data/meta-radar.json?d=" + new Date().toISOString().slice(0, 10), { cache: "no-cache" });
    if (!r.ok) throw new Error("radar " + r.status);
    RADAR = await r.json();
    return RADAR;
  }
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

  async function viewMetaNews() {
    $view.innerHTML = `<a class="back" href="#/meta">◂ Meta</a><h1>Meta News</h1><div class="loading">Načítám meta z Night City…</div>`;
    let R;
    try { R = await loadRadar(); }
    catch { $view.innerHTML = `<a class="back" href="#/meta">◂ Meta</a><h1>Meta News</h1><div class="note">Meta data se připravují. Objeví se po nejbližší denní aktualizaci.</div>`; return; }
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
      const news = (R.changelog || []).slice(0, 5);
      $view.innerHTML = `<a class="back" href="#/meta">◂ Meta</a>
        <h1>Meta News</h1><p class="sub">Aktualizováno ${esc(R.updated ? dateCZ(R.updated) : "?")} · data z veřejných meta webů</p>
        ${news.length ? `<h2>Novinky</h2>${news.map((c, i) => `<div class="news${i ? "" : " first"}"><span class="when">${esc(dateCZ(c.date))}</span>${esc(c.text)}</div>`).join("")}
          ${(R.changelog || []).length > 5 ? `<details class="mnote"><summary>Starší novinky</summary>${R.changelog.slice(5).map(c => `<div class="news"><span class="when">${esc(dateCZ(c.date))}</span>${esc(c.text)}</div>`).join("")}</details>` : ""}` : ""}
        <h2>Tier list</h2>
        ${R.tierNote ? `<details class="mnote"><summary>Jak tier vzniká</summary><p>${esc(R.tierNote)}</p></details>` : ""}
        <div class="filters"><div class="seg" id="mColor">${[["all", "Vše"], ["Y", "Žlutá"], ["R", "Červená"], ["B", "Modrá"], ["G", "Zelená"]].map(([v, l]) =>
          `<button data-v="${v}" class="${f.color === v ? "on" : ""}">${v !== "all" ? `<i class="cd ${v}"></i> ` : ""}${l}</button>`).join("")}</div>
          <input class="msearch" id="mQ" type="search" placeholder="Hledat legendu nebo deck" value="${esc(f.q)}"></div>
        ${groups.length ? groups.map(([t, arr]) => `<div class="tierhead"><span class="tb t${t}">${tierName[t]}</span>${t === "N" ? "bez hodnocení, podle popularity" : `Tier ${t}`}</div>
          ${arr.map(([d, i]) => deckHTML(d, i)).join("")}`).join("") : `<div class="empty">Nic neodpovídá filtru.</div>`}
        <h2>Turnaje ve světě</h2>
        ${R.tourNote ? `<details class="mnote"><summary>O turnajích</summary><p>${esc(R.tourNote)}</p></details>` : ""}
        ${(R.tournaments || []).map(t => `<div class="card"><div class="row"><div class="t">${esc(t.name)}</div><span class="tag ${t.status === "done" ? "c" : t.status === "pending" ? "v" : "l"}">${{ done: "výsledky", pending: "čeká", upcoming: "brzy" }[t.status] || esc(t.status)}</span></div>
          <div class="meta"><span>${esc(dateCZ(t.date))}</span>${t.where ? `<span>${esc(t.where)}</span>` : ""}${t.players ? `<span>${esc(t.players)} hráčů</span>` : ""}${t.url ? `<a href="${esc(t.url)}" target="_blank" rel="noopener" style="color:var(--c)">zdroj ↗</a>` : ""}</div>
          ${(t.results || []).length ? `<table class="tbl mres"><tbody>${t.results.map(r => `<tr><td class="rank">${esc(r.place)}.</td><td class="name">${esc(r.player)}</td><td>${esc(r.deck)}</td></tr>`).join("")}</tbody></table>` : ""}</div>`).join("") || `<div class="empty">Zatím žádné turnaje.</div>`}
        <h2>Zdroje</h2>
        <details class="mnote"><summary>${(R.sources || []).length} zdrojů</summary>${(R.sources || []).map(s => `<div class="news"><a href="${esc(s.url)}" target="_blank" rel="noopener" style="color:var(--c)">${esc(s.name)} ↗</a> ${esc(s.what || "")}</div>`).join("")}</details>`;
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

  // ---------------------------------------------------------------- tools: round timer
  let timerInt = null;
  function viewTools() {
    const st = store.get("timer", { dur: 50 * 60, end: null, left: 50 * 60 });
    const save = () => store.set("timer", st);
    const left = () => st.end ? Math.max(0, Math.round((st.end - Date.now()) / 1000)) : st.left;
    $view.innerHTML = `<h1>Tools</h1><p class="sub">Nástroje na turnaj</p>
      <h2>Časomíra kola</h2>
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
      $view.innerHTML = `<div class="prof-head"><h1>${esc(me.nick)}</h1>
          <a href="#/nastaveni" class="gear" aria-label="Nastavení profilu" title="Nastavení profilu"><b class="badge" id="gearBadge" hidden></b>
            <svg viewBox="0 0 24 24"><path d="M19.4 13a7.6 7.6 0 0 0 0-2l2.1-1.6-2-3.5-2.5 1a7.4 7.4 0 0 0-1.7-1L15 3h-4l-.4 2.9a7.4 7.4 0 0 0-1.7 1l-2.5-1-2 3.5L6.6 11a7.6 7.6 0 0 0 0 2l-2.1 1.6 2 3.5 2.5-1a7.4 7.4 0 0 0 1.7 1L11 21h4l.4-2.9a7.4 7.4 0 0 0 1.7-1l2.5 1 2-3.5L19.4 13ZM13 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z" transform="translate(-1 0)"/></svg>
          </a></div>
        <p class="sub">Přihlášen přes Discord${discordName ? ` (${esc(discordName)})` : ""}</p>
        ${linked ? `<div class="note">Spárováno s melee nickem <b style="color:var(--y)">${esc(linked.melee_username)}</b>. <a href="#/hrac/${encodeURIComponent(linked.melee_username)}" style="color:var(--c)">Moje statistiky ▸</a></div>`
          : `<div class="note">Spáruj svůj účet s nickem z melee.gg v <a href="#/nastaveni" style="color:var(--c)">Nastavení profilu</a> a ukážou se ti tu tvoje statistiky.</div>`}`;
      if (me.role === "admin") pendingCount().then(n => { const b = document.getElementById("gearBadge"); if (b && n) { b.textContent = n; b.hidden = false; } });
      return;
    }
    bindNickForm();
    document.getElementById("logout").onclick = async () => { await sb.auth.signOut(); };
  }
  async function pendingCount() {
    const { count } = await sb.from("player_claims").select("id", { count: "exact", head: true }).eq("status", "pending");
    return count || 0;
  }
  async function reloadData() { await load(); }

  function viewSettings() {
    if (!sb || !session || !me) { location.hash = "#/profil"; return; }
    $view.innerHTML = `<a class="back" href="#/profil">◂ Profil</a>
      <h1>Nastavení profilu</h1>
      <h2>Nick</h2>${nickFormHTML(me.nick)}
      <h2>Párování s melee.gg</h2><div id="claimBox"><div class="loading">Načítám…</div></div>
      ${me.role === "admin" ? `<h2>Admin: žádosti o párování</h2><div id="adminBox"><div class="loading">Načítám…</div></div>` : ""}
      <h2>Účet</h2><button class="btn ghost" id="logout">Odhlásit</button>`;
    bindNickForm(() => { location.hash = "#/profil"; });
    document.getElementById("logout").onclick = async () => { await sb.auth.signOut(); location.hash = "#/profil"; };
    renderClaimBox();
    if (me.role === "admin") renderAdminBox();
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
  function notFound() { $view.innerHTML = `<div class="empty">Tady nic není, choombo.<br><br><a class="btn ghost" href="#/hraci">Zpět</a></div>`; }
  function bindRowLinks() { $view.querySelectorAll("tr[data-href]").forEach(tr => tr.addEventListener("click", e => { if (!e.target.closest("a")) location.hash = tr.dataset.href; })); }

  function route() {
    clearInterval(timerInt);
    const [, a = "hraci", b] = (location.hash || "#/hraci").split("/").map(decodeURIComponent);
    const tab = { turnaj: "turnaje", hrac: "hraci", nastaveni: "profil" }[a] || a;
    document.querySelectorAll(".bottomnav a").forEach(x => x.classList.toggle("on", x.dataset.tab === tab));
    ({ turnaje: viewTournaments, turnaj: () => viewTournament(+b), hraci: viewPlayers, hrac: () => viewPlayer(b),
       meta: () => b === "news" ? viewMetaNews() : b === "komunita" ? viewMeta() : viewMetaWheel(), tools: viewTools, profil: viewProfile, nastaveni: viewSettings }[a] || notFound)();
    $view.scrollTop = 0;
  }

  (async () => {
    try { await load(); }
    catch (e) { console.error(e); $view.innerHTML = `<div class="empty">Data se nepodařilo načíst. Zkus to za chvíli znovu.</div>`; return; }
    if (sb) {
      // návrat z Discordu: ?code=... vymění supabase-js za session, pak adresu uklidíme
      const back = new URLSearchParams(location.search);
      if (back.has("code") || back.has("error")) {
        const { data } = await sb.auth.getSession();
        if (!data.session && back.has("code")) { try { await sb.auth.exchangeCodeForSession(back.get("code")); } catch (e) { console.warn(e); } }
        history.replaceState(null, "", HOME + (store.get("afterLogin", "#/profil")));
        store.set("afterLogin", null);
      }
      session = (await sb.auth.getSession()).data.session;
      await loadMe();
      sb.auth.onAuthStateChange((_e, s) => {
        const changed = (s?.user?.id || null) !== (session?.user?.id || null);
        session = s;
        if (!changed) return;
        loadMe().then(() => { updateUserChip(); if (location.hash.startsWith("#/profil")) route(); });
      });
      if (session && !me && !location.hash.startsWith("#/profil")) location.hash = "#/profil";
    }
    updateUserChip();
    window.addEventListener("hashchange", route);
    route();
  })();
})();
