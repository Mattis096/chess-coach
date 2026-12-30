#!/usr/bin/env python3
"""Range l'extension construite dans `chess-coach.zip`, l'archive proposée au téléchargement.

    npm run build && npm run paquet

L'archive contient un seul dossier, `chess-coach/`, à charger tel quel dans Chrome. N'y entrent que les
fichiers suivis par git, le moteur compilé et la licence.
"""
import json, pathlib, subprocess, sys, zipfile

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "chess-coach.zip"
ENGINE = ["extension/moteur/moteur.js", "extension/moteur/moteur_bg.wasm"]

missing = [name for name in ENGINE if not (ROOT / name).is_file()]
if missing:
    sys.exit(f"Moteur absent ({', '.join(missing)}) : lance d'abord « npm run build ».")

tracked = subprocess.run(["git", "ls-files", "-z", "extension"], cwd=ROOT, check=True,
                         capture_output=True, text=True).stdout.split("\0")
files = {name.removeprefix("extension/"): ROOT / name for name in [*filter(None, tracked), *ENGINE]}
files["LICENSE"] = ROOT / "LICENSE"

with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as archive:
    for name in sorted(files):
        # Date fixe : le même contenu donne toujours la même archive.
        entry = zipfile.ZipInfo(f"chess-coach/{name}", (2026, 1, 1, 0, 0, 0))
        entry.compress_type = zipfile.ZIP_DEFLATED
        entry.external_attr = 0o644 << 16
        archive.writestr(entry, files[name].read_bytes())

version = json.loads((ROOT / "extension/manifest.json").read_text())["version"]
print(f"{OUT.name} : version {version}, {len(files)} fichiers, {OUT.stat().st_size / 1024:.0f} Ko")
