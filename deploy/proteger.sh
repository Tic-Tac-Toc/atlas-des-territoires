#!/bin/sh
# Protège carto.louiscaldas.fr par un identifiant et un mot de passe (authentification HTTP de nginx).
# À lancer sur le serveur, en root, dans un terminal interactif :
#     ssh -t vigie 'sh /opt/atlas/deploy/proteger.sh [identifiant]'     (identifiant par défaut : atlas)
#     ssh -t vigie 'sh /opt/atlas/deploy/proteger.sh --retirer'         pour enlever la protection
# Relancer la commande avec le même identifiant change son mot de passe ; avec un autre, ajoute un accès.
set -e
SITE=/etc/nginx/sites-available/carto
MDP=/etc/nginx/htpasswd-carto
cp "$SITE" "$SITE.avant-protection"
annuler() { cp "$SITE.avant-protection" "$SITE"; echo "Configuration nginx invalide : rien n'a été changé."; exit 1; }

if [ "$1" = "--retirer" ]; then
  sed -i '/auth_basic/d' "$SITE"
  nginx -t 2>/dev/null || annuler
  systemctl reload nginx
  rm -f "$MDP"
  echo "Protection retirée : le site est de nouveau accessible sans mot de passe."
  exit 0
fi

ID="${1:-atlas}"
echo "Choisissez le mot de passe de l'identifiant « $ID » (il ne s'affiche pas pendant la saisie)."
HACHE=$(openssl passwd -apr1)   # demande le mot de passe deux fois ; seul son hachage est enregistré
[ -n "$HACHE" ] || { echo "Mot de passe vide ou saisies différentes : rien n'a été changé."; exit 1; }
touch "$MDP"
grep -v "^$ID:" "$MDP" > "$MDP.tmp" || true
printf '%s:%s\n' "$ID" "$HACHE" >> "$MDP.tmp"
mv "$MDP.tmp" "$MDP"
chown root:www-data "$MDP"
chmod 640 "$MDP"

if ! grep -q auth_basic "$SITE"; then
  # dans le bloc HTTPS uniquement ; le bloc du port 80 (renouvellement du certificat) reste ouvert
  sed -i 's|^\( *\)add_header Strict-Transport-Security|\1auth_basic "Atlas des territoires";\n\1auth_basic_user_file '"$MDP"';\n\n&|' "$SITE"
fi
nginx -t 2>/dev/null || annuler
systemctl reload nginx
echo "Site protégé. Identifiant : $ID. Accès enregistrés : $(cut -d: -f1 "$MDP" | tr '\n' ' ')"
