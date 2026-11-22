"""Mode campagne : analyses par bureau de vote pour préparer une campagne électorale.

Tout repose sur des résultats publics agrégés par bureau (jamais sur des électeurs nommés) :
priorités de terrain, objectif de voix, électeurs intermittents, typologie des bureaux, reports de voix estimés,
simulateur de second tour, lieux de passage et rues de chaque bureau.
"""
import re
import statistics

from flask import abort, jsonify, request

from . import nuances as nu

CAMPS = ["Gauche", "Centre", "Droite", "Extrême droite"]
# Premiers tours servant à mesurer la force d'un camp (scrutins nationaux récents) et la typologie (depuis 2017)
RECENTS = ["2022_pres_t1", "2022_legi_t1", "2024_euro_t1", "2024_legi_t1"]
HISTORIQUE = ["2017_pres_t1", "2017_legi_t1", "2019_euro_t1"] + RECENTS
CIBLES = {"muni": "Municipales", "legi": "Législatives", "pres": "Présidentielle", "euro": "Européennes",
          "dpmt": "Départementales", "regi": "Régionales"}
NIVEAUX = ("com", "circo", "epci", "dep")
MAX_BUREAUX = 2600


def register(app, q, q1, filtre, lib_election, plus_ok):
    _bloc = {}

    def bloc(nuance, label):
        k = (nuance, label)
        if k not in _bloc:
            _bloc[k] = nu.bloc(nuance, label)
        return _bloc[k]

    def zone():
        a = request.args
        level, code = a.get("level"), a.get("code", "")
        if level not in NIVEAUX:
            abort(400, "Le mode campagne s'utilise sur une commune, une circonscription, une intercommunalité ou un département.")
        if level == "circo":  # bureaux de la circonscription d'après les législatives 2024 (la table des voix n'a pas cette colonne)
            return level, code, ("dep = ? and bv in (select bv from gen where id_election = '2024_legi_t1' and circo = ?)",
                                 [code[:-2], code])
        return level, code, filtre(level, code, fine=True)

    def scrutins_dispo(w, p):
        return [r["id_election"] for r in q(f"select distinct id_election from gen where {w} order by 1 desc", p)]

    @app.get("/api/campagne/contexte")
    def api_campagne_contexte():
        level, code, (w, p) = zone()
        dispo = scrutins_dispo(w, p)
        d1 = next((e for e in dispo if e.endswith("_t1")), dispo[0] if dispo else None)
        n = q1(f"select count(distinct bv) n from gen where {w} and id_election = ?", p + [d1])["n"] if dispo else 0
        deux_tours = sorted({e[:-3] for e in dispo if e.endswith("_t2") and e[:-3] + "_t1" in dispo and e >= "2017"}, reverse=True)
        return jsonify({"camps": CAMPS, "couleurs": nu.BLOC_COULEURS, "bureaux": n, "trop": n > MAX_BUREAUX,
                        "cibles": [{"cle": k, "nom": v} for k, v in CIBLES.items() if any(e.split("_")[1] == k for e in dispo)],
                        "scrutins": [{"id": e, "nom": lib_election(e)} for e in dispo if e >= "2017"],
                        "deux_tours": [{"id": e, "nom": lib_election(e + "_t1").split(" — ")[0]} for e in deux_tours]})

    def voix_par_bloc(w, p, elections):
        """{(bv, scrutin): {bloc: voix}}"""
        marques = ", ".join("?" for _ in elections)
        out = {}
        for r in q(f"select bv, id_election e, nuance, label, sum(voix) v from cand where {w} and id_election in ({marques}) "
                   f"group by all", p + elections):
            d = out.setdefault((r["bv"], r["e"]), {})
            b = bloc(r["nuance"], r["label"])
            d[b] = d.get(b, 0) + (r["v"] or 0)
        return out

    @app.get("/api/campagne/bureaux")
    def api_campagne_bureaux():
        level, code, (w, p) = zone()
        camp = request.args.get("camp", "Gauche")
        cible = request.args.get("cible", "legi")
        if camp not in CAMPS or cible not in CIBLES:
            abort(400)
        dispo = scrutins_dispo(w, p)
        if not dispo:
            return jsonify({"bureaux": []})
        dernier = next((e for e in dispo if e.endswith('_t1')), dispo[0])  # un second tour ne couvre pas tous les bureaux
        ref_cible = next((e for e in dispo if e.split("_")[1] == cible and e.endswith("_t1")), None)
        ref_pres = next((e for e in dispo if e.split("_")[1] == "pres" and e.endswith("_t1")), None)
        histo = [e for e in HISTORIQUE if e in dispo]
        utiles = sorted(set(histo + [x for x in (ref_cible, ref_pres, dernier) if x]))
        marques = ", ".join("?" for _ in utiles)
        gen = {}
        for r in q(f"select bv, id_election e, com, libelle_commune nom, code_bv num, inscrits, abstentions, blancs, nuls, exprimes "
                   f"from gen where {w} and id_election in ({marques})", p + utiles):
            gen[(r["bv"], r["e"])] = r
        courants = sorted({bv for (bv, e) in gen if e == dernier})
        if len(courants) > MAX_BUREAUX:
            abort(400, f"Territoire trop vaste pour une analyse par bureau ({len(courants)} bureaux) : choisissez une "
                       f"circonscription, une intercommunalité ou une commune.")
        voix = voix_par_bloc(w, p, histo + ([ref_cible] if ref_cible and ref_cible not in histo else []))

        def part(bv, e):
            g, v = gen.get((bv, e)), voix.get((bv, e))
            if not g or not v or not g["exprimes"]:
                return None
            den = max(g["exprimes"], sum(v.values()))
            tri = sorted(v.items(), key=lambda x: -x[1])
            autres = [x for b, x in tri if b != camp]
            return {"c": 100 * v.get(camp, 0) / den, "tete": tri[0][0], "marge": 100 * (v.get(camp, 0) - (autres[0] if autres else 0)) / den}

        profils = {}
        if plus_ok():
            try:  # profil social d'après les IRIS (scripts/build_iris.py) ; absent si la table n'a pas été construite
                for r in q("select * from plus.bv_profil where bv in (select unnest(?))", [courants]):
                    profils[r["bv"]] = {k: (round(v, 1) if isinstance(v, float) else v) for k, v in r.items() if k != "bv"}
            except Exception:
                pass
        bureaux, tot = [], {"inscrits": 0, "abst": 0, "voix_camp": 0, "exprimes": 0, "blancs_nuls": 0}
        for bv in courants:
            g0 = gen[(bv, dernier)]
            serie, parts = {}, []
            for e in histo:
                g, pt = gen.get((bv, e)), part(bv, e)
                if g and g["inscrits"]:
                    serie[e] = {"a": round(100 * g["abstentions"] / g["inscrits"], 1), "c": round(pt["c"], 1) if pt else None,
                                "t": pt["tete"] if pt else None}
                if pt:
                    parts.append(pt)
            rec_v = sum((voix.get((bv, e)) or {}).get(camp, 0) for e in RECENTS if (bv, e) in gen)
            rec_e = sum(max(gen[(bv, e)]["exprimes"] or 0, sum((voix.get((bv, e)) or {}).values())) for e in RECENTS if (bv, e) in gen)
            force = 100 * rec_v / rec_e if rec_e else None
            gc, gp = gen.get((bv, ref_cible)) if ref_cible else None, gen.get((bv, ref_pres)) if ref_pres else None
            abst = 100 * gc["abstentions"] / gc["inscrits"] if gc and gc["inscrits"] else None
            diff = None
            if gc and gp and gc["inscrits"] and gp["inscrits"] and ref_cible != ref_pres:
                diff = (100 - 100 * gp["abstentions"] / gp["inscrits"]) - (100 - abst)
            # Typologie d'après les scrutins nationaux depuis 2017
            typ = None
            if len(parts) >= 3:
                tete = sum(1 for x in parts if x["tete"] == camp) / len(parts)
                marge = statistics.mean(x["marge"] for x in parts)
                ecart = statistics.pstdev(x["c"] for x in parts)
                if tete >= 0.8 and marge >= 5:
                    typ = "Bastion"
                elif tete == 0 and marge <= -12:
                    typ = "Terre de mission"
                elif len({x["tete"] for x in parts}) >= 3 or ecart >= 7:
                    typ = "Volatil"
                elif abs(marge) < 6 or 0 < tete < 0.8:
                    typ = "Disputé"
                else:
                    typ = "Défavorable" if marge < 0 else "Disputé"
            pc = part(bv, ref_cible) if ref_cible else None
            vc = (voix.get((bv, ref_cible)) or {}).get(camp, 0) if ref_cible else 0
            bureaux.append({"bv": bv, "com": g0["com"], "commune": g0["nom"], "num": (g0["num"] or bv.split("_")[-1]).lstrip("0") or "0",
                            "inscrits": g0["inscrits"], "force": round(force, 1) if force is not None else None,
                            "abst": round(abst, 1) if abst is not None else None, "diff": round(diff, 1) if diff is not None else None,
                            "type": typ, "serie": serie, "profil": profils.get(bv), "voix_ref": vc, "pct_ref": round(pc["c"], 1) if pc else None,
                            "tendance": round(parts[-1]["c"] - parts[0]["c"], 1) if len(parts) >= 2 else None})
            if gc:
                tot["inscrits"] += gc["inscrits"] or 0
                tot["abst"] += gc["abstentions"] or 0
                tot["exprimes"] += gc["exprimes"] or 0
                tot["blancs_nuls"] += (gc["blancs"] or 0) + (gc["nuls"] or 0)
                tot["voix_camp"] += vc
        inscrits_actuels = sum(b["inscrits"] or 0 for b in bureaux)
        return jsonify({"camp": camp, "bureaux": bureaux, "dernier": {"id": dernier, "nom": lib_election(dernier)},
                        "ref_cible": ref_cible and {"id": ref_cible, "nom": lib_election(ref_cible)},
                        "ref_pres": ref_pres and {"id": ref_pres, "nom": lib_election(ref_pres)},
                        "historique": [{"id": e, "nom": lib_election(e).replace(" — 1er tour", "")} for e in histo],
                        "totaux": {**tot, "inscrits_actuels": inscrits_actuels}})

    # --------------------------------------------------------- reports de voix
    def groupes(v, g):
        """Vecteur d'un bureau : voix par camp, divers, blancs et nuls, abstention."""
        return [v.get(c, 0) for c in CAMPS] + [v.get("Divers", 0), (g["blancs"] or 0) + (g["nuls"] or 0), g["abstentions"] or 0]

    NOMS = CAMPS + ["Divers", "Blancs et nuls", "Abstention"]

    def estimer(X, Y):
        """Matrice de report M (lignes = origine au 1er tour, colonnes = destination au 2nd) telle que X·M ≈ Y,
        chaque ligne sommant à 1 : moindres carrés sous contrainte, par gradient projeté sur le simplexe."""
        import numpy as np
        X, Y = np.asarray(X, float), np.asarray(Y, float)
        n = X.sum(axis=1, keepdims=True)
        n[n == 0] = 1
        Xn, Yn = X / n, Y / n  # en parts des inscrits : chaque bureau pèse autant
        k, m = X.shape[1], Y.shape[1]
        M = np.full((k, m), 1.0 / m)
        for i in range(min(k, m)):  # départ : chacun reste chez soi
            M[i] = 0.1 / (m - 1)
            M[i, i] = 0.9
        pas = 1.0 / (np.linalg.norm(Xn.T @ Xn, 2) + 1e-9)

        def simplexe(v):
            u = np.sort(v)[::-1]
            css = np.cumsum(u)
            rho = np.nonzero(u * np.arange(1, len(v) + 1) > (css - 1))[0][-1]
            return np.maximum(v - (css[rho] - 1) / (rho + 1.0), 0)
        for _ in range(4000):
            M = M - pas * (Xn.T @ (Xn @ M - Yn))
            M = np.apply_along_axis(simplexe, 1, M)
        res = Yn - Xn @ M
        r2 = 1 - float((res ** 2).sum() / (((Yn - Yn.mean(axis=0)) ** 2).sum() + 1e-12))
        return M.tolist(), r2

    @app.get("/api/campagne/tours")
    def api_campagne_tours():
        """Voix par camp et par bureau au 1er tour (et au 2nd s'il existe), avec la matrice de report estimée."""
        level, code, (w, p) = zone()
        base = request.args.get("scrutin", "")
        if not re.fullmatch(r"\d{4}_[a-z]{4}", base):
            abort(400)
        e1, e2 = base + "_t1", base + "_t2"
        dispo = scrutins_dispo(w, p)
        if e1 not in dispo:
            abort(404, "Scrutin indisponible sur ce territoire.")
        es = [e1] + ([e2] if e2 in dispo else [])
        gen = {(r["bv"], r["e"]): r for r in q(
            f"select bv, id_election e, inscrits, abstentions, blancs, nuls, exprimes from gen where {w} and id_election in "
            f"({', '.join('?' for _ in es)})", p + es)}
        voix = voix_par_bloc(w, p, es)
        bvs = sorted({bv for (bv, e) in gen if e == e1})
        if len(bvs) > MAX_BUREAUX:
            abort(400, "Territoire trop vaste pour une analyse par bureau.")
        lignes, X, Y = [], [], []
        for bv in bvs:
            x = groupes(voix.get((bv, e1), {}), gen[(bv, e1)])
            y = groupes(voix.get((bv, e2), {}), gen[(bv, e2)]) if (bv, e2) in gen else None
            lignes.append({"bv": bv, "x": x, "y": y})
            if y and sum(x) and sum(y):
                X.append(x)
                Y.append(y)
        out = {"groupes": NOMS, "bureaux": lignes, "t1": lib_election(e1), "t2": lib_election(e2) if e2 in dispo else None,
               "totaux1": [sum(l["x"][i] for l in lignes) for i in range(len(NOMS))],
               "totaux2": [sum(l["y"][i] for l in lignes if l["y"]) for i in range(len(NOMS))] if e2 in dispo else None}
        if len(X) >= 20:
            try:
                M, r2 = estimer(X, Y)
                out["matrice"], out["r2"], out["n"] = [[round(100 * v, 1) for v in ligne] for ligne in M], round(r2, 3), len(X)
            except Exception as e:  # numpy absent ou calcul impossible : le simulateur reste utilisable avec des hypothèses manuelles
                out["erreur_matrice"] = str(e)
        elif e2 in dispo:
            out["erreur_matrice"] = f"Trop peu de bureaux communs aux deux tours ({len(X)}) pour une estimation fiable ; il en faut au moins 20."
        return jsonify(out)

    # ----------------------------------------------------------------- terrain
    @app.get("/api/campagne/terrain")
    def api_campagne_terrain():
        """Lieux de passage du territoire (gares, établissements scolaires, France services, lieux culturels)."""
        level, code, _ = zone()
        if not plus_ok():
            return jsonify({"lieux": []})
        wc = {"com": ("com = ?", [code]), "dep": ("com in (select code from communes where dep = ?)", [code]),
              "epci": ("com in (select code from communes where epci = ?)", [code]),
              "circo": ("com in (select distinct com from gen where id_election = '2024_legi_t1' and circo = ?)", [code])}[level]
        w, p = wc
        lieux = []
        for r in q(f"select nom, segment, voyageurs, lon, lat from plus.gares where {w} and lat is not null order by voyageurs desc nulls last limit 15", p):
            lieux.append({"type": "Gare", "nom": r["nom"], "detail": f"{int(r['voyageurs']):,} voyageurs par an".replace(",", " ") if r["voyageurs"] else (r["segment"] or ""),
                          "poids": r["voyageurs"] or 0, "lon": r["lon"], "lat": r["lat"]})
        for r in q(f"select nom, type, statut, lon, lat from plus.etabs where {w} and type in ('Collège', 'Lycée') and lat is not null limit 60", p):
            lieux.append({"type": r["type"], "nom": r["nom"], "detail": f"{r['type']} {(r['statut'] or '').lower()} — sorties de cours",
                          "poids": 0, "lon": r["lon"], "lat": r["lat"]})
        for r in q(f"select nom, adresse, lon, lat from plus.fs where {w} limit 30", p):
            lieux.append({"type": "France services", "nom": r["nom"], "detail": r["adresse"] or "", "poids": 0, "lon": r["lon"], "lat": r["lat"]})
        for r in q(f"select nom, type, lon, lat from plus.culture where {w} and type in ('Bibliothèque', 'Cinéma', 'Théâtre', 'Scène', 'Musée') "
                   f"and lat is not null limit 60", p):
            lieux.append({"type": r["type"], "nom": r["nom"], "detail": r["type"], "poids": 0, "lon": r["lon"], "lat": r["lat"]})
        commerces = []
        try:
            cw = w.replace("com in", "code in").replace("com =", "code =")
            commerces = q(f"select t.nom, sum(b.n) n from plus.bpe b join plus.bpe_types t on t.type = b.type where b.niveau = 'COM' and {cw} "
                          f"and b.type in ('B104', 'B105', 'B201', 'B207', 'A504', 'A206', 'D307') group by 1 order by 2 desc", p)
        except Exception:
            pass
        return jsonify({"lieux": lieux, "commerces": commerces})

    @app.get("/api/campagne/voies")
    def api_campagne_voies():
        """Rues rattachées à un bureau de vote (répertoire électoral unique, INSEE 2022)."""
        bv = request.args.get("bv", "")
        if not plus_ok():
            return jsonify({"voies": [], "indisponible": True})
        try:
            rows = q("select voie, n from plus.bv_voies where bv = ? order by n desc limit 200", [bv])
            c = q1("select lon, lat, n, lieu, adresse from plus.bv_centres where bv = ?", [bv])
        except Exception:
            return jsonify({"voies": [], "indisponible": True})
        return jsonify({"voies": rows, "centre": c})
