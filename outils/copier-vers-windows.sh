#!/usr/bin/env bash
# Copie l'extension construite vers un dossier Windows, pour la charger dans Chrome.
# Usage : outils/copier-vers-windows.sh [dossier]   (défaut : C:\Users\<toi>\chess-coach-extension)
set -euo pipefail
source_dir="$(cd "$(dirname "$0")/../extension" && pwd)"

if [[ ! -f "$source_dir/moteur/moteur_bg.wasm" ]]; then
  echo "Moteur absent : lance d'abord « npm run build »." >&2
  exit 1
fi
if [[ $# -gt 0 ]]; then
  target="$1"
else
  profile="$(cd /mnt/c && cmd.exe /c 'echo %USERPROFILE%' 2>/dev/null | tr -d '\r')"
  target="$(wslpath "$profile")/chess-coach-extension"
fi
# N'écrase qu'un dossier vide ou une copie précédente de l'extension.
if [[ -e "$target" && -n "$(ls -A "$target")" ]] \
  && ! grep -q '"name": "chess-coach"' "$target/manifest.json" 2>/dev/null; then
  echo "$target existe et n'est pas une copie de l'extension : rien n'a été modifié." >&2
  exit 1
fi
mkdir -p "$target"
cp -r "$source_dir/." "$target/"
rm -f "$target/moteur/.gitignore"
echo "Copié dans : $(wslpath -w "$target" 2>/dev/null || echo "$target")"
