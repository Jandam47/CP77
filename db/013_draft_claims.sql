-- Zpětné přiřazení hosta v dohraném draftu k účtu: hráč požádá, admin schválí (stejný princip jako player_claims).
create table public.draft_claims (
  id bigint generated always as identity primary key,
  player_id bigint not null references public.draft_players(id) on delete cascade,
  draft_id bigint not null references public.drafts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'revoked')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid references auth.users(id) on delete set null
);
create unique index draft_claims_one_open on public.draft_claims(draft_id, user_id) where status in ('pending', 'approved');
create unique index draft_claims_one_approved on public.draft_claims(player_id) where status = 'approved';
create index draft_claims_user on public.draft_claims(user_id);
create index draft_claims_decided_by on public.draft_claims(decided_by);
alter table public.draft_claims enable row level security;
revoke all on public.draft_claims from anon, authenticated;
grant select on public.draft_claims to authenticated;
create policy "own or admin read" on public.draft_claims for select to authenticated using (user_id = (select auth.uid()) or (select is_admin()));

create or replace function public.draft_claim(p_player bigint) returns void
language plpgsql security definer set search_path = public as $$
declare p draft_players; me uuid := auth.uid();
begin
  if not exists (select 1 from profiles where user_id = me) then raise exception 'Nejdřív se přihlas a zvol si nick.'; end if;
  select * into p from draft_players where id = p_player for update;
  if p.id is null or not exists (select 1 from drafts where id = p.draft_id and status = 'ended') then raise exception 'Přihlásit se zpětně jde jen k dohranému draftu.'; end if;
  if p.user_id is not null then raise exception 'Tenhle hráč už účet má.'; end if;
  if exists (select 1 from draft_players where draft_id = p.draft_id and user_id = me) then raise exception 'V tomhle draftu už svoje jméno máš.'; end if;
  if (select count(*) from draft_claims where user_id = me and status = 'pending') >= 20 then raise exception 'Máš moc čekajících žádostí.'; end if;
  insert into draft_claims(player_id, draft_id, user_id) values (p.id, p.draft_id, me);
exception when unique_violation then raise exception 'Žádost k tomuhle draftu už máš poslanou.';
end $$;

create or replace function public.draft_claim_cancel(p_claim bigint) returns void language sql security definer set search_path = public as $$
  delete from draft_claims where id = p_claim and user_id = auth.uid() and status = 'pending' $$;

-- p_ok = true schválí čekající; false zamítne čekající, nebo zruší dřív schválenou
create or replace function public.draft_claim_decide(p_claim bigint, p_ok boolean) returns void
language plpgsql security definer set search_path = public as $$
declare c draft_claims;
begin
  if not is_admin() then raise exception 'Schvaluje jen admin.'; end if;
  select * into c from draft_claims where id = p_claim for update;
  if c.id is null or c.status not in ('pending', 'approved') or (p_ok and c.status = 'approved') then raise exception 'Žádost neexistuje nebo už je vyřízená.'; end if;
  if p_ok then
    if exists (select 1 from draft_players where draft_id = c.draft_id and user_id = c.user_id) then raise exception 'Tenhle účet už v draftu svoje jméno má.'; end if;
    update draft_players set user_id = c.user_id where id = c.player_id and user_id is null;
    if not found then raise exception 'Tenhle hráč už účet má.'; end if;
    update draft_claims set status = 'approved', decided_at = now(), decided_by = auth.uid() where id = c.id;
    update draft_claims set status = 'rejected', decided_at = now(), decided_by = auth.uid() where player_id = c.player_id and status = 'pending';
  else
    if c.status = 'approved' then update draft_players set user_id = null where id = c.player_id and user_id = c.user_id; end if;
    update draft_claims set status = case when c.status = 'approved' then 'revoked' else 'rejected' end, decided_at = now(), decided_by = auth.uid() where id = c.id;
  end if;
  update drafts set rev = rev + 1 where id = c.draft_id;
end $$;

revoke all on function public.draft_claim(bigint), public.draft_claim_cancel(bigint), public.draft_claim_decide(bigint, boolean) from public, anon, authenticated;
grant execute on function public.draft_claim(bigint), public.draft_claim_cancel(bigint), public.draft_claim_decide(bigint, boolean) to authenticated;
