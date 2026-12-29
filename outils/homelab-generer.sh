#!/usr/bin/env bash
# Tourne sur le homelab, dans ~/chess-coach-donnees : génère des positions sans gêner les services.
#
#   ./homelab-generer.sh <préfixe> <positions> <graine> [options du générateur…]
#
# Priorité minimale, un cœur laissé libre, pause si le processeur chauffe, arrêt le soir (le
# serveur est dans une chambre). N'agit que sur le processus lancé ici.
set -euo pipefail
cd "$(dirname "$0")"

prefixe=$1 positions=$2 graine=$3
shift 3
FILS=${FILS:-3} CHAUD=${CHAUD:-70} FROID=${FROID:-60} HEURE_FIN=${HEURE_FIN:-22}
GENERATEUR=${GENERATEUR:-./generateur-1}

temperature() {
  local max=0 t f
  for f in /sys/class/hwmon/hwmon*/temp*_input; do
    [[ $(cat "${f%/*}/name") == coretemp ]] || continue
    t=$(($(cat "$f") / 1000))
    ((t > max)) && max=$t
  done
  echo "$max"
}

[[ $(temperature) -gt 0 ]] || { echo "température illisible, je ne lance rien"; exit 1; }

nice -n 19 ionice -c 3 "$GENERATEUR" generer "$prefixe" --positions "$positions" \
  --graine "$graine" --fils "$FILS" "$@" &
pid=$!
trap 'kill -CONT $pid 2>/dev/null; kill $pid 2>/dev/null || true' EXIT

pause=0 pic=0
while kill -0 $pid 2>/dev/null; do
  t=$(temperature)
  ((t > pic)) && pic=$t
  if ((pause == 0 && t >= CHAUD)); then
    kill -STOP $pid; pause=1; echo "$(date +%T) pause à $t °C"
  elif ((pause == 1 && t <= FROID)); then
    kill -CONT $pid; pause=0; echo "$(date +%T) reprise à $t °C"
  fi
  if ((10#$(date +%H) >= HEURE_FIN)); then
    echo "$(date +%T) $HEURE_FIN h passées, arrêt : les parties terminées sont gardées"
    break
  fi
  sleep 5
done
echo "$(date +%T) fini, pic à $pic °C"
