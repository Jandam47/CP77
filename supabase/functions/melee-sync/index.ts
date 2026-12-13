// melee-sync – stahování turnajů Cyberpunk TCG z oficiálního melee.gg API do CP77.
//
// Pravidla od melee (Steve, 13. 12. 2026):
//  * nanejvýš 2 volání API za minutu → každé spuštění funkce udělá NEJVÝŠ JEDNO volání
//    a pojistka sync_claim() pustí další až po 35 s;
//  * žádná skutečná jména na web → z API bereme jen Username, nikdy FirstName/LastName/Email.
//
// Práce je rozdělená do fronty kroků (sync_state.key = 'queue'), každé spuštění zpracuje jeden:
//   list           → seznam turnajů (jen Cyberpunk, od 1. 9. 2026), zařadí chybějící / neukončené
//   t  {id}        → detail turnaje (fáze, kola, formát)
//   m  {id,page}   → zápasy (po stránkách)
//   s  {id}        → standings
//   fin {id}       → bez volání API: sestaví turnaj a buď ho zapíše (config.write = true),
//                    nebo jen uloží porovnání s databází (dry-run, výchozí)
// Mezivýsledky turnaje jsou v sync_state.key = 'tmp:<id>', zprávy v 'report:<id>'.
import { createClient } from "npm:@supabase/supabase-js@2";

const BASE = "https://melee.gg";
const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
const AUTH = "Basic " + btoa(`${Deno.env.get("MELEE_CLIENT_ID")}:${Deno.env.get("MELEE_CLIENT_SECRET")}`);
const SINCE = "2026-09-01";
const ORG_VENUE: Record<number, string> = { 7973: "wombat", 9352: "tolarie" };

type Step = { op: "list" | "t" | "m" | "s" | "fin"; id?: number; page?: number };

const getState = async (key: string) => (await db.from("sync_state").select("info").eq("key", key).maybeSingle()).data?.info ?? null;
const setState = (key: string, info: unknown) => db.from("sync_state").upsert({ key, info, at: new Date().toISOString() });

async function melee(path: string) {
  const r = await fetch(BASE + path, { headers: { Authorization: AUTH, Accept: "application/json" } });
  if (!r.ok) throw new Error(`melee ${r.status} ${path}`);
  return await r.json();
}

// Jen uživatelské jméno – nic jiného z hráče neukládáme.
const uname = (team: any): string | null => {
  const p = team?.Players?.[0];
  const u = (p?.Username ?? "").trim();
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

async function handle(step: Step) {
  if (step.op === "list") {
    const found: any[] = [];
    for (let page = 1; page <= 1; page++) { // jedna stránka = jedno volání; 100 turnajů stačí
      const b = await melee(`/api/tournament/list?PageSize=100&Page=${page}&startDateFrom=${SINCE}`);
      found.push(...(b.Content ?? []));
    }
    const cp = found.filter((t) => /cyberpunk/i.test(`${t.Game} ${t.Name}`) && [2, 4].includes(t.Status) && ORG_VENUE[t.OrganizationId]);
    const { data: have } = await db.from("tournaments").select("id,status").in("id", cp.map((t) => t.ID));
    const ended = new Set((have ?? []).filter((h: any) => h.status === "ended").map((h: any) => Number(h.id)));
    const todo = cp.filter((t) => !ended.has(Number(t.ID)) || t.Status !== 4);
    return { next: todo.flatMap((t): Step[] => [{ op: "t", id: t.ID }]), note: `cyberpunk ${cp.length}, nových/rozehraných ${todo.length}` };
  }
  const id = Number(step.id);
  const tmpKey = `tmp:${id}`;
  const tmp: any = (await getState(tmpKey)) ?? { matches: [] };

  if (step.op === "t") {
    const t = await melee(`/api/tournament/${id}`);
    tmp.meta = {
      id, name: String(t.Name ?? "").trim(), org: t.OrganizationId, status: t.Status, statusText: t.StatusDescription,
      formats: t.Formats ?? [], lastPair: t.LastPairDateTime,
      phases: (t.Phases ?? []).map((p: any) => ({ id: p.ID, sort: p.SortOrder, name: p.Name, format: p.Format,
        rounds: (p.Rounds ?? []).map((r: any) => ({ id: r.ID, name: r.Name, sort: r.SortOrder })) })),
    };
    tmp.matches = [];
    await setState(tmpKey, tmp);
    return { next: [{ op: "m", id, page: 1 } as Step] };
  }
  if (step.op === "m") {
    const page = step.page ?? 1;
    const b = await melee(`/api/match/list/${id}?PageSize=200&Page=${page}`);
    for (const m of b.Content ?? []) {
      const c = (m.Competitors ?? []).slice().sort((a: any, z: any) => (a.SortOrder ?? 0) - (z.SortOrder ?? 0));
      tmp.matches.push({
        round: m.RoundId, roundNo: m.RoundNumber, phase: m.PhaseId, phaseSort: m.PhaseSortOrder, desc: m.RoundDescription,
        type: m.TypeDescription, bye: m.ByeReasonDescription, loss: m.LossReasonDescription, result: m.HasResult,
        a: uname(c[0]?.Team), aw: c[0]?.GameWins ?? 0, b: uname(c[1]?.Team), bw: c[1]?.GameWins ?? 0, d: m.GameDraws ?? 0,
        date: m.DateCreated,
      });
    }
    await setState(tmpKey, tmp);
    return { next: b.HasMore ? [{ op: "m", id, page: page + 1 } as Step] : [{ op: "s", id } as Step] };
  }
  if (step.op === "s") {
    const b = await melee(`/api/standing/list/current/${id}?PageSize=200`);
    tmp.standings = (b.Content ?? []).map((s: any) => ({
      u: uname(s.Team), rank: s.Rank, points: s.Points, mr: s.MatchRecord, gr: s.GameRecord, published: s.StandingsPublished,
    }));
    await setState(tmpKey, tmp);
    return { next: [{ op: "fin", id } as Step] };
  }
  if (step.op === "fin") return await finish(id, tmp);
  return { next: [] };
}

async function finish(id: number, tmp: any) {
  const meta = tmp.meta;
  const phaseSorts = [...new Set((meta.phases ?? []).map((p: any) => p.sort))].sort((a: any, b: any) => a - b);
  const firstPhase = phaseSorts[0];
  const roundName = new Map<number, string>();
  for (const p of meta.phases ?? []) for (const r of p.rounds) roundName.set(r.id, r.name ?? "");
  const swissRounds = [...new Set(tmp.matches.filter((m: any) => m.phaseSort === firstPhase && !isTopCutName(roundName.get(m.round) ?? m.desc ?? ""))
    .map((m: any) => m.roundNo))].sort((a: any, b: any) => a - b);

  const matches = tmp.matches.filter((m: any) => m.a).map((m: any) => {
    const nm = roundName.get(m.round) ?? m.desc ?? "";
    const top = m.phaseSort !== firstPhase || isTopCutName(nm);
    const lab = roundLabel(nm, swissRounds.indexOf(m.roundNo) + 1 || m.roundNo, top);
    const bye = !m.b || /bye/i.test(`${m.type} ${m.bye ?? ""}`);
    const forfeit = !bye && !!m.loss;
    return { round_no: lab.no, round_name: lab.name, is_top_cut: top, a: m.a, aw: bye ? 0 : m.aw, b: bye ? null : m.b,
      bw: bye ? 0 : m.bw, draws: m.d ?? 0, kind: bye ? "bye" : forfeit ? "forfeit" : "normal" };
  });
  const dates = tmp.matches.map((m: any) => m.date).filter(Boolean).sort();
  const day = new Date(dates[0] ?? meta.lastPair ?? Date.now()).toLocaleDateString("sv-SE", { timeZone: "Europe/Prague" });
  const fmtText = `${meta.formats.join(" ")} ${(meta.phases ?? []).map((p: any) => p.format).join(" ")}`;
  const format = /sealed|draft|limited/i.test(fmtText) || /pre-?release|beta/i.test(meta.name) ? "limited" : "constructed";
  const users = [...new Set([...matches.flatMap((m: any) => [m.a, m.b]), ...(tmp.standings ?? []).map((s: any) => s.u)].filter(Boolean))] as string[];
  const ended = meta.status === 4;

  // existující hráči (shoda bez ohledu na velikost písmen)
  const { data: pl } = await db.from("players").select("id,melee_username");
  const byLower = new Map((pl ?? []).map((p: any) => [p.melee_username.toLowerCase(), p]));
  const missing = users.filter((u) => !byLower.has(u.toLowerCase()));

  const cfg: any = (await getState("config")) ?? {};
  const report: any = { id, name: meta.name, day, format, ended, matches: matches.length, standings: (tmp.standings ?? []).length,
    newPlayers: missing, rounds: [...new Set(matches.map((m: any) => m.round_name))], write: !!cfg.write };

  if (cfg.write) {
    const venue = ORG_VENUE[meta.org];
    const { data: v } = await db.from("venues").select("id").eq("slug", venue).single();
    if (missing.length) await db.from("players").insert(missing.map((u) => ({ melee_username: u })));
    const { data: pl2 } = await db.from("players").select("id,melee_username").in("melee_username", users);
    const pid = new Map((pl2 ?? []).map((p: any) => [p.melee_username.toLowerCase(), p.id]));
    const P = (u: string | null) => (u ? pid.get(u.toLowerCase()) ?? null : null);
    const err = (r: any) => { if (r.error) throw new Error(r.error.message); };
    err(await db.from("tournaments").upsert({ id, venue_id: v!.id, name: meta.name, date: day, format,
      player_count: users.length, status: ended ? "ended" : "running", imported_at: new Date().toISOString() }));
    err(await db.from("matches").delete().eq("tournament_id", id));
    err(await db.from("standings").delete().eq("tournament_id", id));
    if (matches.length) err(await db.from("matches").insert(matches.map((m: any) => ({ tournament_id: id, round_no: m.round_no,
      round_name: m.round_name, is_top_cut: m.is_top_cut, p1_id: P(m.a), p1_wins: m.aw, p2_id: P(m.b), p2_wins: m.bw,
      draws: m.draws, kind: m.kind }))));
    const st = (tmp.standings ?? []).filter((s: any) => s.u && P(s.u) && s.published !== false);
    if (st.length) err(await db.from("standings").insert(st.map((s: any) => ({ tournament_id: id, player_id: P(s.u), rank: s.rank,
      points: s.points, match_record: s.mr, game_record: s.gr }))));
    report.written = true;
  } else {
    // dry-run: porovnání se stávajícími daty v CP77
    const { data: old } = await db.from("matches").select("round_name,kind,p1_wins,p2_wins,p1:players!matches_p1_id_fkey(melee_username),p2:players!matches_p2_id_fkey(melee_username)").eq("tournament_id", id);
    const key = (r: string, a: string | null, aw: number, b: string | null, bw: number, k: string) =>
      [r, ...[[a ?? "", aw], [b ?? "", bw]].sort((x, y) => String(x[0]).localeCompare(String(y[0]))).flat(), k].join("|").toLowerCase();
    const A = new Set(matches.map((m: any) => key(m.round_name, m.a, m.aw, m.b, m.bw, m.kind)));
    const B = new Set((old ?? []).map((o: any) => key(o.round_name, o.p1?.melee_username ?? null, o.p1_wins, o.p2?.melee_username ?? null, o.p2_wins, o.kind)));
    report.inDb = (old ?? []).length;
    report.onlyApi = [...A].filter((x) => !B.has(x)).slice(0, 12);
    report.onlyDb = [...B].filter((x) => !A.has(x)).slice(0, 12);
  }
  await setState(`report:${id}`, report);
  await db.from("sync_state").delete().eq("key", `tmp:${id}`);
  return { next: [], note: report };
}

Deno.serve(async (req) => {
  const u = new URL(req.url);
  let queue: Step[] = ((await getState("queue")) as Step[] | null) ?? [];
  if (u.searchParams.get("enqueue") === "list" && !queue.some((s) => s.op === "list")) {
    queue.push({ op: "list" });
    await setState("queue", queue);
  }
  const step = queue[0];
  if (!step) return Response.json({ idle: true });
  if (step.op !== "fin") {
    const { data: ok } = await db.rpc("sync_claim", { k: "melee-api", min_gap: "35 seconds" });
    if (!ok) return Response.json({ wait: true, queue: queue.length }, { status: 429 });
  }
  try {
    const res = await handle(step);
    queue = ((await getState("queue")) as Step[] | null) ?? queue;
    queue.shift();
    queue.unshift(...res.next);
    await setState("queue", queue);
    return Response.json({ did: step, note: res.note ?? null, queue: queue.length, nextStep: queue[0] ?? null });
  } catch (e) {
    await setState("last-error", { step, error: String(e), at: new Date().toISOString() });
    queue.shift(); // vadný krok nezablokuje frontu
    await setState("queue", queue);
    return Response.json({ error: String(e), step }, { status: 500 });
  }
});
