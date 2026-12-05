# Data scraped from melee.gg on 2026-12-04 (Wombat Games org 7973, Tolarie org 9352).
# Match tuple: (round, p1, p1_wins, p2, p2_wins, draws[, kind])  kind: None=normal, 'bye', 'forfeit'
# Standings tuple (official melee, when published): (rank, player, points, record W-L-D, games W-L-D)

VENUES = [
    {"slug": "wombat", "name": "Wombat Games", "city": "Pardubice", "melee_org_id": 7973},
    {"slug": "tolarie", "name": "Tolarie", "city": "Pardubice", "melee_org_id": 9352},
]

BYE = lambda r, p: (r, p, 0, None, 0, 0, "bye")

T = []

def t(id, venue, date, name, fmt, players, matches, standings=None):
    T.append(dict(id=id, venue=venue, date=date, name=name, format=fmt, players=players,
                  matches=matches, standings=standings or []))

BRAWL = "Cyberpunk Night City Brawl - Wombat Games"
WEEKLY = "Cyberpunk Weekly Play - Wombat Games"
TOL = "Cyberpunk TCG - Příběhy z Night City @Tolarie!"
K1, K2, K3, K4, SF, F = "Kolo 1", "Kolo 2", "Kolo 3", "Kolo 4", "Semifinále", "Finále"

t(512036, "wombat", "2026-12-01", BRAWL, "constructed", 4, [
    (K1, "Wisdoomer", 2, "justzataro", 1, 0), (K1, "Aahzmandius", 0, "Jandam47", 2, 0),
    (K2, "Wisdoomer", 0, "Jandam47", 2, 0), (K2, "Aahzmandius", 0, "justzataro", 2, 0),
    (K3, "Aahzmandius", 0, "Wisdoomer", 2, 0), (K3, "Jandam47", 2, "justzataro", 0, 0),
], [(1, "Jandam47", 9, "3-0-0", "6-0-0"), (2, "Wisdoomer", 6, "2-1-0", "4-3-0"),
    (3, "justzataro", 3, "1-2-0", "3-4-0"), (4, "Aahzmandius", 0, "0-3-0", "0-6-0")])

t(477961, "wombat", "2026-11-28", "Night City Showdown - Cyberpunk TCG - Wombat Games", "constructed", 9, [
    (K1, "Woolfish", 0, "Jandam47", 2, 0), (K1, "justzataro", 0, "Cublajz", 2, 0), BYE(K1, "Wisdoomer"),
    (K1, "Aahzmandius", 0, "tartar13", 2, 0), (K1, "Efi", 2, "Tenente", 0, 0),
    (K2, "Aahzmandius", 0, "Cublajz", 2, 0), (K2, "Efi", 1, "tartar13", 2, 0), (K2, "Wisdoomer", 1, "Jandam47", 1, 0),
    BYE(K2, "Woolfish"), (K2, "justzataro", 2, "Tenente", 0, 0),
    (K3, "Wisdoomer", 0, "justzataro", 2, 0), (K3, "Cublajz", 1, "tartar13", 2, 0), (K3, "Woolfish", 2, "Tenente", 0, 0),
    BYE(K3, "Aahzmandius"), (K3, "Efi", 0, "Jandam47", 2, 0),
    (K4, "Aahzmandius", 0, "justzataro", 2, 0), BYE(K4, "Tenente"), (K4, "Wisdoomer", 2, "Efi", 1, 0),
    (K4, "tartar13", 0, "Jandam47", 0, 3), (K4, "Cublajz", 1, "Woolfish", 2, 0),
    (SF, "Jandam47", 2, "tartar13", 0, 0), (SF, "Woolfish", 0, "justzataro", 2, 0),
    (F, "Jandam47", 0, "justzataro", 2, 0),
], [(1, "justzataro", 9, "5-1-0", "10-2-0"), (2, "Jandam47", 8, "3-1-2", "7-3-3"), (3, "tartar13", 10, "3-1-1", "6-4-3"),
    (4, "Woolfish", 9, "3-2-0", "6-5-0"), (5, "Wisdoomer", 7, "2-1-1", "5-4-0"), (6, "Cublajz", 6, "2-2-0", "6-4-0"),
    (7, "Aahzmandius", 3, "1-3-0", "2-6-0"), (8, "Tenente", 3, "1-3-0", "2-6-0"), (9, "Efi", 3, "1-3-0", "4-6-0")])

t(491854, "wombat", "2026-11-24", BRAWL, "constructed", 3, [
    (K1, "Jandam47", 1, "justzataro", 2, 0), BYE(K2, "Jandam47"), (K2, "justzataro", 2, "Wisdoomer", 0, 0),
    (K3, "Jandam47", 2, "Wisdoomer", 0, 0), BYE(K3, "justzataro"),
], [(1, "justzataro", 9, "3-0-0", "6-1-0"), (2, "Jandam47", 6, "2-1-0", "5-2-0"), (3, "Wisdoomer", 0, "0-2-0", "0-4-0")])

t(491852, "wombat", "2026-11-17", BRAWL, "constructed", 6, [
    (K1, "Architekt", 0, "Jandam47", 2, 0), (K1, "Aahzmandius", 0, "justzataro", 2, 0), (K1, "Ashtaar", 0, "tartar13", 2, 0),
    (K2, "Ashtaar", 0, "justzataro", 2, 0), (K2, "Architekt", 2, "Aahzmandius", 1, 0), (K2, "Jandam47", 2, "tartar13", 1, 0),
    (K3, "Architekt", 0, "tartar13", 2, 0), (K3, "Aahzmandius", 2, "Ashtaar", 1, 0), (K3, "Jandam47", 1, "justzataro", 1, 1),
])

t(491849, "wombat", "2026-11-10", BRAWL, "constructed", 4, [
    (K1, "Jandam47", 1, "tartar13", 2, 0), (K1, "Ashtaar", 0, "justzataro", 2, 0),
    (K2, "justzataro", 2, "tartar13", 0, 0), (K2, "Ashtaar", 0, "Jandam47", 2, 0),
    (K3, "Jandam47", 1, "justzataro", 2, 0), (K3, "Ashtaar", 0, "tartar13", 2, 0),
])

t(475762, "wombat", "2026-10-31", "Cyberpunk TCG – Pre-release Event | Wombat Games Pardubice", "limited", 12, [
    (K1, "Aahzmandius", 2, "Vampiris", 0, 0), (K1, "flylyn", 2, "Jandam47", 0, 0), (K1, "Artio", 0, "tartar13", 2, 0),
    (K1, "Bury", 0, "Efi", 2, 0), (K1, "Woolfish", 2, "LazyCat", 0, 0), (K1, "KokoropkaCZ", 2, "Patience", 0, 0),
    (K2, "Vampiris", 0, "LazyCat", 2, 0), (K2, "flylyn", 2, "KokoropkaCZ", 0, 0), (K2, "Bury", 1, "Patience", 1, 1),
    (K2, "Jandam47", 2, "Artio", 0, 0), (K2, "Efi", 0, "tartar13", 2, 0), (K2, "Aahzmandius", 1, "Woolfish", 2, 0),
    (K3, "Aahzmandius", 2, "KokoropkaCZ", 1, 0), (K3, "Efi", 0, "flylyn", 2, 0), (K3, "Artio", 1, "Bury", 1, 1),
    (K3, "tartar13", 0, "Woolfish", 2, 0), (K3, "Patience", 2, "Vampiris", 0, 0), (K3, "LazyCat", 0, "Jandam47", 2, 0),
])

t(478778, "wombat", "2026-10-27", WEEKLY, "constructed", 4, [
    (K1, "Jandam47", 2, "tartar13", 0, 0), (K1, "Aahzmandius", 0, "justzataro", 2, 0),
    (K2, "justzataro", 1, "Jandam47", 1, 0), (K2, "Aahzmandius", 2, "tartar13", 1, 0),
    (K3, "Aahzmandius", 1, "Jandam47", 1, 1), (K3, "justzataro", 2, "tartar13", 0, 0),
], [(1, "justzataro", 7, "2-0-1", "5-1-0"), (2, "Jandam47", 5, "1-0-2", "4-2-1"),
    (3, "Aahzmandius", 4, "1-1-1", "3-4-1"), (4, "tartar13", 0, "0-3-0", "1-6-0")])

t(478777, "wombat", "2026-10-20", WEEKLY, "constructed", 4, [
    (K1, "Aahzmandius", 0, "Jandam47", 2, 0), (K1, "justzataro", 1, "KokoropkaCZ", 1, 0),
    (K2, "Aahzmandius", 0, "KokoropkaCZ", 2, 0), (K2, "Jandam47", 2, "justzataro", 0, 0),
    (K3, "Jandam47", 2, "KokoropkaCZ", 0, 0), (K3, "justzataro", 2, "Aahzmandius", 0, 0),
], [(1, "Jandam47", 9, "3-0-0", "6-0-0"), (2, "justzataro", 4, "1-1-1", "3-3-0"),
    (3, "KokoropkaCZ", 4, "1-1-1", "3-3-0"), (4, "Aahzmandius", 0, "0-3-0", "0-6-0")])

t(478776, "wombat", "2026-10-13", WEEKLY, "constructed", 3, [
    (K1, "Jandam47", 2, "Wisdoomer", 0, 0), BYE(K1, "justzataro"),
    (K2, "justzataro", 2, "Jandam47", 1, 0), BYE(K2, "Wisdoomer"),
    (K3, "justzataro", 2, "Wisdoomer", 0, 0), BYE(K3, "Jandam47"),
], [(1, "justzataro", 9, "3-0-0", "6-1-0"), (2, "Jandam47", 6, "2-1-0", "5-2-0"), (3, "Wisdoomer", 3, "1-2-0", "2-4-0")])

t(478775, "wombat", "2026-10-06", WEEKLY, "constructed", 4, [
    (K1, "Jandam47", 0, "KokoropkaCZ", 2, 0), (K1, "Wisdoomer", 0, "justzataro", 2, 0),
    (K2, "Wisdoomer", 0, "Jandam47", 2, 0), (K2, "KokoropkaCZ", 0, "justzataro", 2, 0),
    (K3, "justzataro", 2, "Jandam47", 0, 0), (K3, "KokoropkaCZ", 2, "Wisdoomer", 0, 0),
], [(1, "justzataro", 9, "3-0-0", "6-0-0"), (2, "KokoropkaCZ", 6, "2-1-0", "4-2-0"),
    (3, "Jandam47", 3, "1-2-0", "2-4-0"), (4, "Wisdoomer", 0, "0-3-0", "0-6-0")])

t(466488, "wombat", "2026-09-29", WEEKLY, "constructed", 4, [
    (K1, "Aahzmandius", 0, "tartar13", 2, 0), (K1, "justzataro", 2, "Jandam47", 1, 0),
    (K2, "tartar13", 1, "justzataro", 2, 0), (K2, "Aahzmandius", 1, "Jandam47", 2, 0),
    (K3, "Jandam47", 2, "tartar13", 1, 0), (K3, "justzataro", 2, "Aahzmandius", 1, 0),
], [(1, "justzataro", 9, "3-0-0", "6-3-0"), (2, "Jandam47", 6, "2-1-0", "5-4-0"),
    (3, "tartar13", 3, "1-2-0", "4-4-0"), (4, "Aahzmandius", 0, "0-3-0", "2-6-0")])

t(466487, "wombat", "2026-09-22", WEEKLY, "constructed", 6, [
    (K1, "Aahzmandius", 0, "KokoropkaCZ", 2, 0), (K1, "Prag", 1, "Jandam47", 2, 0), (K1, "justzataro", 2, "tartar13", 0, 0),
    (K2, "tartar13", 0, "Prag", 2, 0), (K2, "justzataro", 2, "KokoropkaCZ", 1, 0), (K2, "Jandam47", 2, "Aahzmandius", 0, 0),
    (K3, "Jandam47", 0, "justzataro", 2, 0), (K3, "Aahzmandius", 0, "tartar13", 2, 0), (K3, "KokoropkaCZ", 2, "Prag", 0, 0),
], [(1, "justzataro", 9, "3-0-0", "6-1-0"), (2, "KokoropkaCZ", 6, "2-1-0", "5-2-0"), (3, "Jandam47", 6, "2-1-0", "4-3-0"),
    (4, "Prag", 3, "1-2-0", "3-4-0"), (5, "tartar13", 3, "1-2-0", "2-4-0"), (6, "Aahzmandius", 0, "0-3-0", "0-6-0")])

t(466478, "wombat", "2026-09-15", WEEKLY, "constructed", 4, [
    (K1, "Jandam47", 2, "Mnahy", 0, 0), (K1, "KokoropkaCZ", 0, "justzataro", 2, 0),
    (K2, "Mnahy", 2, "KokoropkaCZ", 1, 0), (K2, "Jandam47", 0, "justzataro", 2, 0),
    (K3, "justzataro", 2, "Mnahy", 1, 0), (K3, "Jandam47", 0, "KokoropkaCZ", 2, 0),
], [(1, "justzataro", 9, "3-0-0", "6-1-0"), (2, "KokoropkaCZ", 3, "1-2-0", "3-4-0"),
    (3, "Mnahy", 3, "1-2-0", "3-5-0"), (4, "Jandam47", 3, "1-2-0", "2-4-0")])

t(455446, "wombat", "2026-09-13", "Cyberpunk TCG – Beta Event | Wombat Games Pardubice", "limited", 19, [
    BYE(K1, "Burvik"), (K1, "Wisdoomer", 2, "Ambiral", 0, 0), (K1, "Jandam47", 1, "KokoropkaCZ", 1, 0),
    (K1, "holubix", 1, "ShoYeji", 1, 0), (K1, "Woolfish", 2, "PoorHavoc", 0, 0), (K1, "Bury", 1, "NiSeMa", 1, 0),
    (K1, "Prag", 1, "Rajec", 1, 0), (K1, "Punkmaker5", 0, "justzataro", 2, 0), (K1, "JHu88", 0, "Mnahy", 2, 0),
    (K1, "flylyn", 2, "MacHammerCZ", 0, 0),
    (K2, "Rajec", 1, "Jandam47", 2, 0), (K2, "Wisdoomer", 0, "Burvik", 2, 0), (K2, "Bury", 0, "Ambiral", 2, 0),
    (K2, "ShoYeji", 0, None, 0, 0, "forfeit"), (K2, "Prag", 2, "holubix", 0, 0), (K2, "JHu88", 0, "Punkmaker5", 2, 0),
    (K2, "MacHammerCZ", 2, "PoorHavoc", 1, 0), (K2, "Mnahy", 0, "justzataro", 2, 0), (K2, "flylyn", 0, "Woolfish", 2, 0),
    (K2, "NiSeMa", 0, "KokoropkaCZ", 2, 0),
    (K3, "Burvik", 1, "Prag", 2, 0), (K3, "Wisdoomer", 1, "flylyn", 2, 0), (K3, "Jandam47", 2, "Ambiral", 1, 0),
    (K3, "holubix", 2, "NiSeMa", 0, 0), BYE(K3, "Rajec"), (K3, "KokoropkaCZ", 2, "MacHammerCZ", 0, 0),
    (K3, "Mnahy", 2, "Punkmaker5", 0, 0), (K3, "justzataro", 1, "Woolfish", 1, 0),
    (K4, "Burvik", 1, "flylyn", 2, 0), (K4, "Punkmaker5", 2, "Ambiral", 1, 0), (K4, "KokoropkaCZ", 2, "Mnahy", 0, 0),
    (K4, "Rajec", 1, "Wisdoomer", 1, 0), (K4, "Jandam47", 1, "justzataro", 1, 0), (K4, "Woolfish", 1, "Prag", 2, 0),
    BYE(K4, "NiSeMa"),
], [(1, "Prag", 10, "3-0-1", "7-3-0"), (2, "KokoropkaCZ", 10, "3-0-1", "7-1-0"), (3, "flylyn", 9, "3-1-0", "6-4-0"),
    (4, "justzataro", 8, "2-0-2", "6-2-0"), (5, "Jandam47", 8, "2-0-2", "6-4-0"), (6, "Woolfish", 7, "2-1-1", "6-3-0"),
    (7, "Burvik", 6, "2-2-0", "6-4-0"), (8, "Mnahy", 6, "2-2-0", "4-4-0"), (9, "Punkmaker5", 6, "2-2-0", "4-5-0"),
    (10, "Rajec", 5, "1-1-2", "5-4-0"), (11, "NiSeMa", 4, "1-2-1", "3-5-0"), (12, "holubix", 4, "1-1-1", "3-3-0"),
    (13, "Wisdoomer", 4, "1-2-1", "4-5-0"), (14, "MacHammerCZ", 3, "1-2-0", "2-5-0"), (15, "Ambiral", 3, "1-3-0", "4-6-0"),
    (16, "ShoYeji", 1, "0-1-1", "1-1-0"), (17, "Bury", 1, "0-1-1", "1-3-0"), (18, "JHu88", 0, "0-2-0", "0-4-0"),
    (19, "PoorHavoc", 0, "0-2-0", "1-4-0")])

# ---- Tolarie ----
t(479263, "tolarie", "2026-11-30", TOL, "constructed", 2, [
    (K1, "justzataro", 0, "Jandam47", 1, 0),
], [(1, "Jandam47", 3, "1-0-0", "1-0-0"), (2, "justzataro", 0, "0-1-0", "0-1-0")])

t(479260, "tolarie", "2026-11-16", TOL, "constructed", 2, [
    (K1, "Jandam47", 2, "Woolfish", 1, 0), BYE(K2, "Jandam47"), BYE(K2, "Woolfish"),
])

t(479257, "tolarie", "2026-11-09", TOL, "constructed", 2, [
    (K1, "Ashtaar", 0, "justzataro", 2, 0),
])

t(472333, "tolarie", "2026-11-07", "Cyberpunk TCG - Welcome to Night City Pre-release @Tolarie!", "limited", 14, [
    (K1, "Artio", 0, "justzataro", 2, 0), (K1, "Ashtaar", 0, "Lukascz254", 2, 0), (K1, "Aragorn4077", 0, "Efi", 2, 0),
    (K1, "Deepusr", 1, "Tenente", 1, 0), (K1, "Nanook1900", 1, "tartar13", 2, 0), (K1, "Vampiris", 0, "Grimmjow06", 2, 0),
    (K1, "Aahzmandius", 0, "Kindy", 2, 0),
    (K2, "Deepusr", 2, "Aragorn4077", 0, 0), (K2, "tartar13", 2, "Kindy", 0, 0), (K2, "Aahzmandius", 2, "Tenente", 0, 0),
    (K2, "justzataro", 1, "Grimmjow06", 0, 1), (K2, "Artio", 2, "Vampiris", 0, 0), (K2, "Lukascz254", 2, "Efi", 0, 0),
    (K2, "Ashtaar", 0, "Nanook1900", 2, 0),
    (K3, "Aragorn4077", 1, "Ashtaar", 2, 0), (K3, "Tenente", 2, "Vampiris", 0, 0), (K3, "tartar13", 0, "justzataro", 2, 0),
    (K3, "Artio", 0, "Efi", 2, 0), (K3, "Lukascz254", 1, "Deepusr", 1, 0), (K3, "Kindy", 2, "Grimmjow06", 0, 0),
    (K3, "Aahzmandius", 1, "Nanook1900", 2, 0),
    (K4, "Aahzmandius", 2, "Artio", 0, 0), (K4, "Efi", 0, "Nanook1900", 2, 0), (K4, "tartar13", 2, "Tenente", 0, 0),
    (K4, "Kindy", 2, "Deepusr", 0, 0), (K4, "Ashtaar", 0, "Grimmjow06", 2, 0), (K4, "justzataro", 1, "Lukascz254", 1, 1),
    (K4, "Aragorn4077", 0, "Vampiris", 2, 0),
], [(1, "justzataro", 10, "3-0-1", "6-1-2"), (2, "tartar13", 9, "3-1-0", "6-3-0"), (3, "Kindy", 9, "3-1-0", "6-2-0"),
    (4, "Nanook1900", 9, "3-1-0", "7-3-0"), (5, "Lukascz254", 8, "2-0-2", "6-2-1"), (6, "Grimmjow06", 6, "2-2-0", "4-3-1"),
    (7, "Aahzmandius", 6, "2-2-0", "5-4-0"), (8, "Efi", 6, "2-2-0", "4-4-0"), (9, "Deepusr", 5, "1-1-2", "4-4-0"),
    (10, "Tenente", 4, "1-2-1", "3-5-0"), (11, "Ashtaar", 3, "1-3-0", "2-7-0"), (12, "Artio", 3, "1-3-0", "2-6-0"),
    (13, "Vampiris", 3, "1-3-0", "2-6-0"), (14, "Aragorn4077", 0, "0-4-0", "1-8-0")])
