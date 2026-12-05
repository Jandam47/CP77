-- Profily přihlášených uživatelů: zvolený nick
create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  nick text not null check (nick ~ '^[[:alnum:]_.-]{3,20}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index profiles_nick_lower_key on public.profiles (lower(nick));

alter table public.profiles enable row level security;
create policy "public read" on public.profiles for select to anon, authenticated using (true);
create policy "own insert" on public.profiles for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "own update" on public.profiles for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
