# Nový bot z PC (předání pro chat Hra, 1. 1. 2027)

Není nasazený. Tahle větev slouží jen k předání, do `main` ji prosím neslučujte. Nasazení schvaluje Adam.

## Co tu je

- `cards.js engine.js effects.js decks.js habits.js train.js learn.js net.js`: kód bota. Oprava reakcí `fx` je přímo v `engine.js` a `net.js`.
- `m64.w`: síť (Float32, 64/32). `m64.txt`: tatáž síť zabalená přes `netPack`, tedy ve formátu `NETW` na webu. Zabalení zaokrouhluje váhy, síla zabalené verze se neměřila.
- `nload.js`, `same.js`, `overeni.js`, `turnaje.json`, `ghostmill.txt`: spouštění a kontrola v Node.

## Nastavení, se kterým vyhrává

```js
const NOVY = { ...NO, net: N, nm: { h: 1, g: 8, net: N }, fx: 1, qz: 3, mb: 3, t: 3, cb: 6 }; // NO = k 16, a 4, b 8, mx 1, d2 1, r 6
S.nt = [null, NOVY]; S.dn = [6, 6]; MBP = [0, 3]; // na webu je bot hráč 1
```

- `nm`: půlku vlastních tahů navrhuje síť. `fx`: opravené reakce. `qz: 3`: šetří na soupeřův tah. `t: 3`: odvážnější návrhy. `cb: 6`: hledá komba.
- **`MBP` je globální pole po hráčích** a `mb` v nastavení ho samo nezapne. Bez něj bot nehraje podle Adamových rad (Maman, Hanako, Padre, Dexter).
- `fx: 1` platí jen pro plánovač. Rychlejší úrovně bota opraví globální `FX = 1`.

## Kontrola

- `node same.js "" | tail -1` → `1491554068`
- `node overeni.js` → `otisk 40 partií: 2591825968` (stejný otisk má původní kód na PC)
- `node overeni.js cas` v cloudu: medián 68 ms na tah, s `k 32, a 6, b 16, r 12` 125 ms (95 % do 313 ms)

## Naměřená síla (bot proti botovi, v % výher)

| Změna | Výsledek |
|---|---|
| `nm` + `fx` proti původnímu plánovači | 57,0 ± 0,6 |
| `t: 3` | 51,1 ± 0,4, ověřeno |
| `m64` proti `w1` | 53,5 ± 0,7 |
| `cb: 6` | 50,9 ± 0,2, ověřeno (Ghost Mill +2,9 a BBG +2,6 bodu) |
| `mb` a `qz` z 2 na 3 | 50,3 ± 0,3, neprokázáno |

Výsledky jsou z různých zápasů, nedají se sčítat.

## Co se nezkoušelo

- Přímý zápas proti dnešní verzi webu.
- Spojení s tím, co má web navíc: `see: 1` a čtení soupeřovy ruky (`mind`, `BELW`).
- Hra proti člověku v prohlížeči (`S.hu`, `fork`, ukládání rozehrané hry).
