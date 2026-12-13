-- Ruční aktualizace turnaje z webu: kdokoli, ale u jednoho turnaje nejvýš jednou za 2 minuty.
alter table public.tournaments add column if not exists refresh_at timestamptz;

-- vrací 0 = zařazeno, >0 = za kolik sekund to půjde znovu, -1 = turnaj nejde aktualizovat
create or replace function public.tour_refresh(tid bigint) returns int
language plpgsql security definer set search_path = public as $$
declare t record; wait int;
begin
  select id, status, refresh_at into t from tournaments where id = tid and status in ('registration', 'running');
  if not found then return -1; end if;
  wait := ceil(extract(epoch from (t.refresh_at + interval '2 minutes' - now())));
  if wait > 0 then return wait; end if;
  update tournaments set refresh_at = now() where id = tid;
  insert into sync_state(key, info) values ('queue', '[]'::jsonb) on conflict (key) do nothing;
  update sync_state
    set info = coalesce(info, '[]'::jsonb) || jsonb_build_array(jsonb_build_object('op', 'live', 'id', tid,
               'f', case when t.status = 'registration' then 'p' else 'm' end)), at = now()
    where key = 'queue' and not coalesce(info, '[]'::jsonb) @> jsonb_build_array(jsonb_build_object('op', 'live', 'id', tid));
  return 0;
end $$;
revoke all on function public.tour_refresh(bigint) from public;
grant execute on function public.tour_refresh(bigint) to anon, authenticated;
