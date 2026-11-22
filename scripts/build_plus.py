#!/usr/bin/env python3
"""Construit data/plus.duckdb : données complémentaires repérées sur data.gouv.fr.

Services (France services, équipements BPE, lieux culturels, santé APL, fibre), sécurité (délinquance),
risques (GASPAR), aides de l'État (dotations d'investissement, Fonds vert), zonages (QPV, PVD, CRTE),
et compléments INSEE (salaires, créations d'entreprises, hébergement touristique).

Base séparée de atlas.duckdb, attachée en lecture seule par l'application : on peut la reconstruire
sans toucher à la base principale.

Usage : python scripts/build_plus.py                         télécharge ce qui manque, puis construit
        python scripts/build_plus.py --maj                   retélécharge tout (dernier millésime de chaque source)
        python scripts/build_plus.py --sans-telechargement   reconstruit à partir des fichiers déjà présents
"""
import datetime
import glob
import json
import os
import re
import shutil
import sys
import zipfile
from urllib.parse import urlencode
from pathlib import Path

import duckdb
import requests

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "plus"
X = RAW / "x"
OUT = ROOT / "data" / "plus.duckdb"
DREES = "https://data.drees.solidarites-sante.gouv.fr/api/v2/catalog/datasets/530_l-accessibilite-potentielle-localisee-apl/attachments"
EDUC = "https://data.education.gouv.fr/api/explore/v2.1/catalog/datasets"
SNCF = "https://ressources.data.sncf.com/api/explore/v2.1/catalog/datasets"
OFGL = "https://data.ofgl.fr/api/explore/v2.1/catalog/datasets"
S_REU = "https://static.data.gouv.fr/resources/bureaux-de-vote-et-adresses-de-leurs-electeurs"
FIGES = {"reu_adresses.parquet", "reu_bv.parquet"}  # jamais retéléchargés, même avec --maj
UA = {"User-Agent": "atlas-territoires/1.0"}

AGREGATS_FIN = ["Recettes de fonctionnement", "Dépenses de fonctionnement", "Epargne brute", "Epargne nette",
                "Dépenses d'équipement", "Encours de dette", "Frais de personnel", "Impôts locaux", "Annuité de la dette",
                "Fonds de roulement"]

# Chaque fichier est décrit par : une adresse stable ; ("dg", id du jeu data.gouv, motif) pour prendre la ressource la
# plus récente dont l'adresse correspond au motif ; ("dgn", id, motif avec l'année, préfixe) pour un fichier par année ;
# ("insee", jeu Melodi) pour le dernier millésime publié. Un nouveau millésime est donc pris sans modifier le script.
FICHIERS = {
    "fs.csv": ("dg", "62503e25bc0f6370f4a651ce", r"/liste-fs-\d{8}\.csv$"),
    "delinquance.parquet": ("dg", "621df2954fa5a3b5a023e23c", r"donnee-comm.*\.parquet$"),
    "apl_mg.xlsx": DREES + "/indicateur_d_apl_aux_medecins_generalistes_xlsx",
    "apl_inf.xlsx": DREES + "/indicateur_d_apl_aux_infirmiers_xlsx",
    "apl_sf.xlsx": DREES + "/indicateur_d_apl_aux_sages_femmes_xlsx",
    "apl_kine.xlsx": DREES + "/indicateur_d_apl_aux_kinesitherapeutes_xlsx",
    "apl_dent.xlsx": DREES + "/indicateur_d_apl_aux_chirurgiens_dentistes_xlsx",
    "basilic.csv": ("dg", "61777ddaa9101d073e5506cd", r"base-des-lieux-et-des-equipements-culturels\.csv$"),
    "fibre.csv": ("dg", "691dba38a5d5e13a5f63418f", r"indicateur-france-tres-haut-debit.*\.csv$"),
    "dot": ("dgn", "6176785207139a929a2776fe", r"investissement-local-(20[2-9]\d)\.csv$", "dot"),
    "fv": ("dgn", "66a215a463a9da4fb801b8cf", r"/fonds-vert-(20\d\d)-export\.csv$", "fv"),
    "qpv.zip": ("dg", "5a561801c751df42d7fca9b6", r"qpv-\d{4}-geojson\.zip$"),
    "pvd.csv": ("dg", "5fc1259b703620ed60a49d97", r"liste-pvd-com.*\.csv$"),
    "crte.csv": ("dg", "60799532757dbdef335c00c5", r"liste-crte-com.*\.csv$"),
    "gaspar.zip": "http://files.georisques.fr/GASPAR/gaspar.zip",
    "bpe.zip": ("insee", "DS_BPE"),
    "salaires.zip": ("insee", "DS_BTS_SAL_EQTP_SEX_PCS"),
    "tourisme.zip": ("insee", "DS_TOUR_CAP"),
    "creations.zip": ("insee", "DS_SIDE_CREA_COM"),
    "annuaire.csv": EDUC + "/fr-en-annuaire-education/exports/csv?use_labels=false",
    "ips_ecoles.csv": EDUC + "/fr-en-ips-ecoles-ap2022/exports/csv?use_labels=false",
    "ips_colleges.csv": EDUC + "/fr-en-ips-colleges-ap2023/exports/csv?use_labels=false",
    "ips_lycees.csv": EDUC + "/fr-en-ips-lycees-ap2023/exports/csv?use_labels=false",
    "hlm.csv": "https://opendata.caissedesdepots.fr/api/explore/v2.1/catalog/datasets/logements-sociaux-dans-les-communes/exports/csv?use_labels=false",
    "gares_freq.csv": SNCF + "/frequentation-gares/exports/csv?use_labels=false",
    "gares.csv": SNCF + "/gares-de-voyageurs/exports/csv?use_labels=false",
    "dgf_communes.csv": OFGL + "/dotations-communes/exports/csv?" + urlencode({
        "select": "exercice,code_insee,variable,valeur",
        "where": "variable in ('Montant Dotation DGF','Montant Dotation forfaitaire','Montant Dotation DSR','Montant Dotation DSU',"
                 "'Montant Dotation DNP','Potentiel financier','Population DGF')"}),
    "dgf_gfp.csv": OFGL + "/dotations-gfp/exports/csv?" + urlencode({
        "select": "exercice,siren,variable,valeur",
        "where": "variable in ('Montant DGF','Montant Dotation intercommunalité','Montant Dotation de compensation','Population DGF')"}),
    "dgf_dep.csv": OFGL + "/dotations-departements/exports/csv?" + urlencode({
        "select": "exercice,code_departement,population,variable,valeur", "where": "categorie='DGF' and unite='euros'"}),
    # comptes consolidés des communes : les deux derniers exercices publiés (le plus récent est retenu par commune)
    "finances_communes.csv": OFGL + "/ofgl-base-communes-consolidee/exports/csv?" + urlencode({
        "select": "exer,insee,agregat,montant,ptot",
        "where": f"exer >= date'{datetime.date.today().year - 2}' and agregat in (" + ",".join(f'"{a}"' for a in AGREGATS_FIN) + ")"}),
    # répertoire électoral unique (INSEE, 2022) : adresses rattachées à chaque bureau de vote — fichiers figés
    "reu_adresses.parquet": S_REU + "/20230626-135723/table-adresses-reu.parquet",
    "reu_bv.parquet": S_REU + "/20230626-135809/table-bv-reu.parquet",
    "zonages.zip": ("annee", "https://www.insee.fr/fr/statistiques/fichier/7671844/table-appartenance-geo-communes-{annee}.zip"),
}
NIVEAUX = "('COM', 'EPCI', 'DEP', 'REG', 'FRANCE')"
INFOS = {}  # nom de fichier -> précisions sur la version téléchargée (année, date de mise à jour)


def resoudre(nom, spec):
    """Renvoie la liste [(fichier local, adresse)] à télécharger pour une entrée de FICHIERS."""
    if isinstance(spec, str):
        return [(nom, spec)]
    if spec[0] == "annee":  # adresse datée : on prend l'année la plus récente qui répond
        an = datetime.date.today().year + 1
        for annee in range(an, an - 4, -1):
            url = spec[1].format(annee=annee)
            r = requests.get(url, stream=True, timeout=120, headers=UA)
            ok = r.status_code == 200 and "zip" in (r.headers.get("content-type") or "")
            r.close()
            if ok:
                INFOS[nom] = {"annee": annee}
                return [(nom, url)]
        raise RuntimeError(f"Aucun millésime trouvé pour {nom}")
    if spec[0] == "insee":
        an = datetime.date.today().year + 1
        for annee in range(an, an - 5, -1):
            url = f"https://api.insee.fr/melodi/file/{spec[1]}/{spec[1]}_{annee}_CSV_FR"
            r = requests.get(url, stream=True, timeout=120, headers=UA)
            ok = r.status_code == 200 and int(r.headers.get("content-length") or 1e6) > 10000
            r.close()
            if ok:
                INFOS[nom] = {"annee": annee}
                return [(nom, url)]
        raise RuntimeError(f"Aucun millésime trouvé pour {spec[1]}")
    res = requests.get(f"https://www.data.gouv.fr/api/1/datasets/{spec[1]}/", timeout=120, headers=UA).json()["resources"]
    res = sorted((r for r in res if re.search(spec[2], r["url"])), key=lambda r: r.get("last_modified") or "", reverse=True)
    if not res:
        raise RuntimeError(f"Aucune ressource ne correspond à {spec[2]} dans le jeu {spec[1]}")
    if spec[0] == "dg":
        INFOS[nom] = {"maj": (res[0].get("last_modified") or "")[:10]}
        return [(nom, res[0]["url"])]
    vus, out = set(), []
    for r in res:  # un fichier par année, la version la plus récente de chacune
        annee = re.search(spec[2], r["url"]).group(1)
        if annee not in vus:
            vus.add(annee)
            out.append((f"{spec[3]}{annee}.csv", r["url"]))
    return out


def telecharger(forcer=False):
    RAW.mkdir(parents=True, exist_ok=True)
    for nom, spec in FICHIERS.items():
        try:
            cibles = resoudre(nom, spec)
        except Exception as e:
            print(f"  ! {nom} : adresse non résolue ({e}) — fichier déjà présent conservé", flush=True)
            continue
        for fichier, url in cibles:
            dest = RAW / fichier
            if dest.exists() and dest.stat().st_size > 1000 and (not forcer or fichier in FIGES):
                continue
            print("  téléchargement", fichier, flush=True)
            try:
                with requests.get(url, stream=True, timeout=1800, headers=UA) as r:
                    r.raise_for_status()
                    tmp = dest.with_suffix(dest.suffix + ".part")
                    with open(tmp, "wb") as f:
                        for bloc in r.iter_content(1 << 20):
                            f.write(bloc)
                    if tmp.stat().st_size < 1000:
                        raise RuntimeError("fichier vide")
                    tmp.replace(dest)
                    if fichier.endswith(".zip") and (X / fichier[:-4]).exists():
                        shutil.rmtree(X / fichier[:-4])  # l'archive a changé : on réextraira
            except Exception as e:  # une source en panne ne bloque pas la mise à jour des autres
                print(f"  ! {fichier} : échec ({e}) — version précédente conservée", flush=True)
    f = RAW / "infos.json"  # on garde les précisions des fichiers dont l'adresse n'a pas pu être résolue cette fois-ci
    anciennes = json.loads(f.read_text()) if f.exists() else {}
    f.write_text(json.dumps({**anciennes, **INFOS}))


def extraire(nom):
    d = X / nom
    if not d.exists() or not any(d.rglob("*.*")):
        d.mkdir(parents=True, exist_ok=True)
        with zipfile.ZipFile(RAW / f"{nom}.zip") as z:
            z.extractall(d)
    return d


def un(motif):
    r = glob.glob(str(motif))
    if not r:
        raise FileNotFoundError(motif)
    return r[0]


def num(col):
    return f"try_cast(replace(cast({col} as varchar), ',', '.') as double)"


def reparer(s):
    """Corrige un libellé UTF-8 lu comme du Latin-1 (« coulÃ©es » → « coulées »)."""
    try:
        return s.encode("cp1252").decode("utf-8")
    except Exception:
        return s


def build():
    tmp = OUT.with_suffix(".tmp")
    if tmp.exists():
        tmp.unlink()
    c = duckdb.connect(str(tmp))
    c.execute(f"set memory_limit = '{os.environ.get('ATLAS_MEMOIRE', '3GB')}'")
    c.execute(f"set threads = {os.environ.get('ATLAS_THREADS', '4')}")
    (ROOT / "data" / "tmp").mkdir(exist_ok=True)
    c.execute(f"set temp_directory = '{ROOT / 'data' / 'tmp'}'")
    (ROOT / "data" / "ext").mkdir(exist_ok=True)  # extensions DuckDB dans le projet (l'utilisateur de service n'a pas de dossier personnel inscriptible)
    c.execute(f"set extension_directory = '{ROOT / 'data' / 'ext'}'")
    c.execute("install excel; load excel")
    R = str(RAW) + "/"

    def etape(nom, sql):
        c.execute(sql)
        n = c.execute(f"select count(*) from {nom}").fetchone()[0]
        print(f"  {nom:<12} {n:>10,}".replace(",", " "), flush=True)

    # ---- France services (points)
    etape("fs", f"""create table fs as
        select lpad(cast(insee_com as varchar), 5, '0') com, lib_fs nom, adresse, cast(code_postal as varchar) cp,
               {num('longitude')} lon, {num('latitude')} lat, format_fs format, telephone tel
        from read_csv_auto('{R}fs.csv', all_varchar=true) where {num('latitude')} is not null""")

    # ---- Délinquance enregistrée (SSMSI) ; valeurs non diffusées remplacées par l'estimation fournie
    etape("delinq", f"""create table delinq as
        select CODGEO_2026 com, cast(annee as integer) annee, indicateur indic,
               coalesce({num('nombre')}, {num('complement_info_nombre')}) n,
               est_diffuse = 'diff' diffuse, try_cast(insee_pop as integer) pop
        from '{R}delinquance.parquet'""")

    # ---- Accessibilité potentielle localisée (DREES)
    def feuille(f):
        with zipfile.ZipFile(RAW / f"{f}.xlsx") as z:
            return sorted(re.findall(r'<sheet [^>]*name="(APL \d{4})"', z.read("xl/workbook.xml").decode()))[-1]
    annee_apl = feuille("apl_mg")[-4:]

    def apl(f, col_pop):
        return (f"select A com, {num('C')} v, {num(col_pop)} p from read_xlsx('{R}{f}.xlsx', sheet='{feuille(f)}', "
                f"all_varchar=true, header=false, range='A11:H40000', stop_at_empty=false) where A is not null")
    c.execute(f"""create table apl as
        select com, mg.v mg, mg.p pop_mg, i.v inf, i.p pop_inf, s.v sf, s.p pop_sf, k.v kine, k.p pop_kine, d.v dent, d.p pop_dent
        from ({apl('apl_mg', 'G')}) mg
        left join ({apl('apl_inf', 'D')}) i using (com) left join ({apl('apl_sf', 'D')}) s using (com)
        left join ({apl('apl_kine', 'D')}) k using (com) left join ({apl('apl_dent', 'D')}) d using (com)""")
    print("  apl         ", c.execute("select count(*), round(avg(mg), 2) from apl").fetchone(), flush=True)

    # ---- Lieux et équipements culturels (Basilic)
    etape("culture", f"""create table culture as
        select lpad(cast(code_insee as varchar), 5, '0') com, Nom nom, "Type équipement ou lieu" type,
               "Label et appellation" label, {num('Longitude')} lon, {num('Latitude')} lat
        from read_csv_auto('{R}basilic.csv', all_varchar=true, sample_size=-1)
        where code_insee is not null and coalesce(Demographie_AP, 'Actif') = 'Actif'""")

    # ---- Fibre optique (France Très Haut Débit)
    etape("fibre", f"""create table fibre as
        select insee_com com, sum({num('locaux_arcep')}) locaux, sum({num('locaux_ftth')}) ftth, max(trimestre) trimestre
        from read_csv_auto('{R}fibre.csv', all_varchar=true) group by 1""")

    # ---- Dotations d'investissement de l'État (DGCL)
    etape("dot", f"""create table dot as
        select cast(exercice as integer) annee, dispositif, beneficiaire_type type, beneficiaire_siren siren,
               case when beneficiaire_dep like '0%' then substr(beneficiaire_dep, 2) else beneficiaire_dep end dep,
               nullif(beneficiaire_code_insee, '') com, beneficiaire_nom nom, intitule,
               {num('cout_ht')} cout, {num('subvention')} subvention
        from read_csv_auto('{R}dot20*.csv', all_varchar=true, union_by_name=true)
        where {num('subvention')} is not null""")

    # ---- Fonds vert
    etape("fv", f"""create table fv as
        select cast(regexp_extract(filename, 'fv(\\d{{4}})', 1) as integer) annee, code_commune com, code_departement dep,
               nom_du_projet projet, coalesce(demarche, nom_demarche_ds) demarche,
               coalesce(raison_sociale_beneficiaire, nom_beneficiaire_principal) beneficiaire, {num('montant_engage')} montant
        from read_csv_auto('{R}fv20*.csv', all_varchar=true, union_by_name=true, filename=true)
        where {num('montant_engage')} is not null""")

    # ---- Quartiers prioritaires de la politique de la ville (périmètres 2024)
    # plusieurs fichiers en WGS84 dans l'archive (France entière, Polynésie seule) : on prend le plus gros
    g = json.load(open(max(glob.glob(str(extraire("qpv") / "GEOJSON" / "*WGS84*.geojson")), key=os.path.getsize), encoding="utf-8"))

    def arrondir(o):
        return [arrondir(x) for x in o] if isinstance(o[0], list) else [round(o[0], 5), round(o[1], 5)]
    lignes = []
    for f in g["features"]:
        p, geom = f["properties"], f["geometry"]
        if not geom:
            continue
        lignes.append((p["code_qp"], p["lib_qp"], str(p["insee_com"]).zfill(5), str(p["insee_dep"]).zfill(2),
                       json.dumps({"type": geom["type"], "coordinates": arrondir(geom["coordinates"])}, separators=(",", ":"))))
    c.execute("create table qpv (code varchar, nom varchar, com varchar, dep varchar, geom varchar)")
    c.executemany("insert into qpv values (?, ?, ?, ?, ?)", lignes)
    print(f"  qpv          {len(lignes):>10}", flush=True)

    # ---- Programmes de l'ANCT actualisés
    etape("pvd", f"create table pvd as select insee_com com, id_pvd, date_signature from read_csv_auto('{R}pvd.csv', all_varchar=true)")
    etape("crte", f"create table crte as select insee_com com, id_crte, lib_crte from read_csv_auto('{R}crte.csv', all_varchar=true)")

    # ---- Risques (GASPAR) : arrêtés de catastrophe naturelle et plans de prévention opposables
    gz = extraire("gaspar")
    etape("catnat", f"""create table catnat as
        select distinct code_commune com, lib_risque_jo risque, cast(date_debut as date) debut, cast(date_fin as date) fin,
               cast(date_publication_jo as date) publication
        from read_csv_auto('{un(gz / 'catnat*.csv')}', all_varchar=true) where code_commune is not null""")
    for (lib,) in c.execute("select distinct risque from catnat").fetchall():
        if lib and reparer(lib) != lib:
            c.execute("update catnat set risque = ? where risque = ?", [reparer(lib), lib])
    etape("pprn", f"""create table pprn as
        select distinct "CODE INSEE COMMUNE" com, "LIBELLE PROCEDURE" nom,
               coalesce("LIBELLE RISQUE 2", "LIBELLE RISQUE 1") risque, try_cast(APPROBATION as date) approbation
        from read_csv_auto('{un(gz / 'pprn*.csv')}', all_varchar=true) where "LIBELLE ETAT" = 'Opposable'""")
    for col in ("nom", "risque"):
        for (lib,) in c.execute(f"select distinct {col} from pprn").fetchall():
            if lib and reparer(lib) != lib:
                c.execute(f"update pprn set {col} = ? where {col} = ?", [reparer(lib), lib])

    # ---- INSEE : équipements (BPE), salaires, hébergement touristique, créations d'entreprises
    d = extraire("bpe")
    etape("bpe", f"""create table bpe as
        select GEO_OBJECT niveau, GEO code, FACILITY_TYPE type, cast(OBS_VALUE as integer) n
        from read_csv_auto('{un(d / '*_data.csv')}', all_varchar=true)
        where GEO_OBJECT in {NIVEAUX} and FACILITY_TYPE <> '_T' and BPE_MEASURE = 'FACILITIES' and {num('OBS_VALUE')} > 0""")
    etape("bpe_types", f"""create table bpe_types as select distinct COD_MOD type, LIB_MOD nom
        from read_csv_auto('{un(d / '*_metadata.csv')}', all_varchar=true) where COD_VAR = 'FACILITY_TYPE' and COD_MOD <> '_T'""")
    d = extraire("salaires")
    etape("salaires", f"""create table salaires as
        select GEO_OBJECT niveau, GEO code, SEX sexe, PCS_ESE pcs, cast(TIME_PERIOD as integer) annee, {num('OBS_VALUE')} v
        from read_csv_auto('{un(d / '*_data.csv')}', all_varchar=true)
        where GEO_OBJECT in {NIVEAUX} and {num('OBS_VALUE')} is not null
        qualify TIME_PERIOD = max(TIME_PERIOD) over ()""")
    d = extraire("tourisme")
    etape("tourisme", f"""create table tourisme as
        select GEO_OBJECT niveau, GEO code, ACTIVITY activite, TOUR_MEASURE mesure, cast(TIME_PERIOD as integer) annee, {num('OBS_VALUE')} v
        from read_csv_auto('{un(d / '*_data.csv')}', all_varchar=true)
        where GEO_OBJECT in {NIVEAUX} and UNIT_LOC_RANKING = '_T' and L_STAY = '_T' and {num('OBS_VALUE')} > 0
        qualify TIME_PERIOD = max(TIME_PERIOD) over ()""")
    d = extraire("creations")
    etape("creations", f"""create table creations as
        select GEO_OBJECT niveau, GEO code, cast(TIME_PERIOD as integer) annee, ACTIVITY activite, LEGAL_FORM forme, cast(OBS_VALUE as integer) n
        from read_csv_auto('{un(d / '*_data.csv')}', all_varchar=true)
        where GEO_OBJECT in {NIVEAUX} and SIDE_MEASURE = 'BURE' and {num('OBS_VALUE')} > 0
          and (ACTIVITY = '_T' or LEGAL_FORM = '_T')
        qualify (ACTIVITY = '_T' and LEGAL_FORM = '_T') or TIME_PERIOD = max(TIME_PERIOD) over ()""")

    # ---- Éducation : annuaire des établissements et indices de position sociale
    etape("etabs", f"""create table etabs as
        select code_commune com, identifiant_de_l_etablissement uai, nom_etablissement nom, type_etablissement type,
               statut_public_prive statut, coalesce(appartenance_education_prioritaire, '') rep,
               {num('longitude')} lon, {num('latitude')} lat
        from read_csv_auto('{R}annuaire.csv', all_varchar=true, sample_size=-1)
        where etat = 'OUVERT' and type_etablissement in ('Ecole', 'Collège', 'Lycée')""")

    def ips(f, niveau, col):
        return (f"select code_insee_de_la_commune com, uai, '{niveau}' niveau, secteur, {num(col)} ips, rentree_scolaire rentree "
                f"from read_csv_auto('{R}{f}.csv', all_varchar=true, sample_size=-1) "
                f"where {num(col)} is not null qualify rentree_scolaire = max(rentree_scolaire) over ()")
    etape("ips", f"""create table ips as {ips('ips_ecoles', 'ecole', 'ips')} union all {ips('ips_colleges', 'college', 'ips')}
        union all {ips('ips_lycees', 'lycee', 'ips_etab')}""")

    # ---- Logement social (Caisse des Dépôts, d'après le RPLS) et gares de voyageurs (SNCF)
    etape("hlm", f"""create table hlm as select code_commune com, {num('taux_de_logements_sociaux')} taux
        from read_csv_auto('{R}hlm.csv', all_varchar=true, sample_size=-1, max_line_size=40000000)
        where {num('taux_de_logements_sociaux')} is not null""")
    col_voy = max(r[0] for r in c.execute(f"describe select * from read_csv_auto('{R}gares_freq.csv', all_varchar=true)").fetchall()
                  if re.fullmatch(r"total_voyageurs_\d{4}", r[0]))
    etape("gares", f"""create table gares as
        select g.codeinsee com, g.nom, {num("split_part(g.position_geographique, ',', 2)")} lon,
               {num("split_part(g.position_geographique, ',', 1)")} lat, f.segmentation_marketing segment, {num('f.' + col_voy)} voyageurs
        from read_csv_auto('{R}gares.csv', all_varchar=true) g
        left join read_csv_auto('{R}gares_freq.csv', all_varchar=true) f on contains(g.codes_uic, f.code_uic_complet)
        where g.codeinsee is not null qualify row_number() over (partition by g.id order by voyageurs desc nulls last) = 1""")

    # ---- Dotation globale de fonctionnement (OFGL d'après la DGCL) : communes, intercommunalités, départements
    VARS = {"Montant Dotation DGF": "dgf", "Montant DGF": "dgf", "Montant DGF notifiée totale": "dgf",
            "Montant Dotation forfaitaire": "forfaitaire", "Montant Dotation DSR": "dsr", "Montant Dotation DSU": "dsu",
            "Montant Dotation DNP": "dnp", "Potentiel financier": "potfin", "Population DGF": "pop",
            "Montant Dotation intercommunalité": "interco", "Montant Dotation de compensation": "compensation",
            "Montant Dotation de fonctionnement minimale": "dfm", "Montant Dotation de péréquation urbaine": "dpu"}
    cas = "case variable " + " ".join(f"when '{k}' then '{v}'" for k, v in VARS.items()) + " end"

    def dgf(f, niveau, col):
        return (f"select '{niveau}' niveau, cast({col} as varchar) code, cast(exercice as integer) annee, {cas} variable, "
                f"{num('valeur')} valeur from read_csv_auto('{R}{f}.csv', all_varchar=true, delim=';') where {cas} is not null")
    etape("dgf", f"""create table dgf as {dgf('dgf_communes', 'com', 'code_insee')} union all {dgf('dgf_gfp', 'epci', 'siren')}
        union all {dgf('dgf_dep', 'dep', 'code_departement')}
        union all select distinct 'dep', code_departement, cast(exercice as integer), 'pop', {num('population')}
                  from read_csv_auto('{R}dgf_dep.csv', all_varchar=true, delim=';')""")

    # ---- Comptes des communes (OFGL) : dernier exercice disponible pour chaque commune
    etape("finances", f"""create table finances as
        select insee code, cast(exer as integer) annee, agregat, sum({num('montant')}) montant, max({num('ptot')}) pop
        from read_csv_auto('{R}finances_communes.csv', all_varchar=true, delim=';') where insee is not null
        group by 1, 2, 3 qualify annee = max(annee) over (partition by code)""")

    # ---- Bureaux de vote : rues, point central et lieu de vote (mode campagne)
    etape("bv_voies", f"""create table bv_voies as
        select b.id_brut_miom bv,
               trim(regexp_replace(regexp_replace(a.geo_adresse, ' \\d{{5}} .*$', ''), '^\\d+\\s*(bis|ter|quater|[a-z])?\\s+', '', 'i')) voie,
               sum(a.nb_adresses) n
        from '{R}reu_adresses.parquet' a join '{R}reu_bv.parquet' b on b.id_brut_reu = a.id_brut_bv_reu
        where a.geo_adresse is not null and b.id_brut_miom is not null group by 1, 2""")
    etape("bv_centres", f"""create table bv_centres as
        select b.id_brut_miom bv, sum(a.longitude * a.nb_adresses) / sum(a.nb_adresses) lon,
               sum(a.latitude * a.nb_adresses) / sum(a.nb_adresses) lat, sum(a.nb_adresses) n,
               any_value(b.libelle_reu) lieu, any_value(trim(coalesce(b.num_voie_reu, '') || ' ' || coalesce(b.voie_reu, ''))) adresse
        from '{R}reu_adresses.parquet' a join '{R}reu_bv.parquet' b on b.id_brut_reu = a.id_brut_bv_reu
        where a.longitude is not null and b.id_brut_miom is not null and a.nb_adresses > 0 group by 1""")

    # ---- Profil social des bureaux de vote (calculé à part par scripts/build_iris.py)
    if (RAW / "bv_profil.parquet").exists():
        etape("bv_profil", f"create table bv_profil as select * from '{R}bv_profil.parquet'")
        c.execute("create index ix_bv_profil on bv_profil (bv)")

    # ---- Zonages : rattachement de chaque commune aux découpages supra-communaux (INSEE)
    fz = un(extraire("zonages") / "*.xlsx")

    def feuille_z(nom, cols):
        return (f"select {cols} from read_xlsx('{fz}', sheet='{nom}', all_varchar=true, header=false, range='A7:N40000', "
                f"stop_at_empty=false) where A is not null")
    cols_z = "A zcom, C zdep, E zreg, F epci, H arr, I canton, J ze, L aav, M bassin"
    etape("zonage", f"create table zonage as {feuille_z('COM', cols_z)} union all {feuille_z('ARM', cols_z)}")
    etape("zones", f"""create table zones as
        select case A when 'ARR' then 'arr' when 'CANOV' then 'canton' when 'ZE2020' then 'ze' when 'AAV2020' then 'aav' when 'BV2022' then 'bassin' else 'epci' end type, B code, C nom
        from ({feuille_z('Zones_supra_communales', 'A, B, C')}) where A in ('ARR', 'CANOV', 'ZE2020', 'AAV2020', 'BV2022', 'EPCI')""")

    # ---- Millésime de chaque source, affiché dans l'application
    infos = json.loads((RAW / "infos.json").read_text()) if (RAW / "infos.json").exists() else {}

    def an(sql):
        return str(c.execute(sql).fetchone()[0])

    def maj(f):
        return (infos.get(f) or {}).get("maj") or datetime.date.fromtimestamp((RAW / f).stat().st_mtime).isoformat()
    periode = lambda t: an(f"select min(annee) || '-' || max(annee) from {t}")  # noqa: E731
    sources = [
        ("fs", "Structures France services", "ANCT", "mise à jour du " + maj("fs.csv")),
        ("delinq", "Délinquance enregistrée", "Ministère de l'Intérieur (SSMSI)", an("select max(annee) from delinq")),
        ("apl", "Accessibilité potentielle localisée aux soins", "DREES", annee_apl),
        ("culture", "Lieux et équipements culturels (Basilic)", "Ministère de la Culture", "mise à jour du " + maj("basilic.csv")),
        ("fibre", "Déploiement de la fibre", "ANCT", an("select max(trimestre) from fibre")),
        ("dot", "Dotations d'investissement de l'État", "DGCL", periode("dot")),
        ("fv", "Fonds vert", "Ministère de la Transition écologique", periode("fv")),
        ("qpv", "Quartiers prioritaires de la politique de la ville", "ANCT", "périmètres 2024"),
        ("pvd", "Petites villes de demain", "ANCT", "mise à jour du " + maj("pvd.csv")),
        ("crte", "Contrats de relance et de transition écologique", "ANCT", "mise à jour du " + maj("crte.csv")),
        ("catnat", "Catastrophes naturelles et plans de prévention (GASPAR)", "Géorisques",
         "jusqu'au " + an("select max(publication) from catnat")),
        ("bpe", "Base permanente des équipements", "INSEE", str((infos.get("bpe.zip") or {}).get("annee", ""))),
        ("salaires", "Salaires du secteur privé", "INSEE", an("select max(annee) from salaires")),
        ("tourisme", "Capacités d'hébergement touristique", "INSEE", an("select max(annee) from tourisme")),
        ("creations", "Créations d'entreprises", "INSEE", an("select max(annee) from creations")),
        ("etabs", "Annuaire de l'éducation", "Éducation nationale", "extraction du " + maj("annuaire.csv")),
        ("ips", "Indices de position sociale", "Éducation nationale", "rentrée " + an("select max(rentree) from ips where niveau = 'college'")),
        ("hlm", "Taux de logements sociaux", "Caisse des Dépôts (RPLS)", "extraction du " + maj("hlm.csv")),
        ("gares", "Gares et fréquentation", "SNCF", col_voy[-4:]),
        ("dgf", "Dotation globale de fonctionnement", "OFGL d'après la DGCL", periode("dgf")),
        ("finances", "Comptes consolidés des communes", "OFGL", an("select mode(annee) from finances")),
        ("zonage", "Zonages (cantons, arrondissements, bassins de vie, zones d'emploi…)", "INSEE",
         "géographie " + str((infos.get("zonages.zip") or {}).get("annee", ""))),
    ]
    c.execute("create table sources (cle varchar, nom varchar, producteur varchar, millesime varchar)")
    c.executemany("insert into sources values (?, ?, ?, ?)", sources)

    c.execute("create index ix_zonage on zonage (zcom)")
    c.execute("create index ix_dgf on dgf (niveau, code)")
    c.execute("create index ix_bv_voies on bv_voies (bv)")
    c.execute("create index ix_bv_centres on bv_centres (bv)")
    c.execute("create index ix_finances on finances (code)")
    for t, cols in {"etabs": "com", "ips": "com", "hlm": "com", "gares": "com", "fs": "com", "delinq": "com", "apl": "com", "culture": "com", "fibre": "com", "dot": "com", "fv": "com",
                    "qpv": "com", "catnat": "com", "pprn": "com", "bpe": "niveau, code", "salaires": "niveau, code",
                    "tourisme": "niveau, code", "creations": "niveau, code", "pvd": "com", "crte": "com"}.items():
        c.execute(f"create index ix_{t} on {t} ({cols})")
    # Garde-fou : une source tronquée ou dont le format a changé ne doit pas remplacer une base saine
    MINIMUMS = {"fs": 2000, "delinq": 3000000, "apl": 30000, "culture": 50000, "fibre": 30000, "dot": 80000, "fv": 15000,
                "qpv": 1300, "pvd": 1200, "crte": 25000, "catnat": 150000, "pprn": 8000, "bpe": 600000, "salaires": 50000,
                "tourisme": 20000, "creations": 300000, "etabs": 50000, "ips": 30000, "hlm": 30000, "gares": 2000, "zonage": 34000, "zones": 4000, "dgf": 1500000, "finances": 250000, "bv_voies": 1000000, "bv_centres": 50000}
    trop_peu = {t: n for t, m in MINIMUMS.items() if (n := c.execute(f"select count(*) from {t}").fetchone()[0]) < m}
    if trop_peu:
        c.close()
        tmp.unlink()
        sys.exit(f"Base non remplacée : tables anormalement petites {trop_peu}")
    c.execute("create table meta as select current_date d")
    c.execute("checkpoint")
    c.close()
    tmp.replace(OUT)
    print(f"Base écrite : {OUT} ({OUT.stat().st_size / 1e6:.0f} Mo)")


if __name__ == "__main__":
    if "--sans-telechargement" not in sys.argv:
        telecharger(forcer="--maj" in sys.argv)
    build()
    if "--maj" in sys.argv and X.exists():
        shutil.rmtree(X)  # les archives extraites (plusieurs Go) ne servent plus une fois la base écrite
