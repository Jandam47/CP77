-- Draft (komunitní formát CP77): role organizátora, založení draftu, přihlášení, elektronický draft legend.

-- ---------------------------------------------------------------- role: přiděluje jen admin
create or replace function public.set_role(target uuid, new_role text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_admin() then raise exception 'Role přiděluje jen admin.'; end if;
  if new_role is null or new_role not in ('player', 'organizer') then raise exception 'Neznámá role.'; end if;
  update profiles set role = new_role where user_id = target and role <> 'admin';
  if not found then raise exception 'Profil neexistuje nebo je to admin.'; end if;
end $$;

-- ---------------------------------------------------------------- tabulky
create table public.drafts (
  id bigint generated always as identity primary key,
  name text not null check (char_length(name) between 3 and 60),
  venue_id int references public.venues(id),
  organizer uuid references auth.users(id) on delete set null,
  starts_at timestamptz,
  status text not null default 'reg' check (status in ('reg', 'drafting', 'ready', 'ended', 'cancelled')),
  step int not null default 0,              -- kolikátý výběr právě běží (1–2; třetí legenda zbyde sama)
  pick_seconds int not null default 60 check (pick_seconds between 15 and 300),
  deadline timestamptz,
  player_count int not null default 0,
  rev int not null default 0,               -- zvedne se při každé změně → realtime na webu
  created_at timestamptz not null default now(),
  ended_at timestamptz
);
create index drafts_venue on public.drafts(venue_id);
create index drafts_organizer on public.drafts(organizer);

create table public.draft_players (
  id bigint generated always as identity primary key,
  draft_id bigint not null references public.drafts(id) on delete cascade,
  user_id uuid references auth.users(id) on delete set null,   -- null = host bez účtu
  name text not null,
  seat int,
  picked boolean not null default false,
  created_at timestamptz not null default now(),
  unique (draft_id, user_id)
);
create unique index draft_players_name on public.draft_players(draft_id, lower(name));
create index draft_players_user on public.draft_players(user_id);

-- tajné: kód, balíček v ruce a vybrané legendy (čte se jen přes draft_state)
create table public.draft_hands (
  player_id bigint primary key references public.draft_players(id) on delete cascade,
  code text not null,
  pack text[] not null default '{}',
  legends text[] not null default '{}'
);
create index draft_hands_code on public.draft_hands(code);
create table public.draft_code_tries (ip text not null, at timestamptz not null default now());
create index draft_code_tries_ip on public.draft_code_tries(ip, at);

alter table public.drafts enable row level security;
alter table public.draft_players enable row level security;
alter table public.draft_hands enable row level security;
alter table public.draft_code_tries enable row level security;
revoke all on public.drafts, public.draft_players, public.draft_hands, public.draft_code_tries from anon, authenticated;
grant select on public.drafts, public.draft_players to anon, authenticated;
create policy "public read" on public.drafts for select to anon, authenticated using (true);
create policy "public read" on public.draft_players for select to anon, authenticated using (true);
alter publication supabase_realtime add table public.drafts;

-- ---------------------------------------------------------------- pomocné (jen pro server)
-- 20 legend z boosterů Welcome to Night City (čísla karet; jména a efekty jsou v js/legends.js)
create or replace function public.draft_pool() returns text[] language sql immutable set search_path = public as $$
  select array['001','002','003','004','005','036','037','038','039','040','071','072','073','074','075','106','107','108','109','110'] $$;

create or replace function public.draft_can(d public.drafts) returns boolean
language sql stable security definer set search_path = public as $$
  select auth.uid() is not null and (is_admin() or (d.organizer = auth.uid()
    and exists (select 1 from profiles where user_id = auth.uid() and role in ('organizer', 'admin')))) $$;

create or replace function public.draft_new_code() returns text language plpgsql security definer set search_path = public as $$
declare c text;
begin
  for i in 1..300 loop
    c := lpad(floor(random() * 10000)::int::text, 4, '0');
    if not exists (select 1 from draft_hands h join draft_players p on p.id = h.player_id join drafts d on d.id = p.draft_id
                   where h.code = c and d.status not in ('ended', 'cancelled')) then return c; end if;
  end loop;
  raise exception 'Nepovedlo se vytvořit kód, zkus to znovu.';
end $$;

create or replace function public.draft_insert_player(d bigint, uid uuid, nm text) returns bigint
language plpgsql security definer set search_path = public as $$
declare pid bigint;
begin
  if (select count(*) from draft_players where draft_id = d) >= 64 then raise exception 'Draft je plný (64 hráčů).'; end if;
  perform pg_advisory_xact_lock(770011);     -- dva hráči nedostanou stejný kód
  insert into draft_players(draft_id, user_id, name) values (d, uid, nm) returning id into pid;
  insert into draft_hands(player_id, code) values (pid, draft_new_code());
  update drafts set player_count = player_count + 1, rev = rev + 1 where id = d;
  return pid;
exception when unique_violation then raise exception 'Hráč s tímhle jménem už v draftu je.';
end $$;

-- kdo se ptá: přihlášený hráč, nebo kdokoli se 4místným kódem. Špatné kódy: max. 20 za 5 minut z jedné adresy.
create or replace function public.draft_who(d bigint, p_code text) returns bigint
language plpgsql security definer set search_path = public as $$
declare pid bigint; addr text;
begin
  if p_code is null then
    select id into pid from draft_players where draft_id = d and user_id = auth.uid();
    return pid;
  end if;
  addr := coalesce(current_setting('request.headers', true)::json->>'cf-connecting-ip', 'x');
  if (select count(*) from draft_code_tries where ip = addr and at > now() - interval '5 minutes') >= 20 then return null; end if;
  select p.id into pid from draft_hands h join draft_players p on p.id = h.player_id join drafts x on x.id = p.draft_id
    where h.code = p_code and x.status not in ('ended', 'cancelled') and (d is null or p.draft_id = d);
  if pid is null then insert into draft_code_tries(ip) values (addr); end if;
  return pid;
end $$;

-- posune draft dál, když všichni vybrali nebo vypršel čas (kdo nestihl, tomu se vybere náhodně)
create or replace function public.draft_step(d bigint) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts; r record; pick text; n int;
begin
  select * into x from drafts where id = d for update;
  if x.id is null or x.status <> 'drafting' then return; end if;
  if now() < x.deadline and exists (select 1 from draft_players where draft_id = d and not picked) then return; end if;
  for r in select p.id, h.pack from draft_players p join draft_hands h on h.player_id = p.id where p.draft_id = d and not p.picked loop
    pick := r.pack[1 + floor(random() * cardinality(r.pack))::int];
    update draft_hands set legends = legends || pick, pack = array_remove(pack, pick) where player_id = r.id;
  end loop;
  select count(*) into n from draft_players where draft_id = d;
  -- balíčky se posunou: z prvního na druhého, z posledního na prvního
  update draft_hands h set pack = o.pack
    from draft_players p, (select q.seat, g.pack from draft_players q join draft_hands g on g.player_id = q.id where q.draft_id = d) o
    where p.id = h.player_id and p.draft_id = d and o.seat = ((p.seat - 2 + n) % n) + 1;
  if x.step >= 2 then                       -- zbyla jedna karta → ta je automaticky třetí
    update draft_hands h set legends = h.legends || h.pack, pack = '{}' from draft_players p where p.id = h.player_id and p.draft_id = d;
    update draft_players set picked = true where draft_id = d;
    update drafts set status = 'ready', step = 3, deadline = null, rev = rev + 1 where id = d;
  else
    update draft_players set picked = false where draft_id = d;
    update drafts set step = x.step + 1, deadline = now() + make_interval(secs => x.pick_seconds), rev = rev + 1 where id = d;
  end if;
end $$;

-- výzva na telefon přihlášeným hráčům
create or replace function public.draft_push(d bigint) returns void language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from push_subs s join draft_players p on p.user_id = s.user_id where p.draft_id = d) then return; end if;
  perform net.http_post(
    url := 'https://tllsgoblmrxznhdvnfdg.supabase.co/functions/v1/push-send',
    body := jsonb_build_object('draft', d),
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-cp77-key', (select info->>'k' from sync_state where key = 'push-secret')),
    timeout_milliseconds := 30000);
end $$;

-- ---------------------------------------------------------------- organizátor
create or replace function public.draft_create(p_name text, p_venue int, p_starts timestamptz) returns bigint
language plpgsql security definer set search_path = public as $$
declare i bigint;
begin
  if not exists (select 1 from profiles where user_id = auth.uid() and role in ('organizer', 'admin')) then raise exception 'Draft může založit jen organizátor.'; end if;
  if char_length(btrim(coalesce(p_name, ''))) not between 3 and 60 then raise exception 'Název musí mít 3–60 znaků.'; end if;
  insert into drafts(name, venue_id, organizer, starts_at) values (btrim(p_name), p_venue, auth.uid(), p_starts) returning id into i;
  return i;
end $$;

create or replace function public.draft_add_player(d bigint, p_name text, p_user uuid default null) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts; nm text := btrim(coalesce(p_name, ''));
begin
  select * into x from drafts where id = d for update;
  if x.id is null or not draft_can(x) then raise exception 'Hráče přidává jen organizátor draftu.'; end if;
  if x.status <> 'reg' then raise exception 'Draft už běží.'; end if;
  if p_user is not null then select nick into nm from profiles where user_id = p_user; end if;
  if nm is null or nm !~ '^[[:alnum:] _.-]{2,24}$' then raise exception 'Jméno: 2–24 znaků, písmena a čísla.'; end if;
  perform draft_insert_player(d, p_user, nm);
end $$;

create or replace function public.draft_remove_player(d bigint, p_player bigint) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts; me uuid := auth.uid();
begin
  select * into x from drafts where id = d for update;
  if x.id is null then raise exception 'Draft neexistuje.'; end if;
  if x.status <> 'reg' then raise exception 'Draft už běží.'; end if;
  if not draft_can(x) and not exists (select 1 from draft_players where id = p_player and draft_id = d and user_id = me) then
    raise exception 'Odebrat můžeš jen sebe.'; end if;
  delete from draft_players where id = p_player and draft_id = d;
  if found then update drafts set player_count = player_count - 1, rev = rev + 1 where id = d; end if;
end $$;

create or replace function public.draft_start(d bigint) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts; n int; need int; ids text[]; deck text[] := '{}'; seats bigint[];
begin
  select * into x from drafts where id = d for update;
  if x.id is null or not draft_can(x) then raise exception 'Spustit může jen organizátor draftu.'; end if;
  if x.status <> 'reg' then raise exception 'Draft už běží.'; end if;
  select array_agg(id order by gen_random_uuid()) into seats from draft_players where draft_id = d;
  n := coalesce(cardinality(seats), 0); need := n * 3;
  if n < 2 then raise exception 'Potřebuješ aspoň 2 hráče.'; end if;
  -- každá legenda jednou; teprve když dojdou, začnou se náhodně opakovat (rovnoměrně)
  while cardinality(deck) < need loop
    select array_agg(l order by gen_random_uuid()) into ids from unnest(draft_pool()) l;
    deck := deck || ids[1:least(cardinality(ids), need - cardinality(deck))];
  end loop;
  -- seřadíme podle legendy (v náhodném pořadí legend) a rozdáváme dokola → v jedné trojici není stejná dvakrát
  select array_agg(l order by k, l) into deck from
    (select l, min(r) over (partition by l) k from (select l, gen_random_uuid()::text r from unnest(deck) l) a) b;
  for s in 1..n loop
    update draft_players set seat = s, picked = false where id = seats[s];
    update draft_hands set pack = array[deck[s], deck[s + n], deck[s + 2 * n]], legends = '{}' where player_id = seats[s];
  end loop;
  -- první výběr má 30 s navíc, než všichni otevřou telefon
  update drafts set status = 'drafting', step = 1, player_count = n, deadline = now() + make_interval(secs => x.pick_seconds + 30), rev = rev + 1 where id = d;
  perform draft_push(d);
end $$;

create or replace function public.draft_finish(d bigint, p_cancel boolean default false) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts;
begin
  select * into x from drafts where id = d for update;
  if x.id is null or not draft_can(x) then raise exception 'Ukončit může jen organizátor draftu.'; end if;
  if x.status in ('ended', 'cancelled') then return; end if;
  if not p_cancel and x.status <> 'ready' then raise exception 'Draft legend ještě neskončil.'; end if;
  update drafts set status = case when p_cancel then 'cancelled' else 'ended' end, deadline = null, ended_at = now(), rev = rev + 1 where id = d;
end $$;

-- ---------------------------------------------------------------- hráč
create or replace function public.draft_join(d bigint) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts; nm text;
begin
  select nick into nm from profiles where user_id = auth.uid();
  if nm is null then raise exception 'Nejdřív se přihlas a zvol si nick.'; end if;
  select * into x from drafts where id = d for update;
  if x.id is null or x.status <> 'reg' then raise exception 'Přihlašování už skončilo.'; end if;
  if exists (select 1 from draft_players where draft_id = d and user_id = auth.uid()) then return; end if;
  perform draft_insert_player(d, auth.uid(), nm);
end $$;

-- soukromý stav: moje ruka (podle účtu nebo kódu); organizátor navíc vidí kódy hostů bez účtu
create or replace function public.draft_state(d bigint, p_code text default null) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x drafts; pid bigint; r jsonb;
begin
  select * into x from drafts where id = d;
  if x.id is null then return null; end if;
  pid := draft_who(d, p_code);
  r := jsonb_build_object('now', now(), 'can', draft_can(x), 'me',
    (select jsonb_build_object('id', p.id, 'name', p.name, 'seat', p.seat, 'picked', p.picked, 'code', h.code, 'pack', h.pack, 'legends', h.legends)
       from draft_players p join draft_hands h on h.player_id = p.id where p.id = pid));
  if draft_can(x) then
    r := r || jsonb_build_object('guests', (select coalesce(jsonb_object_agg(p.id, h.code), '{}') from draft_players p join draft_hands h on h.player_id = p.id
      where p.draft_id = d and p.user_id is null));
  end if;
  return r;
end $$;

create or replace function public.draft_pick(d bigint, p_step int, p_legend text, p_code text default null) returns void
language plpgsql security definer set search_path = public as $$
declare x drafts; pid bigint;
begin
  select * into x from drafts where id = d for update;
  if x.id is null or x.status <> 'drafting' or x.step <> p_step or now() > x.deadline then raise exception 'Čas na tenhle výběr už vypršel.'; end if;
  pid := draft_who(d, p_code);
  if pid is null then raise exception 'V tomhle draftu nehraješ.'; end if;
  if (select picked from draft_players where id = pid) then raise exception 'Už máš vybráno.'; end if;
  update draft_hands set legends = legends || p_legend, pack = array_remove(pack, p_legend) where player_id = pid and p_legend = any(pack);
  if not found then raise exception 'Tahle legenda v balíčku není.'; end if;
  update draft_players set picked = true where id = pid;
  update drafts set rev = rev + 1 where id = d;
  perform draft_step(d);
end $$;

-- kód → draft a hráč (host na svém telefonu; později i načtení legend do Randocallu)
create or replace function public.draft_code(p_code text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare pid bigint;
begin
  if p_code !~ '^[0-9]{4}$' then return null; end if;
  pid := draft_who(null, p_code);
  return (select jsonb_build_object('draft', p.draft_id, 'draft_name', d.name, 'status', d.status, 'name', p.name, 'legends', h.legends)
    from draft_players p join draft_hands h on h.player_id = p.id join drafts d on d.id = p.draft_id where p.id = pid);
end $$;

-- web zavolá po vypršení času (posune, jen když opravdu vypršel); pojistka je v push_tick každých 10 s
create or replace function public.draft_poke(d bigint) returns void language sql security definer set search_path = public as $$ select draft_step(d) $$;

create or replace function public.push_tick() returns void
language plpgsql security definer set search_path = public as $$
declare t record;
begin
  for t in select id from drafts where status = 'drafting' and deadline < now() loop perform draft_step(t.id); end loop;
  for t in select id from tournaments x where x.status = 'running' and x.round_ends_at is not null
    and exists (select 1 from unnest(array[10, 5, 1]) m
                where x.round_ends_at - make_interval(mins => m) between now() - interval '15 seconds' and now())
  loop perform push_call(t.id); end loop;
  delete from push_sent where at < now() - interval '3 days';
  delete from draft_code_tries where at < now() - interval '1 hour';
end $$;

-- ---------------------------------------------------------------- práva
do $$ declare f text; begin
  for f in select oid::regprocedure::text from pg_proc where pronamespace = 'public'::regnamespace and (proname like 'draft\_%' or proname in ('set_role', 'push_tick')) loop
    execute 'revoke all on function ' || f || ' from public, anon, authenticated';
  end loop;
end $$;
grant execute on function public.set_role(uuid, text), public.draft_create(text, int, timestamptz), public.draft_add_player(bigint, text, uuid),
  public.draft_start(bigint), public.draft_finish(bigint, boolean), public.draft_join(bigint), public.draft_remove_player(bigint, bigint) to authenticated;
grant execute on function public.draft_state(bigint, text), public.draft_pick(bigint, int, text, text), public.draft_code(text), public.draft_poke(bigint) to anon, authenticated;
