"""Données complémentaires (base annexe data/plus.duckdb, construite par scripts/build_plus.py).

Services et équipements, santé, numérique, culture, sécurité, risques, aides de l'État, compléments économiques.
La base est attachée sous le nom « plus » ; si elle est absente, les routes répondent « indisponible ».
"""
import json

from flask import abort, jsonify, request

from .zones import zone_col, zone_demandee, zone_filtre

NIV = {"fr": "FRANCE", "reg": "REG", "dep": "DEP", "epci": "EPCI", "com": "COM"}

# Équipements de la base permanente des équipements (INSEE) retenus pour la fiche : (libellé, codes BPE)
EQUIPEMENTS = [
    ("Services publics", [("France services", ["A128"]), ("Gendarmerie", ["A104"]), ("Police", ["A140"]),
                          ("Bureaux et agences de poste", ["A206", "A207", "A208"]), ("France Travail", ["A122"]),
                          ("Banques", ["A203"])]),
    ("Commerces", [("Hypermarchés et supermarchés", ["B104", "B105"]), ("Supérettes et épiceries", ["B201", "B202"]),
                   ("Boulangeries", ["B207"]), ("Boucheries", ["B204"]), ("Stations-service", ["B316"]),
                   ("Librairies et presse", ["B324", "B325"]), ("Restaurants", ["A504"])]),
    ("Enfance et enseignement", [("Crèches", ["D502", "D509"]), ("Écoles", ["C107", "C108", "C109"]), ("Collèges", ["C201"]),
                                 ("Lycées", ["C301", "C302", "C303"])]),
    ("Santé", [("Médecins généralistes", ["D265"]), ("Infirmiers", ["D281"]), ("Chirurgiens-dentistes", ["D277"]),
               ("Kinésithérapeutes", ["D279"]), ("Pharmacies", ["D307"]), ("Maisons de santé", ["D113"]),
               ("Services d'urgences", ["D106"]), ("Maternités", ["D107"]), ("Hébergements pour personnes âgées", ["D401"])]),
    ("Sport, culture, transports", [("Piscines", ["F101"]), ("Gymnases", ["F121"]), ("Terrains de grands jeux", ["F113"]),
                                    ("Cinémas", ["F303"]), ("Bibliothèques", ["F307"]),
                                    ("Gares de voyageurs", ["E107", "E108", "E109"])]),
]
CODES_BPE = sorted({c for _, items in EQUIPEMENTS for _, cs in items for c in cs})

APL = [("mg", "Médecins généralistes", "consultations par an et par habitant", 1),
       ("inf", "Infirmiers", "équivalents temps plein pour 100 000 hab.", 0),
       ("kine", "Kinésithérapeutes", "équivalents temps plein pour 100 000 hab.", 0),
       ("dent", "Chirurgiens-dentistes", "équivalents temps plein pour 100 000 hab.", 0),
       ("sf", "Sages-femmes", "équivalents temps plein pour 100 000 femmes", 0)]

DELITS = ["Cambriolages de logement", "Vols de véhicule", "Vols dans les véhicules", "Vols sans violence contre des personnes",
          "Vols violents sans arme", "Vols avec armes", "Destructions et dégradations volontaires",
          "Violences physiques hors cadre familial", "Violences physiques intrafamiliales", "Violences sexuelles",
          "Escroqueries et fraudes aux moyens de paiement", "Trafic de stupéfiants", "Usage de stupéfiants"]

CULTURE_POINTS = ("Bibliothèque", "Cinéma", "Musée", "Théâtre", "Scène", "Conservatoire", "Opéra", "Centre d'art",
                  "Centre culturel", "Centre de création artistique", "Centre de création musicale")
SECTEURS = {"BE": "Industrie", "FZ": "Construction", "GI": "Commerce, transports, hébergement-restauration",
            "JZ": "Information et communication", "KZ": "Finance et assurance", "LZ": "Immobilier",
            "MN": "Services aux entreprises", "OQ": "Enseignement, santé, action sociale", "RU": "Autres services"}
FORMES = {"10": "Entreprises individuelles", "57": "Sociétés par actions simplifiées", "54": "SARL", "OTH_SIDE": "Autres formes"}
PCS = {"_T": "Ensemble", "1T3": "Cadres", "4": "Professions intermédiaires", "5": "Employés", "6": "Ouvriers"}

# Indicateurs cartographiables : (libellé, format, unité, couleur, source, SQL « com, num, den », multiplicateur)
A_DELINQ = "(select max(annee) from plus.delinq)"


def _delit(*indics):
    liste = ", ".join("'" + i.replace("'", "''") + "'" for i in indics)
    return f"select com, sum(n) num, max(pop) den from plus.delinq where annee = {A_DELINQ} and indic in ({liste}) group by 1"


CARTES = {
    "apl_mg": ("Accès aux médecins généralistes", "dec", "consultations par an et par habitant", "#0e7490", "DREES {apl}",
               "select com, mg * pop_mg num, pop_mg den from plus.apl where mg is not null", 1),
    "apl_inf": ("Accès aux infirmiers", "nb", "équivalents temps plein pour 100 000 hab.", "#0e7490", "DREES {apl}",
                "select com, inf * pop_inf num, pop_inf den from plus.apl where inf is not null", 1),
    "fibre": ("Locaux raccordables à la fibre", "pct", "en %", "#5b3fa0", "ANCT {fibre}",
              "select com, ftth num, locaux den from plus.fibre", 100),
    "cambriolages": ("Cambriolages de logement", "dec", "pour 1 000 habitants", "#b42318", "SSMSI {delinq}",
                     _delit("Cambriolages de logement"), 1000),
    "violences": ("Violences physiques", "dec", "victimes pour 1 000 habitants", "#b42318", "SSMSI {delinq}",
                  _delit("Violences physiques hors cadre familial", "Violences physiques intrafamiliales"), 1000),
    "degradations": ("Destructions et dégradations", "dec", "pour 1 000 habitants", "#b42318", "SSMSI {delinq}",
                     _delit("Destructions et dégradations volontaires"), 1000),
    "catnat": ("Arrêtés de catastrophe naturelle", "dec", "par commune depuis 1982", "#9a3412", "GASPAR",
               "select c.code com, count(k.com) num, 1 den from communes c left join plus.catnat k on k.com = c.code group by 1", 1),
    "dotations": ("Dotations d'investissement de l'État", "eur", "euros par habitant, {dot}, projets communaux", "#1d7a5f",
                  "DGCL", "select c.code com, coalesce(sum(d.subvention), 0) num, max(c.population) den from communes c "
                  "left join plus.dot d on d.com = c.code where c.population > 0 group by 1", 1),
    "creations": ("Créations d'entreprises", "dec", "pour 1 000 habitants en {creations}", "#2b4acb", "INSEE {creations}",
                  "select c.code com, coalesce(max(k.n), 0) num, max(c.population) den from communes c left join plus.creations k "
                  "on k.niveau = 'COM' and k.code = c.code and k.annee = (select max(annee) from plus.creations) and k.activite = '_T' and k.forme = '_T' "
                  "where c.population > 0 group by 1", 1000),
    "dgf": ("Dotation globale de fonctionnement des communes", "eur", "euros par habitant (population DGF)", "#1d7a5f",
            "OFGL {dgf}", "select d.code com, d.valeur num, p.valeur den from plus.dgf d join plus.dgf p on p.niveau = 'com' "
            "and p.code = d.code and p.annee = d.annee and p.variable = 'pop' where d.niveau = 'com' and d.variable = 'dgf' "
            "and d.annee = (select max(annee) from plus.dgf)", 1),
    "salaire": ("Salaire net mensuel moyen", "eur", "euros, secteur privé, équivalent temps plein", "#2b4acb", "INSEE {salaires}", None, 1),
    "ips": ("Indice de position sociale des écoles", "dec", "moyenne des écoles ; 100 = moyenne nationale d'origine", "#7048e8",
            "Éducation nationale", "select com, sum(ips) num, count(*) den from plus.ips where niveau = 'ecole' group by 1", 1),
    "hlm": ("Logements sociaux", "pct", "en % des résidences principales", "#b45309", "Caisse des Dépôts",
            "select h.com, h.taux * c.population num, c.population den from plus.hlm h join communes c on c.code = h.com "
            "where c.population > 0", 1),
}


def _fin(num, den=None, positif=False):
    """Agrégat des comptes communaux rapporté à la population ou à un autre agrégat (SQL « com, num, den »)."""
    n = f"sum(montant) filter (where agregat = '{num}')".replace("d'é", "d''é")
    d = "max(pop)" if den is None else f"sum(montant) filter (where agregat = '{den}')"
    if positif:  # épargne nulle ou négative : la dette ne peut pas être remboursée, la durée est plafonnée à 99 ans
        d = f"nullif(greatest({d}, ({n}) / 99.0), 0)"
    return f"select code com, {n} num, {d} den from plus.finances group by 1"


_F = ("#0b7285", "OFGL {finances}")
# Ratios d'abord : ce sont eux qui disent la santé financière (une épargne en euros ne se compare pas d'une commune à l'autre)
FINANCES = {
    "fin_taux_epargne": ("Taux d'épargne brute des communes", "pct", "en % des recettes réelles de fonctionnement", *_F,
                         _fin("Epargne brute", "Recettes de fonctionnement"), 100),
    "fin_desendettement": ("Capacité de désendettement des communes", "dec", "années d'épargne brute pour rembourser la dette ; 99 = épargne nulle ou négative", *_F,
                           _fin("Encours de dette", "Epargne brute", positif=True), 1),
    "fin_taux_epargne_nette": ("Taux d'épargne nette des communes", "pct", "en % des recettes réelles de fonctionnement", *_F,
                               _fin("Epargne nette", "Recettes de fonctionnement"), 100),
    "fin_taux_endettement": ("Taux d'endettement des communes", "pct", "encours de dette en % des recettes de fonctionnement", *_F,
                             _fin("Encours de dette", "Recettes de fonctionnement"), 100),
    "fin_personnel": ("Frais de personnel des communes", "pct", "en % des dépenses de fonctionnement", *_F,
                      _fin("Frais de personnel", "Dépenses de fonctionnement"), 100),
    "fin_dette": ("Encours de dette des communes, par habitant", "eur", "euros par habitant", *_F, _fin("Encours de dette"), 1),
    "fin_epargne": ("Épargne brute des communes, par habitant", "eur", "euros par habitant", *_F, _fin("Epargne brute"), 1),
    "fin_recettes": ("Recettes de fonctionnement des communes, par habitant", "eur", "euros par habitant", *_F,
                     _fin("Recettes de fonctionnement"), 1),
    "fin_depenses": ("Dépenses de fonctionnement des communes, par habitant", "eur", "euros par habitant", *_F,
                     _fin("Dépenses de fonctionnement"), 1),
    "fin_equipement": ("Dépenses d'équipement des communes, par habitant", "eur", "euros par habitant", *_F,
                       _fin("Dépenses d'équipement"), 1),
    "fin_impots": ("Impôts locaux des communes, par habitant", "eur", "euros par habitant", *_F, _fin("Impôts locaux"), 1),
    "fin_annuite": ("Annuité de la dette des communes, par habitant", "eur", "euros par habitant", *_F, _fin("Annuité de la dette"), 1),
    "fin_roulement": ("Fonds de roulement des communes, par habitant", "eur", "euros par habitant", *_F, _fin("Fonds de roulement"), 1),
}
CARTES.update(FINANCES)


def register(app, con, q, q1, communes_du_territoire, ARR, chemin):
    ok = False
    if chemin.exists():
        try:
            con.execute(f"attach '{chemin}' as plus (read_only)")
            ok = True
        except Exception as e:  # base illisible : l'application fonctionne sans ces données
            print("plus.duckdb non attachée :", e)

    class _Mill(dict):
        def __missing__(self, k):
            return ""
    MILL = _Mill()
    SOURCES = []
    if ok:
        try:
            SOURCES = q("select cle, nom, producteur, millesime from plus.sources")
            MILL.update({s["cle"]: s["millesime"] for s in SOURCES})
        except Exception:
            pass

    @app.get("/api/plus/sources")
    def api_plus_sources():
        return jsonify(SOURCES)

    def exiger(level):
        if not ok:
            abort(503, "Données complémentaires non chargées (lancer scripts/build_plus.py).")
        if level == "bv":
            abort(400)

    def cw(level, code, champ):
        return communes_du_territoire(level, code, champ)

    def population(level, code):
        w, p = cw(level, code, "code")
        return (q1(f"select sum(population) n from communes where {w} and not {ARR}", p) or {}).get("n") or 0

    # ------------------------------------------------------------------ services
    def bpe(level, code):
        codes = ", ".join(f"'{c}'" for c in CODES_BPE)
        if level == "circo":
            rows = q(f"select type, sum(n) n from plus.bpe where niveau = 'COM' and type in ({codes}) and "
                     f"code in (select com from com_circo where circo = ?) group by 1", [code])
        else:
            rows = q(f"select type, n from plus.bpe where niveau = ? and code = ? and type in ({codes})",
                     [NIV[level], "F" if level == "fr" else code])
        return {r["type"]: r["n"] for r in rows}

    @app.get("/api/plus/services/<level>/<code>")
    def api_plus_services(level, code):
        exiger(level)
        pop, pop_fr = population(level, code), population("fr", "fr")
        ici, fr = bpe(level, code), bpe("fr", "fr")
        groupes = []
        for titre, items in EQUIPEMENTS:
            lignes = []
            for nom, codes in items:
                n, nf = sum(ici.get(c, 0) for c in codes), sum(fr.get(c, 0) for c in codes)
                lignes.append({"nom": nom, "n": n, "taux": round(1e4 * n / pop, 2) if pop else None,
                               "france": round(1e4 * nf / pop_fr, 2) if pop_fr else None})
            groupes.append({"titre": titre, "items": lignes})
        w, p = cw(level, code, "com")
        wf, wk, wv = (cw(level, code, a + ".com")[0] for a in "fkv")
        fs = q(f"select f.nom, f.adresse, f.cp, c.nom commune, f.format, f.tel from plus.fs f left join communes c on c.code = f.com "
               f"where {wf} order by c.nom, f.nom limit 200", p)
        n_fs = q1(f"select count(*) n from plus.fs where {w}", p)["n"]

        def apl(w_, p_):
            return q1("select " + ", ".join(f"sum({k} * pop_{k}) / nullif(sum(pop_{k}) filter (where {k} is not null), 0) {k}"
                                            for k, *_ in APL) + f" from plus.apl where {w_}", p_) or {}
        a, af = apl(w, p), apl("true", [])
        sante = [{"cle": k, "nom": nom, "unite": unite, "dec": dec, "valeur": a.get(k), "france": af.get(k)}
                 for k, nom, unite, dec in APL if a.get(k) is not None]
        f = q1(f"select sum(ftth) ftth, sum(locaux) locaux, max(trimestre) trimestre from plus.fibre where {w}", p) or {}
        ff = q1("select sum(ftth) ftth, sum(locaux) locaux from plus.fibre") or {}
        fibre = None
        if f.get("locaux"):
            fibre = {"pct": 100 * f["ftth"] / f["locaux"], "locaux": f["locaux"], "ftth": f["ftth"], "trimestre": f["trimestre"],
                     "france": 100 * ff["ftth"] / ff["locaux"] if ff.get("locaux") else None}
        culture = q(f"select type, count(*) n from plus.culture where {w} group by 1 order by 2 desc", p)
        lieux = []
        if level in ("com", "epci", "circo"):
            types = ", ".join("'" + t.replace("'", "''") + "'" for t in CULTURE_POINTS)
            lieux = q(f"select k.nom, k.type, k.label, c.nom commune from plus.culture k left join communes c on c.code = k.com "
                      f"where {wk} and k.type in ({types}) "
                      f"order by k.type, k.nom limit 150", p)
        qpv = q(f"select v.code, v.nom, c.nom commune from plus.qpv v left join communes c on c.code = v.com "
                f"where {wv} order by c.nom, v.nom limit 400", p)
        n_qpv = q1(f"select count(*) n from plus.qpv where {w}", p)["n"]
        etabs = q(f"select type, count(*) n, count(*) filter (where statut = 'Privé') prive, count(*) filter (where rep <> '') rep "
                  f"from plus.etabs where {w} group by 1 order by case type when 'Ecole' then 1 when 'Collège' then 2 else 3 end", p)
        ips_fr = {r["niveau"]: r["v"] for r in q("select niveau, avg(ips) v from plus.ips group by 1")}
        ips = [{"niveau": r["niveau"], "valeur": r["v"], "n": r["n"], "min": r["mn"], "max": r["mx"], "france": ips_fr.get(r["niveau"])}
               for r in q(f"select niveau, avg(ips) v, count(*) n, min(ips) mn, max(ips) mx from plus.ips where {w} group by 1 "
                          f"order by case niveau when 'ecole' then 1 when 'college' then 2 else 3 end", p)]
        secondaire = []
        if level in ("com", "epci", "circo"):
            secondaire = q(f"select e.nom, e.type, e.statut, e.rep, c.nom commune, i.ips from plus.etabs e "
                           f"left join communes c on c.code = e.com left join plus.ips i on i.uai = e.uai and i.niveau <> 'ecole' "
                           f"where {cw(level, code, 'e.com')[0]} and e.type in ('Collège', 'Lycée') order by e.type, c.nom, e.nom limit 120", p)
        hl = q1(f"select sum(h.taux * c.population) / nullif(sum(c.population), 0) v from plus.hlm h join communes c on c.code = h.com "
                f"where {cw(level, code, 'h.com')[0]}", p)
        hl_fr = q1("select sum(h.taux * c.population) / nullif(sum(c.population), 0) v from plus.hlm h join communes c on c.code = h.com")
        gares = q(f"select g.nom, g.segment, g.voyageurs, c.nom commune from plus.gares g left join communes c on c.code = g.com "
                  f"where {cw(level, code, 'g.com')[0]} order by g.voyageurs desc nulls last limit 25", p)
        n_gares = q1(f"select count(*) n from plus.gares where {w}", p)["n"]
        if level in ("fr", "reg"):  # listes nominatives réservées aux échelles où elles restent lisibles
            fs, qpv = [], []
        return jsonify({"population": pop, "equipements": groupes, "france_services": {"n": n_fs, "liste": fs}, "sante": sante,
                        "fibre": fibre, "culture": culture, "lieux": lieux, "qpv": qpv, "qpv_n": n_qpv, "approx": level == "circo",
                        "education": {"etabs": etabs, "ips": ips, "secondaire": secondaire},
                        "logement_social": {"taux": hl and hl["v"], "france": hl_fr and hl_fr["v"]},
                        "gares": {"n": n_gares, "liste": gares}, "millesimes": dict(MILL)})

    # ------------------------------------------- synthèse (comparateur, fiche PDF)
    def synthese(level, code):
        pop = population(level, code)
        w, p = cw(level, code, "com")
        out = []

        def add(groupe, cle, nom, v, fmt):
            if v is not None:
                out.append({"groupe": groupe, "cle": cle, "nom": nom, "valeur": v, "format": fmt})
        a = q1(f"""select sum(mg * pop_mg) / nullif(sum(pop_mg) filter (where mg is not null), 0) mg,
                          sum(inf * pop_inf) / nullif(sum(pop_inf) filter (where inf is not null), 0) inf
                   from plus.apl where {w}""", p) or {}
        add("Services", "apl_mg", "Accès aux médecins généralistes (consultations par habitant)", a.get("mg"), "dec1")
        add("Services", "apl_inf", "Accès aux infirmiers (ETP pour 100 000 hab.)", a.get("inf"), "nb")
        e = bpe(level, code)
        if pop:
            for cle, nom, codes in [("medecins", "Médecins généralistes pour 10 000 hab.", ["D265"]),
                                    ("pharmacies", "Pharmacies pour 10 000 hab.", ["D307"]),
                                    ("boulangeries", "Boulangeries pour 10 000 hab.", ["B207"]),
                                    ("ecoles", "Écoles pour 10 000 hab.", ["C107", "C108", "C109"])]:
                add("Services", cle, nom, 1e4 * sum(e.get(c, 0) for c in codes) / pop, "dec1")
        f = q1(f"select sum(ftth) ftth, sum(locaux) locaux from plus.fibre where {w}", p) or {}
        add("Services", "fibre", "Locaux raccordables à la fibre", 100 * f["ftth"] / f["locaux"] if f.get("locaux") else None, "pct")
        hl = q1(f"select sum(h.taux * c.population) / nullif(sum(c.population), 0) v from plus.hlm h join communes c on c.code = h.com "
                f"where {cw(level, code, 'h.com')[0]}", p)
        add("Services", "hlm", "Logements sociaux (% des résidences principales)", hl and hl["v"], "pct")
        for niv, nom in (("ecole", "écoles"), ("college", "collèges")):
            v = q1(f"select avg(ips) v from plus.ips where niveau = '{niv}' and {w}", p)
            add("Services", "ips_" + niv, f"Indice de position sociale moyen des {nom}", v and v["v"], "dec1")
        add("Services", "fs", "Espaces France services", q1(f"select count(*) n from plus.fs where {w}", p)["n"], "nb")
        add("Services", "qpv", "Quartiers prioritaires de la ville", q1(f"select count(*) n from plus.qpv where {w}", p)["n"], "nb")
        d = {r["indic"]: r["n"] for r in q(f"select indic, sum(n) n from plus.delinq where annee = {A_DELINQ} and {w} group by 1", p)}
        pd = (q1(f"select sum(pop) n from (select com, max(pop) pop from plus.delinq where annee = {A_DELINQ} and {w} group by 1)", p) or {}).get("n")
        if pd:
            def taux(*noms):
                return 1000 * sum(d.get(n) or 0 for n in noms) / pd if any(n in d for n in noms) else None
            add("Sécurité et risques", "cambriolages", "Cambriolages de logement pour 1 000 hab.", taux("Cambriolages de logement"), "dec2")
            add("Sécurité et risques", "violences", "Violences physiques pour 1 000 hab.",
                taux("Violences physiques hors cadre familial", "Violences physiques intrafamiliales"), "dec2")
            add("Sécurité et risques", "degradations", "Destructions et dégradations pour 1 000 hab.",
                taux("Destructions et dégradations volontaires"), "dec2")
        wc, pc_ = cw(level, code, "code")
        nc = q1(f"select count(*) n from communes where {wc} and not {ARR}", pc_)["n"]
        ncat = q1(f"select count(*) n from (select distinct com, risque, debut from plus.catnat where {w})", p)["n"]
        add("Sécurité et risques", "catnat", "Catastrophes naturelles reconnues par commune depuis 1982", ncat / nc if nc else None, "dec1")
        g = q1(f"select sum(valeur) filter (where variable = 'dgf') / nullif(sum(valeur) filter (where variable = 'pop'), 0) v "
               f"from plus.dgf where niveau = 'com' and annee = (select max(annee) from plus.dgf) and {wc}", pc_)
        add("Aides de l'État", "dgf", "DGF des communes, par habitant", g and g["v"], "eur")
        if pop:
            wd, pd_ = filtre_aides(level, code, "dot")
            add("Aides de l'État", "dotations", f"Dotations d'investissement {MILL['dot']}, par habitant",
                (q1(f"select sum(subvention) n from plus.dot where {wd}", pd_)["n"] or 0) / pop, "eur")
            wv, pv = filtre_aides(level, code, "fv")
            add("Aides de l'État", "fonds_vert", f"Fonds vert {MILL['fv']}, par habitant",
                (q1(f"select sum(montant) n from plus.fv where {wv}", pv)["n"] or 0) / pop, "eur")
        f = {r["agregat"]: r["m"] for r in q(f"select agregat, sum(montant) m from plus.finances where {wc} group by 1", pc_)}
        fp = (q1(f"select sum(pop) n from (select code, max(pop) pop from plus.finances where {wc} group by 1)", pc_) or {}).get("n")
        if fp and f:
            eb, dette, rf = f.get("Epargne brute"), f.get("Encours de dette"), f.get("Recettes de fonctionnement")
            add("Finances des communes", "fin_taux_epargne", "Taux d'épargne brute (% des recettes de fonctionnement)",
                100 * eb / rf if eb is not None and rf else None, "pct")
            add("Finances des communes", "fin_desendettement", "Capacité de désendettement (années)",
                dette / eb if dette is not None and eb and eb > 0 else None, "dec1")
            add("Finances des communes", "fin_taux_endettement", "Taux d'endettement (dette en % des recettes)",
                100 * dette / rf if dette is not None and rf else None, "pct")
            add("Finances des communes", "fin_dette", "Encours de dette par habitant", dette / fp if dette is not None else None, "eur")
            add("Finances des communes", "fin_equipement", "Dépenses d'équipement par habitant",
                f.get("Dépenses d'équipement", 0) / fp, "eur")
        if level == "circo":
            src, ps = "niveau = 'COM' and code in (select com from com_circo where circo = ?)", [code]
        else:
            src, ps = "niveau = ? and code = ?", [NIV[level], "F" if level == "fr" else code]
        cr = q1(f"select sum(n) n from plus.creations where {src} and annee = (select max(annee) from plus.creations) and activite = '_T' and forme = '_T'", ps)["n"]
        add("Économie", "creations", f"Créations d'entreprises en {MILL['creations']} pour 1 000 hab.", 1000 * cr / pop if cr and pop else None, "dec1")
        if level != "circo":
            s = q1(f"select v from plus.salaires where {src} and sexe = '_T' and pcs = '_T'", ps)
            add("Économie", "salaire", "Salaire net mensuel moyen du secteur privé", s and s["v"], "eur")
            sf, sh = (q1(f"select v from plus.salaires where {src} and sexe = '{x}' and pcs = '_T'", ps) for x in "FM")
            add("Économie", "ecart_fh", "Écart de salaire femmes-hommes", 100 * (sf["v"] / sh["v"] - 1) if sf and sh and sh["v"] else None, "pct")
        return out

    _france = {}

    @app.get("/api/plus/synthese/<level>/<code>")
    def api_plus_synthese(level, code):
        exiger(level)
        if not _france:
            _france.update({i["cle"]: i["valeur"] for i in synthese("fr", "fr")})
        return jsonify({"indicateurs": [{**i, "france": _france.get(i["cle"]) if i["cle"] not in ("fs", "qpv") else None}
                                        for i in synthese(level, code)]})

    # ------------------------------------------------------- sécurité et risques
    @app.get("/api/plus/securite/<level>/<code>")
    def api_plus_securite(level, code):
        exiger(level)
        w, p = cw(level, code, "com")
        rows = q(f"select annee, indic, sum(n) n, sum(n) filter (where not diffuse) estime from plus.delinq where {w} group by 1, 2", p)
        pops = {r["annee"]: r["pop"] for r in q(
            f"select annee, sum(pop) pop from (select annee, com, max(pop) pop from plus.delinq where {w} group by 1, 2) group by 1", p)}
        fr = {r["indic"]: r for r in q(
            f"select indic, sum(n) n, (select sum(pop) from (select com, max(pop) pop from plus.delinq where annee = {A_DELINQ} "
            f"group by 1)) pop from plus.delinq where annee = {A_DELINQ} group by 1")}
        annees = sorted(pops)
        der = annees[-1] if annees else None
        par = {}
        for r in rows:
            par.setdefault(r["indic"], {})[r["annee"]] = r
        delits = []
        for nom in DELITS:
            s = par.get(nom)
            if not s or der not in s:
                continue
            v, pop = s[der], pops.get(der) or 0
            f = fr.get(nom)
            delits.append({"nom": nom, "n": round(v["n"] or 0), "taux": 1000 * (v["n"] or 0) / pop if pop else None,
                           "france": 1000 * f["n"] / f["pop"] if f and f["pop"] else None,
                           "estime": bool(v["n"]) and (v["estime"] or 0) / v["n"] > 0.5,
                           "serie": [1000 * (s[a]["n"] or 0) / pops[a] if a in s and pops.get(a) else None for a in annees]})
        cat = q(f"select risque, count(*) n, max(debut) dernier from (select distinct com, risque, debut from plus.catnat where {w}) "
                f"group by 1 order by 2 desc", p)
        par_decennie = q(f"select 10 * (year(debut) // 10) decennie, count(*) n from (select distinct com, risque, debut from plus.catnat "
                         f"where {w} and debut is not null) group by 1 order by 1", p)
        recents = []
        if level == "com":
            recents = q("select distinct risque, debut, fin, publication from plus.catnat where com = ? order by debut desc limit 15", [code])
        n_com = q1(f"select count(distinct com) n from plus.catnat where {w}", p)["n"]
        pprn = q(f"select nom, max(risque) risque, max(approbation) approbation, count(distinct com) communes from plus.pprn "
                 f"where {w} group by 1 order by 3 desc nulls last limit 40", p)
        n_pprn = q1(f"select count(distinct com) n from plus.pprn where {w}", p)["n"]
        for r in recents + cat + pprn:
            for k in ("debut", "fin", "publication", "dernier", "approbation"):
                if r.get(k) is not None:
                    r[k] = str(r[k])
        return jsonify({"annee": der, "annees": annees, "delits": delits,
                        "catnat": {"total": sum(r["n"] for r in cat), "risques": cat, "decennies": par_decennie,
                                   "communes": n_com, "recents": recents},
                        "pprn": {"communes": n_pprn, "plans": pprn}})

    # ----------------------------------------------------------- aides de l'État
    def filtre_aides(level, code, table):
        if level == "fr":
            return "true", []
        if level == "dep":
            return "dep = ?", [code]
        if level == "reg":
            return "dep in (select code from departements where reg = ?)", [code]
        w, p = cw(level, code, "com")
        if level == "epci" and table == "dot":
            return f"({w} or siren = ?)", p + [code]
        return w, p

    @app.get("/api/plus/aides/<level>/<code>")
    def api_plus_aides(level, code):
        exiger(level)
        pop = population(level, code)
        w, p = filtre_aides(level, code, "dot")
        dot = {"annees": q(f"select annee, dispositif, count(*) n, sum(subvention) montant from plus.dot where {w} group by 1, 2 order by 1, 2", p),
               "projets": q(f"select annee, dispositif, nom, intitule, cout, subvention from plus.dot where {w} "
                            f"order by annee desc, subvention desc limit 120", p),
               **(q1(f"select count(*) n, sum(subvention) total, sum(cout) cout from plus.dot where {w}", p) or {})}
        w, p = filtre_aides(level, code, "fv")
        fv = {"annees": q(f"select annee, count(*) n, sum(montant) montant from plus.fv where {w} group by 1 order by 1", p),
              "demarches": q(f"select demarche, count(*) n, sum(montant) montant from plus.fv where {w} group by 1 order by 3 desc limit 12", p),
              "projets": q(f"select annee, demarche, beneficiaire nom, projet intitule, montant from plus.fv where {w} "
                           f"order by annee desc, montant desc limit 120", p),
              **(q1(f"select count(*) n, sum(montant) total from plus.fv where {w}", p) or {})}
        def series(niveau, w_, p_):
            out = {}
            for r in q(f"select annee, variable, sum(valeur) v from plus.dgf where niveau = ? and {w_} group by 1, 2", [niveau] + p_):
                out.setdefault(r["variable"], {})[r["annee"]] = r["v"]
            return out
        wc, pc_ = cw(level, code, "code")
        com = series("com", wc, pc_)
        annees = sorted(com.get("dgf", {}))
        propre = None
        if level in ("epci", "dep"):
            s = series(level, "code = ?", [code])
            if s.get("dgf"):
                propre = {"qui": "l'intercommunalité" if level == "epci" else "le conseil départemental", "series": s}
        fr = q1(f"select sum(valeur) filter (where variable = 'dgf') / nullif(sum(valeur) filter (where variable = 'pop'), 0) v "
                f"from plus.dgf where niveau = 'com' and annee = (select max(annee) from plus.dgf)")
        dgf = {"annees": annees, "communes": com, "propre": propre, "france_hab": fr and fr["v"]} if annees else None
        return jsonify({"population": pop, "dotations": dot, "fonds_vert": fv, "dgf": dgf, "millesimes": dict(MILL)})

    # ---------------------------------------------------- compléments économiques
    @app.get("/api/plus/economie/<level>/<code>")
    def api_plus_economie(level, code):
        exiger(level)
        out = {"salaires": None, "creations": None, "tourisme": None}
        if level == "circo":
            src, pc_ = "niveau = 'COM' and code in (select com from com_circo where circo = ?)", [code]
        else:
            src, pc_ = "niveau = ? and code = ?", [NIV[level], "F" if level == "fr" else code]
        if level != "circo":
            s = {(r["sexe"], r["pcs"]): r["v"] for r in q(f"select sexe, pcs, v from plus.salaires where {src}", pc_)}
            f = {(r["sexe"], r["pcs"]): r["v"] for r in q("select sexe, pcs, v from plus.salaires where niveau = 'FRANCE' and code = 'F'")}
            if s.get(("_T", "_T")):
                an = q1("select max(annee) a from plus.salaires")["a"]
                out["salaires"] = {"annee": an, "lignes": [{"nom": nom, "ensemble": s.get(("_T", k)), "femmes": s.get(("F", k)),
                                                             "hommes": s.get(("M", k)), "france": f.get(("_T", k))}
                                                            for k, nom in PCS.items() if s.get(("_T", k))]}
        serie = q(f"select annee, sum(n) n from plus.creations where {src} and activite = '_T' and forme = '_T' group by 1 order by 1", pc_)
        if serie:
            der = serie[-1]["annee"]
            sect = {r["activite"]: r["n"] for r in q(
                f"select activite, sum(n) n from plus.creations where {src} and annee = ? and forme = '_T' group by 1", pc_ + [der])}
            form = {r["forme"]: r["n"] for r in q(
                f"select forme, sum(n) n from plus.creations where {src} and annee = ? and activite = '_T' group by 1", pc_ + [der])}
            out["creations"] = {"serie": serie, "annee": der,
                                "secteurs": [{"nom": v, "n": sect.get(k, 0)} for k, v in SECTEURS.items() if sect.get(k)],
                                "formes": [{"nom": v, "n": form.get(k, 0)} for k, v in FORMES.items() if form.get(k)]}
        t = {(r["activite"], r["mesure"]): r["v"] for r in q(
            f"select activite, mesure, sum(v) v from plus.tourisme where {src} group by 1, 2", pc_)}
        if t:
            out["tourisme"] = {"annee": q1("select max(annee) a from plus.tourisme")["a"], "lignes": [
                {"nom": "Hôtels", "n": t.get(("I551", "UNIT_LOC")), "capacite": t.get(("I551", "PLACE")), "unite": "chambres"},
                {"nom": "Campings", "n": t.get(("I553", "UNIT_LOC")), "capacite": t.get(("I553", "PLACE")), "unite": "emplacements"},
                {"nom": "Résidences de tourisme", "n": t.get(("I552B", "UNIT_LOC")), "capacite": t.get(("I552B", "BEDPLACE")), "unite": "lits"},
                {"nom": "Villages vacances", "n": t.get(("I552A", "UNIT_LOC")), "capacite": t.get(("I552A", "BEDPLACE")), "unite": "lits"},
                {"nom": "Auberges de jeunesse, centres sportifs", "n": t.get(("I552C", "UNIT_LOC")), "capacite": t.get(("I552C", "BEDPLACE")), "unite": "lits"}]}
            out["tourisme"]["lignes"] = [l for l in out["tourisme"]["lignes"] if l["n"]]
        return jsonify(out)

    # ----------------------------------------------------- territoires semblables
    @app.get("/api/plus/semblables/<level>/<code>")
    def api_plus_semblables(level, code):
        """Territoires de même nature et de population proche, pour proposer des comparaisons parlantes."""
        if level == "com":
            moi = q1("select population, dep, reg from communes where code = ?", [code])
            if not moi or not moi["population"]:
                return jsonify([])
            def proches(cond, val):
                return q(f"select 'com' level, code, nom, population from communes where {cond} = ? and code <> ? and population > 0 "
                         f"and not {ARR} order by abs(ln(population) - ln(?)) limit 4", [val, code, moi["population"]])
            rows = proches("dep", moi["dep"])
            if not rows or max(abs(r["population"] / moi["population"] - 1) for r in rows[:3]) > 0.5:
                rows = proches("reg", moi["reg"])  # pas de commune comparable dans le département : on élargit à la région
            return jsonify(rows)
        if level == "epci":
            moi = q1("select population from epcis where code = ?", [code])
            if not moi or not moi["population"]:
                return jsonify([])
            reg = q1("select reg from communes where epci = ? group by 1 order by count(*) desc limit 1", [code])
            return jsonify(q("select 'epci' level, code, nom, population from epcis where code <> ? and population > 0 and code in "
                             "(select epci from communes where reg = ?) order by abs(ln(population) - ln(?)) limit 4",
                             [code, reg and reg["reg"], moi["population"]]))
        if level in ("dep", "reg"):
            col = level
            pops = q(f"select {col} code, sum(population) population from communes where not {ARR} group by 1")
            moi = next((r for r in pops if r["code"] == code), None)
            if not moi or not moi["population"]:
                return jsonify([])
            noms = {r["code"]: r["nom"] for r in q(f"select code, nom from {'departements' if level == 'dep' else 'regions'}")}
            autres = sorted((r for r in pops if r["code"] != code and r["population"] and r["code"] in noms),
                            key=lambda r: abs(r["population"] / moi["population"] - 1))[:4]
            return jsonify([{"level": level, "code": r["code"], "nom": noms[r["code"]], "population": r["population"]} for r in autres])
        return jsonify([])

    # ------------------------------------------------------------------- carte
    @app.get("/api/plus/indicateurs")
    def api_plus_indicateurs():
        return jsonify([{"cle": k, "nom": v[0], "groupe": "Finances des communes" if k in FINANCES else "Services, sécurité, économie"}
                        for k, v in CARTES.items()] if ok else [])

    @app.get("/api/plus/carte")
    def api_plus_carte():
        a = request.args
        level, code, cle = a.get("level", "fr"), a.get("code", "fr"), a.get("cle")
        vide = {"metric": "insee", "valeurs": {}, "titre": "", "unite": ""}
        if not ok or level in ("com", "bv") or cle not in CARTES:
            return jsonify(vide)
        lib, fmt, unite, coul, source, sql, mult = CARTES[cle]
        unite, source = unite.format_map(MILL), source.format_map(MILL)
        base = {"metric": "insee", "format": fmt, "couleur": coul, "titre": lib, "unite": unite, "source": source}
        par_circo = a.get("decoupage") == "circo" and level in ("fr", "reg", "dep")
        zt = zone_demandee(level)
        if sql is None and zt == "region":  # salaire publié à l'échelle des régions
            rows = q("select code, v from plus.salaires where niveau = 'REG' and sexe = '_T' and pcs = '_T'")
            return jsonify({**base, "valeurs": {r["code"]: {"v": round(r["v"])} for r in rows}})
        if sql is None and zt == "epci":  # salaire publié à l'échelle des intercommunalités
            w, p = zone_filtre(zt, level, code)
            w = "true" if level == "fr" else f"code in (select epci from plus.zonage where {'zreg' if level == 'reg' else 'zdep'} = ?)"
            rows = q(f"select code, v from plus.salaires where niveau = 'EPCI' and sexe = '_T' and pcs = '_T' and {w}", p)
            return jsonify({**base, "valeurs": {r["code"]: {"v": round(r["v"])} for r in rows}})
        if sql is None:  # salaire : moyenne non additive, lue au niveau publié par l'INSEE
            if zt:
                return jsonify({**base, "valeurs": {}, "note": "Indicateur non disponible pour ce découpage."})
            if par_circo:
                return jsonify({**base, "valeurs": {}, "note": "Indicateur non disponible à l'échelle des circonscriptions."})
            if level in ("fr", "reg") and a.get("unite") != "com":
                w, p = ("true", []) if level == "fr" else ("code in (select code from departements where reg = ?)", [code])
                niveau = "DEP"
            else:
                w, p = cw(level, code, "code")
                niveau = "COM"
            rows = q(f"select code, v from plus.salaires where niveau = ? and sexe = '_T' and pcs = '_T' and {w}", [niveau] + p)
            return jsonify({**base, "valeurs": {r["code"]: {"v": round(r["v"])} for r in rows}})
        if zt:
            cle_sql, jointure = f"z.{zone_col(zt)}", "join plus.zonage z on z.zcom = s.com"
            w, p = zone_filtre(zt, level, code)
        elif par_circo:
            cle_sql, jointure = "k.circo", "join com_circo k on k.com = s.com"
            w, p = {"fr": ("true", []), "reg": ("c.reg = ?", [code]),
                    "dep": ("k.circo like ? and length(k.circo) = ?", [code + "%", len(code) + 2])}[level]
        else:
            jointure = ""
            cle_sql = "c.dep" if level in ("fr", "reg") and a.get("unite") != "com" else "s.com"
            w, p = {"fr": ("true", []), "reg": ("c.reg = ?", [code]), "dep": ("c.dep = ?", [code]), "epci": ("c.epci = ?", [code]),
                    "circo": ("s.com in (select com from com_circo where circo = ?)", [code])}[level]
        rows = q(f"with s as ({sql}) select {cle_sql} code, sum(s.num) n, sum(s.den) d from s join communes c on c.code = s.com "
                 f"{jointure} where {w} group by 1", p)
        dec = 0 if fmt in ("eur", "nb") else 1 if fmt == "pct" else 2
        return jsonify({**base, "valeurs": {r["code"]: {"v": round(mult * r["n"] / r["d"], dec)}
                                             for r in rows if r["d"] and r["n"] is not None and r["code"]}})

    # ------------------------------------------------------- calques de la carte
    @app.get("/api/plus/points/<level>/<code>")
    def api_plus_points(level, code):
        exiger(level)
        couche = request.args.get("couche")
        w, p = cw(level, code, "com")
        if couche == "fs":
            rows = q(f"select nom, adresse || ' ' || coalesce(cp, '') detail, lon, lat from plus.fs where {w} limit 4000", p)
        elif couche == "culture":
            types = ", ".join("'" + t.replace("'", "''") + "'" for t in CULTURE_POINTS)
            if level in ("fr", "reg"):  # trop de bibliothèques à cette échelle : on garde les lieux les plus structurants
                types = "'Musée', 'Théâtre', 'Scène', 'Opéra', 'Centre d''art'"
            rows = q(f"select nom, type detail, lon, lat from plus.culture where {w} and type in ({types}) and lat is not null limit 6000", p)
        elif couche == "gares":
            rows = q(f"select nom, coalesce(segment, 'Gare') || coalesce(' · ' || cast(cast(voyageurs as bigint) as varchar) "
                     f"|| ' voyageurs par an', '') detail, lon, lat from plus.gares where {w}", p)
        elif couche == "etabs":
            types = "'Collège', 'Lycée'" if level != "com" else "'Ecole', 'Collège', 'Lycée'"
            if level in ("fr", "reg"):
                types = "'Lycée'"
            rows = q(f"select nom, type || ' ' || lower(coalesce(statut, '')) || case when rep <> '' then ' · ' || rep else '' end detail, "
                     f"lon, lat from plus.etabs where {w} and type in ({types}) limit 8000", p)
        else:
            abort(400)
        return jsonify({"type": "FeatureCollection", "features": [
            {"type": "Feature", "geometry": {"type": "Point", "coordinates": [r["lon"], r["lat"]]},
             "properties": {"nom": r["nom"], "detail": r["detail"]}} for r in rows if r["lon"] is not None and r["lat"] is not None]})

    @app.get("/api/plus/qpv/<level>/<code>")
    def api_plus_qpv(level, code):
        exiger(level)
        w, p = cw(level, code, "com")
        rows = q(f"select code, nom, geom from plus.qpv where {w} limit 2000", p)
        return jsonify({"type": "FeatureCollection", "features": [
            {"type": "Feature", "geometry": json.loads(r["geom"]), "properties": {"nom": r["nom"], "code": r["code"]}} for r in rows]})

    return ok
