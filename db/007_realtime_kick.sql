-- Okamžité změny: realtime, chytřejší ptaní na melee, tlačítko „Proběhla změna“ pro organizátory.

-- 1) role organizátora (nastavuje admin)
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('player', 'organizer', 'admin'));

-- 2) live_rev se zvedne jen při skutečné změně (hráči, párování, výsledky, stav) → klienti přes realtime načtou znovu
alter table public.tournaments add column if not exists live_rev int not null default 0;
alter table public.tournaments add column if not exists kick_at timestamptz;
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'tournaments') then
    alter publication supabase_realtime add table public.tournaments;
  end if;
end $$;

-- 3) chytřejší ptaní: „horký“ turnaj (blíží se start / konec kola / vše dohráno / čerstvý kick) → co nejčastěji,
--    jinak v klidu jednou za 2 min. Volání melee hlídá sync_claim (min. 31 s mezi voláními = max. 2 za minutu).
create or replace function public.melee_tick() returns void language plpgsql security definer set search_path = public as $$
declare q jsonb; t record; last timestamptz;
begin
  select at into last from sync_state where key = 'melee-api';
  if last is not null and last > now() - interval '31 seconds' then return; end if;  -- melee teď stejně volat nesmíme
  select info into q from sync_state where key = 'queue';
  if q is null or jsonb_typeof(q) <> 'array' or jsonb_array_length(q) = 0 then
    select x.id into t from tournaments x
      where x.watch_until > now() and x.status in ('registration', 'running')
        and (x.synced_at is null or x.synced_at < now() - case
          when x.kick_at > now() - interval '3 minutes' then interval '20 seconds'
          when x.status = 'registration' and (x.starts_at is null or x.starts_at < now() + interval '5 minutes') then interval '20 seconds'
          when x.status = 'running' and (x.round_ends_at is null or x.round_ends_at < now() + interval '5 minutes'
               or not exists (select 1 from matches m where m.tournament_id = x.id and m.done = false)) then interval '20 seconds'
          else interval '110 seconds' end)
      order by x.synced_at nulls first limit 1;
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
select cron.unschedule('melee-sync-tick');
select cron.schedule('melee-sync-tick', '5 seconds', 'select public.melee_tick()');

-- 4) „Proběhla změna“: jen organizátor / admin, u turnaje nejvýš jednou za 30 s,
--    krok jde na začátek fronty (bez duplicit) a turnaj se 10 min sleduje naplno.
--    vrací 0 = zařazeno, >0 = počkej s, -1 = turnaj nejde, -2 = nemáš oprávnění
create or replace function public.tour_kick(tid bigint) returns int
language plpgsql security definer set search_path = public as $$
declare t record; wait int; step jsonb; q jsonb;
begin
  if not exists (select 1 from profiles where user_id = auth.uid() and role in ('organizer', 'admin')) then return -2; end if;
  select id, status, kick_at into t from tournaments where id = tid and status in ('registration', 'running');
  if not found then return -1; end if;
  wait := ceil(extract(epoch from (t.kick_at + interval '30 seconds' - now())));
  if wait > 0 then return wait; end if;
  update tournaments set kick_at = now(), watch_until = greatest(coalesce(watch_until, now()), now() + interval '10 minutes') where id = tid;
  step := jsonb_build_object('op', 'live', 'id', tid, 'f', case when t.status = 'registration' then 'p' else 'm' end);
  select coalesce(info, '[]'::jsonb) into q from sync_state where key = 'queue' for update;
  q := coalesce((select jsonb_agg(e) from jsonb_array_elements(coalesce(q, '[]'::jsonb)) e
                 where not (e->>'op' = 'live' and (e->>'id')::bigint = tid)), '[]'::jsonb);
  insert into sync_state(key, info) values ('queue', jsonb_build_array(step) || q)
  on conflict (key) do update set info = excluded.info, at = now();
  return 0;
end $$;
revoke all on function public.tour_kick(bigint) from public, anon;
grant execute on function public.tour_kick(bigint) to authenticated;
