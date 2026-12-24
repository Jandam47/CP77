-- Draft: Swiss, top cut, výsledky, pořadí. BO3, 50 minut, výhra 3 / remíza 1 / volné kolo = výhra 2:0.
alter table public.drafts drop constraint drafts_status_check;
alter table public.drafts add constraint drafts_status_check check (status in ('reg', 'drafting', 'ready', 'swiss', 'cut', 'ended', 'cancelled'));
alter table public.drafts add column rounds int not null default 0,     -- plánovaný počet kol Swissu
  add column round int not null default 0,                              -- aktuální kolo (v top cutu se počítá znovu od 1)
  add column cut_size int, add column round_minutes int not null default 50,
  add column round_started_at timestamptz, add column round_ends_at timestamptz;
alter table public.draft_players add column dropped boolean not null default false;

create table public.draft_matches (
  id bigint generated always as identity primary key,
  draft_id bigint not null references public.drafts(id) on delete cascade,
  cut boolean not null default false,
  round int not null,
  table_no int,                                                         -- null = volné kolo
  p1 bigint not null references public.draft_players(id) on delete cascade,
  p2 bigint references public.draft_players(id) on delete cascade,
  w1 int not null default 0, w2 int not null default 0,
  done boolean not null default false
);
create index draft_matches_draft on public.draft_matches(draft_id, cut, round);
create index draft_matches_p1 on public.draft_matches(p1);
create index draft_matches_p2 on public.draft_matches(p2);
alter table public.draft_matches enable row level security;
revoke all on public.draft_matches from anon, authenticated;
grant select on public.draft_matches to anon, authenticated;
create policy "public read" on public.draft_matches for select to anon, authenticated using (true);

-- pořadí: body → OMW % (úspěšnost soupeřů, každý nejmíň 33 %) → GW % (vlastní hry) → OGW %; po top cutu nejdřív podle pavouka
create or replace function public.draft_table(d bigint)
returns table (player_id bigint, pts int, w int, dr int, l int, gw int, gl int, omw numeric, gwp numeric, ogw numeric, cut_score int, rank int)
language sql stable security definer set search_path = public as $$
  with m as (select * from draft_matches where draft_id = d and not cut and done),
  s as (select p1 pid, p2 opp, w1 a, w2 b from m union all select p2, p1, w2, w1 from m where p2 is not null),
  a as (select p.id pid, count(s.pid) n, count(*) filter (where s.a > s.b) w, count(*) filter (where s.a = s.b) dr, count(*) filter (where s.a < s.b) l,
          coalesce(sum(s.a), 0) gw, coalesce(sum(s.b), 0) gl from draft_players p left join s on s.pid = p.id where p.draft_id = d group by p.id),
  r as (select a.*, a.w * 3 + a.dr pts, case when n = 0 then 0.33 else greatest(0.33, (a.w * 3 + a.dr)::numeric / (3 * n)) end mwp,
          case when gw + gl = 0 then 0.33 else greatest(0.33, gw::numeric / (gw + gl)) end gwp from a),
  o as (select s.pid, avg(r.mwp) omw, avg(r.gwp) ogw from s join r on r.pid = s.opp group by s.pid),
  c as (select x.pid, max(x.sc) sc from (
          select p1 pid, round * 10 + case when done and w1 > w2 then 5 else 0 end sc from draft_matches where draft_id = d and cut
          union all select p2, round * 10 + case when done and w2 > w1 then 5 else 0 end from draft_matches where draft_id = d and cut) x group by x.pid)
  select r.pid, r.pts::int, r.w::int, r.dr::int, r.l::int, r.gw::int, r.gl::int, round(coalesce(o.omw, 0), 4), round(r.gwp, 4), round(coalesce(o.ogw, 0), 4), coalesce(c.sc, 0)::int,
    (row_number() over (order by coalesce(c.sc, 0) desc, r.pts desc, coalesce(o.omw, 0) desc, r.gwp desc, coalesce(o.ogw, 0) desc, r.pid))::int
  from r left join o on o.pid = r.pid left join c on c.pid = r.pid order by 12 $$;

-- losování kola Swissu: podle bodů, bez opakování soupeřů (dokud to jde), volné kolo nejslabšímu, kdo ho ještě neměl
create or replace function public.draft_pair(d bigint, rn int) returns void
language plpgsql security definer set search_path = public as $$
declare ids bigint[]; pt int[]; bye boolean[]; n int; pl boolean[]; r record; ord int[]; used boolean[]; cost numeric; best numeric; bp int[]; cur int[]; b int; j int; pick int; mn int; tno int := 0;
begin
  select array_agg(p.id order by t.rank), array_agg(t.pts order by t.rank),
    array_agg(exists (select 1 from draft_matches m where m.p1 = p.id and m.p2 is null and not m.cut) order by t.rank)
    into ids, pt, bye from draft_players p join draft_table(d) t on t.player_id = p.id where p.draft_id = d and not p.dropped;
  n := coalesce(cardinality(ids), 0);
  if n < 2 then raise exception 'Zbývá míň než 2 hráči.'; end if;
  pl := array_fill(false, array[n * n]);
  for r in select array_position(ids, p1) x, array_position(ids, p2) y from draft_matches where draft_id = d and p2 is not null loop
    if r.x is not null and r.y is not null then pl[(r.x - 1) * n + r.y] := true; pl[(r.y - 1) * n + r.x] := true; end if;
  end loop;
  select min(pt[i]) into mn from generate_subscripts(ids, 1) i where not bye[i];
  for t in 1..80 loop
    select array_agg(i order by pt[i] + random() * (0.9 + greatest(0, t - 10) * 0.1) desc) into ord from generate_subscripts(ids, 1) i;
    used := array_fill(false, array[n]); cur := '{}'; cost := 0; b := null;
    if n % 2 = 1 then
      for k in reverse n..1 loop if not bye[ord[k]] then b := ord[k]; exit; end if; end loop;
      b := coalesce(b, ord[n]); used[b] := true; cost := (pt[b] - coalesce(mn, pt[b])) ^ 2 * 2;
    end if;
    for k in 1..n loop
      if used[ord[k]] then continue; end if;
      used[ord[k]] := true; pick := null; j := null;
      for q in k + 1..n loop
        if used[ord[q]] then continue; end if;
        j := coalesce(j, ord[q]);
        if not pl[(ord[k] - 1) * n + ord[q]] then pick := ord[q]; exit; end if;
      end loop;
      if pick is null then pick := j; cost := cost + 1000; end if;
      used[pick] := true; cur := cur || ord[k] || pick; cost := cost + (pt[ord[k]] - pt[pick]) ^ 2;
    end loop;
    if b is not null then cur := cur || b; end if;
    if best is null or cost < best then best := cost; bp := cur; end if;
    exit when best = 0;
  end loop;
  for r in select bp[2 * i - 1] x, bp[2 * i] y from generate_series(1, n / 2) i order by greatest(pt[bp[2 * i - 1]], pt[bp[2 * i]]) desc, pt[bp[2 * i - 1]] + pt[bp[2 * i]] desc, i loop
    tno := tno + 1;
    insert into draft_matches(draft_id, round, table_no, p1, p2) values (d, rn, tno, ids[r.x], ids[r.y]);
  end loop;
  if n % 2 = 1 then insert into draft_matches(draft_id, round, p1, w1, done) values (d, rn, ids[bp[n]], 2, true); end if;
end $$;

create or replace function public.draft_round_open(x public.drafts) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from draft_matches where draft_id = x.id and cut = (x.status = 'cut') and round = x.round and not done) $$;
create or replace function public.draft_clock(d bigint) returns void language sql security definer set search_path = public as $$
  update drafts set round_started_at = now(), round_ends_at = now() + make_interval(mins => round_minutes), rev = rev + 1 where id = d $$;

create or replace function public.draft_lock(d bigint) returns public.drafts language plpgsql security definer set search_path = public as $$
declare x drafts;
begin
  select * into x from drafts where id = d for update;
  if x.id is null or not draft_can(x) then raise exception 'Tohle může jen organizátor draftu.'; end if;
  return x;
end $$;

create or replace function public.draft_swiss_start(d bigint, p_rounds int) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts := draft_lock(d);
begin
  if x.status <> 'ready' then raise exception 'Swiss jde spustit až po draftu legend.'; end if;
  if p_rounds is null or p_rounds not between 1 and 12 then raise exception 'Počet kol: 1 až 12.'; end if;
  update drafts set status = 'swiss', rounds = p_rounds, round = 1 where id = d;
  perform draft_pair(d, 1); perform draft_clock(d); perform draft_push(d);
end $$;

-- další kolo Swissu (p_add = přidat kolo nad plán) nebo další kolo pavouka
create or replace function public.draft_next_round(d bigint, p_add boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts := draft_lock(d); win bigint[];
begin
  if x.status not in ('swiss', 'cut') then raise exception 'Turnaj teď neběží.'; end if;
  if draft_round_open(x) then raise exception 'Nejdřív zadej výsledky všech stolů.'; end if;
  if x.status = 'swiss' then
    if x.round >= x.rounds and not p_add then raise exception 'Všechna kola jsou odehraná.'; end if;
    if x.round >= 12 then raise exception 'Víc než 12 kol nejde.'; end if;
    update drafts set round = x.round + 1, rounds = greatest(x.rounds, x.round + 1) where id = d;
    perform draft_pair(d, x.round + 1);
  else
    select array_agg(case when w1 > w2 then p1 else p2 end order by table_no) into win from draft_matches where draft_id = d and cut and round = x.round;
    if cardinality(win) < 2 then raise exception 'Finále je odehrané, turnaj můžeš ukončit.'; end if;
    update drafts set round = x.round + 1 where id = d;
    insert into draft_matches(draft_id, cut, round, table_no, p1, p2) select d, true, x.round + 1, i, win[2 * i - 1], win[2 * i] from generate_series(1, cardinality(win) / 2) i;
  end if;
  perform draft_clock(d); perform draft_push(d);
end $$;

create or replace function public.draft_cut(d bigint, p_size int) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts := draft_lock(d); s bigint[]; o int[] := array[1, 2]; k int;
begin
  if x.status <> 'swiss' then raise exception 'Top cut jde spustit až po Swissu.'; end if;
  if draft_round_open(x) then raise exception 'Nejdřív zadej výsledky všech stolů.'; end if;
  if p_size is null or p_size not in (2, 4, 8, 16) then raise exception 'Top cut může být 2, 4, 8 nebo 16.'; end if;
  select array_agg(p.id order by t.rank) into s from draft_players p join draft_table(d) t on t.player_id = p.id where p.draft_id = d and not p.dropped;
  if coalesce(cardinality(s), 0) < p_size then raise exception 'Na top % nemáš dost hráčů.', p_size; end if;
  -- nasazení pavouka: 1–8, 4–5, 2–7, 3–6 (první dva se potkají až ve finále)
  while cardinality(o) < p_size loop
    k := cardinality(o) * 2 + 1;
    select array_agg(v order by i, z) into o from (select i, 0 z, o[i] v from generate_subscripts(o, 1) i union all select i, 1, k - o[i] from generate_subscripts(o, 1) i) q;
  end loop;
  update drafts set status = 'cut', cut_size = p_size, round = 1 where id = d;
  insert into draft_matches(draft_id, cut, round, table_no, p1, p2) select d, true, 1, i, s[o[2 * i - 1]], s[o[2 * i]] from generate_series(1, p_size / 2) i;
  perform draft_clock(d); perform draft_push(d);
end $$;

-- výsledek zápasu; p_w1 null = smazat. Swiss jde opravit i zpětně, pavouk jen v aktuálním kole.
create or replace function public.draft_result(d bigint, p_match bigint, p_w1 int, p_w2 int) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts := draft_lock(d); m draft_matches;
begin
  select * into m from draft_matches where id = p_match and draft_id = d;
  if m.id is null or m.p2 is null then raise exception 'Zápas neexistuje.'; end if;
  if not ((x.status = 'swiss' and not m.cut) or (x.status = 'cut' and m.cut and m.round = x.round)) then raise exception 'Tenhle výsledek už nejde změnit.'; end if;
  if p_w1 is null then
    if m.round <> x.round then raise exception 'Starší výsledek můžeš jen opravit, ne smazat.'; end if;
    update draft_matches set w1 = 0, w2 = 0, done = false where id = m.id;
  else
    if p_w2 is null or p_w1 not between 0 and 2 or p_w2 not between 0 and 2 or p_w1 + p_w2 > 3 then raise exception 'Neplatný výsledek BO3.'; end if;
    if m.cut and p_w1 = p_w2 then raise exception 'V top cutu musí někdo vyhrát.'; end if;
    update draft_matches set w1 = p_w1, w2 = p_w2, done = true where id = m.id;
  end if;
  update drafts set rev = rev + 1 where id = d;
end $$;

-- zrušit poslední losování (jen dokud v něm není žádný výsledek)
create or replace function public.draft_undo_round(d bigint) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts := draft_lock(d); c boolean;
begin
  if x.status not in ('swiss', 'cut') then raise exception 'Turnaj teď neběží.'; end if;
  c := x.status = 'cut';
  if exists (select 1 from draft_matches where draft_id = d and cut = c and round = x.round and p2 is not null and done) then raise exception 'V kole už jsou výsledky, nejdřív je smaž.'; end if;
  delete from draft_matches where draft_id = d and cut = c and round = x.round;
  update drafts set round_started_at = null, round_ends_at = null, rev = rev + 1,
    status = case when x.round > 1 then x.status when c then 'swiss' else 'ready' end,
    cut_size = case when c and x.round = 1 then null else cut_size end,
    round = case when x.round > 1 then x.round - 1 when c then (select coalesce(max(round), 0) from draft_matches where draft_id = d and not cut) else 0 end where id = d;
end $$;

create or replace function public.draft_restart_clock(d bigint) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts := draft_lock(d);
begin
  if x.status not in ('swiss', 'cut') then raise exception 'Turnaj teď neběží.'; end if;
  perform draft_clock(d);
end $$;

create or replace function public.draft_drop(d bigint, p_player bigint, p_dropped boolean) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts := draft_lock(d);
begin
  if x.status not in ('ready', 'swiss') then raise exception 'Teď hráče odhlásit nejde.'; end if;
  update draft_players set dropped = coalesce(p_dropped, true) where id = p_player and draft_id = d;
  update drafts set rev = rev + 1 where id = d;
end $$;

create or replace function public.draft_finish(d bigint, p_cancel boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts := draft_lock(d);
begin
  if x.status in ('ended', 'cancelled') then return; end if;
  if not p_cancel then
    if x.status in ('reg', 'drafting') then raise exception 'Draft legend ještě neskončil.'; end if;
    if draft_round_open(x) then raise exception 'Nejdřív zadej výsledky všech stolů.'; end if;
    if x.status = 'cut' and (select count(*) from draft_matches where draft_id = d and cut and round = x.round) > 1 then raise exception 'Top cut ještě není dohraný.'; end if;
  end if;
  update drafts set status = case when p_cancel then 'cancelled' else 'ended' end, deadline = null, round_ends_at = null, ended_at = now(), rev = rev + 1 where id = d;
end $$;

create or replace function public.push_tick() returns void
language plpgsql security definer set search_path = public as $$
declare t record;
begin
  for t in select id from drafts where status = 'drafting' and deadline < now() loop perform draft_step(t.id); end loop;
  for t in select id from drafts x where x.status in ('swiss', 'cut') and x.round_ends_at is not null
    and exists (select 1 from unnest(array[10, 5, 1]) m where x.round_ends_at - make_interval(mins => m) between now() - interval '15 seconds' and now())
  loop perform draft_push(t.id); end loop;
  for t in select id from tournaments x where x.status = 'running' and x.round_ends_at is not null
    and exists (select 1 from unnest(array[10, 5, 1]) m
                where x.round_ends_at - make_interval(mins => m) between now() - interval '15 seconds' and now())
  loop perform push_call(t.id); end loop;
  delete from push_sent where at < now() - interval '3 days';
  delete from draft_code_tries where at < now() - interval '1 hour';
end $$;

revoke all on function public.draft_table(bigint), public.draft_pair(bigint, int), public.draft_round_open(public.drafts), public.draft_clock(bigint), public.draft_lock(bigint),
  public.draft_swiss_start(bigint, int), public.draft_next_round(bigint, boolean), public.draft_cut(bigint, int), public.draft_result(bigint, bigint, int, int),
  public.draft_undo_round(bigint), public.draft_restart_clock(bigint), public.draft_drop(bigint, bigint, boolean) from public, anon, authenticated;
grant execute on function public.draft_table(bigint) to anon, authenticated;
grant execute on function public.draft_swiss_start(bigint, int), public.draft_next_round(bigint, boolean), public.draft_cut(bigint, int), public.draft_result(bigint, bigint, int, int),
  public.draft_undo_round(bigint), public.draft_restart_clock(bigint), public.draft_drop(bigint, bigint, boolean) to authenticated;
