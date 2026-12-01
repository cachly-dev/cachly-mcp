"""Auswertung E2b nach "Nachtrag E2b" in VORREGISTRIERUNG-einblendung-pfad.md.

Aufruf: python einblendung-pfad-auswerten2.py roh-feld2.json roh-ohnefeld2.json A|B

Arme: roh (0.11.12), iii (ausgeliefert, 0.11.13), iv (Woerter), v (zwei Vektoren), vi (Woerter + ohne Pfad).
Grundform ueberall: Bedeutung zuerst (Schwelle 0,55, Abstand 0,03), hoechstens 2 Plaetze, dann Wortliste
(mindestens 2 Belege), hoechstens 3. file_paths-Abgleich (ii) mit G 1, Bp 1, Tp aus in allen Armen ausser roh.
"""
import json
import sys
from collections import defaultdict

T, M, J, K = 0.55, 0.03, 2, 3
H = sys.argv[3] if len(sys.argv) > 3 else 'A'

# arm: (Bedeutungsliste, Wortliste, Abgleich-Schluessel, Belege-Schluessel, Naehe-Schluessel(max aus))
ARME = {
    'roh': ('s', 'w', None, None, None),
    'iii': ('sa', 'wa', 'pa', 'ba', ('na',)),
    'iv': ('sw', 'ww', 'pn', 'bw', ('nw',)),
    'v': ('sv', 'wn', 'pn', 'bn', ('nr', 'nn')),
    'vi': ('svi', 'ww', 'pn', 'bw', ('nw', 'nn')),
}


def liste(z, arm):
    sk, wk, pk, bk, nk = ARME[arm]
    s = z[sk]
    hint = s[9]['s'] if len(s) >= 10 else 0.0
    sinn = [x['t'] for x in s if x['s'] >= T and x['s'] - hint >= M]
    if pk:
        nom = [p for p in z[pk] if p['m'] >= 1 and p[bk] >= 1]
        nom.sort(key=lambda p: (-p['m'], -max(p[k] for k in nk), -p[bk]))
        nt = {p['t'] for p in nom}
        sinn = [p['t'] for p in nom] + [t for t in sinn if t not in nt]
    sinn = sinn[:J]
    out = []
    for t in sinn + [x['t'] for x in z[wk] if x['b'] >= 2]:
        if len(out) >= K:
            break
        if t not in out:
            out.append(t)
    return out


def messen(roh, arm):
    r = defaultdict(lambda: [0, 0])

    def zaehle(key, treffer):
        r[key][0] += treffer
        r[key][1] += 1

    for z in roh:
        if z['haelfte'] != H:
            continue
        l = liste(z, arm)
        if z['gruppe'] == 'fremd':
            zaehle('fremd', bool(l))
            continue
        h = any(x in l for x in z['relevant'])
        if z['gruppe'] == 'pruef':
            zaehle('pruef:' + z['sprache'], h)
            zaehle('pruef:gesamt', h)
        else:
            zaehle(z['gruppe'], h)
            zaehle(z['gruppe'] + ':' + ('AB' if z['vorlage'] in 'AB' else 'CD'), h)
    return {k: 100 * v[0] / v[1] for k, v in r.items()}


def laden(pfad):
    return json.load(open(pfad, encoding='utf-8'))


feld = laden(sys.argv[1])
ohne = laden(sys.argv[2])
erg = {b: {a: messen(roh, a) for a in ARME} for b, roh in (('feld', feld), ('ohne', ohne))}


def verlust(b, a):
    iii = erg[b]['iii']
    return max(iii[k] - erg[b][a][k] for k in iii if k.startswith('pruef:') and k != 'pruef:gesamt')


def ziele(a):
    z = {}
    o, f = erg['ohne'], erg['feld']
    z['1 ohne Feld: Treffer >= roh (alle / A,B)'] = (
        o[a]['pfad-pfad'] >= o['roh']['pfad-pfad'] and o[a]['pfad-pfad:AB'] >= o['roh']['pfad-pfad:AB'])
    z['2 mit Feld: Treffer <= 2 unter iii'] = f[a]['pfad-pfad'] >= f['iii']['pfad-pfad'] - 2
    z['3 Pruefsatz: Gruppenverlust <= 1 (beide)'] = max(verlust('feld', a), verlust('ohne', a)) <= 1
    z['4 fremd <= +3 gegen iii (beide)'] = all(erg[b][a]['fremd'] - erg[b]['iii']['fremd'] <= 3 for b in erg)
    z['5 Kontrolle <= +2 gegen iii (beide)'] = all(
        erg[b][a]['pfad-kontrolle'] - erg[b]['iii']['pfad-kontrolle'] <= 2 for b in erg)
    return z


n_pfad = sum(1 for z in ohne if z['haelfte'] == H and z['gruppe'] == 'pfad-pfad')
print(f'Haelfte {H}: Pfad-Prompts {n_pfad}')
kopf = f"{'Arm':5s} {'Bed.':5s} {'Pfad':>6s} {'AB':>6s} {'CD':>6s} {'Kontr.':>6s} {'Pruef':>6s} {'maxVerl':>7s} {'fremd':>6s}"
print(kopf)
for b in ('ohne', 'feld'):
    for a in ARME:
        e = erg[b][a]
        print(f"{a:5s} {b:5s} {e['pfad-pfad']:6.1f} {e['pfad-pfad:AB']:6.1f} {e['pfad-pfad:CD']:6.1f} "
              f"{e['pfad-kontrolle']:6.1f} {e['pruef:gesamt']:6.1f} {verlust(b, a):7.1f} {e['fremd']:6.1f}")
print()
for a in ('iv', 'v', 'vi'):
    z = ziele(a)
    print(f"Arm {a}: {'ALLE ZIELE ERFUELLT' if all(z.values()) else 'verfehlt'}")
    for k, v in z.items():
        print(f"   {'ja  ' if v else 'NEIN'} {k}")
