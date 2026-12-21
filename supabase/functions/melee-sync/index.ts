// melee-sync – stahování turnajů Cyberpunk TCG z oficiálního melee.gg API do CP77 (+ živá data pro CP77 TV).
//
// Pravidla od melee (Steve, 13. 12. 2026):
//  * nanejvýš 2 volání API za minutu → každé spuštění funkce udělá NEJVÝŠ JEDNO volání
//    a pojistka sync_claim() pustí další až po 31 s;
//  * žádná skutečná jména na web → z API bereme jen Username, nikdy FirstName/LastName/Email.
//
// Fronta kroků je v sync_state.key = 'queue', každé spuštění zpracuje jeden:
//   list           → seznam turnajů od 1. 9. 2026: ukončené/rozehrané stáhne celé, nové v registraci dohledá po dnech
//   day {date}     → turnaje daného dne (melee API neuvádí datum, jen filtr) → založí turnaje v registraci
//   when {id,lo,hi}→ čas startu turnaje půlením filtru startDateFrom/To (filtr bere čas v UTC)
//   t / m / s / fin {id} → plný import turnaje (detail, zápasy po stránkách, standings, zápis)
//   live {id}      → jeden krok živého sledování (TV): registrace = hráči / stav, rozehraný = zápasy / časovač
import { createClient } from "npm:@supabase/supabase-js@2";

const BASE = "https://melee.gg";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const AUTH = "Basic " + btoa(`${Deno.env.get("MELEE_CLIENT_ID")}:${Deno.env.get("MELEE_CLIENT_SECRET")}`);
const SINCE = "2026-09-01";
const ORG_VENUE: Record<number, string> = { 7973: "wombat", 9352: "tolarie" };
const SWISS_MIN = 50, TOP_MIN = 70; // délka kola v minutách
const DAYS_AHEAD = 14;

type Step = { op: "list" | "day" | "when" | "t" | "m" | "s" | "fin" | "live"; id?: number; page?: number; date?: string; f?: "p" | "u" | "m"; lo?: number; hi?: number };

const getState = async (key: string) => (await db.from("sync_state").select("info").eq("key", key).maybeSingle()).data?.info ?? null;
const setState = (key: string, info: unknown) => db.from("sync_state").upsert({ key, info, at: new Date().toISOString() });
const err = (r: any) => { if (r?.error) throw new Error(r.error.message); return r; };
// posun pražského času proti UTC v daný den (zima 1 h, léto 2 h)
const pragueOffsetMs = (day: string) => {
  const noon = new Date(`${day}T12:00:00Z`);
  const local = new Date(noon.toLocaleString("en-US", { timeZone: "Europe/Prague" }));
  const utc = new Date(noon.toLocaleString("en-US", { timeZone: "UTC" }));
  return local.getTime() - utc.getTime();
};
const pragueDay = (d: Date | string | number) => new Date(d).toLocaleDateString("sv-SE", { timeZone: "Europe/Prague" });
const isCyber = (t: any) => /cyberpunk/i.test(`${t.Game} ${t.Name}`) && !!ORG_VENUE[t.OrganizationId];
const guessFormat = (name: string, fmtText = "") => /sealed|draft|limited/i.test(fmtText) || /pre-?release|beta/i.test(name) ? "limited" : "constructed";

async function melee(path: string) {
  const r = await fetch(BASE + path, { headers: { Authorization: AUTH, Accept: "application/json" } });
  if (!r.ok) throw new Error(`melee ${r.status} ${path}`);
  return await r.json();
}

// Jen uživatelské jméno – nic jiného z hráče neukládáme.
const uname = (x: any): string | null => {
  const p = x?.Players?.[0] ?? x;
  const u = String(p?.Username ?? "").trim();
  return u || null;
};

const isTopCutName = (n: string) => /semi|final|top|quarter|čtvrt|finále/i.test(n);
function roundLabel(name: string, swissNo: number, isTop: boolean): { no: number; name: string } {
  if (!isTop) return { no: swissNo, name: `Kolo ${swissNo}` };
  if (/quarter|čtvrt/i.test(name)) return { no: 80, name: "Čtvrtfinále" };
  if (/semi/i.test(name)) return { no: 90, name: "Semifinále" };
  if (/final/i.test(name)) return { no: 99, name: "Finále" };
  return { no: 85, name: "Top cut" };
}

const metaOf = (t: any) => ({
  id: t.ID, name: String(t.Name ?? "").trim(), org: t.OrganizationId, status: t.Status, statusText: t.StatusDescription,
  formats: t.Formats ?? [], lastPair: t.LastPairDateTime, timerEnd: t.TimerEnd ?? null, timerState: t.TimerStateDescription ?? null,
  phases: (t.Phases ?? []).map((p: any) => ({ id: p.ID, sort: p.SortOrder, name: p.Name, format: p.Format,
    rounds: (p.Rounds ?? []).map((r: any) => ({ id: r.ID, name: r.Name, sort: r.SortOrder })) })),
});

const rawMatch = (m: any) => {
  const c = (m.Competitors ?? []).slice().sort((a: any, z: any) => (a.SortOrder ?? 0) - (z.SortOrder ?? 0));
  return {
    round: m.RoundId, roundNo: m.RoundNumber, phase: m.PhaseId, phaseSort: m.PhaseSortOrder, desc: m.RoundDescription,
    type: m.TypeDescription, bye: m.ByeReasonDescription, loss: m.LossReasonDescription, result: !!m.HasResult,
    table: m.TableNumber ?? null, a: uname(c[0]?.Team), aw: c[0]?.GameWins ?? 0, b: uname(c[1]?.Team), bw: c[1]?.GameWins ?? 0,
    d: m.GameDraws ?? 0, date: m.DateCreated,
  };
};

// syrové zápasy z melee → řádky pro tabulku matches (+ informace o posledním kole)
function buildMatches(meta: any, raw: any[]) {
  const phaseSorts = [...new Set([...(meta?.phases ?? []).map((p: any) => p.sort), ...raw.map((m) => m.phaseSort)])].sort((a: any, b: any) => a - b);
  const firstPhase = phaseSorts[0];
  const roundName = new Map<number, string>();
  for (const p of meta?.phases ?? []) for (const r of p.rounds) roundName.set(r.id, r.name ?? "");
  const nameOf = (m: any) => roundName.get(m.round) ?? m.desc ?? "";
  const swissRounds = [...new Set(raw.filter((m) => m.phaseSort === firstPhase && !isTopCutName(nameOf(m))).map((m) => m.roundNo))]
    .sort((a: any, b: any) => a - b);
  const rows = raw.filter((m) => m.a).map((m) => {
    const top = m.phaseSort !== firstPhase || isTopCutName(nameOf(m));
    const lab = roundLabel(nameOf(m), swissRounds.indexOf(m.roundNo) + 1 || m.roundNo, top);
    const bye = !m.b || /bye/i.test(`${m.type} ${m.bye ?? ""}`);
    const forfeit = !bye && !!m.loss;
    return { round_no: lab.no, round_name: lab.name, is_top_cut: top, a: m.a, aw: bye ? 0 : m.aw, b: bye ? null : m.b,
      bw: bye ? 0 : m.bw, draws: m.d ?? 0, kind: bye ? "bye" : forfeit ? "forfeit" : "normal",
      done: bye || forfeit || m.result, table_no: m.table, date: m.date, _order: [m.phaseSort, m.roundNo] };
  });
  // poslední kolo = nejvyšší fáze, v ní nejvyšší číslo kola
  let last: any = null;
  for (const r of rows) if (!last || r._order[0] > last._order[0] || (r._order[0] === last._order[0] && r._order[1] > last._order[1])) last = r;
  const lastRows = last ? rows.filter((r) => r._order[0] === last._order[0] && r._order[1] === last._order[1]) : [];
  const started = lastRows.map((r) => r.date).filter(Boolean).sort()[0] ?? null;
  return { rows, round: last ? { label: last.round_name, top: last.is_top_cut, started, allDone: lastRows.every((r) => r.done) } : null };
}

async function venueId(org: number) {
  const { data } = await db.from("venues").select("id").eq("slug", ORG_VENUE[org]).single();
  return data!.id as number;
}

// zápasy + hráči do databáze (bez standings)
async function writeMatches(id: number, rows: any[], extraUsers: string[] = []) {
  const users = [...new Set([...rows.flatMap((m) => [m.a, m.b]), ...extraUsers].filter(Boolean))] as string[];
  const { data: pl } = await db.from("players").select("id,melee_username");
  const have = new Set((pl ?? []).map((p: any) => p.melee_username.toLowerCase()));
  const missing = users.filter((u) => !have.has(u.toLowerCase()));
  if (missing.length) err(await db.from("players").insert(missing.map((u) => ({ melee_username: u }))));
  const { data: pl2 } = await db.from("players").select("id,melee_username");
  const pid = new Map((pl2 ?? []).map((p: any) => [p.melee_username.toLowerCase(), p.id]));
  const P = (u: string | null) => (u ? pid.get(u.toLowerCase()) ?? null : null);
  err(await db.from("matches").delete().eq("tournament_id", id));
  if (rows.length) err(await db.from("matches").insert(rows.map((m) => ({ tournament_id: id, round_no: m.round_no,
    round_name: m.round_name, is_top_cut: m.is_top_cut, p1_id: P(m.a), p1_wins: m.aw, p2_id: P(m.b), p2_wins: m.bw,
    draws: m.draws, kind: m.kind, done: !!m.done, table_no: m.table_no }))));
  return { P, users, missing };
}

async function handle(step: Step): Promise<{ next: Step[]; note?: unknown }> {
  if (step.op === "list") {
    // seznam má víc stránek (Tolarie pořádá hodně turnajů i jiných her) → projdeme všechny přes HasMore,
    // průběžné výsledky drží sync_state 'tmp:list'; okno jen posledních 45 dní (starší jsou dávno stažené)
    const page = step.page ?? 1;
    const from = new Date(Math.max(Date.parse(SINCE), Date.now() - 45 * 864e5)).toISOString().slice(0, 10);
    const b = await melee(`/api/tournament/list?PageSize=100&Page=${page}&startDateFrom=${from}`);
    const acc: any[] = page === 1 ? [] : (((await getState("tmp:list")) as any[] | null) ?? []);
    acc.push(...(b.Content ?? []).filter(isCyber).map((t: any) => ({ ID: t.ID, Status: t.Status })));
    if (b.HasMore && page < 30) {
      await setState("tmp:list", acc);
      return { next: [{ op: "list", page: page + 1 }], note: `list strana ${page}` };
    }
    await db.from("sync_state").delete().eq("key", "tmp:list");
    const cp = acc;
    const { data: have } = await db.from("tournaments").select("id,status").in("id", cp.map((t: any) => t.ID));
    const st = new Map((have ?? []).map((h: any) => [Number(h.id), h.status]));
    const full = cp.filter((t: any) => [2, 4].includes(t.Status) && (st.get(t.ID) !== "ended" || t.Status !== 4));
    const newReg = cp.filter((t: any) => t.Status === 1 && !st.has(t.ID));
    const next: Step[] = full.map((t: any) => ({ op: "t", id: t.ID }));
    if (newReg.length) {
      const today = new Date();
      for (let i = 0; i < DAYS_AHEAD; i++) next.push({ op: "day", date: pragueDay(today.getTime() + i * 864e5) });
    }
    // turnaje, které už v melee nejsou v registraci ani rozehrané (zrušené), z registrace smažeme
    const alive = new Set(cp.filter((t: any) => [1, 2].includes(t.Status)).map((t: any) => t.ID));
    const { data: regs } = await db.from("tournaments").select("id").eq("status", "registration");
    const gone = (regs ?? []).map((r: any) => Number(r.id)).filter((x) => !alive.has(x));
    if (gone.length) err(await db.from("tournaments").delete().in("id", gone).eq("status", "registration"));
    return { next, note: `stran ${page}, cyberpunk ${cp.length}, import ${full.length}, nové v registraci ${newReg.length}, zrušené ${gone.length}` };
  }

  if (step.op === "day") {
    // startDateTo je bez dne D samotného → dotaz D..D+1; dny jdou vzestupně a každý další přepíše datum,
    // takže turnaj nakonec dostane správný den, ať je horní mez včetně, nebo ne
    const d = String(step.date);
    const d2 = new Date(Date.parse(d + "T12:00:00Z") + 864e5).toISOString().slice(0, 10);
    const b = await melee(`/api/tournament/list?PageSize=100&startDateFrom=${d}&startDateTo=${d2}`);
    const cp = (b.Content ?? []).filter((t: any) => isCyber(t) && [1, 2].includes(t.Status));
    const { data: have } = await db.from("tournaments").select("id").in("id", cp.map((t: any) => t.ID));
    const known = new Set((have ?? []).map((h: any) => Number(h.id)));
    const add = cp.filter((t: any) => !known.has(t.ID));
    for (const t of add) err(await db.from("tournaments").insert({ id: t.ID, venue_id: await venueId(t.OrganizationId),
      name: String(t.Name ?? "").trim(), date: d, format: guessFormat(t.Name ?? ""), status: t.Status === 2 ? "running" : "registration" }));
    // turnaj, který byl založený s jiným dnem (přesunutý), opravíme
    if (cp.length) err(await db.from("tournaments").update({ date: d }).in("id", cp.map((t: any) => t.ID)).in("status", ["registration", "running"]));
    // čas startu: API ho neuvádí, ale filtr startDateFrom/To bere i čas (UTC) → půlení intervalu
    const lo = Date.parse(`${d}T00:00:00`) - pragueOffsetMs(d), next: Step[] = add.map((t: any) => ({ op: "when", id: t.ID, lo, hi: lo + 864e5 }));
    return { next, note: `${d}: ${cp.length} turnajů, nových ${add.length}` };
  }

  if (step.op === "live") return await live(Number(step.id), step.f);

  if (step.op === "when") {
    // půlení: je start v [lo, mid)? → přesnost 5 minut, pak jeden kontrolní dotaz na přesnou minutu
    const id = Number(step.id), lo = Number(step.lo), hi = Number(step.hi);
    const iso = (ms: number) => new Date(ms).toISOString().slice(0, 19);
    const has = async (a: number, b: number) => {
      const r = await melee(`/api/tournament/list?PageSize=100&startDateFrom=${iso(a)}&startDateTo=${iso(b)}`);
      return (r.Content ?? []).some((t: any) => t.ID === id);
    };
    if (hi - lo <= 5 * 60000) {
      // turnaje začínají na celých 5 minutách → kandidáti v intervalu; při dvou rozhodne jeden dotaz
      const F = 5 * 60000, cand: number[] = [];
      for (let x = Math.ceil(lo / F) * F; x <= hi; x += F) cand.push(x);
      const at = cand.length === 1 ? cand[0] : cand.length > 1 ? ((await has(cand[0], cand[0] + 60000)) ? cand[0] : cand[1]) : lo;
      err(await db.from("tournaments").update({ starts_at: new Date(at).toISOString(), date: pragueDay(at) }).eq("id", id));
      return { next: [], note: `start ${id}: ${new Date(at).toISOString()}` };
    }
    const mid = lo + Math.round((hi - lo) / 2 / 60000) * 60000;
    const inLow = await has(lo, mid);
    return { next: [{ op: "when", id, lo: inLow ? lo : mid, hi: inLow ? mid : hi }], note: `when ${id}: ${iso(lo)}–${iso(hi)}` };
  }

  const id = Number(step.id);
  const tmpKey = `tmp:${id}`;
  const tmp: any = (await getState(tmpKey)) ?? { matches: [] };
  if (step.op === "t") {
    tmp.meta = metaOf(await melee(`/api/tournament/${id}`));
    tmp.matches = [];
    await setState(tmpKey, tmp);
    return { next: [{ op: "m", id, page: 1 }] };
  }
  if (step.op === "m") {
    const page = step.page ?? 1;
    const b = await melee(`/api/match/list/${id}?PageSize=200&Page=${page}`);
    tmp.matches.push(...(b.Content ?? []).map(rawMatch));
    await setState(tmpKey, tmp);
    return { next: b.HasMore ? [{ op: "m", id, page: page + 1 }] : [{ op: "s", id }] };
  }
  if (step.op === "s") {
    const b = await melee(`/api/standing/list/current/${id}?PageSize=200`);
    tmp.standings = (b.Content ?? []).map((s: any) => ({
      u: uname(s.Team), rank: s.Rank, points: s.Points, mr: s.MatchRecord, gr: s.GameRecord, published: s.StandingsPublished }));
    await setState(tmpKey, tmp);
    return { next: [{ op: "fin", id }] };
  }
  if (step.op === "fin") return await finish(id, tmp);
  return { next: [] };
}

async function finish(id: number, tmp: any) {
  const meta = tmp.meta;
  const { rows, round } = buildMatches(meta, tmp.matches);
  const dates = tmp.matches.map((m: any) => m.date).filter(Boolean).sort();
  const day = pragueDay(dates[0] ?? meta.lastPair ?? Date.now());
  const fmtText = `${meta.formats.join(" ")} ${(meta.phases ?? []).map((p: any) => p.format).join(" ")}`;
  const format = guessFormat(meta.name, fmtText);
  const ended = meta.status === 4;
  const stUsers = (tmp.standings ?? []).map((s: any) => s.u).filter(Boolean);
  const report: any = { id, name: meta.name, day, format, ended, matches: rows.length, standings: stUsers.length };
  {
    const { data: old } = await db.from("tournaments").select("date").eq("id", id).maybeSingle();
    err(await db.from("tournaments").upsert({ id, venue_id: await venueId(meta.org), name: meta.name, date: rows.length ? day : old?.date ?? day,
      format, status: "running", imported_at: new Date().toISOString(), synced_at: new Date().toISOString(),
      ...(ended ? { round_label: null, round_started_at: null, round_ends_at: null, watch_until: null } : roundFields(round, meta)) }));
    const { P, users, missing } = await writeMatches(id, rows, stUsers);
    err(await db.from("tournaments").update({ player_count: users.length }).eq("id", id));
    err(await db.from("standings").delete().eq("tournament_id", id));
    const st = (tmp.standings ?? []).filter((s: any) => s.u && P(s.u) && s.published !== false);
    if (st.length) err(await db.from("standings").insert(st.map((s: any) => ({ tournament_id: id, player_id: P(s.u), rank: s.rank,
      points: s.points, match_record: s.mr, game_record: s.gr }))));
    if (ended) await db.from("tournament_players").delete().eq("tournament_id", id);
    // až teď je zapsané všechno (i pořadí) → otevřené stránky si turnaj načtou znovu
    // (kdyby import cestou spadl, zůstane „running“ a melee_tick ho zkusí znovu – nezůstane napůl)
    const { data: rv } = await db.from("tournaments").select("live_rev").eq("id", id).maybeSingle();
    err(await db.from("tournaments").update({ live_rev: (rv?.live_rev ?? 0) + 1, status: ended ? "ended" : "running" }).eq("id", id));
    await db.from("sync_state").delete().eq("key", `live:${id}`);
    report.newPlayers = missing;
  }
  await setState("last-import", report);
  await db.from("sync_state").delete().eq("key", `tmp:${id}`);
  return { next: [], note: report };
}

// časové údaje kola pro TV: začátek = vytvoření párování, konec = časovač z melee, jinak začátek + 50/70 min
function roundFields(round: any, meta: any) {
  if (!round) return { round_label: null, round_started_at: null, round_ends_at: null, round_minutes: null, timer_from_melee: false };
  const minutes = round.top ? TOP_MIN : SWISS_MIN;
  const started = round.started ? new Date(round.started) : null;
  const melEnd = meta?.timerEnd ? new Date(meta.timerEnd) : null;
  const useMelee = !!(melEnd && started && melEnd > started);
  const ends = useMelee ? melEnd : started ? new Date(started.getTime() + minutes * 60000) : null;
  return { round_label: round.label, round_started_at: started?.toISOString() ?? null, round_ends_at: ends?.toISOString() ?? null,
    round_minutes: minutes, timer_from_melee: useMelee };
}

// jeden krok živého sledování turnaje (spouští ho melee_tick sám podle času startu, s otevřenou TV častěji)
// f = ruční aktualizace z webu: "p" = hned seznam hráčů (po čase startu nejdřív stav), "u" = jen hráči, "m" = hned zápasy
async function live(id: number, f?: "p" | "u" | "m") {
  const { data: t } = await db.from("tournaments").select("id,status,live_rev,starts_at").eq("id", id).maybeSingle();
  if (!t || !["registration", "running"].includes(t.status)) return { next: [], note: "live: nic k sledování" };
  const key = `live:${id}`;
  const st: any = (await getState(key)) ?? { n: 0 };
  const n = st.n ?? 0;
  const stamp: any = { synced_at: new Date().toISOString() };
  // live_rev se zvedne jen při skutečné změně → klienti (realtime) načtou data znovu jen tehdy
  const changed = (k: string, v: unknown) => { const sig = JSON.stringify(v); if (st[k] === sig) return false; st[k] = sig; stamp.live_rev = (t.live_rev ?? 0) + 1; return true; };
  let next: Step[] = [], note = "";

  // který dotaz teď: v registraci dlouho před startem hlavně hráči, kolem startu střídavě, po čase startu hlavně stav;
  // rozehraný: 2× zápasy, 1× stav a časovač (když je dohráno, střídavě – ať se rychle pozná konec)
  const reg = t.status === "registration", left = t.starts_at ? Date.parse(t.starts_at) - Date.now() : null;
  const late = reg && left !== null && left <= 0;
  const wantDetail = f ? f === "p" && late
    : reg ? (left === null ? n % 2 === 1 : left > 10 * 60000 ? n % 4 === 3 : left > 0 ? n % 2 === 1 : n % 3 !== 2)
    : (!st.meta || (st.allDone ? n % 2 === 1 : n % 3 === 2));
  if (wantDetail) {
    const meta = metaOf(await melee(`/api/tournament/${id}`));
    st.meta = meta;
    if (meta.status === 4) { next = [{ op: "t", id }]; note = "live: turnaj skončil → plný import"; }
    else if (meta.status === 3) { await db.from("tournaments").delete().eq("id", id).eq("status", "registration"); note = "live: zrušený"; }
    else if (meta.status === 2) {
      const upd: any = { status: "running" };
      if (t.status === "running" && st.round) Object.assign(upd, roundFields(st.round, meta));
      changed("sigT", upd);
      err(await db.from("tournaments").update({ ...stamp, ...upd }).eq("id", id));
      if (reg) next = [{ op: "live", id, f: "m" }]; // právě spuštěný → hned párování
      note = "live: stav / časovač";
    } else { if (f === "p") next = [{ op: "live", id, f: "u" }]; err(await db.from("tournaments").update(stamp).eq("id", id)); note = `live: stav ${meta.statusText}`; }
  } else if (t.status === "registration") {
    const b = await melee(`/api/player/list/${id}?PageSize=300`);
    const users = [...new Set((b.Content ?? []).filter((p: any) => !p.RemovalReason && !p.RoundDroppedId).map((p: any) => uname(p)).filter(Boolean))] as string[];
    if (changed("sigP", [...users].sort())) {
      err(await db.from("tournament_players").delete().eq("tournament_id", id));
      if (users.length) err(await db.from("tournament_players").insert(users.map((u) => ({ tournament_id: id, username: u }))));
    }
    err(await db.from("tournaments").update({ ...stamp, player_count: users.length }).eq("id", id));
    note = `live: přihlášeno ${users.length}`;
  } else {
    const b = await melee(`/api/match/list/${id}?PageSize=300`);
    const { rows, round } = buildMatches(st.meta, (b.Content ?? []).map(rawMatch));
    const users = [...new Set(rows.flatMap((m: any) => [m.a, m.b]).filter(Boolean))];
    const rf = roundFields(round, st.meta);
    if (changed("sigM", [rows, rf.round_label, rf.round_started_at, rf.round_ends_at])) await writeMatches(id, rows);
    st.round = round;
    st.allDone = rows.length > 0 && rows.every((m: any) => m.done);
    err(await db.from("tournaments").update({ ...stamp, player_count: users.length, ...rf }).eq("id", id));
    note = `live: zápasy ${rows.length}, ${round?.label ?? "-"}`;
  }
  st.n = n + 1;
  await setState(key, st);
  return { next, note };
}

const dropStep = (q: Step[], step: Step) => { const k = JSON.stringify(step); const i = q.findIndex((s) => JSON.stringify(s) === k); if (i >= 0) q.splice(i, 1); };

Deno.serve(async () => {
  let queue: Step[] = ((await getState("queue")) as Step[] | null) ?? [];
  // do fronty zapisuje jen databáze (melee_enqueue_list, melee_tick, tour_refresh, tour_kick) – zvenku nejde nic zařadit
  const step = queue[0];
  if (!step) return Response.json({ idle: true });
  if (step.op !== "fin") {
    const { data: ok } = await db.rpc("sync_claim", { k: "melee-api", min_gap: "31 seconds" });
    if (!ok) return Response.json({ wait: true, queue: queue.length }, { status: 429 });
  }
  else {
    // zápis turnaje nesmí běžet dvakrát najednou (tick volá každých 5 s) → jinak by se zdvojily zápasy
    const { data: ok } = await db.rpc("sync_claim", { k: "melee-fin", min_gap: "30 seconds" });
    if (!ok) return Response.json({ wait: true, queue: queue.length }, { status: 429 });
  }
  try {
    const res = await handle(step);
    queue = ((await getState("queue")) as Step[] | null) ?? queue;
    dropStep(queue, step); // ne shift(): kick organizátora mohl mezitím vložit krok na začátek
    queue.unshift(...res.next);
    await setState("queue", queue);
    return Response.json({ did: step, note: res.note ?? null, queue: queue.length, nextStep: queue[0] ?? null });
  } catch (e) {
    await setState("last-error", { step, error: String(e), at: new Date().toISOString() });
    queue = ((await getState("queue")) as Step[] | null) ?? queue;
    dropStep(queue, step); // vadný krok nezablokuje frontu
    await setState("queue", queue);
    return Response.json({ error: String(e), step }, { status: 500 });
  }
});

