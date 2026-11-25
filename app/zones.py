"""Découpages supra-communaux (table plus.zonage, contours data/geo/zones)."""
from flask import request

ZONES_DEC = {"canton": "cantons", "arr": "arrondissements", "epci": "intercommunalités", "bassin": "bassins de vie",
             "ze": "zones d'emploi", "aav": "aires d'attraction des villes", "region": "régions"}
COLONNES = {"region": "zreg"}  # colonne de plus.zonage quand elle ne porte pas le nom du découpage


def zone_col(t):
    return COLONNES.get(t, t)


def zone_demandee(level):
    """Découpage supra-communal demandé (?decoupage=canton…), s'il s'applique à ce niveau."""
    t = request.args.get("decoupage")
    if t == "region":  # les régions ne découpent que la France entière
        return t if level == "fr" else None
    return t if t in ZONES_DEC and level in ("fr", "reg", "dep") else None


def zone_filtre(t, level, code):
    """Zones entières ayant au moins une commune dans le territoire (une zone peut déborder d'un département)."""
    if level == "fr":
        return "true", []
    t = zone_col(t)
    return f"z.{t} in (select {t} from plus.zonage where {'zreg' if level == 'reg' else 'zdep'} = ?)", [code]
