-- Automatické sledování turnajů i bez otevřené TV (dřív se stahovalo, jen když měl někdo otevřenou TV nebo stránku zápasu).
-- Volání melee dál hlídá sync_claim (min. 31 s mezi voláními = max. 2 za minutu).

-- čas posledního pokusu: turnaj, u kterého melee vrací chybu, tak neblokuje ostatní
alter table public.tournaments add column if not exists auto_at timestamptz;

-- jak často se má turnaj stahovat
create or replace function public.live_gap(x public.tournaments) returns interval
language sql stable set search_path = public as $$
  select least(
    -- otevřená TV / kick organizátora: co nejčastěji
    case when x.watch_until > now() then case
      when x.kick_at > now() - interval '3 minutes' then interval '20 seconds'
      when x.status = 'registration' and (x.starts_at is null or x.starts_at < now() + interval '5 minutes') then interval '20 seconds'
      when x.status = 'running' and (x.round_ends_at is null or x.round_ends_at < now() + interval '5 minutes'
           or not exists (select 1 from matches m where m.tournament_id = x.id and m.done = false)) then interval '20 seconds'
      else interval '110 seconds' end end,
    -- vždy, i když se nikdo nedívá
    case
      when x.status = 'running' then case
        when coalesce(x.starts_at, x.date::timestamptz) > now() - interval '18 hours' then interval '50 seconds' else interval '30 minutes' end
      when x.starts_at is null or x.starts_at > now() + interval '24 hours' then interval '60 minutes'
      when x.starts_at > now() + interval '2 hours' then interval '15 minutes'
      when x.starts_at > now() + interval '10 minutes' then interval '5 minutes'
      when x.starts_at > now() - interval '6 hours' then interval '50 seconds'
      when x.starts_at > now() - interval '24 hours' then interval '10 minutes'
      else interval '6 hours' end)
$$;
revoke all on function public.live_gap(public.tournaments) from public, anon, authenticated;

create or replace function public.melee_tick() returns void language plpgsql security definer set search_path = public as $$
declare q jsonb; t record; last timestamptz;
begin
  select at into last from sync_state where key = 'melee-api';
  if last is not null and last > now() - interval '31 seconds' then return; end if;  -- melee teď stejně volat nesmíme
  select info into q from sync_state where key = 'queue';
  if q is null or jsonb_typeof(q) <> 'array' or jsonb_array_length(q) = 0 then
    select x.id into t from tournaments x
      where x.status in ('registration', 'running')
        and (greatest(x.synced_at, x.auto_at) is null or greatest(x.synced_at, x.auto_at) < now() - live_gap(x))
      order by greatest(x.synced_at, x.auto_at) nulls first limit 1;
    if found then
      update tournaments set auto_at = now() where id = t.id;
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
