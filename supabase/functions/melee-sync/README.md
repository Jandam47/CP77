# melee-sync

Stahuje turnaje Cyberpunk TCG z oficiálního melee.gg API (Basic auth, `MELEE_CLIENT_ID` / `MELEE_CLIENT_SECRET`
v Edge Function Secrets) do tabulek `tournaments`, `matches`, `standings`, `players`.

- Ukládá **jen Username** – žádná skutečná jména (podmínka melee).
- Jedno spuštění = nejvýš jedno volání API; `sync_claim()` hlídá 31 s mezi voláními (melee povoluje max. 2/min). Tick běží každých 5 s; „horký“ turnaj (blíží se start nebo konec kola, vše dohráno, kick organizátora) se stahuje co nejčastěji, jinak jednou za 2 min. Při skutečné změně se zvedne `tournaments.live_rev` a weby to dostanou přes realtime.
- Fronta kroků je v `sync_state` (`queue`), mezivýsledky `tmp:<id>`, zprávy `report:<id>`, chyby `last-error`.
- Zápis do databáze je vždy ostrý (zkušební režim byl odstraněn).
- pg_cron: `melee-sync-tick` každou minutu (jen když je ve frontě práce),
  `melee-sync-list-morning` / `-evening` (6:13 a 22:13 UTC) zařadí kontrolu nových turnajů.
- Ručně spustit kontrolu: `select public.melee_enqueue_list();`
