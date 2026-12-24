// push-send – Web Push upozornění CP77 (NEW JOB, TIME CALL, JOB COMPLETE) i při zavřené appce.
//
// Volá ji:
//  * databáze (trigger při změně tournaments.live_rev a push_tick() u 10 / 5 / 1 min) s hlavičkou x-cp77-key
//    a tělem {tid} → projde odběry hráčů v turnaji a pošle, co ještě neodešlo (push_sent = každé jen jednou);
//  * přihlášený uživatel z Nastavení: {test: true} s jeho JWT → zkušební upozornění na jeho zařízení (max. 1× za 20 s).
// Klíče pro Web Push (VAPID) jsou v sync_state 'vapid'.
import { createClient } from "npm:@supabase/supabase-js@2";
import webpush from "npm:web-push@3.6.7";

const db = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
// VAPID klíče si funkce při prvním spuštění vygeneruje sama a uloží do sync_state 'vapid'
// (tabulku veřejnost nečte); veřejný klíč je pak i v js/config.js
let vapidReady = false;
async function vapid() {
  if (vapidReady) return;
  let { data } = await db.from("sync_state").select("info").eq("key", "vapid").maybeSingle();
  if (!data?.info?.private) {
    const k = webpush.generateVAPIDKeys();
    await db.from("sync_state").upsert({ key: "vapid", info: { public: k.publicKey, private: k.privateKey } }, { onConflict: "key", ignoreDuplicates: true });
    ({ data } = await db.from("sync_state").select("info").eq("key", "vapid").maybeSingle());
  }
  webpush.setVapidDetails("https://cp77.cz", data!.info.public, data!.info.private);
  vapidReady = true;
}
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, apikey, content-type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Sub = { endpoint: string; user_id: string; p256dh: string; auth: string; prefs: { job?: boolean; time?: boolean } };
type Msg = { title: string; body: string; tag: string; url?: string; vibrate?: number[] };

async function send(s: Sub, msg: Msg) {
  try {
    await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
      JSON.stringify({ url: "/#/zapas", ...msg }), { TTL: 300, urgency: "high" });
    return true;
  } catch (e: any) {
    // zařízení odběr zrušilo → smažeme ho
    if (e?.statusCode === 404 || e?.statusCode === 410) await db.from("push_subs").delete().eq("endpoint", s.endpoint);
    console.error("push", e?.statusCode, String(e?.body ?? e));
    return false;
  }
}
// zapíše klíč do push_sent; true = ještě neodešlo (zápis se povedl)
async function once(endpoint: string, key: string) {
  const { error } = await db.from("push_sent").insert({ endpoint, key });
  return !error;
}

const pname = (p: any) => p?.display_name || p?.melee_username || "?";

async function forTournament(tid: number) {
  const { data: t } = await db.from("tournaments").select("id,name,status,round_label,round_ends_at").eq("id", tid).maybeSingle();
  if (!t || t.status !== "running") return { skip: "neběží" };
  const { data: ms } = await db.from("matches").select("*").eq("tournament_id", tid).limit(2000);
  if (!ms?.length) return { skip: "bez zápasů" };
  const cur = Math.max(...ms.map((m: any) => m.round_no));
  const round = ms.filter((m: any) => m.round_no === cur);
  const ids = [...new Set(round.flatMap((m: any) => [m.p1_id, m.p2_id]).filter(Boolean))];
  const { data: pl } = await db.from("players").select("id,melee_username,display_name,user_id").in("id", ids);
  const P = new Map((pl ?? []).map((p: any) => [p.id, p]));
  const users = (pl ?? []).filter((p: any) => p.user_id).map((p: any) => p.user_id);
  if (!users.length) return { skip: "nikdo z hráčů nemá účet" };
  const { data: subs } = await db.from("push_subs").select("*").in("user_id", users);
  const left = t.round_ends_at ? new Date(t.round_ends_at).getTime() - Date.now() : null;
  let sent = 0;
  for (const s of (subs ?? []) as Sub[]) {
    const p = (pl ?? []).find((x: any) => x.user_id === s.user_id);
    const m = p && round.find((x: any) => x.p1_id === p.id || x.p2_id === p.id);
    if (!m) continue;
    const rn = m.round_name || t.round_label || "Kolo";
    const k = `${tid}:${m.round_no}`;
    const job = s.prefs?.job !== false, time = s.prefs?.time !== false;
    if (!m.done && job && await once(s.endpoint, `job:${k}:${m.table_no ?? ""}`)) {
      const opp = P.get(m.p1_id === p.id ? m.p2_id : m.p1_id);
      sent += +(await send(s, { title: `NEW JOB · ${m.table_no ? `STŮL ${m.table_no}` : rn}`, body: `${rn} · VS: ${pname(opp)}`, tag: `job-${tid}`, vibrate: [120, 60, 120] }));
    } else if (m.done && job && m.kind === "bye" && await once(s.endpoint, `job:${k}:bye`)) {
      sent += +(await send(s, { title: "NEW JOB · BYE", body: `${rn} · volné kolo (výhra)`, tag: `job-${tid}` }));
    } else if (m.done && job && m.kind !== "bye" && await once(s.endpoint, `done:${k}`)) {
      const mine = m.p1_id === p.id ? m.p1_wins : m.p2_wins, their = m.p1_id === p.id ? m.p2_wins : m.p1_wins;
      const r = m.kind === "forfeit" ? (m.p1_id === p.id ? "prohra kontumací" : "výhra kontumací")
        : mine > their ? `výhra ${mine}:${their}` : mine < their ? `prohra ${mine}:${their}` : `remíza ${mine}:${their}`;
      sent += +(await send(s, { title: "JOB COMPLETE", body: `${rn} · ${r}`, tag: `job-${tid}` }));
    }
    // vyhlášení času: jen nejnižší dosažený práh, a jen do půl minuty po konci kola
    if (!m.done && time && left !== null && left > -30000) {
      const th = left <= 60000 ? 1 : left <= 300000 ? 5 : left <= 600000 ? 10 : 0;
      if (th && await once(s.endpoint, `time:${k}:${th}`)) {
        sent += +(await send(s, { title: th === 1 ? "TIME CALL · POSLEDNÍ MINUTA" : `TIME CALL · ZBÝVÁ ${th} MINUT`,
          body: `${rn}${m.table_no ? ` · stůl ${m.table_no}` : ""}`, tag: `time-${tid}`, vibrate: th === 1 ? [300, 100, 300] : [150] }));
      }
    }
  }
  return { subs: subs?.length ?? 0, sent };
}

// start draftu → výzva všem přihlášeným hráčům
async function forDraft(id: number) {
  const { data: d } = await db.from("drafts").select("id,name,status,round,rounds,cut_size,round_ends_at").eq("id", id).maybeSingle();
  if (d && (d.status === "swiss" || d.status === "cut")) return await forDraftRound(d);
  if (!d || d.status !== "drafting") return { skip: "neběží" };
  const { data: ps } = await db.from("draft_players").select("user_id").eq("draft_id", id).not("user_id", "is", null);
  const { data: subs } = await db.from("push_subs").select("*").in("user_id", (ps ?? []).map((p: any) => p.user_id));
  const r = await Promise.all(((subs ?? []) as Sub[]).map(async (s) => s.prefs?.job !== false && await once(s.endpoint, `draft:${id}`)
    ? await send(s, { title: "DRAFT ZAČÍNÁ", body: `${d.name} · klepni a vyber si legendy`, tag: `draft-${id}`, url: `/#/draft/${id}`, vibrate: [200, 80, 200, 80, 200] }) : false));
  return { subs: subs?.length ?? 0, sent: r.filter(Boolean).length };
}

// kolo draftu → stůl a soupeř, vyhlášení času 10 / 5 / 1 min
async function forDraftRound(d: any) {
  const cut = d.status === "cut";
  const { data: ms } = await db.from("draft_matches").select("*").eq("draft_id", d.id).eq("cut", cut).eq("round", d.round);
  const { data: ps } = await db.from("draft_players").select("id,name,user_id").eq("draft_id", d.id);
  const P = new Map((ps ?? []).map((p: any) => [p.id, p]));
  const { data: subs } = await db.from("push_subs").select("*").in("user_id", (ps ?? []).filter((p: any) => p.user_id).map((p: any) => p.user_id));
  const n = d.cut_size / 2 ** (d.round - 1);
  const rn = cut ? (({ 2: "Finále", 4: "Semifinále", 8: "Čtvrtfinále", 16: "Osmifinále" } as any)[n] ?? `Top ${n}`) : `Kolo ${d.round}/${d.rounds}`;
  const left = d.round_ends_at ? new Date(d.round_ends_at).getTime() - Date.now() : null, url = `/#/draft/${d.id}`;
  const r = await Promise.all(((subs ?? []) as Sub[]).map(async (s) => {
    const p: any = (ps ?? []).find((x: any) => x.user_id === s.user_id), m: any = p && (ms ?? []).find((x: any) => x.p1 === p.id || x.p2 === p.id);
    if (!m) return false;
    if (s.prefs?.job !== false && (!m.done || !m.p2) && await once(s.endpoint, `dj:${m.id}`)) {
      const o: any = m.p2 && P.get(m.p1 === p.id ? m.p2 : m.p1);
      return await send(s, { title: m.p2 ? `NEW JOB · STŮL ${m.table_no}` : "NEW JOB · BYE", body: m.p2 ? `${rn} · VS: ${o?.name ?? "?"}` : `${rn} · volné kolo (výhra)`, tag: `draft-${d.id}`, url, vibrate: [120, 60, 120] });
    }
    if (m.done || s.prefs?.time === false || left === null || left < -30000) return false;
    const th = left <= 60000 ? 1 : left <= 300000 ? 5 : left <= 600000 ? 10 : 0;
    if (!th || !await once(s.endpoint, `dt:${m.id}:${th}`)) return false;
    return await send(s, { title: th === 1 ? "TIME CALL · POSLEDNÍ MINUTA" : `TIME CALL · ZBÝVÁ ${th} MINUT`, body: `${rn} · stůl ${m.table_no}`, tag: `dtime-${d.id}`, url, vibrate: th === 1 ? [300, 100, 300] : [150] });
  }));
  return { subs: subs?.length ?? 0, sent: r.filter(Boolean).length };
}

async function test(req: Request) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: u } = await db.auth.getUser(token);
  if (!u?.user) return json({ error: "nepřihlášen" }, 401);
  const { data: subs } = await db.from("push_subs").select("*").eq("user_id", u.user.id);
  if (!subs?.length) return json({ error: "žádné zařízení" }, 404);
  const fresh = subs.filter((s: any) => !s.last_test || Date.now() - new Date(s.last_test).getTime() > 20000);
  if (!fresh.length) return json({ wait: true }, 429);
  await db.from("push_subs").update({ last_test: new Date().toISOString() }).in("endpoint", fresh.map((s: any) => s.endpoint));
  let sent = 0;
  for (const s of fresh as Sub[]) sent += +(await send(s, { title: "NEW JOB · STŮL 3 (test)", body: "Kolo 2 · VS: Night City", tag: "test", vibrate: [120, 60, 120] }));
  return json({ sent });
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  await vapid();
  const body = await req.json().catch(() => ({}));
  if (body?.test) return await test(req);
  const { data: sec } = await db.from("sync_state").select("info").eq("key", "push-secret").maybeSingle();
  if (!sec?.info?.k || req.headers.get("x-cp77-key") !== sec.info.k) return json({ error: "forbidden" }, 403);
  return json(body.draft ? await forDraft(Number(body.draft)) : await forTournament(Number(body.tid)));
});
