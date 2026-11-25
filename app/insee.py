"""Indicateurs INSEE (recensement, Filosofi, état civil) issus du « dossier complet »."""
from flask import jsonify, request

from .zones import zone_col, zone_demandee, zone_filtre

NIVEAU = {"com": "COM", "dep": "DEP", "reg": "REG", "epci": "EPCI"}

# (clé, titre, tableau, [(mesure, libellé)], précision). Une mesure « A-B » est une différence.
REPARTITIONS = [
    ("ages", "Structure par âge", "POP_T1", [
        ("POP_AGE_Y_LT15", "Moins de 15 ans"), ("POP_AGE_Y15T24", "15 à 24 ans"), ("POP_AGE_Y25T39", "25 à 39 ans"),
        ("POP_AGE_Y40T54", "40 à 54 ans"), ("POP_AGE_Y55T64", "55 à 64 ans"), ("POP_AGE_Y65T79", "65 à 79 ans"),
        ("POP_AGE_Y_GE80", "80 ans et plus")], "en % de la population"),
    ("activite", "Situation des 15-64 ans", "EMP_T1", [
        ("POP_EMPSTA_ENQ_1_AGE_Y15T64", "En emploi"), ("POP_EMPSTA_ENQ_2_AGE_Y15T64", "Au chômage"),
        ("POP_EMPSTA_ENQ_33_AGE_Y15T64", "Élèves et étudiants"), ("POP_EMPSTA_ENQ_31_AGE_Y15T64", "Retraités"),
        ("POP_EMPSTA_ENQ_35T36_AGE_Y15T64", "Autres inactifs")], "en % des 15-64 ans"),
    ("csp", "Catégories socioprofessionnelles des actifs", "EMP_T3", [
        ("POP_EMPSTA_ENQ_1T2_PCS_1", "Agriculteurs"), ("POP_EMPSTA_ENQ_1T2_PCS_2", "Artisans, commerçants, chefs d'entreprise"),
        ("POP_EMPSTA_ENQ_1T2_PCS_3", "Cadres et professions intellectuelles sup."),
        ("POP_EMPSTA_ENQ_1T2_PCS_4", "Professions intermédiaires"), ("POP_EMPSTA_ENQ_1T2_PCS_5", "Employés"),
        ("POP_EMPSTA_ENQ_1T2_PCS_6", "Ouvriers")], "en % des actifs de 15 à 64 ans"),
    ("diplomes", "Diplôme le plus élevé", "FOR_T3", [
        ("POP_EDUC_001T100_RP", "Aucun diplôme ou certificat d'études"), ("POP_EDUC_200_RP", "Brevet des collèges"),
        ("POP_EDUC_300_RP", "CAP, BEP"), ("POP_EDUC_350T351_RP", "Baccalauréat"), ("POP_EDUC_500_RP", "Bac + 2"),
        ("POP_EDUC_600_RP", "Bac + 3 ou + 4"), ("POP_EDUC_700_RP", "Bac + 5 et plus")],
     "en % des 15 ans et plus non scolarisés"),
    ("emplois", "Emplois situés sur le territoire", "EMP_T8", [
        ("NBEMP_EMP_ACTIVITY_AZ", "Agriculture"), ("NBEMP_EMP_ACTIVITY_BE", "Industrie"),
        ("NBEMP_EMP_ACTIVITY_FZ", "Construction"), ("NBEMP_EMP_ACTIVITY_GU", "Commerce, transports, services"),
        ("NBEMP_EMP_ACTIVITY_OQ", "Administration, enseignement, santé, social")], "en % des emplois au lieu de travail"),
    ("menages", "Composition des ménages", "FAM_T1", [
        ("DWELLINGS_OCS_DW_MAIN_TPH_11", "Personnes seules"), ("DWELLINGS_OCS_DW_MAIN_TPH_MF221", "Couples sans enfant"),
        ("DWELLINGS_OCS_DW_MAIN_TPH_MF222", "Couples avec enfants"),
        ("DWELLINGS_OCS_DW_MAIN_TPH_MF21", "Familles monoparentales"),
        ("DWELLINGS_OCS_DW_MAIN_TPH_12", "Autres ménages")], "en % des ménages"),
    ("logements", "Parc de logements", "LOG_T2", [
        ("DWELLINGS_OCS_DW_MAIN", "Résidences principales"), ("DWELLINGS_OCS_DW_SEC_DW_OCC", "Résidences secondaires"),
        ("DWELLINGS_OCS_DW_VAC", "Logements vacants")], "en % des logements"),
    ("type_logement", "Type de logement", "LOG_T3", [
        ("DWELLINGS_TDW_1", "Maisons"), ("DWELLINGS_TDW_2", "Appartements")], "en % des logements"),
    ("statut", "Statut d'occupation", "LOG_T10", [
        ("DWELLINGS_OCS_DW_MAIN_TSH_100", "Propriétaires"),
        ("DWELLINGS_OCS_DW_MAIN_TSH_200-DWELLINGS_OCS_DW_MAIN_TSH_221", "Locataires du parc privé"),
        ("DWELLINGS_OCS_DW_MAIN_TSH_221", "Locataires HLM"), ("DWELLINGS_OCS_DW_MAIN_TSH_300", "Logés gratuitement")],
     "en % des résidences principales"),
    ("mobilite", "Trajet domicile-travail", "ACT_G2", [
        ("POP_TRANS_5", "Voiture, camion, fourgonnette"), ("POP_TRANS_6", "Transports en commun"),
        ("POP_TRANS_2", "Marche à pied"), ("POP_TRANS_3", "Vélo"), ("POP_TRANS_4", "Deux-roues motorisé"),
        ("POP_TRANS_1", "Pas de déplacement")], "en % des actifs occupés"),
]

# Indicateurs synthétiques : clé -> (libellé, format, numérateur [(tab, mesure)], dénominateur ou None, couleur)
A65 = [("POP_T1", "POP_AGE_Y65T79"), ("POP_T1", "POP_AGE_Y_GE80")]
INDICATEURS = {
    "revenu": ("Niveau de vie médian", "eur", [("REV_T1", "MED_SL")], None, "#1d7a5f"),
    "pauvrete": ("Taux de pauvreté", "pct1", [("REV_T1", "PR_MD60")], None, "#a4262c"),
    "chomage": ("Taux de chômage (recensement)", "pct", [("EMP_T1", "POP_EMPSTA_ENQ_2_AGE_Y15T64")],
                [("EMP_T1", "POP_EMPSTA_ENQ_1T2_AGE_Y15T64")], "#b45309"),
    "emploi": ("Taux d'emploi des 15-64 ans", "pct", [("EMP_T1", "POP_EMPSTA_ENQ_1_AGE_Y15T64")],
               [("EMP_T1", "POP_AGE_Y15T64")], "#2b4acb"),
    "seniors": ("65 ans et plus", "pct", A65, [("POP_T1", "POP")], "#5b3fa0"),
    "jeunes": ("Moins de 25 ans", "pct", [("POP_T1", "POP_AGE_Y_LT15"), ("POP_T1", "POP_AGE_Y15T24")],
               [("POP_T1", "POP")], "#0e7490"),
    "cadres": ("Cadres parmi les actifs", "pct", [("EMP_T3", "POP_EMPSTA_ENQ_1T2_PCS_3")],
               [("EMP_T3", "POP_EMPSTA_ENQ_1T2")], "#2b4acb"),
    "ouvriers": ("Ouvriers et employés parmi les actifs", "pct",
                 [("EMP_T3", "POP_EMPSTA_ENQ_1T2_PCS_5"), ("EMP_T3", "POP_EMPSTA_ENQ_1T2_PCS_6")],
                 [("EMP_T3", "POP_EMPSTA_ENQ_1T2")], "#9a3412"),
    "diplomes_sup": ("Diplômés du supérieur", "pct",
                     [("FOR_T3", "POP_EDUC_500_RP"), ("FOR_T3", "POP_EDUC_600_RP"), ("FOR_T3", "POP_EDUC_700_RP")],
                     [("FOR_T3", "POP")], "#2b4acb"),
    "proprietaires": ("Ménages propriétaires", "pct", [("LOG_T10", "DWELLINGS_OCS_DW_MAIN_TSH_100")],
                      [("LOG_T2", "DWELLINGS_OCS_DW_MAIN")], "#1d7a5f"),
    "hlm": ("Ménages locataires HLM", "pct", [("LOG_T10", "DWELLINGS_OCS_DW_MAIN_TSH_221")],
            [("LOG_T2", "DWELLINGS_OCS_DW_MAIN")], "#b45309"),
    "vacance": ("Logements vacants", "pct", [("LOG_T2", "DWELLINGS_OCS_DW_VAC")], [("LOG_T2", "DWELLINGS")], "#6b7280"),
    "secondaires": ("Résidences secondaires", "pct", [("LOG_T2", "DWELLINGS_OCS_DW_SEC_DW_OCC")],
                    [("LOG_T2", "DWELLINGS")], "#0e7490"),
    "seuls": ("Ménages d'une personne", "pct", [("FAM_T1", "DWELLINGS_OCS_DW_MAIN_TPH_11")],
              [("FAM_T1", "DWELLINGS_OCS_DW_MAIN")], "#5b3fa0"),
    "voiture": ("Trajets domicile-travail en voiture", "pct", [("ACT_G2", "POP_TRANS_5")],
                [("ACT_G2", f"POP_TRANS_{i}") for i in range(1, 7)], "#6b7280"),
    "concentration": ("Emplois pour 100 actifs occupés résidents", "nb", [("EMP_T8", "NBEMP")],
                      [("EMP_T3", "POP_EMPSTA_ENQ_1")], "#2b4acb"),
}
CLES_FICHE = ["revenu", "pauvrete", "chomage", "emploi", "seniors", "jeunes", "cadres", "diplomes_sup",
              "proprietaires", "hlm", "vacance", "concentration"]
NON_ADDITIFS = {"REV_T1"}  # médianes et taux : pas d'agrégation par somme


def register(app, q, q1, filtre_communes):
    try:
        ANNEE = {r["tab"]: r["a"] for r in q("select tab, max(annee) a from insee where niveau = 'DEP' group by 1")}
    except Exception:
        ANNEE = {}

    def donnees(level, code):
        """{(tab, mesure): {annee: valeur}} pour un territoire."""
        if not ANNEE:
            return {}
        if level == "fr":
            rows = q("select tab, mesure, annee, valeur, code from insee where niveau = 'FRANCE' and code in ('F', 'FM') "
                     "order by code desc")  # F écrase FM quand les deux existent
        elif level in NIVEAU:
            rows = q("select tab, mesure, annee, valeur from insee where niveau = ? and code = ?", [NIVEAU[level], code])
        elif level == "circo":  # pas de niveau INSEE : somme des communes (rattachement majoritaire)
            rows = q("select tab, mesure, annee, sum(valeur) valeur from insee where niveau = 'COM' and code in "
                     "(select com from com_circo where circo = ?) group by all", [code])
            rows = [r for r in rows if r["tab"] not in NON_ADDITIFS]
        else:
            return {}
        d = {}
        for r in rows:
            d.setdefault((r["tab"], r["mesure"]), {})[r["annee"]] = r["valeur"]
        return d

    def val(d, tab, mesure, annee=None):
        if "-" in mesure and mesure not in ("",):
            a, b = mesure.split("-")
            va, vb = val(d, tab, a, annee), val(d, tab, b, annee)
            return None if va is None or vb is None else va - vb
        s = d.get((tab, mesure))
        if not s:
            return None
        return s.get(annee or max(s))

    def indicateur(d, cle):
        lib, fmt, num, den, _ = INDICATEURS[cle]
        ns = [val(d, t, m, ANNEE.get(t)) for t, m in num]
        if any(v is None for v in ns):
            return None
        n = sum(ns)
        if den is None:
            return n
        ds = [val(d, t, m, ANNEE.get(t)) for t, m in den]
        if any(v is None for v in ds) or not sum(ds):
            return None
        return (100 if fmt != "nb" else 100) * n / sum(ds)

    @app.get("/api/insee/<level>/<code>")
    def api_insee(level, code):
        d = donnees(level, code)
        if not d:
            return jsonify({"vide": True})
        fr = donnees("fr", "fr") if level != "fr" else None
        cles = []
        for k in CLES_FICHE:
            v = indicateur(d, k)
            if v is None:
                continue
            lib, fmt, num, _, _ = INDICATEURS[k]
            cles.append({"cle": k, "nom": lib, "format": fmt, "valeur": v, "france": indicateur(fr, k) if fr else None,
                         "annee": ANNEE.get(num[0][0])})
        blocs = []
        for cle, titre, tab, items, precision in REPARTITIONS:
            an = ANNEE.get(tab)
            vals = [val(d, tab, m, an) for m, _ in items]
            if any(v is None for v in vals) or not sum(vals):
                continue
            tot = sum(vals)
            ref = [val(fr, tab, m, an) for m, _ in items] if fr else None
            rtot = sum(ref) if ref and all(v is not None for v in ref) else None
            anc = min((a for a in d.get((tab, items[0][0].split("-")[0]), {})), default=None)
            avant = [val(d, tab, m, anc) for m, _ in items] if anc and anc != an else None
            atot = sum(avant) if avant and all(v is not None for v in avant) else None
            blocs.append({"cle": cle, "titre": titre, "precision": precision, "annee": an, "annee_ref": anc if atot else None,
                          "items": [{"nom": lib, "valeur": v, "pct": 100 * v / tot,
                                     "france": 100 * ref[i] / rtot if rtot else None,
                                     "avant": 100 * avant[i] / atot if atot else None}
                                    for i, ((_, lib), v) in enumerate(zip(items, vals))]})
        pop = sorted((d.get(("POP_T2", "POP")) or {}).items())
        nais, dec = d.get(("RFD_G1", "LVB")) or {}, d.get(("RFD_G1", "DTH")) or {}
        evol = None
        if len(pop) >= 2 and pop[-2][1]:
            (a0, p0), (a1, p1) = pop[-2], pop[-1]
            evol = {"de": a0, "a": a1, "taux": 100 * ((p1 / p0) ** (1 / (a1 - a0)) - 1)}
        return jsonify({
            "cles": cles, "blocs": blocs, "evolution": evol,
            "population": [{"annee": a, "valeur": v} for a, v in pop],
            "etat_civil": [{"annee": a, "naissances": nais.get(a), "deces": dec.get(a)} for a in sorted(set(nais) | set(dec))],
            "approx": level == "circo",
            "source": "INSEE — recensement de la population, Filosofi, état civil, Flores (dossier complet)"})

    @app.get("/api/insee/indicateurs")
    def api_insee_indicateurs():
        if not ANNEE:
            return jsonify([])
        return jsonify([{"cle": "evol_pop", "nom": "Évolution annuelle de la population"}] +
                       [{"cle": k, "nom": v[0]} for k, v in INDICATEURS.items()])

    @app.get("/api/insee/carte")
    def api_insee_carte():
        a = request.args
        level, code, cle = a.get("level", "fr"), a.get("code", "fr"), a.get("cle")
        if level in ("com", "bv") or (cle not in INDICATEURS and cle != "evol_pop") or not ANNEE:
            return jsonify({"metric": "insee", "valeurs": {}, "titre": "", "unite": ""})
        par_circo = a.get("decoupage") == "circo" and level in ("fr", "reg", "dep")
        cle_sql, jointure = "code", ""
        zt = zone_demandee(level)
        if zt:  # somme des communes de chaque zone
            niveau, cle_sql, jointure = "COM", f"z.{zone_col(zt)}", "join plus.zonage z on z.zcom = insee.code"
            w, p = zone_filtre(zt, level, code)
            if zt == "region":  # niveau publié par l'INSEE
                niveau, cle_sql, jointure, w, p = "REG", "code", "", "true", []
            elif zt == "epci":  # niveau publié par l'INSEE : valeurs exactes, médianes comprises
                niveau, cle_sql, jointure = "EPCI", "code", ""
                w = "true" if level == "fr" else f"code in (select epci from plus.zonage where {'zreg' if level == 'reg' else 'zdep'} = ?)"
            elif cle in INDICATEURS and INDICATEURS[cle][3] is None:
                return jsonify({"metric": "insee", "valeurs": {}, "titre": INDICATEURS[cle][0], "unite": "",
                                "note": "Indicateur publié seulement par commune et département : non disponible pour ce découpage."})
        elif par_circo:  # pas de niveau INSEE : somme des communes rattachées à chaque circonscription
            niveau, cle_sql, jointure = "COM", "k.circo", "join com_circo k on k.com = insee.code"
            w, p = {"fr": ("true", []), "dep": ("k.circo like ? and length(k.circo) = ?", [code + "%", len(code) + 2]),
                    "reg": ("insee.code in (select code from communes where reg = ?)", [code])}[level]
            if cle in INDICATEURS and INDICATEURS[cle][3] is None:
                return jsonify({"metric": "insee", "valeurs": {}, "titre": INDICATEURS[cle][0], "unite": "",
                                "note": "Indicateur non disponible à l'échelle des circonscriptions."})
        elif level in ("fr", "reg") and a.get("unite") == "com":
            niveau = "COM"
            w, p = ("true", []) if level == "fr" else ("code in (select code from communes where reg = ?)", [code])
        elif level in ("fr", "reg"):
            niveau = "DEP"
            w, p = ("true", []) if level == "fr" else ("code in (select code from departements where reg = ?)", [code])
        else:
            niveau = "COM"
            w, p = filtre_communes(level, code)
        out = {}
        if cle == "evol_pop":
            rows = q(f"""select code, arg_max(valeur, annee) p1, max(annee) a1,
                                arg_max(valeur, annee) filter (where annee < {ANNEE['POP_T2']}) p0,
                                max(annee) filter (where annee < {ANNEE['POP_T2']}) a0
                         from (select {cle_sql} code, annee, sum(valeur) valeur from insee {jointure}
                               where niveau = ? and tab = 'POP_T2' and mesure = 'POP' and {w} group by 1, 2)
                         group by code""", [niveau] + p)
            for r in rows:
                if r["p0"] and r["p1"] is not None and r["a1"] > r["a0"]:
                    out[r["code"]] = {"v": round(100 * ((r["p1"] / r["p0"]) ** (1 / (r["a1"] - r["a0"])) - 1), 2)}
            return jsonify({"metric": "insee", "format": "pct2", "valeurs": out, "couleur": "#1d7a5f",
                            "titre": "Évolution annuelle de la population", "unite": "% par an, dernière période intercensitaire",
                            "annee": ANNEE["POP_T2"]})
        lib, fmt, num, den, coul = INDICATEURS[cle]

        def cond(paires):
            return " or ".join(f"(tab = '{t}' and mesure = '{m}' and annee = {ANNEE[t]})" for t, m in paires)
        tout = num + (den or [])
        rows = q(f"""select {cle_sql} code, sum(valeur) filter (where {cond(num)}) n,
                            count(*) filter (where {cond(num)}) cn,
                            {f"sum(valeur) filter (where {cond(den)})" if den else "null"} d
                     from insee {jointure} where niveau = ? and tab in ({",".join(repr(t) for t in {t for t, _ in tout})})
                       and {w} group by 1""", [niveau] + p)
        for r in rows:
            if r["cn"] < len(num) or r["n"] is None:
                continue
            if den is None:
                out[r["code"]] = {"v": round(r["n"], 1)}
            elif r["d"]:
                out[r["code"]] = {"v": round(100 * r["n"] / r["d"], 1)}
        unite = {"eur": "euros par an et par unité de consommation", "nb": "pour 100 actifs occupés"}.get(fmt, "en %")
        return jsonify({"metric": "insee", "format": fmt, "valeurs": out, "couleur": coul, "titre": lib, "unite": unite,
                        "annee": ANNEE.get(num[0][0])})
