#!/bin/sh
# Rapatrie en local la configuration du serveur propre à l'Atlas (nginx, systemd, renouvellement du certificat).
# Les bases de données ne sont pas sauvegardées : elles se reconstruisent avec scripts/build_db.py et build_plus.py.
# Les clés privées du certificat ne sont pas copiées : certbot en réémet un en une minute (voir deploy/RESTAURATION.md).
set -e
cd "$(dirname "$0")/.."
mkdir -p sauvegardes
f="sauvegardes/atlas-vigie-$(date +%Y-%m-%d).tar.gz"
ssh vigie 'tar czf - --ignore-failed-read \
  /etc/nginx/sites-available/carto /etc/systemd/system/atlas.service /etc/systemd/system/atlas-donnees.service \
  /etc/systemd/system/atlas-donnees.timer /etc/letsencrypt/renewal/carto.louiscaldas.fr.conf 2>/dev/null' > "$f"
tar tzf "$f" | sed 's/^/  /'
ls -t sauvegardes/atlas-vigie-*.tar.gz | tail -n +13 | xargs rm -f  # on garde les douze dernières
echo "Sauvegarde écrite : $f"
