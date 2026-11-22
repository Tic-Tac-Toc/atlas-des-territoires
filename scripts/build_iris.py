#!/usr/bin/env python3
"""Profil social des bureaux de vote, d'après les données INSEE par quartier (IRIS).

Chaque adresse du répertoire électoral (INSEE, 2022) est située dans un IRIS ; un bureau reçoit le profil moyen
des IRIS où habitent ses électeurs, pondéré par le nombre d'adresses. Résultat : data/raw/plus/bv_profil.parquet,
chargé par scripts/build_plus.py (table bv_profil) et envoyé au serveur par deploy.sh --plus.

Entrées (téléchargées ici) : contours IRIS (IGN, service WFS), bases infracommunales du recensement 2021
(population, logement, activité) et revenus disponibles par IRIS (Filosofi 2021).
À relancer quand l'INSEE publie un nouveau millésime (une fois par an).   Poste de travail seulement.
"""
import json
import zipfile
from pathlib import Path

import duckdb
import requests

ROOT = Path(__file__).resolve().parent.parent
RAW = ROOT / "data" / "raw" / "plus"
IRIS = RAW / "iris"
UA = {"User-Agent": "Mozilla/5.0 (atlas-territoires)"}
INSEE = "https://www.insee.fr/fr/statistiques/fichier"
FICHIERS = {
    "pop.zip": INSEE + "/8268806/base-ic-evol-struct-pop-2021_csv.zip",
    "logement.zip": INSEE + "/8268838/base-ic-logement-2021_csv.zip",
    "activite.zip": INSEE + "/8268843/base-ic-activite-residents-2021_csv.zip",
    "filo.zip": INSEE + "/8229323/BASE_TD_FILO_IRIS_2021_DISP_CSV.zip",
}
WFS = ("https://data.geopf.fr/wfs/ows?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=STATISTICALUNITS.IRIS:contours_iris"
       "&OUTPUTFORMAT=application/json&SRSNAME=EPSG:4326&SORTBY=code_iris&COUNT={n}&STARTINDEX={i}")


def telecharger():
    IRIS.mkdir(parents=True, exist_ok=True)
    for nom, url in FICHIERS.items():
        dest = IRIS / nom
        if not dest.exists() or dest.stat().st_size < 100000:
            print("  téléchargement", nom, flush=True)
            r = requests.get(url, timeout=600, headers=UA)
            r.raise_for_status()
            dest.write_bytes(r.content)
        with zipfile.ZipFile(dest) as z:
            z.extractall(IRIS)
    i, n = 0, 5000
    while True:  # contours IRIS, par pages
        dest = IRIS / f"contours_{i:06d}.json"
        if not dest.exists():
            print("  contours IRIS à partir de", i, flush=True)
            r = requests.get(WFS.format(n=n, i=i), timeout=600, headers=UA)
            r.raise_for_status()
            dest.write_text(r.text)
        if len(json.loads(dest.read_text())["features"]) < n:
            break
        i += n


def num(col):
    return f"try_cast(replace({col}, ',', '.') as double)"


def build():
    c = duckdb.connect()
    c.execute(f"set extension_directory = '{ROOT / 'data' / 'ext'}'")
    c.execute("install spatial; load spatial")
    c.execute("set memory_limit = '6GB'")
    fichiers = sorted(str(f) for f in IRIS.glob("contours_*.json"))
    c.execute("create table iris_geo as " + " union all ".join(
        f"select code_iris, nom_iris, geom from st_read('{f}')" for f in fichiers))
    print("  IRIS :", c.execute("select count(*) from iris_geo").fetchone()[0], flush=True)
    # Adresses regroupées sur une grille d'environ 100 m, par bureau
    c.execute(f"""create table pts as
        select b.id_brut_miom bv, round(a.longitude, 3) lon, round(a.latitude, 3) lat, sum(a.nb_adresses) w
        from '{RAW}/reu_adresses.parquet' a join '{RAW}/reu_bv.parquet' b on b.id_brut_reu = a.id_brut_bv_reu
        where a.longitude is not null and b.id_brut_miom is not null and a.nb_adresses > 0 group by all""")
    print("  points :", c.execute("select count(*) from pts").fetchone()[0], flush=True)
    c.execute("""create table bv_iris as
        select p.bv, g.code_iris iris, any_value(g.nom_iris) nom, sum(p.w) w
        from pts p join iris_geo g on st_contains(g.geom, st_point(p.lon, p.lat)) group by 1, 2""")
    print("  couples bureau-IRIS :", c.execute("select count(*), count(distinct bv) from bv_iris").fetchone(), flush=True)

    def lire(f):
        return f"read_csv_auto('{IRIS / f}', delim=';', all_varchar=true, sample_size=-1)"
    c.execute(f"""create table ind as
        select p.IRIS iris, {num('p.P21_POP')} pop, {num('p.P21_POP65P')} p65, {num('p.P21_POP0014')} + {num('p.P21_POP1529')} jeunes,
               {num('p.P21_POP_IMM')} immigres,
               {num('l.P21_RP')} rp, {num('l.P21_RP_PROP')} proprio, {num('l.P21_RP_LOCHLMV')} hlm,
               {num('a.P21_ACT1564')} actifs, {num('a.P21_CHOM1564')} chomeurs, {num('a.C21_ACT1564')} actifs_cs,
               {num('a.C21_ACT1564_CS3')} cadres, {num('a.C21_ACT1564_CS5')} + {num('a.C21_ACT1564_CS6')} populaires,
               {num('f.DISP_MED21')} revenu, {num('f.DISP_TP6021')} pauvrete
        from {lire('base-ic-evol-struct-pop-2021.CSV')} p
        left join {lire('base-ic-logement-2021.CSV')} l on l.IRIS = p.IRIS
        left join {lire('base-ic-activite-residents-2021.CSV')} a on a.IRIS = p.IRIS
        left join {lire('BASE_TD_FILO_IRIS_2021_DISP.csv')} f on f.IRIS = p.IRIS""")

    def moy(expr):  # moyenne des ratios d'IRIS, pondérée par les adresses du bureau situées dans chaque IRIS
        return f"sum(b.w * ({expr})) / nullif(sum(b.w) filter (where ({expr}) is not null), 0)"
    dest = RAW / "bv_profil.parquet"
    c.execute(f"""copy (
        select b.bv, count(*) n_iris, arg_max(b.nom, b.w) quartier, max(b.w) / sum(b.w) part_principal,
               100 * {moy('i.p65 / nullif(i.pop, 0)')} p65, 100 * {moy('i.jeunes / nullif(i.pop, 0)')} jeunes,
               100 * {moy('i.immigres / nullif(i.pop, 0)')} immigres,
               100 * {moy('i.proprio / nullif(i.rp, 0)')} proprio, 100 * {moy('i.hlm / nullif(i.rp, 0)')} hlm,
               100 * {moy('i.chomeurs / nullif(i.actifs, 0)')} chomage,
               100 * {moy('i.cadres / nullif(i.actifs_cs, 0)')} cadres, 100 * {moy('i.populaires / nullif(i.actifs_cs, 0)')} populaires,
               {moy('i.revenu')} revenu, {moy('i.pauvrete')} pauvrete
        from bv_iris b left join ind i on i.iris = b.iris group by 1
    ) to '{dest}' (format parquet)""")
    r = c.execute(f"select count(*), count(revenu), round(avg(p65), 1), round(avg(hlm), 1), round(avg(chomage), 1), round(avg(revenu)) from '{dest}'").fetchone()
    print(f"  {dest.name} : {r[0]} bureaux, dont {r[1]} avec un revenu ; moyennes 65+ {r[2]} %, HLM {r[3]} %, chômage {r[4]} %, revenu {r[5]} €")


if __name__ == "__main__":
    telecharger()
    build()
