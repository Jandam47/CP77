from data import T, VENUES

SCHEMA = """
create table public.venues (
  id serial primary key,
  slug text unique not null,
  name text not null,
  city text,
  melee_org_id int unique
);

create table public.tournaments (
  id bigint primary key,               -- melee.gg tournament id
  venue_id int not null references public.venues(id),
  name text not null,
  date date not null,
  format text not null check (format in ('constructed','limited')),
  player_count int,
  status text not null default 'ended',
  imported_at timestamptz not null default now()
);

create table public.players (
  id serial primary key,
  melee_username text unique not null,
  display_name text,
  user_id uuid unique references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table public.matches (
  id serial primary key,
  tournament_id bigint not null references public.tournaments(id) on delete cascade,
  round_no int not null,
  round_name text not null,
  is_top_cut boolean not null default false,
  p1_id int not null references public.players(id),
  p1_wins int not null default 0,
  p2_id int references public.players(id),
  p2_wins int not null default 0,
  draws int not null default 0,
  kind text not null default 'normal' check (kind in ('normal','bye','forfeit'))
);
create index on public.matches (tournament_id);
create index on public.matches (p1_id);
create index on public.matches (p2_id);

create table public.standings (
  tournament_id bigint not null references public.tournaments(id) on delete cascade,
  player_id int not null references public.players(id),
  rank int not null,
  points int not null,
  match_record text,
  game_record text,
  primary key (tournament_id, player_id)
);

alter table public.venues enable row level security;
alter table public.tournaments enable row level security;
alter table public.players enable row level security;
alter table public.matches enable row level security;
alter table public.standings enable row level security;

create policy "public read" on public.venues for select to anon, authenticated using (true);
create policy "public read" on public.tournaments for select to anon, authenticated using (true);
create policy "public read" on public.players for select to anon, authenticated using (true);
create policy "public read" on public.matches for select to anon, authenticated using (true);
create policy "public read" on public.standings for select to anon, authenticated using (true);
"""

def q(s):
    return "'" + str(s).replace("'", "''") + "'"

def round_no(name):
    return {"Semifinále": 90, "Finále": 99}.get(name) or int(name.split()[-1])

lines = []
lines.append("insert into public.venues (slug,name,city,melee_org_id) values " + ",".join(
    f"({q(v['slug'])},{q(v['name'])},{q(v['city'])},{v['melee_org_id']})" for v in VENUES) + ";")
players = sorted({p for t in T for m in t["matches"] for p in (m[1], m[3]) if p} | {s[1] for t in T for s in t["standings"]}, key=str.lower)
lines.append("insert into public.players (melee_username) values " + ",".join(f"({q(p)})" for p in players) + ";")
lines.append("insert into public.tournaments (id,venue_id,name,date,format,player_count) values " + ",".join(
    f"({t['id']},(select id from public.venues where slug={q(t['venue'])}),{q(t['name'])},{q(t['date'])},{q(t['format'])},{t['players']})"
    for t in T) + ";")
P = lambda n: f"(select id from public.players where melee_username={q(n)})" if n else "null"
rows = []
for t in T:
    for m in t["matches"]:
        r, a, aw, b, bw, d = m[:6]
        kind = m[6] if len(m) > 6 else "normal"
        rn = round_no(r)
        rows.append(f"({t['id']},{rn},{q(r)},{'true' if rn >= 90 else 'false'},{P(a)},{aw or 0},{P(b)},{bw or 0},{d or 0},{q(kind)})")
lines.append("insert into public.matches (tournament_id,round_no,round_name,is_top_cut,p1_id,p1_wins,p2_id,p2_wins,draws,kind) values\n" + ",\n".join(rows) + ";")
srows = [f"({t['id']},{P(s[1])},{s[0]},{s[2]},{q(s[3])},{q(s[4])})" for t in T for s in t["standings"]]
lines.append("insert into public.standings (tournament_id,player_id,rank,points,match_record,game_record) values\n" + ",\n".join(srows) + ";")

open("schema.sql", "w").write(SCHEMA)
open("seed.sql", "w").write("\n".join(lines))
print(len(players), "players,", len(rows), "matches,", len(srows), "standings")
