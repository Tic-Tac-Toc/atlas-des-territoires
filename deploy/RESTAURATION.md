# Remonter l'Atlas sur un serveur vierge

Tout ce qui est propre à l'Atlas tient dans ce dépôt et dans `sauvegardes/` (créé par `sh scripts/sauvegarde.sh`).
Sur un Debian 12 avec nginx, certbot et Python 3.11 :

1. Créer l'utilisateur et le dossier : `useradd --system --home /opt/atlas --shell /usr/sbin/nologin atlas && mkdir -p /opt/atlas`.
2. Adapter l'alias SSH `vigie` si le serveur change, puis `sh scripts/deploy.sh --plus` depuis ce dépôt
   (copie le code et la base annexe ; créer avant le venv : `python3 -m venv /opt/atlas/.venv`).
3. Base principale : sur le serveur, `sudo -u atlas /opt/atlas/.venv/bin/python scripts/build_db.py`
   puis `scripts/build_geo.py` (une vingtaine de minutes, 3 Go de mémoire au plus fort).
4. Services : copier `deploy/atlas.service`, `deploy/atlas-donnees.service` et `deploy/atlas-donnees.timer`
   dans `/etc/systemd/system/`, puis `systemctl daemon-reload && systemctl enable --now atlas atlas-donnees.timer`.
5. Web : copier `deploy/nginx-carto-http.conf` vers `/etc/nginx/sites-available/carto`, l'activer, recharger nginx,
   faire pointer le DNS de carto.louiscaldas.fr vers le serveur, puis lancer `sh deploy/activer-https.sh`
   (certbot émet un nouveau certificat ; inutile de restaurer l'ancien).

Mise à jour des données : automatique le 5 de chaque mois (`systemctl list-timers atlas-donnees.timer`,
journal : `journalctl -u atlas-donnees`). Lancement manuel : `systemctl start atlas-donnees`.
La base principale (élections, élus, recensement) n'est pas dans cette mise à jour automatique : relancer
`scripts/build_db.py` après un nouveau scrutin ou un nouveau millésime du recensement.

Accès protégé par mot de passe : `ssh -t vigie 'sh /opt/atlas/deploy/proteger.sh'` (à relancer après une restauration ; `--retirer` pour enlever la protection).
