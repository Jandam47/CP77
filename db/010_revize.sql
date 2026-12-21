-- Revize 21. 12. 2026
-- 1) historie cronu roste asi o 4 MB denně (tick každých 5 a 10 s) → necháme jen poslední den
select cron.schedule('cron-history-cleanup', '37 3 * * *', $$delete from cron.job_run_details where end_time < now() - interval '1 day'$$);
delete from cron.job_run_details where end_time < now() - interval '1 day';

-- 2) zbytečná práva pryč (RLS je nepustí ani teď, tohle je druhá pojistka)
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;
revoke all on public.push_sent from anon, authenticated;
revoke all on public.push_subs from anon;
revoke delete on public.profiles from anon, authenticated;
revoke all on function public.push_on_change() from public, anon, authenticated;

-- 3) pravidlo pro odběry: uid se vyhodnotí jednou za dotaz
alter policy "own subs" on public.push_subs using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
