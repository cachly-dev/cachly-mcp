"""Auswertung der Rohzeilen aus einblendung-pfad-messen.ts nach VORREGISTRIERUNG-einblendung-pfad.md.

Aufruf: python einblendung-pfad-auswerten.py roh.json [A|B] [--gitter]
Ohne --gitter wird nur die Einstellung aus --wahl=bauform,G,Tp,Bp,Mp gemessen (Tp/Bp = aus -> 'x').
"""
import json, sys, itertools
from collections import defaultdict

roh = json.load(open(sys.argv[1], encoding='utf-8'))
H = sys.argv[2] if len(sys.argv) > 2 else 'A'
roh = [z for z in roh if z['haelfte'] == H]

T, M, J, K = 0.55, 0.03, 2, 3


def liste(z, ohne, cfg):
    s = z['so'] if ohne else z['s']
    w = z['wo'] if ohne else z['w']
    nk, bk = ('no', 'bo') if ohne else ('nr', 'br')
    hint = s[9]['s'] if len(s) >= 10 else 0.0
    sinn = [x['t'] for x in s if x['s'] >= T and x['s'] - hint >= M]
    if cfg:
        G, Tp, Bp, Mp = cfg
        nom = []
        for p in z.get('pf', []):
            if p['m'] < G:
                continue
            ok = (Tp is not None and p[nk] >= Tp and p[nk] - hint >= Mp) or (Bp is not None and p[bk] >= Bp)
            if ok:
                nom.append(p)
        nom.sort(key=lambda p: (-p['m'], -p[nk]))
        sinn = [p['t'] for p in nom] + [t for t in sinn if t not in {p['t'] for p in nom}]
    sinn = sinn[:J]
    out = []
    for t in sinn + [x['t'] for x in w if x['b'] >= 2]:
        if len(out) >= K:
            break
        if t not in out:
            out.append(t)
    return out


def messen(arm, cfg):
    """arm: heute | i | ii | iii"""
    ohne = arm in ('i', 'iii')
    c = cfg if arm in ('ii', 'iii') else None
    r = defaultdict(lambda: [0, 0])
    for z in roh:
        l = liste(z, ohne, c)
        if z['gruppe'] == 'fremd':
            r['fremd'][0] += bool(l); r['fremd'][1] += 1
        else:
            h = any(x in l for x in z['relevant'])
            key = z['gruppe'] if z['gruppe'] != 'pruef' else 'pruef:' + z['sprache']
            r[key][0] += h; r[key][1] += 1
            if z['gruppe'] == 'pruef':
                r['pruef:gesamt'][0] += h; r['pruef:gesamt'][1] += 1
    return {k: 100 * v[0] / v[1] for k, v in r.items()}, {k: v[1] for k, v in r.items()}


def ziele(heute, neu):
    d = lambda k: neu[k] - heute[k]
    verlust = max(-d(k) for k in neu if k.startswith('pruef:') and k != 'pruef:gesamt')
    return {'pfad': d('pfad-pfad'), 'kontrolle': d('pfad-kontrolle'), 'fremd': d('fremd'), 'max_verlust_gruppe': verlust,
            'pruef_gesamt': d('pruef:gesamt')}


def ok(z):
    return z['pfad'] >= 10 and z['max_verlust_gruppe'] <= 1 and z['fremd'] <= 3 and z['kontrolle'] <= 2


def bericht(label, heute, neu, n):
    z = ziele(heute, neu)
    print(f"{label:34s} pfad {neu['pfad-pfad']:5.1f} ({z['pfad']:+5.1f}) | kontrolle {neu['pfad-kontrolle']:5.1f} ({z['kontrolle']:+5.1f}) | "
          f"pruef {neu['pruef:gesamt']:5.1f} ({z['pruef_gesamt']:+5.1f}, max Verlust Gruppe {z['max_verlust_gruppe']:4.1f}) | "
          f"fremd {neu['fremd']:5.1f} ({z['fremd']:+5.1f}) | {'ZIELE ERFUELLT' if ok(z) else 'verfehlt'}")


heute, n = messen('heute', None)
print(f'Haelfte {H}: n={n}')
bericht('heute', heute, heute, n)
bericht('(i) entfernen', heute, messen('i', None)[0], n)

if '--gitter' in sys.argv:
    beste = {}
    for arm in ('ii', 'iii'):
        zeilen = []
        for G, Tp, Bp, Mp in itertools.product([1, 2], [0.35, 0.40, 0.45, 0.50, None], [1, 2, None], [0.0, 0.03]):
            if Tp is None and Bp is None:
                continue
            neu = messen(arm, (G, Tp, Bp, Mp))[0]
            zeilen.append(((G, Tp, Bp, Mp), neu))
        strenge = lambda c: c[0] + (c[1] if c[1] is not None else 1) + 0.1 * (c[2] if c[2] is not None else 3) + c[3]
        zeilen.sort(key=lambda x: (not ok(ziele(heute, x[1])), -round(x[1]['pfad-pfad'], 1), -strenge(x[0])))
        for cfg, neu in zeilen[:8]:
            bericht(f'({arm}) G={cfg[0]} Tp={cfg[1]} Bp={cfg[2]} Mp={cfg[3]}', heute, neu, n)
else:
    w = [a for a in sys.argv if a.startswith('--wahl=')]
    if w:
        arm, G, Tp, Bp, Mp = w[0][7:].split(',')
        cfg = (int(G), None if Tp == 'x' else float(Tp), None if Bp == 'x' else int(Bp), float(Mp))
        bericht(f'({arm}) {cfg}', heute, messen(arm, cfg)[0], n)
