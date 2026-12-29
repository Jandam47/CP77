-- Paměť bota ze složky hra/: co se naučil tréninkem (řádek na trojici Legend) a z her proti hráči (řádek "hum").
-- Zatím čte a zapisuje jen admin, a to jen svoje řádky. Celá tabulka má strop 20 MB, aby nesnědla free limit (500 MB na databázi).
create table public.bot_memory (
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  key text not null check (key ~ '^[a-z0-9_-]{1,200}$'),
  games bigint not null default 0,                                      -- kolik her za pamětí stojí; -1 = zapomenuto
  data text not null check (octet_length(data) <= 1000000),
  bytes int generated always as (octet_length(data)) stored,
  updated_at timestamptz not null default now(),
  primary key (user_id, key)
);
alter table public.bot_memory enable row level security;
revoke all on public.bot_memory from anon, authenticated;
grant select, insert, update, delete on public.bot_memory to authenticated;
create policy "admin own memory" on public.bot_memory for all to authenticated
  using (user_id = (select auth.uid()) and (select is_admin()))
  with check (user_id = (select auth.uid()) and (select is_admin()));

create function public.bot_memory_guard() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.updated_at := now();
  if (select coalesce(sum(m.bytes), 0) from public.bot_memory m where not (m.user_id = new.user_id and m.key = new.key))
     + octet_length(new.data) > 20000000 then
    raise exception 'Paměť bota je plná (strop 20 MB).';
  end if;
  return new;
end $$;
revoke all on function public.bot_memory_guard() from public, anon, authenticated;
create trigger bot_memory_guard before insert or update on public.bot_memory
  for each row execute function public.bot_memory_guard();
