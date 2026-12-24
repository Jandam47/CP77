/* CP77 – legendy z boosterů Welcome to Night City (pro draft a později Randocall).
   Efekty jsou vlastními slovy; platí text na fyzické kartě. Obrázky jsou volitelná vrstva:
   legendImages: false v js/config.js je celé vypne a zůstane vlastní vzhled. */
(() => {
  "use strict";
  // id = číslo karty, c = barva, solo = cena Go Solo, pwr = síla
  const L = {
    "001": ["Adam Smasher", "Ender of Legends", "R", 9, 9, "Arasaka · Merc", "Při zahrání poraz soupeřovu jednotku."],
    "002": ["Dexter DeShawn", "Off the Grid", "R", null, null, "Fixer", "CALL: tvá jednotka +2 síly do konce tahu, nebo lízni 1.\nSPEND: zvyš Gig až o 2."],
    "003": ["Johnny Silverhand", "Rocking Renegade", "R", null, null, "Merc · Rocker · Samurai", "2 €$ + SPEND: tvá jednotka může v tahu, kdy přišla, útočit na spent jednotky soupeře. Rocker navíc +2 síly. Za každý tvůj Gig s hodnotou 8+ stojí o 1 €$ míň."],
    "004": ["Royce", "Psycho on the Edge", "R", 6, 6, "Maelstrom · Ganger", "Ve tvém tahu má +2 síly za každý Gear, který nese."],
    "005": ["V", "Streetkid", "R", 5, 6, "Merc", "CALL: zahoď 3 vrchní karty balíčku, pak si vezmi z trashe Program BRAINDANCE."],
    "036": ["Dum Dum", "Maelstrom Triggerman", "Y", null, null, "Ganger · Maelstrom", "CALL: můžeš zničit svůj Gear a líznout 2, jinak lízni 1.\nQUICK, 1 €$ + SPEND: tvá jednotka +1 síly za každý svůj Gear do konce tahu."],
    "037": ["Kerry Eurodyne", "Axe, Attitude, Audience", "Y", null, null, "Rocker · Samurai", "Když házíš Gig z fixer area, můžeš jednou přehodit. Padne-li minimum nebo maximum, lízni 1 (u d20 lízni 3)."],
    "038": ["Muamar Reyes", "El Capitán", "Y", null, null, "Fixer", "CALL: tvá jednotka v tomhle tahu nepadne v boji, nebo lízni 1.\nSPEND: uprav Gig o 1."],
    "039": ["River Ward", "Detective on the Hunt", "Y", null, null, "NCPD", "QUICK, SPEND: zahraj z ruky zdarma Gear za 2 nebo míň.\nKdyž padne tvá jednotka s Gearem, podívej se na 2 vrchní karty balíčku a 1 zahoď."],
    "040": ["Rogue Amendiares", "Preem Solo", "Y", 7, 7, "Merc", "Když tvá legenda ukradne Gig: sudá hodnota = lízni 1, lichá = soupeř zahodí 1."],
    "071": ["Goro Takemura", "Vengeful Bodyguard", "G", null, null, "Arasaka · Corpo", "QUICK, 1 €$ + SPEND: tvá jednotka za 4 nebo míň má do konce tahu BLOCKER, a +1 sílu, když máš dva Gigy se stejnou hodnotou.\nKdyž tvá jednotka použije BLOCKER, můžeš zahodit 1 a líznout 1."],
    "072": ["Hanako Arasaka", "Daughter of the Emperor", "G", null, null, "Arasaka · Corpo · Netrunner", "SPEND: vyměň svůj Gig za soupeřův.\nNa začátku tvého tahu lízni 1 za každou dvojici tvých Gigů se stejnou hodnotou."],
    "073": ["Jackie Welles", "Mama's Favorite", "G", 6, 8, "Merc", "Když má padnout tvá jednotka, můžeš zaplatit 1 €$ a místo ní padne Jackie."],
    "074": ["Padre", "Man of the Cross", "G", null, null, "Fixer · Ganger · Valentino", "CALL: spendni soupeřovu jednotku, nebo lízni 1.\nSPEND: nastav Gig jednoho hráče na hodnotu Gigu jiného hráče."],
    "075": ["Panam Palmer", "Nomad Cavalry", "G", null, null, "Aldecaldo · Merc · Nomad", "2 €$ + SPEND: přesuň Gear z Panam na svou jednotku bez Gearu a tu jednotku připrav (ready).\nNa konci tahu: máš-li 5+ jednotek a legend s Gearem, připrav je."],
    "106": ["Alt Cunningham", "Soulkiller Architect", "B", null, null, "Merc · Netrunner", "SPEND: další Program v tomhle tahu stojí o 1 €$ míň za každý tvůj Gig na minimu (nejmíň 1 €$).\n1 €$ + SPEND: zahraj Program z trashe za jeho cenu, pak ho dej dospod balíčku."],
    "107": ["Evelyn Parker", "Beautiful Enigma", "B", null, null, "Doll", "Když tvá jednotka Corpo nebo Ganger ukradne Gig, připrav 1 Eddie.\n1 €$ + SPEND: soupeřova jednotka musí příští tah zaútočit, pokud může."],
    "108": ["Judy Álvarez", "Braindance Maestro", "B", null, null, "Ganger · Mox · Techie", "Když zahraješ Program BRAINDANCE, tvá jednotka má +1 sílu do konce tahu.\nSPEND: zahoď vrchní kartu balíčku; je-li to Program, můžeš si ji vzít do ruky."],
    "109": ["Sasha Yakovleva", "Won't Let You Down", "B", 5, 0, "Maine's Crew · Merc · Netrunner", "ATTACK: ukaž vrchní kartu balíčku, vezmi si ji a Sasha má do konce tahu sílu podle její ceny.\nDEFEATED: soupeř zahodí 1."],
    "110": ["Wakako Okada", "Peace and Harmony", "B", null, null, "Fixer · Tyger Claws", "CALL: soupeřova jednotka −2 síly do konce tahu, nebo lízni 1.\nSPEND: sniž Gig až o 2."],
  };
  const IMG = "https://playdreamz.com/wp-content/uploads/2026/11/cyberpunk-tcg-cards/wnc-", COL = { R: "Červená", Y: "Žlutá", G: "Zelená", B: "Modrá" };
  const get = id => { const l = L[id]; return l ? { id, name: l[0], sub: l[1], color: l[2], colorName: COL[l[2]], solo: l[3], pwr: l[4], tags: l[5], text: l[6] } : null; };
  const images = () => window.CP77_CONFIG?.legendImages !== false;
  const img = (id, large) => images() ? `${IMG.replace("cards/wnc-", large ? "cards/large/wnc-" : "cards/wnc-")}${id === "005" ? "005a" : id}.webp` : null;
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  // vlastní vzhled karty; obrázek ho překryje, jen když se načte
  function face(id, large) {
    const l = get(id); if (!l) return "";
    const src = img(id, large), ini = l.name.split(/\s+/).map(w => w[0]).join("").slice(0, 2);
    return `<span class="lgc lgc-${l.color}"><span class="lgc-top">LEGEND</span><span class="lgc-ini">${esc(ini)}</span>
      <span class="lgc-nm"><b>${esc(l.name)}</b><i>${esc(l.sub)}</i></span>
      ${src ? `<img src="${src}" alt="" loading="eager" referrerpolicy="no-referrer" onerror="this.remove()">` : ""}</span>`;
  }
  window.CP77Legends = { get, face, img, ids: Object.keys(L) };
})();
