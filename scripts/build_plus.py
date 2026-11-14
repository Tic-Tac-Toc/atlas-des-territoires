#!/usr/bin/env python3
"""Construit data/plus.duckdb : données complémentaires repérées sur data.gouv.fr.

Services (France services, équipements BPE, lieux culturels, santé APL, fibre), sécurité (délinquance),
risques (GASPAR), aides de l'État (dotations d'investissement, Fonds vert), zonages (QPV, PVD, CRTE),
et compléments INSEE (salaires, créations d'entreprises, hébergement touristique).

Base séparée de atlas.duckdb, attachée en lecture seule par l'application : on peut la reconstruire
sans toucher à la base principale.   Usage : python scripts/build_plus.py [--sans-telechargement]
"""
import glob
import json
import os
import sys
import zipfile
from pathlib import Path

import duckdb
import requests

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "plus"
X = RAW / "x"
OUT = ROOT / "data" / "plus.duckdb"
S = "https://static.data.gouv.fr/resources"
DREES = "https://data.drees.solidarites-sante.gouv.fr/api/v2/catalog/datasets/530_l-accessibilite-potentielle-localisee-apl/attachments"
DOT = S + "/projets-finances-par-les-dotations-de-soutien-a-linvestissement-des-collectivites-territoriales"
FV = S + "/fonds-vert-liste-des-projets-subventionnes"
MELODI = "https://api.insee.fr/melodi/file"

FICHIERS = {
    "fs.csv": S + "/liste-des-structures-labellisees-france-services/20261114-190004/liste-fs-20261114.csv",
    "delinquance.parquet": S + "/bases-statistiques-communale-departementale-et-regionale-de-la-delinquance-enregistree-par-la-police-et-la-gendarmerie-nationales/20260709-120017/donnee-comm-data.gouv-parquet-2025-geographie2026-produit-le2026-06-25.parquet",
    "apl_mg.xlsx": DREES + "/indicateur_d_apl_aux_medecins_generalistes_xlsx",
    "apl_inf.xlsx": DREES + "/indicateur_d_apl_aux_infirmiers_xlsx",
    "apl_sf.xlsx": DREES + "/indicateur_d_apl_aux_sages_femmes_xlsx",
    "apl_kine.xlsx": DREES + "/indicateur_d_apl_aux_kinesitherapeutes_xlsx",
    "apl_dent.xlsx": DREES + "/indicateur_d_apl_aux_chirurgiens_dentistes_xlsx",
    "basilic.csv": S + "/base-des-lieux-et-equipements-culturels-basilic/20260218-084338/base-des-lieux-et-des-equipements-culturels.csv",
    "fibre.csv": S + "/indicateur-france-tres-haut-debit-etat-des-deploiements-de-la-fibre-optique-et-decommissionnement-du-cuivre/20260924-160110/indicateur-france-tres-haut-debit-ftth-cu.csv",
    "dot2025.csv": DOT + "/20260724-142021/dgcl-liste-projets-dotations-investissement-local-2025.csv",
    "dot2024.csv": DOT + "/20250721-173636/dgcl-liste-projets-dotations-investissement-local-2024.csv",
    "dot2023.csv": DOT + "/20240625-090908/dgcl-liste-projets-dotations-investissement-local-2023.csv",
    "dot2022.csv": DOT + "/20240625-091205/dgcl-liste-projets-dotations-investissement-local-2022.csv",
    "dot2021.csv": DOT + "/20240625-091143/dgcl-liste-projets-dotations-investissement-local-2021.csv",
    "dot2020.csv": DOT + "/20240625-091129/dgcl-liste-projets-dotations-investissement-local-2020.csv",
    "fv2025.csv": FV + "/20260622-085623/fonds-vert-2025-export.csv",
    "fv2024.csv": FV + "/20250731-095516/fonds-vert-2024-export.csv",
    "fv2023.csv": FV + "-en-2023/20240731-110636/fonds-vert-2023-export.csv",
    "qpv.zip": S + "/quartiers-prioritaires-de-la-politique-de-la-ville-qpv/20260115-204323/qpv-2024-geojson.zip",
    "pvd.csv": S + "/programme-petites-villes-de-demain/20260819-140115/liste-pvd-com2026-20260819.csv",
    "crte.csv": S + "/contrat-de-relance-et-de-transition-ecologique/20250924-161907/liste-crte-com2025-20250717.csv",
    "gaspar.zip": "http://files.georisques.fr/GASPAR/gaspar.zip",
    "DS_BPE_2025.zip": MELODI + "/DS_BPE/DS_BPE_2025_CSV_FR",
    "DS_BTS_SAL_EQTP_SEX_PCS_2024.zip": MELODI + "/DS_BTS_SAL_EQTP_SEX_PCS/DS_BTS_SAL_EQTP_SEX_PCS_2024_CSV_FR",
    "DS_TOUR_CAP_2026.zip": MELODI + "/DS_TOUR_CAP/DS_TOUR_CAP_2026_CSV_FR",
    "DS_SIDE_CREA_COM_2025.zip": MELODI + "/DS_SIDE_CREA_COM/DS_SIDE_CREA_COM_2025_CSV_FR",
}
NIVEAUX = "('COM', 'EPCI', 'DEP', 'REG', 'FRANCE')"


def telecharger():
    RAW.mkdir(parents=True, exist_ok=True)
    for nom, url in FICHIERS.items():
        dest = RAW / nom
        if dest.exists() and dest.stat().st_size > 1000:
            continue
        print("  téléchargement", nom, flush=True)
        with requests.get(url, stream=True, timeout=1800, headers={"User-Agent": "atlas-territoires/1.0"}) as r:
            r.raise_for_status()
            tmp = dest.with_suffix(dest.suffix + ".part")
            with open(tmp, "wb") as f:
                for bloc in r.iter_content(1 << 20):
                    f.write(bloc)
            tmp.rename(dest)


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
    def apl(f, col_pop):
        return (f"select A com, {num('C')} v, {num(col_pop)} p from read_xlsx('{R}{f}.xlsx', sheet='APL 2024', "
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
    g = json.load(open(un(extraire("qpv") / "GEOJSON" / "*WGS84*.geojson"), encoding="utf-8"))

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
    d = extraire("DS_BPE_2025")
    etape("bpe", f"""create table bpe as
        select GEO_OBJECT niveau, GEO code, FACILITY_TYPE type, cast(OBS_VALUE as integer) n
        from read_csv_auto('{un(d / '*_data.csv')}', all_varchar=true)
        where GEO_OBJECT in {NIVEAUX} and FACILITY_TYPE <> '_T' and BPE_MEASURE = 'FACILITIES' and {num('OBS_VALUE')} > 0""")
    etape("bpe_types", f"""create table bpe_types as select distinct COD_MOD type, LIB_MOD nom
        from read_csv_auto('{un(d / '*_metadata.csv')}', all_varchar=true) where COD_VAR = 'FACILITY_TYPE' and COD_MOD <> '_T'""")
    d = extraire("DS_BTS_SAL_EQTP_SEX_PCS_2024")
    etape("salaires", f"""create table salaires as
        select GEO_OBJECT niveau, GEO code, SEX sexe, PCS_ESE pcs, cast(TIME_PERIOD as integer) annee, {num('OBS_VALUE')} v
        from read_csv_auto('{un(d / '*_data.csv')}', all_varchar=true)
        where GEO_OBJECT in {NIVEAUX} and {num('OBS_VALUE')} is not null
        qualify TIME_PERIOD = max(TIME_PERIOD) over ()""")
    d = extraire("DS_TOUR_CAP_2026")
    etape("tourisme", f"""create table tourisme as
        select GEO_OBJECT niveau, GEO code, ACTIVITY activite, TOUR_MEASURE mesure, cast(TIME_PERIOD as integer) annee, {num('OBS_VALUE')} v
        from read_csv_auto('{un(d / '*_data.csv')}', all_varchar=true)
        where GEO_OBJECT in {NIVEAUX} and UNIT_LOC_RANKING = '_T' and L_STAY = '_T' and {num('OBS_VALUE')} > 0
        qualify TIME_PERIOD = max(TIME_PERIOD) over ()""")
    d = extraire("DS_SIDE_CREA_COM_2025")
    etape("creations", f"""create table creations as
        select GEO_OBJECT niveau, GEO code, cast(TIME_PERIOD as integer) annee, ACTIVITY activite, LEGAL_FORM forme, cast(OBS_VALUE as integer) n
        from read_csv_auto('{un(d / '*_data.csv')}', all_varchar=true)
        where GEO_OBJECT in {NIVEAUX} and SIDE_MEASURE = 'BURE' and {num('OBS_VALUE')} > 0
          and ((ACTIVITY = '_T' and LEGAL_FORM = '_T') or (TIME_PERIOD = '2025' and (ACTIVITY = '_T' or LEGAL_FORM = '_T')))""")

    for t, cols in {"fs": "com", "delinq": "com", "apl": "com", "culture": "com", "fibre": "com", "dot": "com", "fv": "com",
                    "qpv": "com", "catnat": "com", "pprn": "com", "bpe": "niveau, code", "salaires": "niveau, code",
                    "tourisme": "niveau, code", "creations": "niveau, code", "pvd": "com", "crte": "com"}.items():
        c.execute(f"create index ix_{t} on {t} ({cols})")
    c.execute("create table meta as select current_date d")
    c.execute("checkpoint")
    c.close()
    tmp.replace(OUT)
    print(f"Base écrite : {OUT} ({OUT.stat().st_size / 1e6:.0f} Mo)")


if __name__ == "__main__":
    if "--sans-telechargement" not in sys.argv:
        telecharger()
    build()
