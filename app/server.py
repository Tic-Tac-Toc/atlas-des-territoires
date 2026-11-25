"""Atlas des territoires — serveur local (Flask + DuckDB)."""
import csv
import os
import re
import hashlib
import json
import statistics
import time
from pathlib import Path

import duckdb
import requests
from flask import Flask, abort, jsonify, request, send_from_directory

from . import campagne, insee, plus
from .zones import ZONES_DEC, zone_col, zone_demandee, zone_filtre
from . import nuances as nu

ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "data" / "atlas.duckdb"
CACHE = ROOT / "data" / "cache"
CACHE.mkdir(parents=True, exist_ok=True)
STATIC = Path(__file__).resolve().parent / "static"
UA = {"User-Agent": "atlas-territoires (outil local)"}
GEO = "https://geo.api.gouv.fr"

app = Flask(__name__, static_folder=str(STATIC), static_url_path="/static")
app.json.ensure_ascii = False
_con = duckdb.connect(str(DB_PATH), read_only=True)
# Sur un petit serveur, borner DuckDB : ATLAS_MEMOIRE=600MB ATLAS_THREADS=2
if os.environ.get("ATLAS_MEMOIRE"):
    _con.execute(f"set memory_limit = '{os.environ['ATLAS_MEMOIRE']}'")
if os.environ.get("ATLAS_THREADS"):
    _con.execute(f"set threads = {int(os.environ['ATLAS_THREADS'])}")

# Les paramètres servent à composer des requêtes vers des API tierces : on n'accepte que des codes simples.
_CODE = re.compile(r"^[0-9A-Za-z_]{1,14}$")
_ELECTION = re.compile(r"^\d{4}_[a-z]{3,5}_t[12]$")


@app.before_request
def _valider():
    va = request.view_args or {}
    for nom in ("code", "dep"):
        v = va.get(nom, request.args.get(nom))
        if v is not None and not _CODE.match(v):
            abort(400, "code invalide")
    for nom in ("level",):
        v = va.get(nom, request.args.get(nom))
        if v is not None and v not in NIVEAUX:
            abort(400, "niveau invalide")
    e = request.args.get("election")
    if e is not None and e != "null" and not _ELECTION.match(e):
        abort(400, "scrutin invalide")


@app.after_request
def _entetes(r):
    r.headers.setdefault("X-Robots-Tag", "noindex")
    return r

TYPES = {"pres": "Présidentielle", "legi": "Législatives", "euro": "Européennes", "muni": "Municipales",
         "regi": "Régionales", "dpmt": "Départementales", "cant": "Cantonales"}
NIVEAUX = {"fr": "France", "reg": "Région", "dep": "Département", "circo": "Circonscription",
           "epci": "Intercommunalité", "com": "Commune", "bv": "Bureau de vote"}
ARR = "code similar to '(751[0-2][0-9]|6938[1-9]|132[01][0-9])'"  # arrondissements municipaux (exclus)

SANS_NUANCE = "#c9ced8"
NUANCE_LIB = {}
_f = ROOT / "data" / "raw" / "nuances.csv"
if _f.exists():
    for r in csv.DictReader(open(_f, encoding="utf-8"), delimiter=";"):
        NUANCE_LIB[r["libelle_nuance"].strip()] = r["signification"].strip()


def q(sql, params=()):
    cur = _con.cursor()
    cur.execute(sql, list(params))
    cols = [d[0] for d in cur.description]
    return [dict(zip(cols, row)) for row in cur.fetchall()]


def q1(sql, params=()):
    r = q(sql, params)
    return r[0] if r else None


def http_json(url, ttl=None, timeout=40, cache=True):
    """GET JSON avec cache disque (ttl en secondes ; None = cache permanent)."""
    f = CACHE / (hashlib.md5(url.encode()).hexdigest() + ".json")
    if cache and f.exists() and (ttl is None or time.time() - f.stat().st_mtime < ttl):
        return json.loads(f.read_text())
    last = None
    for i in range(3):
        try:
            r = requests.get(url, headers=UA, timeout=timeout)
            if r.status_code == 429:
                time.sleep(1.5 * (i + 1))
                continue
            r.raise_for_status()
            data = r.json()
            if cache:
                f.write_text(json.dumps(data))
            return data
        except Exception as e:
            last = e
            time.sleep(0.8 * (i + 1))
    if cache and f.exists():
        return json.loads(f.read_text())
    raise RuntimeError(f"Source indisponible : {url.split('?')[0]} ({last})")


@app.errorhandler(RuntimeError)
def _err(e):
    return jsonify({"erreur": str(e)}), 502


# --------------------------------------------------------------------------
# Territoires
# --------------------------------------------------------------------------
def filtre(level, code, fine=False):
    """Clause WHERE (et paramètres) pour restreindre gen_com/cand_com (ou gen/cand si fine) à un territoire."""
    if level == "fr":
        return "true", []
    if level == "reg":
        return "dep in (select code from departements where reg = ?)", [code]
    if level == "dep":
        return "dep = ?", [code]
    if level == "circo":
        return "circo = ?", [code]
    if level == "epci":
        return "com in (select code from communes where epci = ?)", [code]
    if level == "com":
        return "com = ?", [code]
    if level == "bv" and fine:
        return "bv = ?", [code]
    abort(400, "niveau inconnu")


_CIRCOS = {}


def circos_dep(dep):
    """Circonscriptions d'un département, d'après les législatives 2024 (com_circo n'en garde qu'une par commune,
    ce qui en ferait disparaître dans les grandes villes)."""
    if not _CIRCOS:
        for r in q("select distinct circo from gen_com where id_election = '2024_legi_t1' and circo is not null order by 1"):
            _CIRCOS.setdefault(r["circo"][:-2], []).append(r["circo"])
    return _CIRCOS.get(dep, [])


def nom_circo(code):
    dep, num = code[:-2], int(code[-2:])
    d = q1("select nom from departements where code = ?", [dep])
    return f"{num}{'re' if num == 1 else 'e'} circonscription — {d['nom'] if d else dep}"


def info(level, code):
    """Fiche d'identité d'un territoire + fil d'Ariane."""
    fr = {"level": "fr", "code": "fr", "nom": "France"}
    if level == "fr":
        s = q1(f"select sum(population) pop, sum(surface)/100 km2, count(*) n from communes where not {ARR}")
        return {**fr, "population": s["pop"], "surface": s["km2"], "nb_communes": s["n"], "parents": []}
    if level == "reg":
        r = q1("select * from regions where code = ?", [code]) or abort(404)
        s = q1("select sum(population) pop, sum(surface)/100 km2, count(*) n from communes where reg = ?", [code])
        return {"level": level, "code": code, "nom": r["nom"], "population": s["pop"], "surface": s["km2"],
                "nb_communes": s["n"], "parents": [fr]}
    if level == "dep":
        d = q1("select d.*, r.nom reg_nom from departements d left join regions r on r.code=d.reg where d.code = ?",
               [code]) or abort(404)
        s = q1("select sum(population) pop, sum(surface)/100 km2, count(*) n, count(distinct epci) e "
               "from communes where dep = ?", [code])
        nc = {"n": len(circos_dep(code))}
        return {"level": level, "code": code, "nom": d["nom"], "population": s["pop"], "surface": s["km2"],
                "nb_communes": s["n"], "nb_epci": s["e"], "nb_circos": nc["n"],
                "parents": [fr, {"level": "reg", "code": d["reg"], "nom": d["reg_nom"]}]}
    if level == "circo":
        dep = code[:-2]
        p = info("dep", dep)
        s = q1("select sum(c.population) pop, count(*) n from com_circo k join communes c on c.code=k.com "
               "where k.circo = ?", [code])
        return {"level": level, "code": code, "nom": nom_circo(code), "population_approx": s["pop"],
                "nb_communes": s["n"], "dep": dep,
                "parents": p["parents"] + [{"level": "dep", "code": dep, "nom": p["nom"]}]}
    if level == "epci":
        e = q1("select * from epcis where code = ?", [code]) or abort(404)
        s = q1("select sum(population) pop, sum(surface)/100 km2, count(*) n, mode(dep) dep from communes "
               "where epci = ?", [code])
        p = info("dep", s["dep"]) if s["dep"] else {"parents": [fr], "nom": ""}
        return {"level": level, "code": code, "nom": e["nom"], "population": s["pop"], "surface": s["km2"],
                "nb_communes": s["n"], "dep": s["dep"],
                "parents": p["parents"] + ([{"level": "dep", "code": s["dep"], "nom": p["nom"]}] if s["dep"] else [])}
    if level == "com":
        c = q1("select c.*, e.nom epci_nom from communes c left join epcis e on e.code=c.epci where c.code = ?",
               [code]) or abort(404)
        p = info("dep", c["dep"])
        circos = [r["circo"] for r in q("select distinct circo from gen where com = ? and id_election = "
                                        "'2024_legi_t1' and circo is not null order by 1", [code])]
        nbv = q1("select count(*) n from gen where com = ? and id_election = (select max(id_election) from gen "
                 "where com = ?)", [code, code])
        par = p["parents"] + [{"level": "dep", "code": c["dep"], "nom": p["nom"]}]
        if c["epci"]:
            par.append({"level": "epci", "code": c["epci"], "nom": c["epci_nom"]})
        return {"level": level, "code": code, "nom": c["nom"], "population": c["population"],
                "surface": (c["surface"] or 0) / 100, "centre": [c["lon"], c["lat"]], "codes_postaux": c["cp"],
                "dep": c["dep"], "epci": c["epci"], "epci_nom": c["epci_nom"], "nb_bv": nbv["n"],
                "circos": [{"code": x, "nom": nom_circo(x)} for x in circos], "parents": par}
    if level == "bv":
        com = code.split("_")[0]
        p = info("com", com)
        return {"level": level, "code": code, "nom": f"Bureau {code.split('_')[1].lstrip('0') or '0'} — {p['nom']}",
                "com": com, "parents": p["parents"] + [{"level": "com", "code": com, "nom": p["nom"]}]}
    abort(400)


@app.get("/api/territoire/<level>/<code>")
def api_territoire(level, code):
    return jsonify(info(level, code))


@app.get("/api/recherche")
def api_recherche():
    s = nu.sans_accent(request.args.get("q", "")).lower().strip()
    if len(s) < 2:
        return jsonify([])
    out = []
    like, pre = f"%{s}%", f"{s}%"
    norm = "lower(strip_accents(nom))"
    for r in q(f"select code, nom from regions where {norm} like ? limit 3", [like]):
        out.append({"level": "reg", "code": r["code"], "nom": r["nom"], "detail": "Région"})
    for r in q(f"select code, nom from departements where {norm} like ? or lower(code) = ? "
               f"order by ({norm} like ?) desc limit 5", [like, s, pre]):
        out.append({"level": "dep", "code": r["code"], "nom": r["nom"], "detail": f"Département {r['code']}"})
    for r in q(f"select code, nom, population from communes where not {ARR} and "
               f"(replace({norm}, '-', ' ') like replace(?, '-', ' ') or code = ? or cp like ?) "
               f"order by (replace({norm}, '-', ' ') = replace(?, '-', ' ')) desc, "
               f"(replace({norm}, '-', ' ') like replace(?, '-', ' ')) desc, population desc nulls last limit 12",
               [like, s.upper(), f"%{s}%" if s.isdigit() and len(s) == 5 else "§", s, pre]):
        out.append({"level": "com", "code": r["code"], "nom": r["nom"],
                    "detail": f"Commune · {r['code'][:3] if r['code'].startswith('97') else r['code'][:2]}"
                              f" · {r['population'] or 0:,} hab.".replace(",", " ")})
    for r in q(f"select code, nom from epcis where {norm} like ? order by population desc limit 5", [like]):
        out.append({"level": "epci", "code": r["code"], "nom": r["nom"], "detail": "Intercommunalité"})
    if request.args.get("circos"):  # zones de recherche : « ain », « ain 3 », « 01 », « circonscription rhône 12 »…
        mots = [m for m in re.split(r"[^a-z0-9]+", s) if m and not m.startswith("circ") and m not in ("e", "re", "er", "eme")]

        nums = [int(re.match(r"\d+", m).group()) for m in mots if re.match(r"\d+(e|re|er|eme)?$", m)]
        lettres = [m for m in mots if not re.match(r"\d+(e|re|er|eme)?$", m)]
        while lettres and lettres[0] in ("de", "du", "la", "le", "l", "d", "des"):  # « 3e circonscription de l'Ain »
            lettres.pop(0)
        texte = " ".join(lettres)
        deps = []
        if texte:
            deps = q(f"select code from departements where regexp_replace({norm}, '[^a-z0-9]+', ' ', 'g') like ? "
                     f"order by ({norm} like ?) desc limit 3",
                     [f"%{texte}%", f"{texte}%"])
            num = nums[0] if nums else None
        elif nums:  # « 01 » ou « 69 3 » : le premier nombre est le département
            deps = q("select code from departements where code = ?", [s.split()[0].upper().zfill(2)])
            num = nums[1] if len(nums) > 1 else None
        for d in deps:
            for c in circos_dep(d["code"]):
                if num is None or int(c[-2:]) == num:
                    out.append({"level": "circo", "code": c, "nom": nom_circo(c), "detail": "Circonscription"})
        out = [o for o in out if o["level"] != "com"]
    return jsonify(out[:40])


@app.get("/api/enfants/<level>/<code>")
def api_enfants(level, code):
    """Liste des sous-territoires (navigation)."""
    if level == "fr":
        return jsonify({"regions": q("select code, nom from regions order by nom"),
                        "departements": q("select code, nom from departements order by code")})
    if level == "reg":
        return jsonify({"departements": q("select code, nom from departements where reg = ? order by code", [code])})
    if level == "dep":
        return jsonify({
            "circos": [{"code": c, "nom": nom_circo(c)} for c in circos_dep(code)],
            "epcis": q("select e.code, e.nom, count(*) n from communes c join epcis e on e.code=c.epci "
                       "where c.dep = ? group by all order by sum(c.population) desc", [code]),
            "communes": q("select code, nom, population from communes where dep = ? "
                          "order by population desc nulls last limit 15", [code])})
    if level in ("epci", "circo"):
        w = "epci = ?" if level == "epci" else "code in (select com from com_circo where circo = ?)"
        return jsonify({"communes": q(f"select code, nom, population from communes where {w} "
                                      "order by population desc nulls last limit 400", [code])})
    return jsonify({})


# --------------------------------------------------------------------------
# Géométries
# --------------------------------------------------------------------------
def _static_geo(name):
    return json.loads((STATIC / "geo" / name).read_text())


GEO_LOCAL = ROOT / "data" / "geo" / "communes"


def _communes_dep(dep):
    """Contours des communes d'un département : fichier local (scripts/build_geo.py), sinon API géo."""
    f = GEO_LOCAL / f"{dep}.json"
    if f.exists():
        return json.loads(f.read_text())["features"]
    fc = http_json(f"{GEO}/departements/{dep}/communes?format=geojson&geometry=contour&fields=nom,code", timeout=90)
    for x in fc["features"]:
        x["properties"] = {"code": x["properties"]["code"], "nom": x["properties"]["nom"], "level": "com"}
    return fc["features"]


def _communes_codes(codes):
    """Contours d'un ensemble de communes (éventuellement à cheval sur plusieurs départements)."""
    codes = set(codes)
    deps = {r["dep"] for r in q("select distinct dep from communes where code in (select unnest(?))", [list(codes)])}
    return [f for d in sorted(deps) for f in _communes_dep(d) if f["properties"]["code"] in codes]


_ZONES_CACHE = {}


def _zones_geo(t, leger):
    f = ROOT / "data" / "geo" / "zones" / f"{t}{'_fr' if leger else ''}.json"
    if not f.exists():
        abort(503, "Contours des zones absents (lancer scripts/build_zones.py).")
    cle = (str(f), f.stat().st_mtime)
    if cle not in _ZONES_CACHE:
        _ZONES_CACHE.clear() if len(_ZONES_CACHE) > 5 else None
        _ZONES_CACHE[cle] = json.loads(f.read_text())["features"]
    return _ZONES_CACHE[cle]


@app.get("/api/geo/<level>/<code>")
def api_geo(level, code):
    """Contours des sous-territoires à cartographier (enfants) + contour du territoire."""
    if request.args.get("decoupage") == "circo" and level in ("fr", "reg", "dep"):
        feats = _static_geo("circonscriptions.geojson")["features"]
        if level != "fr":
            deps = {code} if level == "dep" else {r["code"] for r in q("select code from departements where reg = ?", [code])}
            feats = [f for f in feats if f["properties"]["dep"] in deps]
        noms = {r["code"]: r["nom"] for r in q("select code, nom from departements")}
        for f in feats:
            pr = f["properties"]
            n = int(pr["num"])
            f["properties"] = {"code": pr["code"], "level": "circo", "num": str(n),
                               "nom": f"{n}{'re' if n == 1 else 'e'} circonscription — {noms.get(pr['dep'], pr['dep'])}"}
        contour = []
        if level == "dep":
            contour = [f for f in _static_geo("departements.geojson")["features"] if f["properties"]["code"] == code]
        return jsonify({"type": "FeatureCollection", "features": feats, "enfant": "circo", "contour": contour})
    zt = zone_demandee(level)
    if zt:
        feats = _zones_geo(zt, level == "fr")
        if level != "fr":
            cle = "regs" if level == "reg" else "deps"
            feats = [f for f in feats if code in f["properties"][cle]]
        contour = []
        if level == "dep":
            contour = [f for f in _static_geo("departements.geojson")["features"] if f["properties"]["code"] == code]
        return jsonify({"type": "FeatureCollection", "features": feats, "enfant": {"epci": "epci", "region": "reg"}.get(zt, "zone"),
                        "zone": ZONES_DEC[zt], "contour": contour})
    if level in ("fr", "reg"):
        fc = _static_geo("departements.geojson")
        feats = fc["features"]
        if level == "reg":
            deps = {r["code"] for r in q("select code from departements where reg = ?", [code])}
            feats = [f for f in feats if f["properties"]["code"] in deps]
        for f in feats:
            f["properties"]["level"] = "dep"
        return jsonify({"type": "FeatureCollection", "features": feats, "enfant": "dep"})
    if level == "dep":
        contour = [f for f in _static_geo("departements.geojson")["features"] if f["properties"]["code"] == code]
        return jsonify({"type": "FeatureCollection", "features": _communes_dep(code), "enfant": "com", "contour": contour})
    if level == "epci":
        feats = _communes_codes(r["code"] for r in q("select code from communes where epci = ?", [code]))
        return jsonify({"type": "FeatureCollection", "features": feats, "enfant": "com"})
    if level == "circo":
        dep = code[:-2]
        coms = {r["com"] for r in q("select distinct com from gen_com where circo = ? and id_election in "
                                    "('2022_legi_t1','2024_legi_t1')", [code])}
        feats = [f for f in _communes_dep(dep) if f["properties"]["code"] in coms]
        contour = [f for f in _static_geo("circonscriptions.geojson")["features"] if f["properties"]["code"] == code]
        return jsonify({"type": "FeatureCollection", "features": feats, "enfant": "com", "contour": contour})
    if level in ("com", "bv"):
        com = code.split("_")[0]
        return jsonify({"type": "FeatureCollection", "features": [], "contour": _communes_codes([com]), "enfant": "bv"})
    abort(400)


@app.get("/api/geo/circos/<dep>")
def api_geo_circos(dep):
    feats = [f for f in _static_geo("circonscriptions.geojson")["features"] if f["properties"]["dep"] == dep]
    return jsonify({"type": "FeatureCollection", "features": feats})


# --------------------------------------------------------------------------
# Élections
# --------------------------------------------------------------------------
def lib_election(e):
    a, t, tour = e.split("_")
    return f"{TYPES.get(t, t)} {a}" + (f" — {'1er' if tour == 't1' else '2nd'} tour")


@app.get("/api/elections")
def api_elections():
    level, code = request.args.get("level", "fr"), request.args.get("code", "fr")
    w, p = filtre(level, code, fine=True)
    table = "gen" if level == "bv" else "gen_com"
    dispo = {r["id_election"] for r in q(f"select distinct id_election from {table} where {w}", p)}
    out = []
    for r in q("select * from elections order by annee desc, type, tour"):
        if r["id_election"] in dispo:
            out.append({"id": r["id_election"], "annee": r["annee"], "type": r["type"], "tour": r["tour"],
                        "nom": lib_election(r["id_election"])})
    return jsonify(out)


def mode_groupe(election, level, code):
    """'label' (candidats / listes) ou 'nuance' selon que le territoire partage ou non les mêmes candidats."""
    annee, typ, _ = election.split("_")
    annee = int(annee)
    if typ == "pres":
        return "label"
    if typ == "euro":
        return "nuance" if (2004 <= annee <= 2014 and level == "fr") else "label"
    if typ == "regi":
        return "nuance" if level == "fr" else "label"
    if typ == "muni":
        return "label" if level in ("com", "bv") else "nuance"
    if level == "bv":
        return "label"
    w, p = filtre(level, code)
    if typ == "legi":
        n = q1(f"select count(distinct circo) n from gen_com where id_election = ? and {w}", [election] + p)["n"]
        return "label" if n <= 1 else "nuance"
    n = q1(f"select count(distinct label) n from cand_com where id_election = ? and {w}", [election] + p)["n"]
    return "label" if n <= 12 else "nuance"


def lib_nuance(n):
    if not n:
        return "Sans nuance"
    for k in (n, n[3:] if n.startswith("BC-") else None, n[1:] if n.startswith("L") else None):
        if k and k in nu.LIBELLES:
            return nu.LIBELLES[k]
        if k and k in NUANCE_LIB:
            return NUANCE_LIB[k]
    return n


def resultats(election, level, code, par=None):
    fine = level == "bv"
    w, p = filtre(level, code, fine=fine)
    tg, tc = ("gen", "cand") if fine else ("gen_com", "cand_com")
    g = q1(f"select sum(inscrits) inscrits, sum(abstentions) abstentions, sum(votants) votants, sum(blancs) blancs, "
           f"sum(nuls) nuls, sum(exprimes) exprimes from {tg} where id_election = ? and {w}", [election] + p)
    if not g or not g["inscrits"]:
        return None
    mode = par if par in ("label", "nuance") else mode_groupe(election, level, code)
    if mode == "label":
        rows = q(f"select label, mode(nuance) nuance, sum(voix) voix from {tc} where id_election = ? and {w} "
                 "group by label order by voix desc", [election] + p)
        cands = [{"cle": r["label"], "nom": r["label"], "nuance": r["nuance"], "voix": r["voix"],
                  "couleur": nu.couleur(r["nuance"], r["label"])} for r in rows]
    else:
        rows = q(f"select coalesce(nuance, '') nuance, sum(voix) voix, count(distinct label) n from {tc} "
                 f"where id_election = ? and {w} group by 1 order by voix desc", [election] + p)
        cands = [{"cle": r["nuance"], "nom": lib_nuance(r["nuance"]), "nuance": r["nuance"], "voix": r["voix"],
                  "couleur": nu.couleur(r["nuance"]) if r["nuance"] else SANS_NUANCE} for r in rows]
    ex, ins = g["exprimes"] or 0, g["inscrits"] or 0
    total = sum(c["voix"] for c in cands)
    pluri = mode == "nuance" and total > ex * 1.02
    if pluri:  # scrutin plurinominal (petites communes) : chaque électeur donne plusieurs voix
        ex = total
    for c in cands:
        c["pct_exprimes"] = round(100 * c["voix"] / ex, 2) if ex else None
        c["pct_inscrits"] = round(100 * c["voix"] / ins, 2) if ins else None
    return {"election": election, "nom": lib_election(election), "mode": mode, "general": g, "candidats": cands,
            "plurinominal": pluri}


@app.get("/api/elections/resultats")
def api_resultats():
    a = request.args
    r = resultats(a["election"], a.get("level", "fr"), a.get("code", "fr"), a.get("par"))
    return jsonify(r or {"vide": True})


@app.get("/api/elections/carte")
def api_carte():
    """Valeur par sous-territoire pour la carte. metric = gagnant | abstention | score (avec cle)."""
    a = request.args
    election, level, code = a["election"], a.get("level", "fr"), a.get("code", "fr")
    metric, cle = a.get("metric", "gagnant"), a.get("cle")
    if level == "bv":
        level, code = "com", code.split("_")[0]
    fine = level == "com"
    col = "bv" if fine else ("dep" if level in ("fr", "reg") and a.get("unite") != "com" else "com")
    par_circo = a.get("decoupage") == "circo" and level in ("fr", "reg", "dep")
    if par_circo:
        col = "circo"
    tg, tc = ("gen", "cand") if fine else ("gen_com", "cand_com")
    w, p = filtre(level, code)
    zt = zone_demandee(level)
    if zt:  # résultats des communes regroupés par zone
        col = f"z.{zone_col(zt)}"
        tg, tc = (f"{x} t join plus.zonage z on z.zcom = t.com" for x in ("gen_com", "cand_com"))
        w, p = zone_filtre(zt, level, code)
    mode = mode_groupe(election, level, code)
    if par_circo and election.split("_")[1] == "legi" and metric != "score":
        mode = "label"  # aux législatives, chaque circonscription a ses propres candidats
    gcol = "label" if mode == "label" else "coalesce(nuance, '')"
    gen = {r["k"]: r for r in q(f"select {col} k, sum(inscrits) inscrits, sum(abstentions) abstentions, "
                                f"sum(exprimes) exprimes from {tg} where id_election = ? and {w} group by 1",
                                [election] + p)}
    out = {}
    if metric == "abstention":
        for k, g in gen.items():
            if g["inscrits"]:
                out[k] = {"v": round(100 * g["abstentions"] / g["inscrits"], 1)}
        return jsonify({"metric": metric, "unite": "% des inscrits", "valeurs": out, "titre": "Abstention"})
    if metric == "score" and cle is not None:
        rows = q(f"select {col} k, sum(voix) voix from {tc} where id_election = ? and {w} and {gcol} = ? group by 1",
                 [election] + p + [cle])
        for r in rows:
            g = gen.get(r["k"])
            if g and g["exprimes"]:
                out[r["k"]] = {"v": round(100 * r["voix"] / g["exprimes"], 1)}
        titre = cle if mode == "label" else lib_nuance(cle)
        coul = nu.couleur(None, cle) if mode == "label" else nu.couleur(cle or "DIV")
        if mode == "label":
            n = q1(f"select mode(nuance) n from {tc} where id_election = ? and {w} and label = ?", [election] + p + [cle])
            coul = nu.couleur(n["n"] if n else None, cle)
        return jsonify({"metric": metric, "unite": "% des exprimés", "valeurs": out, "titre": titre, "couleur": coul})
    # gagnant : groupe arrivé en tête dans chaque sous-territoire
    rows = q(f"""select k, g, n, voix from (
                   select {col} k, {gcol} g, mode(nuance) n, sum(voix) voix,
                          row_number() over (partition by {col} order by sum(voix) desc) rk
                   from {tc} where id_election = ? and {w} group by 1, 2) where rk = 1""", [election] + p)
    legende = {}
    for r in rows:
        g = gen.get(r["k"])
        if not g or not g["exprimes"]:
            continue
        nom = r["g"] if mode == "label" else lib_nuance(r["g"])
        coul = nu.couleur(r["n"], r["g"]) if mode == "label" else (nu.couleur(r["g"]) if r["g"] else SANS_NUANCE)
        if mode == "nuance" or r["n"]:
            # sous un même territoire, on légende par nuance pour rester lisible
            lk = lib_nuance(r["n"]) if mode == "label" and level not in ("com",) and False else nom
        else:
            lk = nom
        if par_circo and mode == "label" and r["n"]:
            lk = lib_nuance(r["n"])  # légende par nuance, bulle avec le nom du candidat
            nom = f"{nom} ({r['n']})"
        legende[lk] = {"couleur": coul, "n": legende.get(lk, {}).get("n", 0) + 1}
        out[r["k"]] = {"v": round(100 * r["voix"] / g["exprimes"], 1), "c": coul, "t": nom}
    leg = sorted(({"nom": k, **v} for k, v in legende.items()), key=lambda x: -x["n"])[:12]
    return jsonify({"metric": "gagnant", "unite": "% des exprimés", "valeurs": out, "titre": "En tête", "legende": leg})


@app.get("/api/elections/historique")
def api_historique():
    """Participation et poids des blocs politiques, scrutin par scrutin (1ers tours)."""
    a = request.args
    level, code = a.get("level", "fr"), a.get("code", "fr")
    fine = level == "bv"
    w, p = filtre(level, code, fine=fine)
    tg, tc = ("gen", "cand") if fine else ("gen_com", "cand_com")
    gen = q(f"select id_election, sum(inscrits) inscrits, sum(abstentions) abstentions, sum(exprimes) exprimes "
            f"from {tg} where {w} group by 1", p)
    voix = q(f"select id_election, nuance, label, sum(voix) voix from {tc} where {w} and id_election like '%_t1' "
             "group by all", p)
    blocs = {}
    for r in voix:
        b = nu.bloc(r["nuance"], r["label"])
        blocs.setdefault(r["id_election"], {}).setdefault(b, 0)
        blocs[r["id_election"]][b] += r["voix"]
    out = []
    for g in sorted(gen, key=lambda x: (x["id_election"][:4], x["id_election"][-1], x["id_election"])):
        e = g["id_election"]
        if not g["inscrits"]:
            continue
        item = {"id": e, "nom": lib_election(e), "annee": int(e[:4]), "type": e.split("_")[1], "tour": int(e[-1]),
                "abstention": round(100 * g["abstentions"] / g["inscrits"], 2), "inscrits": g["inscrits"]}
        if e in blocs and g["exprimes"]:
            den = max(g["exprimes"], sum(blocs[e].values()))  # cf. scrutin plurinominal
            item["blocs"] = {b: round(100 * v / den, 2) for b, v in blocs[e].items()}
        out.append(item)
    return jsonify({"scrutins": out, "couleurs": nu.BLOC_COULEURS})


@app.get("/api/elections/bureaux")
def api_bureaux():
    """Tableau détaillé par bureau de vote d'une commune."""
    a = request.args
    election, com = a["election"], a["code"]
    gen = q("select bv, inscrits, abstentions, exprimes from gen where id_election = ? and com = ? order by bv",
            [election, com])
    cand = q("select bv, label, mode(nuance) nuance, sum(voix) voix from cand where id_election = ? and com = ? "
             "group by 1, 2", [election, com])
    par_bv = {}
    for r in cand:
        par_bv.setdefault(r["bv"], []).append(r)
    out = []
    for g in gen:
        cs = sorted(par_bv.get(g["bv"], []), key=lambda x: -x["voix"])
        t = cs[0] if cs else None
        out.append({"bv": g["bv"], "inscrits": g["inscrits"],
                    "abstention": round(100 * g["abstentions"] / g["inscrits"], 1) if g["inscrits"] else None,
                    "tete": t["label"] if t else None,
                    "tete_pct": round(100 * t["voix"] / g["exprimes"], 1) if t and g["exprimes"] else None,
                    "couleur": nu.couleur(t["nuance"], t["label"]) if t else None})
    return jsonify(out)


# --------------------------------------------------------------------------
# Élus (RNE)
# --------------------------------------------------------------------------
E = ('"Nom de l\'élu" nom, "Prénom de l\'élu" prenom, "Code sexe" sexe, "Date de naissance" naissance, '
     '"Libellé de la catégorie socio-professionnelle" csp, "Date de début du mandat" debut')
FN = '"Libellé de la fonction" fonction'


def _deputes(where, params):
    rows = q(f'select {E}, "Code de la circonscription législative" circo from rne_deputes where {where} '
             "order by circo", params)
    for r in rows:
        r["circo_nom"] = nom_circo(r["circo"])
        # nuance : vainqueur des législatives 2024 dans la circonscription, si c'est bien la même personne
        for e in ("2024_legi_t2", "2024_legi_t1"):
            v = q1("select label, mode(nuance) nuance, sum(voix) voix from cand_com where id_election = ? and "
                   "circo = ? group by 1 order by voix desc limit 1", [e, r["circo"]])
            if v:
                if nu.sans_accent(v["label"]).upper().startswith(nu.sans_accent(r["nom"]).upper()):
                    r["nuance"], r["nuance_nom"], r["couleur"] = v["nuance"], lib_nuance(v["nuance"]), nu.couleur(v["nuance"])
                break
    return rows


_NUANCE_MAIRE = None


def _etiqueter_maires(rows, com=None):
    """Étiquette déduite : nuance de la liste arrivée en tête au tour décisif des municipales 2026 dans la commune.
    Le fichier des élus ne donne pas d'étiquette ; les listes sans nuance officielle (petites communes) restent sans."""
    global _NUANCE_MAIRE
    if _NUANCE_MAIRE is None:
        try:
            _NUANCE_MAIRE = {r["com"]: r["nuance"] for r in q("""
                with f as (select com, id_election, label, max(nuance) nuance, sum(voix) v from cand_com
                           where id_election in ('2026_muni_t1', '2026_muni_t2') group by 1, 2, 3),
                     d as (select com, max(id_election) e from f group by 1)
                select f.com, arg_max(f.nuance, f.v) nuance from f join d on d.com = f.com and d.e = f.id_election
                group by 1 having arg_max(f.nuance, f.v) is not null""")}
        except Exception:
            _NUANCE_MAIRE = {}
    for r in rows:
        n = _NUANCE_MAIRE.get(com or r.get("commune_code"))
        if n:
            r["nuance"], r["nuance_nom"], r["couleur"] = n, lib_nuance(n), nu.couleur(n)
            r["nuance_source"] = "liste arrivée en tête aux municipales 2026"
    return rows


def _president(table, col, code, motif):
    return q1(f'select {E}, {FN} from {table} where "{col}" = ? and "Libellé de la fonction" = ?', [code, motif])


@app.get("/api/elus/<level>/<code>")
def api_elus(level, code):
    out = {"groupes": []}

    def add(titre, rows, note=None):
        if rows:
            out["groupes"].append({"titre": titre, "elus": rows, "note": note})

    i = info(level, code) if level != "fr" else None
    dep = code if level == "dep" else (i or {}).get("dep")
    reg = code if level == "reg" else None
    if dep and not reg:
        d = q1("select reg from departements where code = ?", [dep])
        reg = d["reg"] if d else None

    if level == "com":
        add("Maire", _etiqueter_maires(q(f'select {E}, "Date de début de la fonction" debut_fonction from rne_maires '
                                         'where "Code de la commune" = ?', [code]), code))
        add("Député(s)", _deputes('"Code de la circonscription législative" in (select unnest(?))',
                                  [[c["code"] for c in i["circos"]]]))
    if level == "circo":
        add("Député", _deputes('"Code de la circonscription législative" = ?', [code]))
    if level == "dep":
        add("Députés", _deputes('"Code du département" = ?', [code]))
    if dep:
        add("Sénateurs", q(f'select {E} from rne_senateurs where "Code du département" = ? order by nom', [dep]))
        p = _president("rne_cd", "Code du département", dep, "Président du conseil départemental")
        add("Président du conseil départemental", [p] if p else [])
    if reg:
        p = _president("rne_cr", "Code de la région", reg, "Président du conseil régional")
        add("Président du conseil régional", [p] if p else [])
    if level == "com":
        cantons = [r["canton"] for r in q("select distinct dep || lpad(code_canton, 2, '0') canton from gen "
                                          "where com = ? and id_election = '2021_dpmt_t1' and code_canton is not null",
                                          [code])]
        add("Conseillers départementaux", q(
            f'select {E}, {FN}, "Libellé du canton" canton from rne_cd where "Code du canton" in (select unnest(?)) '
            "order by canton, nom", [cantons]))
        if i.get("epci"):
            add(f"Président de l'intercommunalité — {i['epci_nom']}", q(
                f'select {E}, {FN}, "Libellé de la commune de rattachement" commune from rne_epci_elus '
                'where "N° SIREN" = ? and "Libellé de la fonction" ilike \'Président%\'', [i["epci"]]))
        add("Conseil municipal", q(
            f'select {E}, {FN} from rne_cm where "Code de la commune" = ? '
            "order by (fonction is null), try_cast(regexp_extract(fonction, '^(\\d+)', 1) as int) nulls first, nom",
            [code]))
        add("Conseillers communautaires de la commune", q(
            f'select {E}, {FN} from rne_epci_elus where "Code de la commune de rattachement" = ? '
            "order by (fonction is null), nom", [code]))
    if level == "dep":
        add("Conseillers départementaux", q(
            f'select {E}, {FN}, "Libellé du canton" canton from rne_cd where "Code du département" = ? '
            "order by (fonction is null), canton, nom", [code]))
        add("Maires des 20 communes les plus peuplées", _etiqueter_maires(q(
            f'select {E}, m."Libellé de la commune" commune, c.code commune_code, c.population from rne_maires m '
            'join communes c on c.code = m."Code de la commune" where c.dep = ? '
            "order by c.population desc nulls last limit 20", [code])))
    if level == "reg":
        add("Conseillers régionaux", q(
            f'select {E}, {FN}, "Libellé de la section départementale" section from rne_cr '
            'where "Code de la région" = ? order by (fonction is null), section, nom', [code]))
        add("Présidents de conseils départementaux", q(
            f'select {E}, "Libellé du département" departement from rne_cd where "Libellé de la fonction" = '
            "'Président du conseil départemental' and \"Code du département\" in "
            "(select code from departements where reg = ?) order by departement", [code]))
    if level == "epci":
        add("Exécutif communautaire", q(
            f'select {E}, {FN}, "Libellé de la commune de rattachement" commune from rne_epci_elus '
            'where "N° SIREN" = ? and "Libellé de la fonction" is not null '
            "order by (fonction not ilike 'Président%'), "
            "try_cast(regexp_extract(fonction, '^(\\d+)', 1) as int) nulls last, nom", [code]))
        add("Maires des communes membres", _etiqueter_maires(q(
            f'select {E}, m."Libellé de la commune" commune, c.code commune_code, c.population from rne_maires m '
            'join communes c on c.code = m."Code de la commune" where c.epci = ? '
            "order by c.population desc nulls last", [code])))
    if level == "circo":
        add("Maires des principales communes", _etiqueter_maires(q(
            f'select {E}, m."Libellé de la commune" commune, c.code commune_code, c.population from rne_maires m '
            'join communes c on c.code = m."Code de la commune" join com_circo k on k.com = c.code '
            "where k.circo = ? order by c.population desc nulls last limit 20", [code])))
    if level == "fr":
        add("Présidents de conseils régionaux", q(
            f'select {E}, "Libellé de la région" region from rne_cr where "Libellé de la fonction" = '
            "'Président du conseil régional' order by region"))
        add("Députés européens", q(f"select {E} from rne_rpe order by nom"))
    out["source"] = "Répertoire national des élus (ministère de l'Intérieur, data.gouv.fr)"
    return jsonify(out)


# --------------------------------------------------------------------------
# Programmes ANCT (fichier 2024 repris de l'ancien tableau de bord)
# --------------------------------------------------------------------------
PROGRAMMES = {"id_acv": "Action cœur de ville", "id_pvd": "Petites villes de demain", "id_va": "Villages d'avenir",
              "id_fs": "France services", "id_ti": "Territoires d'industrie", "id_crte": "CRTE",
              "id_cite": "Cités éducatives", "id_cde": "Conseillers numériques", "id_fabp": "Fabriques prospectives",
              "id_ami": "Avenir montagnes ingénierie", "id_amm": "Avenir montagnes mobilités",
              "id_habinclus": "Habitat inclusif"}


def _communes_du_territoire(level, code, champ="code"):
    return {"fr": ("true", []), "reg": (f"{champ} in (select code from communes where reg = ?)", [code]),
            "dep": (f"{champ} in (select code from communes where dep = ?)", [code]),
            "epci": (f"{champ} in (select code from communes where epci = ?)", [code]),
            "circo": (f"{champ} in (select com from com_circo where circo = ?)", [code]),
            "com": (f"{champ} = ?", [code])}.get(level) or abort(400)


@app.get("/api/reperes/<level>/<code>")
def api_reperes(level, code):
    """Villes principales du territoire, pour se repérer sur la carte."""
    if level == "bv":
        level, code = "com", code.split("_")[0]
    n = {"fr": 40, "reg": 22, "dep": 14, "epci": 10, "circo": 10, "com": 1}[level]
    w, p = _communes_du_territoire(level, code)
    rows = q(f"select code, nom, population, lon, lat from communes where {w} and not {ARR} and lon is not null "
             f"order by population desc nulls last limit {n}", p)
    return jsonify([{**r, "rang": i} for i, r in enumerate(rows)])


POINTS = {"id_acv": ("Action cœur de ville", "#d9480f"), "id_pvd": ("Petites villes de demain", "#2b8a3e"),
          "id_va": ("Villages d'avenir", "#7048e8"), "id_fs": ("France services", "#1971c2"),
          "id_cite": ("Cités éducatives", "#c2255c"), "id_ami": ("Avenir montagnes ingénierie", "#5c7cfa"),
          "id_amm": ("Avenir montagnes mobilités", "#0c8599"), "id_habinclus": ("Habitat inclusif", "#e67700"),
          "id_ti": ("Territoires d'industrie", "#b45309")}
ZONES = {"id_ti"}  # programmes couvrant des territoires entiers : affichés en aplat, pas en pictogrammes


def _anct():
    if not globals().get("PLUS_OK"):
        return "anct"
    return ("(select a.* replace (coalesce(p.id_pvd, '0') as id_pvd, coalesce(k.id_crte, '0') as id_crte) from anct a "
            "left join (select com, any_value(id_pvd) id_pvd from plus.pvd group by 1) p on p.com = a.insee_com "
            "left join (select com, any_value(id_crte) id_crte from plus.crte group by 1) k on k.com = a.insee_com)")


@app.get("/api/programmes")
def api_programmes():
    try:
        cols = {r["column_name"] for r in q("select column_name from information_schema.columns where table_name='anct'")}
    except Exception:
        cols = set()
    return jsonify([{"cle": k, "nom": v[0], "couleur": v[1], "type": "zone" if k in ZONES else "point"}
                    for k, v in POINTS.items() if k in cols])


@app.get("/api/programmes/points/<level>/<code>")
def api_programmes_points(level, code):
    prog = request.args.get("prog")
    if prog not in POINTS:
        abort(400)
    if level == "bv":
        level, code = "com", code.split("_")[0]
    w, p = _communes_du_territoire(level, code, "insee_com")
    # Coordonnées : celles du référentiel des communes, pour que le pictogramme tombe exactement sur le point de la ville
    rows = q(f"select a.insee_com code, coalesce(c.nom, a.lib_com) nom, "
             f"coalesce(c.lon, try_cast(a.longitude as double)) lon, coalesce(c.lat, try_cast(a.latitude as double)) lat "
             f"from {_anct()} a left join communes c on c.code = a.insee_com "
             f"where {w.replace('insee_com', 'a.insee_com')} and a.{prog} is not null and a.{prog} not in ('0', '') "
             f"limit 20000", p)
    return jsonify({"programme": POINTS[prog][0], "couleur": POINTS[prog][1], "type": "zone" if prog in ZONES else "point",
                    "points": [r for r in rows if r["lon"] is not None and r["lat"] is not None]})


@app.get("/api/anct/<level>/<code>")
def api_anct(level, code):
    try:
        cols = {r["column_name"] for r in q("select column_name from information_schema.columns where table_name='anct'")}
    except Exception:
        cols = set()
    if not cols or level in ("bv",):
        return jsonify({"programmes": []})
    w = {"fr": ("true", []), "reg": ("insee_com in (select code from communes where reg = ?)", [code]),
         "dep": ("code_dept = ?", [code]), "epci": ("insee_com in (select code from communes where epci = ?)", [code]),
         "circo": ("insee_com in (select com from com_circo where circo = ?)", [code]),
         "com": ("insee_com = ?", [code])}[level]
    out = []
    for col, nom in PROGRAMMES.items():
        if col not in cols:
            continue
        r = q1(f"select count(*) n from {_anct()} where {w[0]} and {col} is not null and {col} not in ('0', '')", w[1])
        if r["n"]:
            item = {"cle": col, "nom": nom, "n": r["n"]}
            if level not in ("fr", "reg"):
                item["communes"] = q(f"select insee_com code, lib_com nom from {_anct()} where {w[0]} and {col} is not null "
                                     f"and {col} not in ('0', '') order by lib_com limit 300", w[1])
            out.append(item)
    return jsonify({"programmes": out, "millesime": "2024"})


# --------------------------------------------------------------------------
# Entreprises (API Recherche d'entreprises), finances (OFGL), foncier (DVF Cerema)
# --------------------------------------------------------------------------
@app.get("/api/entreprises/<level>/<code>")
def api_entreprises(level, code):
    a = request.args
    param = {"com": "code_commune", "dep": "departement", "reg": "region", "epci": "epci"}.get(level)
    if not param:
        return jsonify({"indisponible": "La recherche d'entreprises est proposée à l'échelle de la commune, "
                                        "de l'intercommunalité, du département ou de la région."})
    args = {param: code, "etat_administratif": "A", "per_page": "25", "page": a.get("page", "1"),
            "minimal": "true", "include": "siege,dirigeants,complements"}
    if a.get("q"):
        args["q"] = a["q"][:80]
    if a.get("section"):
        args["section_activite_principale"] = a["section"]
    if a.get("effectif"):
        args["tranche_effectif_salarie"] = a["effectif"]
    if a.get("nature") == "collectivite":
        args["est_collectivite_territoriale"] = "true"
    if a.get("nature") == "association":
        args["est_association"] = "true"
    if a.get("nature") == "ess":
        args["est_ess"] = "true"
    url = "https://recherche-entreprises.api.gouv.fr/search?" + requests.compat.urlencode(args)
    try:
        args["page"] = str(max(1, min(400, int(args["page"]))))
    except ValueError:
        args["page"] = "1"
    url = "https://recherche-entreprises.api.gouv.fr/search?" + requests.compat.urlencode(args)
    d = http_json(url, ttl=86400, cache=not a.get("q") and args["page"] == "1" and not a.get("section") and not a.get("effectif") and not a.get("nature"))
    res = []
    for r in d.get("results", []):
        s = r.get("siege") or {}
        res.append({"siren": r.get("siren"), "nom": r.get("nom_complet"), "naf": r.get("activite_principale"),
                    "section": r.get("section_activite_principale"), "categorie": r.get("categorie_entreprise"),
                    "effectif": r.get("tranche_effectif_salarie"), "creation": r.get("date_creation"),
                    "nb_etab": r.get("nombre_etablissements_ouverts"), "commune": s.get("libelle_commune"),
                    "adresse": s.get("adresse"), "lat": s.get("latitude"), "lon": s.get("longitude"),
                    "dirigeants": [" ".join(x for x in [(di.get("prenoms") or "").split(" ")[0], di.get("nom"),
                                                         di.get("denomination")] if x)
                                   for di in (r.get("dirigeants") or [])[:3]]})
    return jsonify({"total": d.get("total_results"), "page": d.get("page"), "pages": d.get("total_pages"),
                    "resultats": res})


AGREGATS = ["Recettes de fonctionnement", "Dépenses de fonctionnement", "Epargne brute", "Epargne nette",
            "Dépenses d'investissement", "Encours de dette", "Capacité de désendettement"]
OFGL = {"com": ("ofgl-base-communes-consolidee", "insee"), "dep": ("ofgl-base-departements-consolidee", "dep_code"),
        "reg": ("ofgl-base-regions-consolidee", "reg_code"), "epci": ("ofgl-base-gfp-consolidee", "epci_code")}


@app.get("/api/finances/<level>/<code>")
def api_finances(level, code):
    if level not in OFGL:
        return jsonify({"indisponible": "Les comptes sont disponibles pour les communes, intercommunalités, "
                                        "départements et régions."})
    ds, champ = OFGL[level]
    liste = ",".join(f'"{x}"' for x in AGREGATS)
    where = f'{champ}="{code}" and agregat in ({liste})'
    url = (f"https://data.ofgl.fr/api/explore/v2.1/catalog/datasets/{ds}/records?"
           + requests.compat.urlencode({"where": where, "select": "exer,agregat,montant,euros_par_habitant,ptot",
                                        "order_by": "exer", "limit": "100"}))
    rows, offset = [], 0
    while True:
        d = http_json(url + f"&offset={offset}", ttl=7 * 86400)
        rows += d.get("results", [])
        offset += 100
        if offset >= min(d.get("total_count", 0), 500):
            break
    series = {}
    for r in rows:
        an = str(r["exer"])[:4]
        s = series.setdefault(r["agregat"], {})
        cur = s.setdefault(an, {"montant": 0, "hab": 0})
        cur["montant"] += r.get("montant") or 0
        cur["hab"] += r.get("euros_par_habitant") or 0
    annees = sorted({a for s in series.values() for a in s})
    return jsonify({"annees": annees, "series": series,
                    "source": "Observatoire des finances et de la gestion publique locales (data.ofgl.fr)"})


@app.get("/api/dvf/<code>")
def api_dvf(code):
    """Dernières ventes immobilières de la commune (DVF, API Cerema)."""
    an = time.localtime().tm_year - 3
    resultats, total = [], 0
    for annee in range(an, an + 4):  # une requête par année : l'API ne garantit pas l'ordre chronologique
        try:
            d = http_json(f"https://apidf-preprod.cerema.fr/dvf_opendata/mutations/?code_insee={code}&page_size=500"
                          f"&anneemut_min={annee}&anneemut_max={annee}", ttl=7 * 86400, timeout=60)
        except RuntimeError:
            if not resultats and annee == an + 3:
                raise
            continue
        resultats += d.get("results", [])
        total += d.get("count", 0)
    resultats.sort(key=lambda m: m.get("datemut") or "", reverse=True)
    d = {"results": resultats, "count": total}
    ventes, par_type = [], {}
    for m in d.get("results", []):
        try:
            prix, sb = float(m["valeurfonc"] or 0), float(m["sbati"] or 0)
        except (TypeError, ValueError):
            continue
        if m.get("libnatmut") != "Vente" or prix <= 0:
            continue
        typ = (m.get("libtypbien") or "").capitalize()
        v = {"date": m["datemut"], "prix": prix, "type": typ, "surface": sb, "terrain": float(m.get("sterr") or 0),
             "parcelles": m.get("l_idpar") or []}
        ventes.append(v)
        if sb > 9 and m.get("codtypbien") in ("111", "121"):  # une maison / un appartement
            par_type.setdefault((typ, m["anneemut"]), []).append(prix / sb)
    med = [{"type": t, "annee": a, "prix_m2": round(statistics.median(v)), "n": len(v)}
           for (t, a), v in sorted(par_type.items()) if len(v) >= 3]
    return jsonify({"total": d.get("count"), "ventes": ventes[:150], "medianes": med, "depuis": an,
                    "echantillon": len(ventes),
                    "source": "Demandes de valeurs foncières (DGFiP), API DVF+ du Cerema"})


def _filtre_communes_insee(level, code):
    if level == "dep":
        return "code in (select code from communes where dep = ?)", [code]
    if level == "epci":
        return "code in (select code from communes where epci = ?)", [code]
    if level == "circo":
        return "code in (select com from com_circo where circo = ?)", [code]
    abort(400)


insee.register(app, q, q1, _filtre_communes_insee)
PLUS_OK = plus.register(app, _con, q, q1, _communes_du_territoire, ARR, ROOT / "data" / "plus.duckdb")


# --------------------------------------------------------------------------
# Recherche par critères : territoires d'une zone qui remplissent plusieurs conditions
# --------------------------------------------------------------------------
UNITES = {"fr": ["com", "epci", "dep"], "reg": ["com", "epci", "dep"], "dep": ["com", "epci"], "epci": ["com"], "circo": ["com"]}
_UNITE_FMT = {"pct": "%", "pct2": "% par an", "eur": "€", "nb": "", "dec": ""}


def _criteres_disponibles():
    out = [{"cle": "terr:population", "nom": "Population", "unite": "habitants", "groupe": "Territoire"},
           {"cle": "terr:densite", "nom": "Densité", "unite": "hab./km²", "groupe": "Territoire"}]
    out.append({"cle": "insee:evol_pop", "nom": "Évolution annuelle de la population", "unite": "% par an",
                "groupe": "Population et société (INSEE)"})
    out += [{"cle": f"insee:{k}", "nom": v[0], "unite": {"eur": "€", "nb": "pour 100 actifs"}.get(v[1], "%"),
             "groupe": "Population et société (INSEE)"} for k, v in insee.INDICATEURS.items()]
    if PLUS_OK:
        out += [{"cle": f"plus:{k}", "nom": v[0], "unite": re.sub(r",? ?\{\w+\}", "", v[2]).replace(" en ", " ").strip(),
                 "groupe": "Finances des communes" if k in plus.FINANCES else "Services, sécurité, économie"}
                for k, v in plus.CARTES.items()]
    out += [{"cle": "elec:abstention", "nom": "Abstention", "unite": "% des inscrits", "groupe": "Élections (scrutin choisi)"},
            {"cle": "elec:score", "nom": "Score d'un candidat ou d'une nuance", "unite": "% des exprimés",
             "groupe": "Élections (scrutin choisi)"}]
    out += [{"cle": f"prog:{k}", "nom": v[0], "unite": "", "groupe": "Programmes de l'ANCT (communes)", "booleen": True}
            for k, v in POINTS.items()]
    return out


@app.get("/api/selection/criteres")
def api_selection_criteres():
    return jsonify({"criteres": _criteres_disponibles(), "unites": UNITES})


def _valeurs_critere(c, level, code, unite, election):
    """{code d'unité: valeur} pour un critère, en réutilisant les calculs des cartes."""
    famille, _, cle = c["cle"].partition(":")
    par = {"level": level, "code": code}
    if unite == "epci":
        par["decoupage"] = "epci"
    elif unite == "com":
        par["unite"] = "com"
    if famille == "terr":
        w, p = _communes_du_territoire(level, code)
        g = {"com": "code", "dep": "dep", "epci": "epci"}[unite]
        if unite == "epci":  # intercommunalités entières dès qu'une commune est dans la zone
            w, p = f"epci in (select epci from communes where {w})", p
        expr = "sum(population)" if cle == "population" else "100 * sum(population) / nullif(sum(surface), 0)"  # surface en hectares
        return {r["k"]: r["v"] for r in q(f"select {g} k, {expr} v from communes where {w} and not {ARR} group by 1", p)
                if r["k"] and r["v"] is not None}, "nb"
    if famille == "prog":
        if cle not in POINTS or unite != "com":
            abort(400, "critère de programme réservé aux communes")
        w, p = _communes_du_territoire(level, code, "insee_com")
        return {r["k"]: 1 for r in q(f"select insee_com k from {_anct()} x where {w} and {cle} is not null "
                                     f"and {cle} not in ('0', '')", p)}, "bool"
    with app.test_client() as cl:
        if famille == "elec":
            if not election:
                abort(400, "scrutin manquant")
            par.update({"election": election, "metric": cle})
            if cle == "score":
                par["cle"] = c.get("score", "")
            d = cl.get("/api/elections/carte", query_string=par).get_json() or {}
            return {k: v["v"] for k, v in (d.get("valeurs") or {}).items()}, "pct"
        if famille in ("insee", "plus"):
            par["cle"] = cle
            d = cl.get(f"/api/{famille}/carte", query_string=par).get_json() or {}
            return {k: v["v"] for k, v in (d.get("valeurs") or {}).items()}, d.get("format", "pct")
    abort(400, "critère inconnu")


@app.post("/api/selection")
def api_selection():
    b = request.get_json(silent=True) or {}
    level, code, unite = b.get("level", "fr"), str(b.get("code", "fr")), b.get("unite", "com")
    election = b.get("election")
    crits = [c for c in (b.get("criteres") or []) if isinstance(c, dict) and c.get("cle")][:8]
    if level not in UNITES or unite not in UNITES[level] or not _CODE.match(code) or (election and not _ELECTION.match(election)):
        abort(400, "paramètres invalides")
    connus = {c["cle"]: c for c in _criteres_disponibles()}
    if not crits or any(c["cle"] not in connus for c in crits):
        abort(400, "critère inconnu")
    # Unités de la zone : nom, population, point de repère pour la carte
    w, p = _communes_du_territoire(level, code)
    if unite == "com":
        unites = q(f"select code, nom, population, lon, lat from communes where {w} and not {ARR}", p)
    else:
        col, table = ("epci", "epcis") if unite == "epci" else ("dep", "departements")
        # sous-requête sur la table non aliasée : intercommunalités entières, départements de la zone
        portee = f"c.{col} in (select {col} from communes where {w})"
        unites = q(f"""select c.{col} code, any_value(t.nom) nom, sum(c.population) population,
                              sum(c.lon * c.population) / nullif(sum(c.population) filter (where c.lon is not null), 0) lon,
                              sum(c.lat * c.population) / nullif(sum(c.population) filter (where c.lat is not null), 0) lat
                       from communes c join {table} t on t.code = c.{col} where {portee} and not {ARR.replace('code', 'c.code')}
                       group by 1""", p)
    colonnes, vals = [], []
    for c in crits:
        v, fmt = _valeurs_critere(c, level, code, unite, election)
        vals.append(v)
        nom = connus[c["cle"]]["nom"]
        if c["cle"] == "elec:score":
            nom = f"Score : {c.get('score_nom') or c.get('score') or ''}"[:60]
        colonnes.append({"nom": nom, "unite": connus[c["cle"]]["unite"], "format": fmt, "op": c.get("op", ">="),
                         "seuil": bool(str(c.get("valeur") or "").strip() or str(c.get("valeur2") or "").strip())})

    def garde(x, c):
        if x is None:
            return False
        if connus[c["cle"]].get("booleen"):
            return True
        def nombre(v):
            try:
                return float(v)
            except (TypeError, ValueError):
                return None
        s, s2 = nombre(c.get("valeur")), nombre(c.get("valeur2"))
        if c.get("op") == "entre":
            return (s is None or x >= s) and (s2 is None or x <= s2)
        if s is None:
            return True  # critère sans seuil : sert de colonne d'information
        return x >= s if c.get("op", ">=") == ">=" else x <= s

    def filtrant(c):
        return connus[c["cle"]].get("booleen") or any(str(c.get(k) or "").strip() for k in ("valeur", "valeur2"))
    au_moins_un = b.get("mode") == "ou"
    actifs = [i for i, c in enumerate(crits) if filtrant(c)]
    lignes = []
    for u in unites:
        vs = [v.get(u["code"]) for v in vals]
        if au_moins_un and actifs:  # au moins un des critères porteurs d'un seuil
            retenu = any(garde(vs[i], crits[i]) for i in actifs)
        else:
            retenu = all(garde(x, c) for x, c in zip(vs, crits))
        if retenu:
            lignes.append({"code": u["code"], "level": unite, "nom": u["nom"], "population": u["population"],
                           "lon": u["lon"], "lat": u["lat"], "v": vs})
    lignes.sort(key=lambda r: -(r["population"] or 0))
    return jsonify({"total": len(lignes), "examines": len(unites), "unite": unite, "colonnes": colonnes, "lignes": lignes[:5000]})


@app.post("/api/selection/geo")
def api_selection_geo():
    """Contours des territoires trouvés par une recherche, pour les colorier sur la carte."""
    b = request.get_json(silent=True) or {}
    unite = b.get("unite")
    codes = [str(c) for c in (b.get("codes") or []) if _CODE.match(str(c))][:3000]
    if unite == "com":
        feats = _communes_codes(codes)
    elif unite == "dep":
        voulu = set(codes)
        feats = [f for f in _static_geo("departements.geojson")["features"] if f["properties"]["code"] in voulu]
    elif unite == "epci":
        voulu = set(codes)
        feats = [f for f in _zones_geo("epci", len(codes) > 400) if f["properties"]["code"] in voulu]
    else:
        abort(400)
    return jsonify({"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": f["geometry"], "properties": {"code": f["properties"]["code"]}} for f in feats]})


@app.get("/api/meta")
def api_meta():
    m = q1("select strftime(construit_le, '%Y-%m-%d') d from meta")
    return jsonify({"base": m["d"], "niveaux": NIVEAUX, "familles": nu.FAMILLES})


campagne.register(app, q, q1, filtre, lib_election, lambda: PLUS_OK)


@app.get("/campagne")
def page_campagne():
    return send_from_directory(STATIC, "campagne.html")


@app.get("/campagne/feuille")
def page_campagne_feuille():
    return send_from_directory(STATIC, "campagne-feuille.html")


@app.get("/favicon.ico")
def favicon():
    return send_from_directory(STATIC, "favicon.png", mimetype="image/png")


@app.get("/fiche")
def fiche():
    return send_from_directory(STATIC, "fiche.html")


@app.get("/")
def index():
    return send_from_directory(STATIC, "index.html")
