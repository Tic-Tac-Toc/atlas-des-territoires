# Atlas des territoires

Outil local d'analyse territoriale à partir des données publiques françaises :
résultats électoraux de 1999 à 2026 (du national au bureau de vote), élus, entreprises,
finances locales, foncier et cadastre.

## Lancer

```bash
.venv/bin/python run.py
```

Puis ouvrir http://localhost:8765

Le bouton « Fiche PDF » ouvre une fiche A4 du territoire affiché (`/fiche?level=dep&code=12`),
à imprimer ou enregistrer en PDF depuis le navigateur.

## Mettre à jour les données

```bash
.venv/bin/python scripts/build_db.py --refresh
```

Le script retélécharge les fichiers (environ 1,1 Go, dont 700 Mo pour l'INSEE, qui occupe 8 Go le temps
de l'extraction) et reconstruit `data/atlas.duckdb` en une à deux minutes.
Relancer ensuite le serveur.

Les contours des communes sont préparés à part (une fois, ou après un changement de découpage communal) :

```bash
.venv/bin/python scripts/build_geo.py --refresh
```

## Sources

| Thème | Source | Mode |
|---|---|---|
| Élections | « Données des élections agrégées », data.gouv.fr (ministère de l'Intérieur) | base locale |
| Élus | Répertoire national des élus, data.gouv.fr | base locale |
| Population, emploi, logement, revenus | « Dossier complet » de l'INSEE (recensement 2023, Filosofi, état civil) | base locale |
| Communes, EPCI (référentiel) | geo.api.gouv.fr | base locale |
| Contours des communes | Etalab, contours administratifs simplifiés à 100 m | fichiers locaux (`data/geo`) |
| Contours des bureaux de vote | Proposition INSEE/Etalab (REU 2022), tuiles PMTiles | en ligne |
| Circonscriptions, départements | contours repris de l'ancien tableau de bord | fichiers statiques |
| Entreprises | API Recherche d'entreprises | en ligne, cache 24 h |
| Finances locales | data.ofgl.fr | en ligne, cache 7 jours |
| Ventes immobilières | API DVF+ du Cerema | en ligne, cache 7 jours |
| Cadastre | tuiles vectorielles cadastre.data.gouv.fr | en ligne |
| Programmes ANCT | fichier 2024 de l'ancien tableau de bord (`data/raw/ANCT_GLOBAL.csv`) | base locale |

## Organisation

- `scripts/build_db.py` : téléchargement et construction de la base DuckDB
- `app/server.py` : API Flask ; `app/nuances.py` : familles politiques et couleurs ;
  `app/insee.py` : indicateurs INSEE (la liste des indicateurs se modifie en tête de fichier)
- `app/static/` : interface (MapLibre, Chart.js, sans étape de compilation)

## Limites connues

- Le rattachement des bureaux aux circonscriptions s'appuie sur les législatives 2022 ; pour les autres
  scrutins il est approché par bureau puis par commune.
- Les contours de bureaux de vote datent de 2022 : un bureau créé depuis n'est pas dessiné.
- Le RNE ne publie pas l'étiquette politique des élus ; celle des députés est déduite des législatives 2024.
- Le regroupement des nuances en blocs (gauche, centre, droite…) est indicatif et modifiable dans `app/nuances.py`.

## Déploiement (VPS vigie, carto.louiscaldas.fr)

- Application dans `/opt/atlas`, utilisateur système `atlas`, service `atlas` (gunicorn sur 127.0.0.1:8765),
  site nginx `/etc/nginx/sites-available/carto`. Les modèles sont dans `deploy/`.
- Mettre à jour le code : `scripts/deploy.sh`.
- Mettre à jour les données : les construire sur le serveur (l'envoi de la base depuis un poste est lent) :
  `ssh vigie 'cd /opt/atlas && runuser -u atlas -- env ATLAS_MEMOIRE=900MB ATLAS_THREADS=2 .venv/bin/python scripts/build_db.py --refresh && systemctl restart atlas'`
- HTTPS : une fois l'enregistrement DNS A de `carto` pointé vers le serveur, lancer
  `ssh vigie sh /opt/atlas/deploy/activer-https.sh`.

## Données complémentaires (base annexe)

`python scripts/build_plus.py` télécharge une vingtaine de jeux repérés sur data.gouv.fr et construit `data/plus.duckdb`
(environ 140 Mo), attachée en lecture seule par l'application : France services, équipements (BPE), accès aux soins (APL),
fibre, lieux culturels, délinquance enregistrée, risques (GASPAR), dotations d'investissement, Fonds vert, quartiers
prioritaires, listes PVD et CRTE actualisées, salaires, créations d'entreprises, hébergement touristique.
Sans cette base, l'application fonctionne et les onglets Services, Sécurité et Aides indiquent qu'elle manque.
Le script retrouve seul le dernier millésime de chaque source (`--maj` pour tout retélécharger). Sur le serveur, un minuteur systemd le lance le 5 de chaque mois (`deploy/atlas-donnees.timer`).
Déploiement : `sh scripts/deploy.sh --plus`.

## Sauvegarde et restauration

`sh scripts/sauvegarde.sh` rapatrie la configuration du serveur dans `sauvegardes/`. La marche à suivre pour remonter le service est dans `deploy/RESTAURATION.md`.

## Découpages de la carte

`python scripts/build_zones.py` fusionne les communes en cantons, arrondissements, intercommunalités, bassins de vie, zones d'emploi et aires d'attraction (`data/geo/zones/`, envoyé au serveur par `deploy.sh --plus`). À relancer une fois par an ; demande `shapely` (`pip install -r requirements-dev.txt`), sur le poste de travail seulement.

## Mode campagne

Page à part (`/campagne`, lien dans le panneau « Sources et dates » de l'Atlas) : analyses par bureau de vote pour un camp politique — priorités de porte-à-porte, objectif de voix, électeurs intermittents, typologie des bureaux, reports de voix estimés, simulateur de second tour, lieux de passage, feuille de route imprimable par bureau (`/campagne/feuille`). Code : `app/campagne.py`, `app/static/campagne.*`. Uniquement des données publiques agrégées ; aucune donnée sur les électeurs.

Profil social des bureaux : `python scripts/build_iris.py` (poste de travail, une fois par an) situe les adresses du répertoire électoral dans les IRIS de l'INSEE et écrit `data/raw/plus/bv_profil.parquet`, repris par `build_plus.py` et envoyé par `deploy.sh --plus`.
