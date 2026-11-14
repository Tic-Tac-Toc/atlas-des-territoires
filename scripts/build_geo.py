#!/usr/bin/env python
"""Télécharge les contours des communes (Etalab, simplifiés à 100 m) et les découpe par département
dans data/geo/communes/<dep>.json. L'application n'a ainsi plus besoin d'une API tierce pour dessiner la carte.

Usage :  .venv/bin/python scripts/build_geo.py [--refresh]
"""
import json
import re
import sys
import time
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
DEST = ROOT / "data" / "geo" / "communes"
ARRONDISSEMENT = re.compile(r"^(751[0-2]\d|6938[1-9]|132[01]\d)$")
URLS = [f"https://etalab-datasets.geo.data.gouv.fr/contours-administratifs/{a}/geojson/communes-100m.geojson"
        for a in (2026, 2025, 2024)]


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    DEST.mkdir(parents=True, exist_ok=True)
    src = RAW / "communes-100m.geojson"
    if "--refresh" in sys.argv or not src.exists():
        for url in URLS:
            try:
                print(f"  ↓ {url.split('/')[-3]}/{src.name}")
                with requests.get(url, stream=True, timeout=180) as r:
                    r.raise_for_status()
                    tmp = src.with_suffix(".part")
                    with open(tmp, "wb") as f:
                        for bloc in r.iter_content(1 << 20):
                            f.write(bloc)
                    tmp.replace(src)
                break
            except Exception as e:
                print(f"    échec ({e})")
                time.sleep(2)
        else:
            raise SystemExit("Contours des communes indisponibles")
    par_dep = {}
    for f in json.load(open(src))["features"]:
        p = f["properties"]
        code = p["code"]
        if ARRONDISSEMENT.match(code):  # Paris, Lyon, Marseille : on garde la commune entière
            continue
        dep = p.get("departement") or (code[:3] if code.startswith("97") else code[:2])
        f["properties"] = {"code": code, "nom": p["nom"], "level": "com"}
        par_dep.setdefault(dep, []).append(f)
    for dep, feats in par_dep.items():
        (DEST / f"{dep}.json").write_text(json.dumps({"type": "FeatureCollection", "features": feats}, separators=(",", ":")))
    print(f"Contours prêts : {sum(len(v) for v in par_dep.values())} communes, {len(par_dep)} départements → {DEST}")


if __name__ == "__main__":
    main()
