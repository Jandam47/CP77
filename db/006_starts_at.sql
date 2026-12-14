-- čas startu turnaje (melee ho v API neuvádí; dohledává se půlením filtru startDateFrom/To)
alter table public.tournaments add column if not exists starts_at timestamptz;
