"""Découpages supra-communaux (table plus.zonage, contours data/geo/zones)."""
from flask import request

ZONES_DEC = {"canton": "cantons", "arr": "arrondissements", "epci": "intercommunalités", "bassin": "bassins de vie",
             "ze": "zones d'emploi", "aav": "aires d'attraction des villes"}


def zone_demandee(level):
    """Découpage supra-communal demandé (?decoupage=canton…), s'il s'applique à ce niveau."""
    t = request.args.get("decoupage")
    return t if t in ZONES_DEC and level in ("fr", "reg", "dep") else None


def zone_filtre(t, level, code):
    """Zones entières ayant au moins une commune dans le territoire (une zone peut déborder d'un département)."""
    if level == "fr":
        return "true", []
    return f"z.{t} in (select {t} from plus.zonage where {'zreg' if level == 'reg' else 'zdep'} = ?)", [code]
