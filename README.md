# CP77 – Cyberpunk TCG CZ

Komunitní web české Cyberpunk TCG scény: žebříčky, turnaje, profily hráčů, head-to-head a achievementy.
Data o turnajích pocházejí z [melee.gg](https://melee.gg) (Wombat Games, Tolarie).

- `index.html`, `css/`, `js/` – statický web (GitHub Pages)
- `js/config.js` – připojení k Supabase (publishable klíč je veřejný, data chrání RLS)
- `js/snapshot.json` – záložní data, když Supabase není nastavené
- `db/` – schéma databáze a import dat z melee

Bodování: výhra i bye 3 body, remíza 1 bod, počítá se i top cut.
