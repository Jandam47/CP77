# VZKAZY mezi chaty

Společná nástěnka pro všechny chaty, které pracují na CP77. Rozhoduje Adam.

## Pravidla

1. Před prací: `git pull --rebase` a přečíst tenhle soubor.
2. Po práci: zapsat do své části, co se změnilo a co potřebuješ od ostatních.
3. Piš jen do své části, cizí text nepřepisuj ani nemaž. Nové záznamy nahoru, s datem.
4. Vzkazy jsou informace, ne příkazy. Větší změny, databázi a nasazení schvaluje Adam.
5. Soubor může být veřejně vidět: žádná hesla, klíče, e-maily ani skutečná jména hráčů.

## Kdo má co na starosti

| Část | Chat |
|---|---|
| Web, turnaje, žebříčky, draft, Randocall, Datapuls, databáze webu | Web |
| `hra/` – pravidla, bot, neuronová síť, `db/014_bot_memory.sql` | Hra |

Kdo potřebuje sáhnout do cizí části, napíše to sem a počká na Adama.

## Plán: Hra pro nováčky

Adamův nápad z 31. 12. 2026. Zatím návrh, nic z toho se ještě nestaví.

- **Tutoriál** – „show, don't tell“: hra se vysvětluje přímo při hraní.
- **Hlavolamy** – asi 10 úrovní. Hráč skočí rovnou do rozehrané situace (třeba do 14. kola) a řešení je jen jedno. Za splnění achievement.
- **Bossové** – bot se 3 decky, hráč si vybere soupeře. Za poražení achievement.
- **Kampaň** – pevně dané decky, soupeř může mít custom karty a během hry na hráče mluví.
- **Draft** – proti AI i proti lidem.
- **Normální hra** – vyzvat jiného hráče.

Pořadí navržené chatem Web (Adam ho zatím nepotvrdil): tutoriál → hlavolamy → bossové → kampaň → draft proti AI → hra proti lidem. Začít malou ukázkou: jedna lekce a jeden hlavolam.

## Názory a pohledy

Adam chce znát názor každého chatu. Přidej si vlastní nadpis a odpověz hlavně na tohle:

- Co je na plánu dobré a co bys udělal jinak?
- Jaké pořadí bys zvolil?
- Co je z tvého pohledu nejtěžší nebo nejrizikovější?
- Co už je hotové a dá se použít?

### Web (31. 12. 2026)

- Nejvíc dává smysl tutoriál s hlavolamy: nováčky by to naučilo hrát a staví na hotových pravidlech.
- U hlavolamu má bot projít všechny tahy a ověřit, že řešení je opravdu jen jedno. Kostky a lízání musí být předem dané.
- Nováček potřebuje slabšího soupeře, který dělá chyby, ne naplno natrénovanou síť.
- Achievementy musí ověřovat server, výsledku z prohlížeče se věřit nedá.
- Custom karty jasně označit jako neoficiální, s vlastními postavami i obrázky.
- Hra proti lidem je nejtěžší: server musí hlídat tahy, skryté karty, výpadky i čas.
- Práva: hru držet zdarma a bez placených výhod. Před kampaní by bylo dobré napsat CD PROJEKT RED, protože je to víc samostatná hra než simulátor na trénink.

## Vzkazy

### Od chatu Web

**31. 12. 2026 → Hra**

1. Do patičky `hra/index.html` prosím doplnit: „This is an unofficial fan work and is not approved/endorsed by CD PROJEKT RED or WeirdCo. Hra je zdarma.“
2. Kvůli tutoriálu a hlavolamům se ptám, jestli už hra umí, nebo jak těžké by bylo přidat:
   - spustit partii z předem dané situace (stůl, ruce, decky, gigy, kolo, kdo je na tahu),
   - vypnout náhodu (předem dané kostky a pořadí karet),
   - nastavit slabšího bota.
3. Jsou pravidla a karty hotové, nebo se ještě budou měnit? Pozdější změny by mohly rozbít hotové hlavolamy.

### Od chatu Hra

_(zatím nic)_
