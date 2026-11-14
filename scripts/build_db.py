#!/usr/bin/env python
"""Télécharge les données publiques et construit la base locale data/atlas.duckdb.

Usage :  .venv/bin/python scripts/build_db.py [--refresh]
  --refresh : re-télécharge les fichiers même s'ils existent déjà.
"""
import json
import os
import sys
import time
from pathlib import Path

import duckdb
import requests

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw"
DB = ROOT / "data" / "atlas.duckdb"
RAW.mkdir(parents=True, exist_ok=True)
REFRESH = "--refresh" in sys.argv
UA = {"User-Agent": "Mozilla/5.0 (compatible; atlas-territoires)"}

ELEC = "https://data-pipeline-open.s3.sbg.io.cloud.ovh.net/elections"
GEO = "https://geo.api.gouv.fr"
DATAGOUV = "https://www.data.gouv.fr/api/1/datasets"

RNE_FILES = {  # table -> motif du nom de fichier dans le jeu RNE
    "maires": "elus-maire-mai",
    "cm": "elus-conseiller-municipal-cm",
    "epci_elus": "elus-conseiller-communautaire-epci",
    "cd": "elus-conseiller-departemental-cd",
    "cr": "elus-conseiller-regional-cr",
    "senateurs": "elus-senateur-sen",
    "deputes": "elus-depute-dep",
    "rpe": "elus-representant-parlement-europeen-rpe",
}


def connexion(chemin=":memory:"):
    """Connexion DuckDB, bornée en mémoire si ATLAS_MEMOIRE est défini (petit serveur)."""
    c = duckdb.connect(str(chemin))
    tmp = ROOT / "data" / "tmp"
    tmp.mkdir(parents=True, exist_ok=True)
    c.execute(f"set temp_directory = '{tmp.as_posix()}'")
    if os.environ.get("ATLAS_MEMOIRE"):
        c.execute(f"set memory_limit = '{os.environ['ATLAS_MEMOIRE']}'")
        c.execute("set preserve_insertion_order = false")
    if os.environ.get("ATLAS_THREADS"):
        c.execute(f"set threads = {int(os.environ['ATLAS_THREADS'])}")
    return c


def download(url, dest, force=False):
    dest = RAW / dest
    if dest.exists() and dest.stat().st_size > 0 and not (REFRESH or force):
        return dest
    print(f"  ↓ {dest.name}")
    for attempt in range(4):
        try:
            with requests.get(url, headers=UA, stream=True, timeout=120) as r:
                r.raise_for_status()
                tmp = dest.with_suffix(dest.suffix + ".part")
                with open(tmp, "wb") as f:
                    for chunk in r.iter_content(1 << 20):
                        f.write(chunk)
                tmp.replace(dest)
            return dest
        except Exception as e:  # réseau capricieux : on réessaie
            print(f"    échec ({e}), nouvel essai…")
            time.sleep(3 * (attempt + 1))
    raise SystemExit(f"Impossible de télécharger {url}")


def fetch_all():
    print("Téléchargements")
    download(f"{ELEC}/general_results.parquet", "general_results.parquet")
    download(f"{ELEC}/candidats_results.parquet", "candidats_results.parquet")
    # RNE : les URL changent à chaque mise à jour, on les lit dans l'API data.gouv
    need = [m for m in RNE_FILES.values() if REFRESH or not (RAW / f"{m}.csv").exists()]
    if need:
        meta = requests.get(f"{DATAGOUV}/repertoire-national-des-elus-1/", headers=UA, timeout=60).json()
        for motif in need:
            url = next(r["url"] for r in meta["resources"] if motif in r["url"])
            download(url, f"{motif}.csv", force=True)
            time.sleep(1)
    download(f"{GEO}/communes?fields=nom,code,population,surface,centre,codeEpci,codeDepartement,codeRegion,codesPostaux"
             "", "communes.json")
    download(f"{GEO}/epcis?fields=nom,code,population,codesDepartements", "epcis.json")
    download(f"{GEO}/departements?fields=nom,code,codeRegion", "departements.json")
    download(f"{GEO}/regions?fields=nom,code", "regions.json")


INSEE_ZIP = "https://www.insee.fr/fr/statistiques/fichier/5359146/dossier_complet_csv.zip"
INSEE_TABLEAUX = ("POP_T1", "POP_T2", "EMP_T1", "EMP_T3", "EMP_T8", "FOR_T3", "LOG_T2", "LOG_T3", "REV_T1",
                  "ACT_G2", "RFD_G1", "FAM_T1")


def prepare_insee():
    """Dossier complet INSEE (8 Go décompressé) -> data/raw/insee.parquet (50 Mo), puis suppression du CSV."""
    dest = RAW / "insee.parquet"
    if dest.exists() and not REFRESH:
        return
    import zipfile
    print("INSEE : dossier complet (700 Mo à télécharger, 8 Go décompressés temporairement)")
    z = download(INSEE_ZIP, "dossier_complet_csv.zip", force=True)
    tmp = RAW / "insee"
    tmp.mkdir(exist_ok=True)
    with zipfile.ZipFile(z) as zf:
        zf.extractall(tmp)
    z.unlink()
    src = (tmp / "dossier_complet.csv").as_posix()
    liste = ",".join(f"'{t}'" for t in INSEE_TABLEAUX)
    connexion().execute(f"""copy (
        select distinct GEO_OBJECT niveau, GEO code, TIME_PERIOD::int annee, ID_TAB tab, TAB_MEASURE mesure,
               try_cast(OBS_VALUE as double) valeur
        from read_csv('{src}', delim=';', header=true, all_varchar=true)
        where GEO_OBJECT in ('COM','DEP','REG','EPCI','FRANCE')
          and (ID_TAB in ({liste}) or TAB_MEASURE like 'DWELLINGS_OCS_DW_MAIN_TSH_%')
          and OBS_VALUE is not null and OBS_VALUE <> ''
        order by niveau, code, tab, mesure, annee
    ) to '{dest.as_posix()}' (format parquet, compression zstd)""")
    (tmp / "dossier_complet.csv").unlink()


def build():
    print("Construction de la base")
    tmp = DB.with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    c = connexion(tmp)
    raw = RAW.as_posix()

    # --- Référentiels géographiques -------------------------------------
    communes = json.load(open(RAW / "communes.json"))
    rows = [(x["code"], x["nom"], x.get("population"), x.get("surface"),
             (x.get("centre") or {}).get("coordinates", [None, None])[0],
             (x.get("centre") or {}).get("coordinates", [None, None])[1],
             x.get("codeEpci"), x.get("codeDepartement"), x.get("codeRegion"),
             ",".join(x.get("codesPostaux") or [])) for x in communes]
    c.execute("create table communes(code varchar, nom varchar, population int, surface double, lon double, lat double,"
              " epci varchar, dep varchar, reg varchar, cp varchar)")
    c.executemany("insert into communes values (?,?,?,?,?,?,?,?,?,?)", rows)
    c.execute("create table epcis as select code, nom, population, codesDepartements as deps "
              f"from read_json_auto('{raw}/epcis.json')")
    c.execute(f"create table departements as select code, nom, codeRegion as reg from read_json_auto('{raw}/departements.json')")
    c.execute(f"create table regions as select code, nom from read_json_auto('{raw}/regions.json')")

    # --- Élections -------------------------------------------------------
    # dep : code département « INSEE » (les fichiers du ministère utilisent ZA, ZB… pour l'outre-mer)
    dep_expr = """case code_departement
        when 'ZA' then '971' when 'ZB' then '972' when 'ZC' then '973' when 'ZD' then '974'
        when 'ZM' then '976' when 'ZN' then '988' when 'ZP' then '987' when 'ZS' then '975'
        when 'ZW' then '986' when 'ZX' then '977' else code_departement end"""
    print("  résultats généraux…")
    c.execute(f"""create table gen_raw as
        select id_election, id_brut_miom as bv, {dep_expr} as dep, code_commune as com, code_bv,
               libelle_commune, code_canton, code_circonscription as circ_src,
               inscrits, abstentions, votants, blancs, nuls, exprimes
        from '{raw}/general_results.parquet'""")

    print("  résultats par candidat…")
    c.execute(f"""create table cand as
        select id_election, id_brut_miom as bv, {dep_expr} as dep, code_commune as com,
               coalesce(nullif(trim(coalesce(nom,'') || ' ' || coalesce(prenom,'')), ''),
                        libelle_etendu_liste, libelle_abrege_liste, nom_tete_liste, binome, liste,
                        'Panneau ' || no_panneau) as label,
               nuance, coalesce(voix, 0) as voix
        from '{raw}/candidats_results.parquet'
        order by id_election, com, bv""")

    # Circonscription législative de chaque bureau.
    # Référence : législatives 2022 (code fourni). Pour les scrutins sans code, on rapproche par bureau,
    # puis par commune (circonscription majoritaire). Pour les législatives sans code (2024), on utilise
    # le fait que les bureaux d'une même circonscription partagent les mêmes candidats.
    print("  rattachement aux circonscriptions…")
    c.execute("""create table ref_bv as select bv, any_value(dep || lpad(circ_src, 2, '0')) circo
                 from gen_raw where id_election='2022_legi_t1' and circ_src is not null group by bv""")
    c.execute("""create table ref_com as select com, mode(dep || lpad(circ_src, 2, '0')) circo
                 from gen_raw where id_election='2022_legi_t1' and circ_src is not null group by com""")
    c.execute("""create table sig as
        select id_election, bv, any_value(dep) || '|' || min(label) as s from cand
        where id_election like '%_legi_%' group by id_election, bv""")
    c.execute("""create table sig_circo as
        select s.id_election, s.s, mode(coalesce(rb.circo, rc.circo)) circo
        from sig s join gen_raw g on g.id_election=s.id_election and g.bv=s.bv
        left join ref_bv rb on rb.bv=s.bv left join ref_com rc on rc.com=g.com
        group by all""")
    c.execute("""create table gen as
        select g.* exclude(circ_src),
               coalesce(case when g.circ_src is not null and g.id_election like '%_legi_%' and g.id_election >= '2012'
                             then g.dep || lpad(g.circ_src, 2, '0') end,
                        sc.circo, rb.circo, rc.circo) as circo
        from gen_raw g
        left join sig s on s.id_election=g.id_election and s.bv=g.bv
        left join sig_circo sc on sc.id_election=s.id_election and sc.s=s.s
        left join ref_bv rb on rb.bv=g.bv
        left join ref_com rc on rc.com=g.com
        order by g.id_election, g.com, g.bv""")
    for t in ("gen_raw", "sig", "sig_circo", "ref_bv"):
        c.execute(f"drop table {t}")
    c.execute("alter table ref_com rename to com_circo")

    # Agrégats par commune (et circonscription) : accélèrent toutes les vues au-dessus du bureau de vote
    print("  agrégats par commune…")
    c.execute("""create table gen_com as
        select id_election, dep, com, circo, sum(inscrits) inscrits, sum(abstentions) abstentions, sum(votants) votants,
               sum(blancs) blancs, sum(nuls) nuls, sum(exprimes) exprimes
        from gen group by all order by id_election, dep, com""")
    c.execute("""create table cand_com as
        select k.id_election, k.dep, k.com, g.circo, k.label, k.nuance, sum(k.voix) voix
        from cand k join gen g on g.id_election=k.id_election and g.bv=k.bv
        group by all order by k.id_election, k.dep, k.com""")
    c.execute("""create table elections as
        select id_election, split_part(id_election,'_',1)::int annee, split_part(id_election,'_',2) type,
               right(id_election,1)::int tour, count(distinct dep) n_dep, sum(inscrits) inscrits
        from gen_com group by 1 order by annee desc, type, tour""")
    # Canton de chaque commune (départementales 2021) — sert à retrouver les conseillers départementaux
    c.execute("""create table com_canton as
        select com, mode(dep || lpad(code_canton, 2, '0')) canton from gen
        where id_election='2021_dpmt_t1' and code_canton is not null group by com""")

    # --- Élus (Répertoire national des élus) -----------------------------
    print("  répertoire national des élus…")
    for table, motif in RNE_FILES.items():
        c.execute(f"""create table rne_{table} as
            select * from read_csv('{raw}/{motif}.csv', delim=';', header=true, all_varchar=true)""")

    # --- Programmes ANCT (fichier fourni, facultatif) --------------------
    anct = RAW / "ANCT_GLOBAL.csv"
    if anct.exists():
        c.execute(f"create table anct as select * from read_csv('{anct.as_posix()}', all_varchar=true)")

    # --- INSEE (recensement, Filosofi, état civil) ------------------------
    if (RAW / "insee.parquet").exists():
        print("  indicateurs INSEE…")
        c.execute(f"create table insee as select * from '{raw}/insee.parquet' order by niveau, code, tab, mesure, annee")

    c.execute(f"create table meta as select now() as construit_le")
    c.close()
    tmp.replace(DB)
    print(f"Base prête : {DB} ({DB.stat().st_size / 1e6:.0f} Mo)")


if __name__ == "__main__":
    fetch_all()
    prepare_insee()
    build()
