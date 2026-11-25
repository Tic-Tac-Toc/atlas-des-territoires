#!/usr/bin/env python3
"""Construit les contours des découpages supra-communaux en fusionnant les communes.

Entrées : data/geo/communes/<dep>.json (scripts/build_geo.py) et la table « zonage » de data/plus.duckdb.
Sorties : data/geo/zones/<type>.json (détail, pour un département ou une région) et <type>_fr.json (allégé, France entière)
pour les cantons, arrondissements, intercommunalités, bassins de vie, zones d'emploi et aires d'attraction des villes.
À relancer une fois par an, quand la géographie communale change.   Dépendance : shapely (poste de travail seulement).
"""
import json
from collections import defaultdict
from pathlib import Path

import duckdb
from shapely.geometry import mapping, shape
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "geo" / "communes"
OUT = ROOT / "data" / "geo" / "zones"
TYPES = ["canton", "arr", "epci", "bassin", "ze", "aav", "region"]
COLONNES = {"region": "zreg"}
HORS = {"aav": {"000"}, "epci": {"ZZZZZZZZZ"}, "bassin": {"ZZZZZ"}, "canton": {"ZZZZ"}, "arr": {"ZZZZ"}, "ze": {"ZZZZ"}, "region": set()}


def arrondi(o, n):
    return [arrondi(x, n) for x in o] if isinstance(o[0], (list, tuple)) else [round(o[0], n), round(o[1], n)]


def main():
    c = duckdb.connect(str(ROOT / "data" / "plus.duckdb"), read_only=True)
    cols = [d[0] for d in c.execute("select * from zonage limit 0").description]
    zon = {r[0]: dict(zip(cols, r)) for r in c.execute("select * from zonage").fetchall()}
    noms = {(t, k): n for t, k, n in c.execute("select type, code, nom from zones").fetchall()}
    principale = duckdb.connect(str(ROOT / "data" / "atlas.duckdb"), read_only=True)
    noms.update({("region", k): n for k, n in principale.execute("select code, nom from regions").fetchall()})
    geoms = {}
    for f in sorted(SRC.glob("*.json")):
        for x in json.loads(f.read_text())["features"]:
            g = shape(x["geometry"])
            geoms[x["properties"]["code"]] = g if g.is_valid else g.buffer(0)
    print(f"{len(geoms)} communes chargées")
    OUT.mkdir(parents=True, exist_ok=True)
    for t in TYPES:
        groupes, deps, regs = defaultdict(list), defaultdict(set), defaultdict(set)
        for com, g in geoms.items():
            z = zon.get(com)
            k = z and z[COLONNES.get(t, t)]
            if not k or k in HORS[t]:
                continue
            groupes[k].append(g)
            deps[k].add(z["zdep"])
            regs[k].add(z["zreg"])
        for suffixe, tol, dec in (("", 0.0004, 4), ("_fr", 0.004, 3)):
            feats = []
            for code, gs in sorted(groupes.items()):
                g = unary_union(gs).buffer(0).simplify(tol, preserve_topology=True)
                if g.is_empty:
                    continue
                m = mapping(g)
                feats.append({"type": "Feature", "geometry": {"type": m["type"], "coordinates": arrondi(m["coordinates"], dec)},
                              "properties": {"code": code, "nom": noms.get((t, code), code), "deps": sorted(deps[code]),
                                             "regs": sorted(regs[code]), "level": {"epci": "epci", "region": "reg"}.get(t, "zone")}})
            dest = OUT / f"{t}{suffixe}.json"
            dest.write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":"), ensure_ascii=False))
            print(f"  {dest.name:<16} {len(feats):>5} zones  {dest.stat().st_size / 1e6:5.1f} Mo")


if __name__ == "__main__":
    main()
