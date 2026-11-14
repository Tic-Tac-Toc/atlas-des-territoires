#!/bin/sh
# À lancer sur le serveur une fois que carto.louiscaldas.fr pointe vers lui (enregistrement DNS A).
set -e
certbot certonly --webroot -w /var/www/certbot -d carto.louiscaldas.fr --non-interactive --agree-tos --keep-until-expiring
cp /opt/atlas/deploy/nginx-carto-https.conf /etc/nginx/sites-available/carto
nginx -t
systemctl reload nginx
echo "HTTPS actif : https://carto.louiscaldas.fr"
