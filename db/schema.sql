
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
