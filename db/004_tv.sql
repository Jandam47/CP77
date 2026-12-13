-- CP77 TV: registrace, živé turnaje a sledování z TV
-- status turnaje: 'registration' | 'running' | 'ended'

alter table public.tournaments
  add column if not exists round_label text,          -- např. "Kolo 3", "Semifinále"
  add column if not exists round_started_at timestamptz,
  add column if not exists round_ends_at timestamptz,  -- z časovače melee, jinak začátek + round_minutes
  add column if not exists round_minutes int,          -- 50 švýcar / 70 top cut
  add column if not exists timer_from_melee boolean not null default false,
  add column if not exists watch_until timestamptz,    -- do kdy má někdo otevřenou TV (živé stahování)
  add column if not exists synced_at timestamptz;

alter table public.matches
  add column if not exists table_no int,
  add column if not exists done boolean not null default true;

-- přihlášení hráči u turnajů v registraci (jen přezdívky)
create table if not exists public.tournament_players (
  tournament_id bigint not null references public.tournaments(id) on delete cascade,
  username text not null,
  primary key (tournament_id, username)
);
alter table public.tournament_players enable row level security;
drop policy if exists "public read" on public.tournament_players;
create policy "public read" on public.tournament_players for select to anon, authenticated using (true);
revoke insert, update, delete on public.tournament_players from anon, authenticated;

-- TV dá vědět, že je otevřená → turnaj se stahuje živě ještě 3 minuty
create or replace function public.tv_watch(tid bigint) returns void
language sql security definer set search_path = public as $$
  update tournaments set watch_until = now() + interval '3 minutes'
  where id = tid and status in ('registration', 'running')
    and (watch_until is null or watch_until < now() + interval '2 minutes');
$$;
revoke all on function public.tv_watch(bigint) from public;
grant execute on function public.tv_watch(bigint) to anon, authenticated;

-- tick: když je fronta prázdná a někdo sleduje turnaj, zařadí jeden živý krok
create or replace function public.melee_tick() returns void language plpgsql security definer set search_path = public as $$
declare q jsonb; t record;
begin
  select info into q from sync_state where key = 'queue';
  if q is null or jsonb_typeof(q) <> 'array' or jsonb_array_length(q) = 0 then
    select id, status into t from tournaments
      where watch_until > now() and status in ('registration', 'running')
        and (synced_at is null or synced_at < now() - case when status = 'running' then interval '50 seconds' else interval '110 seconds' end)
      order by synced_at nulls first limit 1;
    if found then
      insert into sync_state(key, info) values ('queue', jsonb_build_array(jsonb_build_object('op', 'live', 'id', t.id)))
      on conflict (key) do update set info = excluded.info, at = now();
      q := '[1]'::jsonb;
    end if;
  end if;
  if q is not null and jsonb_typeof(q) = 'array' and jsonb_array_length(q) > 0 then
    perform net.http_get(url := 'https://tllsgoblmrxznhdvnfdg.supabase.co/functions/v1/melee-sync', timeout_milliseconds := 60000);
  end if;
end $$;
revoke all on function public.melee_tick() from public, anon, authenticated;

-- tick každých 20 s (funkce sama pustí volání melee nejdřív 35 s po předchozím → max. 1,5/min)
select cron.unschedule('melee-sync-tick');
select cron.schedule('melee-sync-tick', '20 seconds', 'select public.melee_tick()');
