-- Push notifikace (Web Push): NEW JOB, TIME CALL 10/5/1 min, JOB COMPLETE i při zavřené appce.

-- odběry: jeden řádek = jedno zařízení (prohlížeč) přihlášeného uživatele
create table if not exists public.push_subs (
  endpoint text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  p256dh text not null,
  auth text not null,
  prefs jsonb not null default '{"job": true, "time": true}',
  created_at timestamptz not null default now(),
  last_test timestamptz
);
create index if not exists push_subs_user on public.push_subs(user_id);
alter table public.push_subs enable row level security;
drop policy if exists "own subs" on public.push_subs;
create policy "own subs" on public.push_subs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- co už odešlo (každé upozornění nejvýš jednou na zařízení); jen pro server
create table if not exists public.push_sent (
  endpoint text not null,
  key text not null,
  at timestamptz not null default now(),
  primary key (endpoint, key)
);
alter table public.push_sent enable row level security;

-- VAPID klíče pro Web Push si při prvním spuštění vygeneruje funkce push-send (sync_state 'vapid').
-- tajný klíč, kterým databáze volá funkci push-send (veřejnost sync_state nečte)
insert into public.sync_state(key, info) values ('push-secret', jsonb_build_object('k', gen_random_uuid()::text || gen_random_uuid()::text))
on conflict (key) do nothing;

create or replace function public.push_call(tid bigint) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not exists (select 1 from push_subs) then return; end if;
  perform net.http_post(
    url := 'https://tllsgoblmrxznhdvnfdg.supabase.co/functions/v1/push-send',
    body := jsonb_build_object('tid', tid),
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cp77-key', (select info->>'k' from sync_state where key = 'push-secret')),
    timeout_milliseconds := 30000);
end $$;
revoke all on function public.push_call(bigint) from public, anon, authenticated;

-- změna párování / výsledků / kola (live_rev) → push
create or replace function public.push_on_change() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.status = 'running' and new.live_rev is distinct from old.live_rev then perform push_call(new.id); end if;
  return new;
end $$;
drop trigger if exists push_on_change on public.tournaments;
create trigger push_on_change after update of live_rev on public.tournaments
  for each row execute function public.push_on_change();

-- vyhlášení času: každých 10 s, když kolu právě zbývá 10 / 5 / 1 minuta
create or replace function public.push_tick() returns void
language plpgsql security definer set search_path = public as $$
declare t record;
begin
  for t in select id from tournaments x where x.status = 'running' and x.round_ends_at is not null
    and exists (select 1 from unnest(array[10, 5, 1]) m
                where x.round_ends_at - make_interval(mins => m) between now() - interval '15 seconds' and now())
  loop perform push_call(t.id); end loop;
  delete from push_sent where at < now() - interval '3 days';
end $$;
revoke all on function public.push_tick() from public, anon, authenticated;
select cron.schedule('push-tick', '10 seconds', 'select public.push_tick()');
