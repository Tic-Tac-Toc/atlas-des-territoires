"""Nuances politiques : familles, couleurs et rattachement des candidats sans nuance."""
import hashlib
import unicodedata

# famille -> (libellé, couleur)
FAMILLES = {
    "EXG": ("Extrême gauche", "#8f1d2c"),
    "RAD": ("Gauche radicale", "#d1343f"),
    "GAU": ("Gauche", "#e8739a"),
    "ECO": ("Écologistes", "#3fa34d"),
    "CEN": ("Centre", "#f0a81c"),
    "DRO": ("Droite", "#3b82c4"),
    "SOUV": ("Droite souverainiste", "#6a5fb0"),
    "EXD": ("Extrême droite", "#1f2d5c"),
    "DIV": ("Divers", "#9aa3ad"),
}
# Blocs utilisés pour les courbes d'évolution
BLOCS = {"EXG": "Gauche", "RAD": "Gauche", "GAU": "Gauche", "ECO": "Gauche", "CEN": "Centre",
         "DRO": "Droite", "SOUV": "Droite", "EXD": "Extrême droite", "DIV": "Divers"}
BLOC_COULEURS = {"Gauche": "#e0566f", "Centre": "#f0a81c", "Droite": "#3b82c4",
                 "Extrême droite": "#1f2d5c", "Divers": "#9aa3ad"}

# nuance -> (famille, couleur spécifique facultative)
N = {
    # extrême gauche
    "EXG": ("EXG", None), "LO": ("EXG", None), "LCR": ("EXG", None), "DXG": ("EXG", None), "XG": ("EXG", None),
    # gauche radicale
    "FI": ("RAD", "#c9273c"), "PG": ("RAD", None), "FG": ("RAD", "#d1343f"), "COM": ("RAD", "#b3202a"),
    "CMD": ("RAD", None), "CP": ("RAD", None),
    # gauche
    "NUP": ("GAU", "#d6336c"), "UG": ("GAU", "#d6336c"), "UGE": ("GAU", "#d6336c"), "GAU": ("GAU", None),
    "SOC": ("GAU", "#e8739a"), "PS": ("GAU", "#e8739a"), "RDG": ("GAU", "#f2a07b"), "PRG": ("GAU", "#f2a07b"),
    "RG": ("GAU", "#f2a07b"), "DVG": ("GAU", "#f3a6b9"), "DG": ("GAU", "#f3a6b9"), "MDC": ("GAU", "#f3a6b9"),
    "GA": ("GAU", None), "GC": ("GAU", None), "UCG": ("GAU", "#f3a6b9"),
    # écologistes
    "ECO": ("ECO", None), "VEC": ("ECO", None), "VEG": ("ECO", None), "VE": ("ECO", None), "EC": ("ECO", None),
    # centre
    "ENS": ("CEN", "#f0a81c"), "REM": ("CEN", "#f0a81c"), "REN": ("CEN", "#f0a81c"), "MDM": ("CEN", "#f08a1c"),
    "MODM": ("CEN", "#f08a1c"), "HOR": ("CEN", "#4fb3d9"), "UDI": ("CEN", "#5cc4e0"), "UC": ("CEN", "#f5cf6b"),
    "UCD": ("CEN", "#8fc4e0"), "DVC": ("CEN", "#f5cf6b"), "CEN": ("CEN", None), "UDF": ("CEN", "#5cc4e0"),
    "UDFD": ("CEN", "#5cc4e0"), "NC": ("DIV", "#c9ced8"), "NCE": ("CEN", "#5cc4e0"), "MC": ("CEN", "#f5cf6b"),
    "M-NC": ("CEN", "#5cc4e0"), "PRV": ("CEN", "#5cc4e0"), "ALLI": ("CEN", "#5cc4e0"),
    # droite
    "LR": ("DRO", "#2f6fb3"), "UMP": ("DRO", "#2f6fb3"), "RPR": ("DRO", "#2f6fb3"), "UD": ("DRO", "#3b82c4"),
    "DVD": ("DRO", "#86b6e0"), "DD": ("DRO", "#86b6e0"), "DL": ("DRO", "#86b6e0"), "M": ("DRO", "#2f6fb3"),
    "UDR": ("EXD", "#3a4a8a"), "DR": ("DRO", "#86b6e0"), "CPNT": ("DRO", "#86b6e0"), "MAJ": ("DRO", "#2f6fb3"),
    # droite souverainiste
    "DTE": ("SOUV", None), "DLF": ("SOUV", None), "DSV": ("SOUV", None), "MPF": ("SOUV", None), "RPF": ("SOUV", None),
    # extrême droite
    "RN": ("EXD", "#1f2d5c"), "FN": ("EXD", "#1f2d5c"), "FRN": ("EXD", "#1f2d5c"), "UXD": ("EXD", "#3a4a8a"),
    "EXD": ("EXD", "#3d3d4a"), "DXD": ("EXD", "#3d3d4a"), "XD": ("EXD", "#3d3d4a"), "REC": ("EXD", "#15151c"),
    "MNR": ("EXD", "#3d3d4a"), "MNA": ("EXD", "#3d3d4a"),
    # divers
    "DIV": ("DIV", None), "REG": ("DIV", "#c2a878"), "AUT": ("DIV", None), "GJ": ("DIV", "#c9c14a"),
    "PREP": ("GAU", "#f3a6b9"), "DV": ("DIV", None),
    # codes « candidat » des présidentielles 2002-2012
    "SARK": ("DRO", "#2f6fb3"), "CHIR": ("DRO", "#2f6fb3"), "MADE": ("DRO", "#86b6e0"), "BOUT": ("DRO", "#86b6e0"),
    "VILL": ("SOUV", None), "DUPO": ("SOUV", None), "SAIN": ("DRO", "#86b6e0"), "NIHO": ("DRO", "#86b6e0"),
    "HOLL": ("GAU", "#e8739a"), "ROYA": ("GAU", "#e8739a"), "JOSP": ("GAU", "#e8739a"), "CHEV": ("GAU", "#f3a6b9"),
    "TAUB": ("GAU", "#f2a07b"), "BAYR": ("CEN", "#f08a1c"), "LEPE": ("EXD", "#1f2d5c"), "LEPA": ("EXD", "#1f2d5c"),
    "MEGR": ("EXD", "#3d3d4a"), "MELE": ("RAD", "#d1343f"), "BUFF": ("RAD", "#b3202a"), "HUE": ("RAD", "#b3202a"),
    "JOLY": ("ECO", None), "VOYN": ("ECO", None), "MAME": ("ECO", None), "BOVE": ("ECO", None),
    "BESA": ("EXG", None), "LAGU": ("EXG", None), "POUT": ("EXG", None), "ARTH": ("EXG", None),
    "SCHI": ("EXG", None), "GLUC": ("EXG", None), "CHEM": ("DIV", None), "LEPAG": ("ECO", None),
}

# Candidats / listes publiés sans nuance (présidentielles 2017-2022, européennes 2019)
PAR_NOM = {
    "MACRON EMMANUEL": "ENS", "LE PEN MARINE": "RN", "MELENCHON JEAN-LUC": "FI", "FILLON FRANCOIS": "LR",
    "HAMON BENOIT": "SOC", "DUPONT-AIGNAN NICOLAS": "DLF", "LASSALLE JEAN": "DIV", "POUTOU PHILIPPE": "EXG",
    "ARTHAUD NATHALIE": "EXG", "ASSELINEAU FRANCOIS": "DIV", "CHEMINADE JACQUES": "DIV",
    "ZEMMOUR ERIC": "REC", "PECRESSE VALERIE": "LR", "JADOT YANNICK": "ECO", "ROUSSEL FABIEN": "COM",
    "HIDALGO ANNE": "SOC",
    "PRENEZ LE POUVOIR": "RN", "RENAISSANCE": "ENS", "EUROPE ECOLOGIE": "ECO", "UNION DROITE-CENTRE": "LR",
    "LA FRANCE INSOUMISE": "FI", "ENVIE D'EUROPE": "SOC", "DEBOUT LA FRANCE": "DLF", "LISTE CITOYENNE": "DVG",
    "LES EUROPEENS": "UDI", "POUR L'EUROPE DES GENS": "COM", "URGENCE ECOLOGIE": "ECO",
    "ENSEMBLE POUR LE FREXIT": "DSV", "LUTTE OUVRIERE": "EXG", "ENSEMBLE PATRIOTES": "EXD",
}

PALETTE = ["#7a8ba3", "#b08968", "#6b9080", "#a26769", "#8e7dbe", "#5f8fa8", "#b5a642", "#99758f"]


def sans_accent(s):
    return "".join(ch for ch in unicodedata.normalize("NFD", s or "") if unicodedata.category(ch) != "Mn")


def _resoudre(nuance, label=None):
    """Retourne le code nuance canonique connu, ou None."""
    n = (nuance or "").strip().upper()
    if not n and label:
        n = PAR_NOM.get(sans_accent(label).upper().strip(), "")
    if not n:
        return None
    for cand in (n, n[3:] if n.startswith("BC-") else None, n[1:] if n.startswith("L") and len(n) > 2 else None):
        if cand and cand in N:
            return cand
    return None


def famille(nuance, label=None):
    k = _resoudre(nuance, label)
    return N[k][0] if k else "DIV"


def bloc(nuance, label=None):
    return BLOCS[famille(nuance, label)]


def couleur(nuance, label=None):
    k = _resoudre(nuance, label)
    if k:
        fam, c = N[k]
        return c or FAMILLES[fam][1]
    if nuance:  # nuance inconnue : gris
        return FAMILLES["DIV"][1]
    # candidat sans nuance : couleur stable tirée d'une palette neutre
    h = int(hashlib.md5((label or "").encode()).hexdigest(), 16)
    return PALETTE[h % len(PALETTE)]


# Libellés lisibles des nuances (complète le dictionnaire officiel, qui ne couvre que la dernière circulaire)
LIBELLES = {
    "EXG": "Extrême gauche", "LO": "Lutte ouvrière", "LCR": "Ligue communiste révolutionnaire", "DXG": "Divers extrême gauche",
    "FI": "La France insoumise", "PG": "Parti de gauche", "FG": "Front de gauche", "COM": "Parti communiste",
    "NUP": "NUPES", "UG": "Union de la gauche", "UGE": "Union de la gauche et des écologistes", "SOC": "Parti socialiste",
    "RDG": "Radicaux de gauche", "PRG": "Radicaux de gauche", "DVG": "Divers gauche", "ECO": "Écologistes",
    "VEC": "Les Écologistes", "ENS": "Ensemble (majorité présidentielle)", "REM": "La République en marche",
    "REN": "Renaissance", "MDM": "MoDem", "MODM": "MoDem", "HOR": "Horizons", "UDI": "UDI", "UC": "Union du centre",
    "UCD": "Union du centre et de la droite", "UCG": "Union du centre et de la gauche", "DVC": "Divers centre",
    "UDF": "UDF", "UDFD": "UDF-MoDem", "NC": "Nouveau Centre", "NCE": "Nouveau Centre", "LR": "Les Républicains",
    "UMP": "UMP", "RPR": "RPR", "UD": "Union de la droite", "DVD": "Divers droite", "DL": "Démocratie libérale",
    "M": "Majorité présidentielle (UMP)", "M-NC": "Majorité présidentielle (NC)", "MAJ": "Majorité présidentielle (UMP)", "NC": "Nuance non communiquée", "DTE": "RPF-MPF (Pasqua-Villiers)",
    "DLF": "Debout la France", "DSV": "Droite souverainiste", "MPF": "Mouvement pour la France", "RPF": "RPF",
    "RN": "Rassemblement national", "FN": "Front national", "FRN": "Front national", "UXD": "Union de l'extrême droite",
    "UDR": "Union des droites pour la République", "EXD": "Extrême droite", "DXD": "Divers extrême droite",
    "REC": "Reconquête", "MNR": "MNR", "DIV": "Divers", "REG": "Régionalistes", "AUT": "Autres", "GJ": "Gilets jaunes",
    "CPNT": "Chasse, pêche, nature et traditions", "PRV": "Parti radical valoisien", "ALLI": "Alliance centriste",
    "MDC": "Mouvement des citoyens", "PREP": "Pôle républicain",
}
