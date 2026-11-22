#!/bin/sh
# Met à jour l'application (la base si --donnees, la base annexe si --plus) sur le VPS vigie, puis redémarre le service.
set -e
cd "$(dirname "$0")/.."
rsync -az --delete --exclude '.venv' --exclude 'data' --exclude '__pycache__' --exclude '.DS_Store' --exclude '.git' ./ vigie:/opt/atlas/
if [ "$1" = "--donnees" ]; then
  rsync -az --progress data/atlas.duckdb vigie:/opt/atlas/data/atlas.duckdb.nouveau
  rsync -az data/raw/nuances.csv vigie:/opt/atlas/data/raw/
  ssh vigie 'mv /opt/atlas/data/atlas.duckdb.nouveau /opt/atlas/data/atlas.duckdb'
fi
if [ "$1" = "--plus" ] || [ "$2" = "--plus" ]; then  # base annexe (scripts/build_plus.py), construite en local
  rsync -az --partial data/plus.duckdb vigie:/opt/atlas/data/plus.duckdb.nouveau
  ssh vigie 'mv /opt/atlas/data/plus.duckdb.nouveau /opt/atlas/data/plus.duckdb'
  [ -f data/raw/plus/bv_profil.parquet ] && ssh vigie 'mkdir -p /opt/atlas/data/raw/plus' && rsync -az data/raw/plus/bv_profil.parquet vigie:/opt/atlas/data/raw/plus/  # profil social des bureaux (scripts/build_iris.py), repris par la mise à jour mensuelle
  [ -d data/geo/zones ] && rsync -az --delete data/geo/zones/ vigie:/opt/atlas/data/geo/zones/  # contours des cantons, bassins de vie… (scripts/build_zones.py)
fi
ssh vigie 'chown -R atlas:atlas /opt/atlas && /opt/atlas/.venv/bin/pip -q install -r /opt/atlas/requirements.txt && systemctl restart atlas && sleep 2 && systemctl is-active atlas'
